export interface DecodedTxtRecord {
  name: string;
  ttl: number;
  text: string;
}

export interface DecodedSrvRecord {
  name: string;
  ttl: number;
  priority: number;
  weight: number;
  port: number;
  target: string;
}

export interface DecodedDnsPacket {
  id: number;
  rcode: number;
  qdCount: number;
  anCount: number;
  arCount: number;
  txtRecords: DecodedTxtRecord[];
  srvRecords: DecodedSrvRecord[];
}

export type ParsedUiNode =
  | { kind: "stat"; label: string; value: string; delta?: string }
  | { kind: "list"; items: string[] }
  | { kind: "callout"; tone: "info" | "warn" | "ok"; text: string }
  | { kind: "button"; label: string; domain: string }
  | { kind: "table"; columns: string[]; rows: string[][] }
  | { kind: "bar"; label: string; value: number; max: number; unit?: string }
  | { kind: "kv"; entries: string[] }
  | { kind: "tags"; items: string[] }
  | { kind: "timeline"; steps: string[] }
  | { kind: "input"; field: string; label: string; defaultValue?: string; placeholder?: string }
  | { kind: "checklist"; items: string[] };

export interface ParsedDnsScreen {
  sessionId: string;
  page: number;
  totalPages: number;
  source: "preset" | "gateway";
  title: string;
  subtitle?: string;
  nodes: ParsedUiNode[];
  nextPage?: { label: string; domain: string };
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

export function encodeTxtQuery(domain: string, id = 1): Uint8Array {
  const clean = domain.trim().replace(/\.$/, "");
  const labels = clean.length > 0 ? clean.split(".") : [];
  const encodedLabels = labels.map((label) => textEncoder.encode(label));
  const qnameLength = encodedLabels.reduce((sum, b) => sum + 1 + b.length, 0) + 1;

  const packet = new Uint8Array(12 + qnameLength + 4);
  const view = new DataView(packet.buffer);

  view.setUint16(0, id & 0xffff, false);
  view.setUint16(2, 0x0100, false); // RD = 1
  view.setUint16(4, 1, false); // QDCOUNT = 1
  view.setUint16(6, 0, false);
  view.setUint16(8, 0, false);
  view.setUint16(10, 0, false);

  let offset = 12;
  for (const labelBytes of encodedLabels) {
    packet[offset++] = labelBytes.length;
    packet.set(labelBytes, offset);
    offset += labelBytes.length;
  }
  packet[offset++] = 0;

  view.setUint16(offset, 16, false); // QTYPE = TXT (16)
  view.setUint16(offset + 2, 1, false); // QCLASS = IN (1)
  return packet;
}

function readDnsName(
  bytes: Uint8Array,
  view: DataView,
  startOffset: number
): { name: string; nextOffset: number } {
  const labels: string[] = [];
  let offset = startOffset;
  let jumped = false;
  let nextOffset = startOffset;
  let guard = 0;

  while (offset < bytes.length && guard < 128) {
    guard += 1;
    const len = bytes[offset];
    if (len === 0) {
      if (!jumped) nextOffset = offset + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      const ptr = view.getUint16(offset, false) & 0x3fff;
      if (!jumped) nextOffset = offset + 2;
      offset = ptr;
      jumped = true;
      continue;
    }
    offset += 1;
    labels.push(textDecoder.decode(bytes.subarray(offset, offset + len)));
    offset += len;
    if (!jumped) nextOffset = offset;
  }

  return { name: labels.join("."), nextOffset };
}

export function decodeDnsResponse(bytes: Uint8Array): DecodedDnsPacket {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = view.getUint16(0, false);
  const flags = view.getUint16(2, false);
  const rcode = flags & 0x0f;
  const qdCount = view.getUint16(4, false);
  const anCount = view.getUint16(6, false);
  const nsCount = view.getUint16(8, false);
  const arCount = view.getUint16(10, false);

  let offset = 12;
  for (let i = 0; i < qdCount; i++) {
    const q = readDnsName(bytes, view, offset);
    offset = q.nextOffset + 4;
  }

  const txtRecords: DecodedTxtRecord[] = [];
  const srvRecords: DecodedSrvRecord[] = [];
  const totalRRs = anCount + nsCount + arCount;

  for (let i = 0; i < totalRRs && offset < bytes.length; i++) {
    const rrName = readDnsName(bytes, view, offset);
    offset = rrName.nextOffset;
    const type = view.getUint16(offset, false);
    const ttl = view.getUint32(offset + 4, false);
    const rdLength = view.getUint16(offset + 8, false);
    const rdataStart = offset + 10;
    const rdataEnd = rdataStart + rdLength;

    if (type === 16) {
      // TXT
      const chunks: string[] = [];
      let p = rdataStart;
      while (p < rdataEnd) {
        const strLen = bytes[p++];
        chunks.push(textDecoder.decode(bytes.subarray(p, p + strLen)));
        p += strLen;
      }
      txtRecords.push({
        name: rrName.name,
        ttl,
        text: chunks.join(""),
      });
    } else if (type === 33 && rdLength >= 6) {
      // SRV
      const priority = view.getUint16(rdataStart, false);
      const weight = view.getUint16(rdataStart + 2, false);
      const port = view.getUint16(rdataStart + 4, false);
      const target = readDnsName(bytes, view, rdataStart + 6).name;
      srvRecords.push({
        name: rrName.name,
        ttl,
        priority,
        weight,
        port,
        target,
      });
    }

    offset = rdataEnd;
  }

  return { id, rcode, qdCount, anCount, arCount, txtRecords, srvRecords };
}

export function parseWireScreen(txtRecords: DecodedTxtRecord[]): ParsedDnsScreen {
  let sessionId = "s0";
  let page = 1;
  let totalPages = 1;
  let source: "preset" | "gateway" = "preset";
  let title = "DNS-UI";
  let subtitle: string | undefined;
  const nodes: ParsedUiNode[] = [];
  let nextPage: { label: string; domain: string } | undefined;

  for (const rec of txtRecords) {
    const parts = rec.text.split("|");
    if (parts[0]?.startsWith("v=1")) {
      for (const seg of parts.slice(1)) {
        if (seg.startsWith("sid=")) sessionId = seg.slice(4);
        if (seg.startsWith("p=")) {
          const [pStr, tStr] = seg.slice(2).split("/");
          page = Number(pStr) || 1;
          totalPages = Number(tStr) || 1;
        }
        if (seg.startsWith("src=")) {
          source = seg.slice(4) === "gateway" ? "gateway" : "preset";
        }
      }
      continue;
    }

    const code = parts[0];
    const kind = parts[1];
    if (code === "1" && kind === "card") {
      title = parts[2] ?? "Untitled";
      subtitle = parts[3] || undefined;
    } else if (code === "2" && kind === "stat") {
      nodes.push({
        kind: "stat",
        label: parts[2] ?? "",
        value: parts[3] ?? "",
        delta: parts[4] || undefined,
      });
    } else if (code === "3" && kind === "list") {
      const items = (parts[2] ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0) {
        nodes.push({ kind: "list", items });
      }
    } else if (code === "4" && kind === "callout") {
      const tone =
        parts[2] === "warn" || parts[2] === "ok" ? parts[2] : "info";
      nodes.push({ kind: "callout", tone, text: parts[3] ?? "" });
    } else if (code === "5" && kind === "btn") {
      nodes.push({
        kind: "button",
        label: parts[2] ?? "Action",
        domain: parts[3] ?? "",
      });
    } else if (code === "6" && kind === "tbl") {
      const columns = (parts[2] ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const rows = (parts[3] ?? "")
        .split(";")
        .map((r) => r.split(",").map((cell) => cell.trim()))
        .filter((r) => r.some(Boolean));
      if (columns.length > 0 && rows.length > 0) {
        nodes.push({ kind: "table", columns, rows });
      }
    } else if (code === "7" && kind === "bar") {
      const value = Number(parts[3]);
      const max = Number(parts[4]);
      if (Number.isFinite(value) && Number.isFinite(max) && max > 0) {
        nodes.push({
          kind: "bar",
          label: parts[2] ?? "",
          value,
          max,
          unit: parts[5] || undefined,
        });
      }
    } else if (code === "8" && kind === "kv") {
      const entries = (parts[2] ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (entries.length > 0) {
        nodes.push({ kind: "kv", entries });
      }
    } else if (code === "a" && kind === "tags") {
      const items = (parts[2] ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0) {
        nodes.push({ kind: "tags", items });
      }
    } else if (code === "b" && kind === "tl") {
      const steps = (parts[2] ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (steps.length > 0) {
        nodes.push({ kind: "timeline", steps });
      }
    } else if (code === "c" && kind === "in") {
      const field = parts[2] ?? "";
      const label = parts[3] ?? field;
      if (field) {
        nodes.push({
          kind: "input",
          field,
          label,
          defaultValue: parts[4] || undefined,
          placeholder: parts[5] || undefined,
        });
      }
    } else if (code === "d" && kind === "chk") {
      const items = (parts[2] ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0) {
        nodes.push({ kind: "checklist", items });
      }
    } else if (code === "9" && kind === "next") {
      nextPage = {
        label: parts[2] ?? "Next Page",
        domain: parts[3] ?? "",
      };
    }
  }

  return {
    sessionId,
    page,
    totalPages,
    source,
    title,
    subtitle,
    nodes,
    nextPage,
  };
}

export function mergeWireScreens(screens: ParsedDnsScreen[]): ParsedDnsScreen {
  const first = screens[0];
  const mergedNodes: ParsedUiNode[] = [];

  for (const screen of screens) {
    for (const node of screen.nodes) {
      const prev = mergedNodes[mergedNodes.length - 1];
      if (
        node.kind === "table" &&
        prev?.kind === "table" &&
        prev.columns.join("|") === node.columns.join("|")
      ) {
        prev.rows.push(...node.rows);
      } else if (node.kind === "list" && prev?.kind === "list") {
        prev.items.push(...node.items);
      } else if (node.kind === "kv" && prev?.kind === "kv") {
        prev.entries.push(...node.entries);
      } else if (node.kind === "tags" && prev?.kind === "tags") {
        prev.items.push(...node.items);
      } else if (node.kind === "timeline" && prev?.kind === "timeline") {
        prev.steps.push(...node.steps);
      } else if (node.kind === "checklist" && prev?.kind === "checklist") {
        prev.items.push(...node.items);
      } else if (node.kind === "table") {
        mergedNodes.push({ kind: "table", columns: [...node.columns], rows: node.rows.map((r) => [...r]) });
      } else if (node.kind === "list") {
        mergedNodes.push({ kind: "list", items: [...node.items] });
      } else if (node.kind === "kv") {
        mergedNodes.push({ kind: "kv", entries: [...node.entries] });
      } else if (node.kind === "tags") {
        mergedNodes.push({ kind: "tags", items: [...node.items] });
      } else if (node.kind === "timeline") {
        mergedNodes.push({ kind: "timeline", steps: [...node.steps] });
      } else if (node.kind === "checklist") {
        mergedNodes.push({ kind: "checklist", items: [...node.items] });
      } else {
        mergedNodes.push(node);
      }
    }
  }

  const last = screens[screens.length - 1];
  return {
    sessionId: first.sessionId,
    page: first.page,
    totalPages: first.totalPages,
    source: first.source,
    title: first.title,
    subtitle: first.subtitle,
    nodes: mergedNodes,
    nextPage: last.nextPage,
  };
}

export function formatHexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const slice = bytes.subarray(i, i + 16);
    const addr = i.toString(16).padStart(4, "0");
    const hex = Array.from(slice)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ")
      .padEnd(47, " ");
    const ascii = Array.from(slice)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "."))
      .join("");
    lines.push(`${addr}  ${hex}  |${ascii}|`);
  }
  return lines.join("\n");
}
