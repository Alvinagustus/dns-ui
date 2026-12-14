import type { Answer } from "dns-packet";
import { parseOpenUiProgram } from "../openui/parser.js";
import {
  INDEX_OPENUI_LANG,
  getPresetInitialScreen,
  isPresetTopic,
  resolvePresetAction,
  type PresetTopic,
} from "../openui/presets.js";
import {
  DnsFormatError,
  decodeDnsQuery,
  encodeDnsResponse,
  encodeFormErrResponse,
} from "./codec.js";
import { compileCardToDnsPages, type CompiledPage } from "./compiler.js";

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 500;

export interface GatewayQueryResult {
  openuiLang: string;
  source: "gateway" | "preset";
}

export type GatewayResolver = (params: {
  topic: string;
  actionId?: string;
  currentOpenuiLang?: string;
  inputs?: Record<string, string>;
  byokApiKey?: string;
  clientId?: string;
}) => Promise<GatewayQueryResult | null>;

export interface HandlePacketOptions {
  mode?: "preset" | "gateway";
  byokApiKey?: string;
  clientId?: string;
}

interface SessionState {
  id: string;
  topic: string;
  source: "preset" | "gateway";
  openuiLang: string;
  pages: CompiledPage[];
  updatedAt: number;
}

export interface RouterMeta {
  name: string;
  type: string;
  rcode: number;
  bytes: number;
  sessionId?: string;
  page?: number;
  totalPages?: number;
  source?: "preset" | "gateway";
}

export interface HandlePacketResult {
  response: Buffer;
  meta: RouterMeta;
}

export interface RouterOptions {
  dnsPort?: number;
  domainSuffix?: string;
  gatewayResolver?: GatewayResolver;
}

export class DnsUiRouter {
  private readonly sessions = new Map<string, SessionState>();
  private readonly dnsPort: number;
  private readonly domainSuffix: string;
  private readonly gatewayResolver?: GatewayResolver;
  private sessionCounter = 100;

  constructor(options: RouterOptions = {}) {
    this.dnsPort = options.dnsPort ?? 2053;
    this.domainSuffix = options.domainSuffix ?? "openui.local";
    this.gatewayResolver = options.gatewayResolver;
  }

