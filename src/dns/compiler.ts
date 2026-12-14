import type { Answer, SrvAnswer, TxtAnswer } from "dns-packet";
import type { UiCard, UiChild } from "../openui/library.js";
import { encodeDnsResponse } from "./codec.js";

export const MAX_UDP_BYTES = 512;
export const MAX_TXT_BYTES = 180;

export interface CompileOptions {
  sessionId: string;
  source: "preset" | "gateway";
  dnsPort: number;
  queryDomain: string;
  domainSuffix?: string;
}

export interface CompiledPage {
  page: number;
  totalPages: number;
  txtRecords: string[];
  srvRecords: SrvAnswer[];
  byteLength: number;
}

function sanitizeField(value: string): string {
  return value.replaceAll("|", "/").replace(/[\r\n]+/g, " ").trim();
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return text;
  }
  const suffix = "...";
  const target = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
  let out = "";
  for (const ch of text) {
    if (Buffer.byteLength(out + ch, "utf8") > target) {
      break;
    }
    out += ch;
  }
  return out + suffix;
}

function formatTxtRecord(prefix: string, fields: string[]): string {
  const joined = [prefix, ...fields.map(sanitizeField)].join("|");
  return truncateUtf8(joined, MAX_TXT_BYTES);
}

function packDelimitedRecords(prefix: string, rawItems: string[]): string[] {
  const records: string[] = [];
  let current: string[] = [];
  const prefixWithPipe = `${prefix}|`;

  for (const rawItem of rawItems) {
    const item = sanitizeField(rawItem).replaceAll(";", ",");
    const candidate = `${prefixWithPipe}${[...current, item].join(";")}`;
    if (Buffer.byteLength(candidate, "utf8") <= MAX_TXT_BYTES) {
      current.push(item);
    } else {
      if (current.length > 0) {
        records.push(`${prefixWithPipe}${current.join(";")}`);
      }
      current = [truncateUtf8(item, MAX_TXT_BYTES - Buffer.byteLength(prefixWithPipe, "utf8"))];
    }
  }
  if (current.length > 0) {
    records.push(`${prefixWithPipe}${current.join(";")}`);
  }
  return records;
}

function compileChildRecords(
  child: UiChild,
  sessionId: string,
  suffix: string
): { txt: string[]; srv?: SrvAnswer } {
  switch (child.kind) {
    case "Stat": {
      const fields = child.delta
        ? [child.label, child.value, child.delta]
        : [child.label, child.value];
      return { txt: [formatTxtRecord("2|stat", fields)] };
    }
    case "List": {
      return { txt: packDelimitedRecords("3|list", child.items) };
    }
    case "Callout": {
      return {
        txt: [formatTxtRecord("4|callout", [child.tone, child.text])],
      };
    }
    case "Button": {
      const actionDomain = `act-${child.actionId}.${sessionId}.${suffix}`;
      return {
        txt: [formatTxtRecord("5|btn", [child.label, actionDomain])],
        srv: {
          type: "SRV",
          class: "IN",
          name: actionDomain,
          ttl: 5,
          data: {
            priority: 10,
            weight: 10,
            port: 0,
            target: suffix,
          },
        },
      };
    }
    case "Table": {
      const colsStr = child.columns
        .map((c) => sanitizeField(c).replaceAll(",", "/").replaceAll(";", "/"))
        .join(",");
      const headerPrefix = `6|tbl|${colsStr}|`;
      const headerBytes = Buffer.byteLength(headerPrefix, "utf8");
      const maxRowBudget = Math.max(24, MAX_TXT_BYTES - headerBytes);
      const records: string[] = [];
      let currentRows: string[] = [];

      for (const row of child.rows) {
        const rowStr = row
          .map((cell) => sanitizeField(cell).replaceAll(",", "/").replaceAll(";", "/"))
          .join(",");
        const candidate = `${headerPrefix}${[...currentRows, rowStr].join(";")}`;
        if (Buffer.byteLength(candidate, "utf8") <= MAX_TXT_BYTES) {
          currentRows.push(rowStr);
        } else {
          if (currentRows.length > 0) {
            records.push(`${headerPrefix}${currentRows.join(";")}`);
          }
          currentRows = [truncateUtf8(rowStr, maxRowBudget)];
        }
      }
      if (currentRows.length > 0) {
        records.push(`${headerPrefix}${currentRows.join(";")}`);
      }
      return { txt: records };
    }
    case "Bar": {
      const fields = child.unit
        ? [child.label, String(child.value), String(child.max), child.unit]
        : [child.label, String(child.value), String(child.max)];
      return { txt: [formatTxtRecord("7|bar", fields)] };
    }
    case "KV": {
      return { txt: packDelimitedRecords("8|kv", child.entries) };
    }
    case "Tags": {
      return { txt: packDelimitedRecords("a|tags", child.items) };
    }
    case "Timeline": {
      return { txt: packDelimitedRecords("b|tl", child.steps) };
    }
    case "Input": {
      return {
        txt: [
          formatTxtRecord("c|in", [
            child.field,
            child.label,
            child.defaultValue ?? "",
            child.placeholder ?? "",
          ]),
        ],
      };
    }
    case "Checklist": {
      return { txt: packDelimitedRecords("d|chk", child.items) };
    }
  }
}

