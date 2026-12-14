import { generateSystemPrompt } from "@openuidev/lang-core";
import OpenAI from "openai";
import { dnsUiLibrary } from "./library.js";
import { parseOpenUiProgram } from "./parser.js";

export class GatewayError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = "GatewayError";
    this.statusCode = statusCode;
  }
}

export interface GatewayCompletionParams {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
}

export type GatewayCompletionFn = (params: GatewayCompletionParams) => Promise<string>;

export interface GatewayAdapterOptions {
  model?: string;
  defaultApiKey?: string;
  maxRequestsPerWindow?: number;
  windowMs?: number;
  completionFn?: GatewayCompletionFn;
}

export interface GatewayResolveInput {
  topic: string;
  actionId?: string;
  currentOpenuiLang?: string;
  inputs?: Record<string, string>;
  byokApiKey?: string;
  clientId?: string;
}

const DEFAULT_MODEL = "google/gemini-3.6-flash-free";

function cleanGatewayOutput(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:[a-z0-9_-]+)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function buildGatewaySystemPrompt(): string {
  return generateSystemPrompt({
    cloud: true,
    library: dnsUiLibrary.toSpec(),
    promptOptions: {
      preamble:
        "You are DNS-UI, an information-dense generative UI compiler. Output ONLY valid OpenUI Lang with root = Card(...) using ONLY Card, Stat, List, Callout, Button, Table, Bar, KV, Tags, Timeline, Input, and Checklist.",
      additionalRules: [
        "Build rich, genuinely useful screens with 6 to 9 child components (e.g., Tags, 1-2 Stats, Bar, Table or Timeline, KV specs, Callout, Input/Checklist for interactive tasks, and 2-3 Buttons).",
        "Keep individual labels and cell values concise so each RFC 1035 TXT record stays compact; the compiler automatically paginates across 512-byte UDP packets.",
        "For Input(field, label, defaultValue, placeholder), field MUST be short lowercase alphanumeric (e.g. \"name\", \"budget\", \"guests\") so values encode into DNS labels.",
        "Button actionId must be short lowercase alphanumeric/hyphen (e.g. \"details\", \"book\", \"home\") without the act- prefix.",
        "Do not output markdown prose or explanations outside OpenUI Lang statements.",
      ],
    },
  });
}

async function defaultCompletionFn(params: GatewayCompletionParams): Promise<string> {
  const client = new OpenAI({
    apiKey: params.apiKey,
    baseURL: "https://api.thesys.dev/v1",
  });
  try {
    const response = await client.chat.completions.create({
      model: params.model,
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
      temperature: 0.2,
    });
    return response.choices[0]?.message?.content ?? "";
  } catch (err) {
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof err.status === "number"
        ? err.status
        : 502;
    const msg = err instanceof Error ? err.message : "Upstream OpenUI Gateway error";
    throw new GatewayError(msg, status);
  }
}

export class OpenUiGatewayAdapter {
  private readonly model: string;
  private readonly defaultApiKey?: string;
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly completionFn: GatewayCompletionFn;
  private readonly systemPrompt: string;
  private readonly rateBuckets = new Map<string, number[]>();

  constructor(options: GatewayAdapterOptions = {}) {
    this.model = options.model ?? process.env.OPENUI_MODEL ?? DEFAULT_MODEL;
    this.defaultApiKey = options.defaultApiKey ?? process.env.THESYS_API_KEY;
    this.maxRequests = options.maxRequestsPerWindow ?? 10;
    this.windowMs = options.windowMs ?? 60_000;
    this.completionFn = options.completionFn ?? defaultCompletionFn;
    this.systemPrompt = buildGatewaySystemPrompt();
  }

  public isConfigured(): boolean {
    return Boolean(this.defaultApiKey && this.defaultApiKey.trim().length > 0);
  }

  private enforceRateLimit(clientId: string): void {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    if (this.rateBuckets.size > 500) {
      for (const [key, timestamps] of this.rateBuckets) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.rateBuckets.delete(key);
        }
      }
    }
    const recent = (this.rateBuckets.get(clientId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      throw new GatewayError(
        `Rate limit exceeded (${this.maxRequests} requests per ${Math.round(this.windowMs / 1000)}s).`,
        429
      );
    }
    recent.push(now);
    this.rateBuckets.set(clientId, recent);
  }

  public async resolve(input: GatewayResolveInput): Promise<{
    openuiLang: string;
    source: "gateway";
  }> {
    const apiKey = input.byokApiKey?.trim() || this.defaultApiKey?.trim();
    if (!apiKey) {
      throw new GatewayError(
        "OpenUI Gateway requires THESYS_API_KEY on the server or a session BYOK key.",
        401
      );
    }

    this.enforceRateLimit(input.clientId ?? "default");

    const inputsNote =
      input.inputs && Object.keys(input.inputs).length > 0
        ? `\nUser form inputs (decoded from RFC 1035 DNS labels): ${JSON.stringify(input.inputs)}`
        : "";

    const userPrompt = input.actionId
      ? `Topic: ${input.topic}\nUser clicked DNS button actionId: "${input.actionId}".${inputsNote}\nPrevious OpenUI Lang:\n${input.currentOpenuiLang ?? ""}\nGenerate the next compact Card screen.`
      : `Generate a compact interactive OpenUI Lang Card screen for topic: "${input.topic}". Include 2 actionable Buttons (and Input/Checklist if helpful for planning or daily tasks).`;

    const rawOutput = await this.completionFn({
      apiKey,
      model: this.model,
      systemPrompt: this.systemPrompt,
      userPrompt,
    });

    let candidate = cleanGatewayOutput(rawOutput);
    let parsed = parseOpenUiProgram(candidate);
    if (!parsed.ok) {
      const errMsg = parsed.errors.map((e) => e.message).join("; ");
      const retryOutput = await this.completionFn({
        apiKey,
        model: this.model,
        systemPrompt: this.systemPrompt,
        userPrompt: `${userPrompt}\n\nYour previous response failed OpenUI Lang validation (${errMsg}). Output ONLY valid OpenUI Lang statements starting with root = Card(...), no markdown fences.`,
      });
      candidate = cleanGatewayOutput(retryOutput);
      parsed = parseOpenUiProgram(candidate);
      if (!parsed.ok) {
        throw new GatewayError(
          `Gateway returned invalid OpenUI Lang: ${parsed.errors.map((e) => e.message).join("; ")}`,
          502
        );
      }
    }

    return {
      openuiLang: candidate,
      source: "gateway",
    };
  }
}