  private pruneSessions(): void {
    const now = Date.now();
    for (const [key, session] of this.sessions.entries()) {
      if (now - session.updatedAt > SESSION_TTL_MS) {
        this.sessions.delete(key);
      }
    }
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) break;
      this.sessions.delete(oldestKey);
    }
  }

  private nextSessionId(): string {
    this.sessionCounter += 1;
    return `s${this.sessionCounter}`;
  }

  private compileSession(
    sessionId: string,
    topic: string,
    openuiLang: string,
    source: "preset" | "gateway",
    queryDomain: string
  ): SessionState {
    const parsed = parseOpenUiProgram(openuiLang);
    if (!parsed.ok) {
      throw new Error(
        `OpenUI parse failure for ${topic}: ${parsed.errors.map((e) => e.message).join("; ")}`
      );
    }
    const pages = compileCardToDnsPages(parsed.card, {
      sessionId,
      source,
      dnsPort: this.dnsPort,
      queryDomain,
      domainSuffix: this.domainSuffix,
    });
    return {
      id: sessionId,
      topic,
      source,
      openuiLang,
      pages,
      updatedAt: Date.now(),
    };
  }

  public getSessionOpenUiLang(sid: string): string | null {
    if (sid === "idx") {
      return INDEX_OPENUI_LANG;
    }
    return this.sessions.get(sid)?.openuiLang ?? null;
  }

  private buildPagePacket(
    query: ReturnType<typeof decodeDnsQuery>,
    pageData: CompiledPage
  ): Buffer {
    if (query.type === "SRV") {
      return encodeDnsResponse(query, pageData.srvRecords, []);
    }
    const txtAnswers: Answer[] = pageData.txtRecords.map((line) => ({
      type: "TXT",
      class: "IN",
      name: query.question.name,
      ttl: 5,
      data: line,
    }));
    return encodeDnsResponse(query, txtAnswers, pageData.srvRecords);
  }

  public async handlePacketAsync(
    buf: Buffer,
    options: HandlePacketOptions = {}
  ): Promise<HandlePacketResult> {
    let query: ReturnType<typeof decodeDnsQuery>;
    try {
      query = decodeDnsQuery(buf);
    } catch (err) {
      if (err instanceof DnsFormatError) {
        const response = encodeFormErrResponse(err.packetId ?? 0, err.rawQuestion);
        return {
          response,
          meta: { name: "", type: "TXT", rcode: 1, bytes: response.length },
        };
      }
      const response = encodeFormErrResponse(0);
      return {
        response,
        meta: { name: "", type: "TXT", rcode: 1, bytes: response.length },
      };
    }

    const qname = query.name;
    const suffixDot = `.${this.domainSuffix}`;

    if (qname === this.domainSuffix || qname === `index${suffixDot}`) {
      const state = this.compileSession("idx", "index", INDEX_OPENUI_LANG, "preset", qname);
      const page1 = state.pages[0];
      const response = this.buildPagePacket(query, page1);
      return {
        response,
        meta: {
          name: qname,
          type: query.type,
          rcode: 0,
          bytes: response.length,
          sessionId: "idx",
          page: 1,
          totalPages: page1.totalPages,
          source: "preset",
        },
      };
    }

    if (!qname.endsWith(suffixDot)) {
      const response = encodeDnsResponse(query, [], [], 3);
      return {
        response,
        meta: { name: qname, type: query.type, rcode: 3, bytes: response.length },
      };
    }

    const prefix = qname.slice(0, -suffixDot.length);
    const labels = prefix.split(".");

    // ask.<topic>.openui.local
    if (labels.length === 2 && labels[0] === "ask") {
      const topic = labels[1];
      let openuiLang: string | null = null;
      let source: "preset" | "gateway" = "preset";

      if (options.mode === "gateway" && this.gatewayResolver) {
        const gw = await this.gatewayResolver({
          topic,
          byokApiKey: options.byokApiKey,
          clientId: options.clientId,
        });
        if (gw) {
          openuiLang = gw.openuiLang;
          source = gw.source;
        }
      } else if (isPresetTopic(topic)) {
        openuiLang = getPresetInitialScreen(topic).openuiLang;
      } else if (this.gatewayResolver) {
        const gw = await this.gatewayResolver({
          topic,
          byokApiKey: options.byokApiKey,
          clientId: options.clientId,
        });
        if (gw) {
          openuiLang = gw.openuiLang;
          source = gw.source;
        }
      }

      if (!openuiLang) {
        const response = encodeDnsResponse(query, [], [], 3);
        return {
          response,
          meta: { name: qname, type: query.type, rcode: 3, bytes: response.length },
        };
      }

      this.pruneSessions();
      const sid = this.nextSessionId();
      const session = this.compileSession(sid, topic, openuiLang, source, qname);
      this.sessions.set(sid, session);
      const page1 = session.pages[0];
      const response = this.buildPagePacket(query, page1);
      return {
        response,
        meta: {
          name: qname,
          type: query.type,
          rcode: 0,
          bytes: response.length,
          sessionId: sid,
          page: 1,
          totalPages: page1.totalPages,
          source,
        },
      };
    }

    // [in-<field>-<value>...] . act-<actionId> . <sid> . openui.local
    if (labels.length >= 2 && labels[labels.length - 2].startsWith("act-")) {
      const actionId = labels[labels.length - 2].slice(4);
      const sid = labels[labels.length - 1];
      const inputs: Record<string, string> = {};
      for (const label of labels.slice(0, -2).slice(0, 8)) {
        const match = /^in-([a-z0-9]+)-([a-z0-9-]+)$/.exec(label);
        if (match) {
          inputs[match[1]] = match[2].replaceAll("-", " ").trim();
        }
      }

      // Allow directory buttons like act-tokyo-trip.idx.openui.local
      if (sid === "idx" && isPresetTopic(actionId)) {
        this.pruneSessions();
        const newSid = this.nextSessionId();
        const screen = getPresetInitialScreen(actionId);
        const session = this.compileSession(newSid, actionId, screen.openuiLang, "preset", qname);
        this.sessions.set(newSid, session);
        const page1 = session.pages[0];
        const response = this.buildPagePacket(query, page1);
        return {
          response,
          meta: {
            name: qname,
            type: query.type,
            rcode: 0,
            bytes: response.length,
            sessionId: newSid,
            page: 1,
            totalPages: page1.totalPages,
            source: "preset",
          },
        };
      }

      const existing = this.sessions.get(sid);
      if (!existing) {
        const response = encodeDnsResponse(query, [], [], 3);
        return {
          response,
          meta: { name: qname, type: query.type, rcode: 3, bytes: response.length },
        };
      }

      let nextLang: string | null = null;
      let nextSource: "preset" | "gateway" = existing.source;
      if (options.mode !== "gateway" && isPresetTopic(existing.topic)) {
        const nextPreset = resolvePresetAction(existing.topic as PresetTopic, actionId, inputs);
        if (nextPreset) {
          nextLang = nextPreset.openuiLang;
          nextSource = "preset";
        }
      }
      if (!nextLang && this.gatewayResolver) {
        const gw = await this.gatewayResolver({
          topic: existing.topic,
          actionId,
          currentOpenuiLang: existing.openuiLang,
          inputs: Object.keys(inputs).length > 0 ? inputs : undefined,
          byokApiKey: options.byokApiKey,
          clientId: options.clientId,
        });
        if (gw) {
          nextLang = gw.openuiLang;
          nextSource = gw.source;
        }
      }

      if (!nextLang) {
        const response = encodeDnsResponse(query, [], [], 3);
        return {
          response,
          meta: { name: qname, type: query.type, rcode: 3, bytes: response.length },
        };
      }

      const updated = this.compileSession(sid, existing.topic, nextLang, nextSource, qname);
      this.sessions.set(sid, updated);
      const page1 = updated.pages[0];
      const response = this.buildPagePacket(query, page1);
      return {
        response,
        meta: {
          name: qname,
          type: query.type,
          rcode: 0,
          bytes: response.length,
          sessionId: sid,
          page: 1,
          totalPages: page1.totalPages,
          source: nextSource,
        },
      };
    }

    // p<page>.<sid>.openui.local
    if (labels.length === 2 && /^p\d+$/.test(labels[0])) {
      const pageNum = Number(labels[0].slice(1));
      const sid = labels[1];
      const existing =
        sid === "idx"
          ? this.compileSession("idx", "index", INDEX_OPENUI_LANG, "preset", qname)
          : this.sessions.get(sid);
      if (!existing || pageNum < 1 || pageNum > existing.pages.length) {
        const response = encodeDnsResponse(query, [], [], 3);
        return {
          response,
          meta: { name: qname, type: query.type, rcode: 3, bytes: response.length },
        };
      }

      existing.updatedAt = Date.now();
      const pageData = existing.pages[pageNum - 1];
      const response = this.buildPagePacket(query, pageData);
      return {
        response,
        meta: {
          name: qname,
          type: query.type,
          rcode: 0,
          bytes: response.length,
          sessionId: sid,
          page: pageNum,
          totalPages: pageData.totalPages,
          source: existing.source,
        },
      };
    }

    const response = encodeDnsResponse(query, [], [], 3);
    return {
      response,
      meta: { name: qname, type: query.type, rcode: 3, bytes: response.length },
    };
  }
}