function buildTxtAnswers(qname: string, lines: string[]): TxtAnswer[] {
  return lines.map((line) => ({
    type: "TXT",
    class: "IN",
    name: qname,
    ttl: 5,
    data: line,
  }));
}

function measurePacketBytes(
  qname: string,
  txtLines: string[],
  additionals: Answer[] = []
): number {
  const packet = encodeDnsResponse(
    { id: 1, question: { type: "TXT", class: "IN", name: qname } },
    buildTxtAnswers(qname, txtLines),
    additionals
  );
  return packet.length;
}

export function compileCardToDnsPages(
  card: UiCard,
  options: CompileOptions
): CompiledPage[] {
  const suffix = options.domainSuffix ?? "openui.local";
  const bodyRecords: Array<{ txt: string; srv?: SrvAnswer }> = [];

  const cardFields = card.subtitle ? [card.title, card.subtitle] : [card.title];
  bodyRecords.push({ txt: formatTxtRecord("1|card", cardFields) });

  for (const child of card.children) {
    const compiled = compileChildRecords(child, options.sessionId, suffix);
    if (compiled.srv) {
      compiled.srv.data.port = options.dnsPort;
    }
    for (let i = 0; i < compiled.txt.length; i++) {
      bodyRecords.push({
        txt: compiled.txt[i],
        srv: i === 0 ? compiled.srv : undefined,
      });
    }
  }

  // Reserve space for worst-case header + pagination footer using the longest qname
  // (`p99.<sessionId>.<suffix>` vs `options.queryDomain`).
  const pageQnameSample = `p99.${options.sessionId}.${suffix}`;
  const measureName =
    pageQnameSample.length >= options.queryDomain.length
      ? pageQnameSample
      : options.queryDomain;

  const worstHeader = `v=1|sid=${options.sessionId}|p=99/99|src=${options.source}`;
  const worstFooter = `9|next|Page 99|p99.${options.sessionId}.${suffix}`;

  const rawPages: Array<Array<{ txt: string; srv?: SrvAnswer }>> = [];

  // Fast path: if all body records fit on a single page (no pagination footer needed).
  const singlePageLines = [worstHeader, ...bodyRecords.map((c) => c.txt)];
  if (measurePacketBytes(options.queryDomain, singlePageLines) <= MAX_UDP_BYTES) {
    rawPages.push(bodyRecords);
  } else {
    let current: Array<{ txt: string; srv?: SrvAnswer }> = [];

    for (const item of bodyRecords) {
      const candidate = [...current, item];
      const candidateLines = [
        worstHeader,
        ...candidate.map((c) => c.txt),
        worstFooter,
      ];
      if (
        current.length > 0 &&
        measurePacketBytes(measureName, candidateLines) > MAX_UDP_BYTES
      ) {
        rawPages.push(current);
        current = [item];
      } else {
        current = candidate;
      }
    }
    if (current.length > 0) {
      rawPages.push(current);
    }
  }

  const totalPages = rawPages.length;
  return rawPages.map((items, idx) => {
    const pageNum = idx + 1;
    const qname = pageNum === 1 ? options.queryDomain : `p${pageNum}.${options.sessionId}.${suffix}`;
    const header = `v=1|sid=${options.sessionId}|p=${pageNum}/${totalPages}|src=${options.source}`;
    const txtRecords = [header, ...items.map((i) => i.txt)];

    if (pageNum < totalPages) {
      const nextNum = pageNum + 1;
      txtRecords.push(
        formatTxtRecord("9|next", [
          `Page ${nextNum}`,
          `p${nextNum}.${options.sessionId}.${suffix}`,
        ])
      );
    }

    const srvRecords: SrvAnswer[] = [];
    for (const item of items) {
      if (!item.srv) continue;
      const nextSrvs = [...srvRecords, item.srv];
      if (measurePacketBytes(qname, txtRecords, nextSrvs) <= MAX_UDP_BYTES) {
        srvRecords.push(item.srv);
      }
    }

    const byteLength = measurePacketBytes(qname, txtRecords, srvRecords);
    return {
      page: pageNum,
      totalPages,
      txtRecords,
      srvRecords,
      byteLength,
    };
  });
}
