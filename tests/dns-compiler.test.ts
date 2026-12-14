import dnsPacket from "dns-packet";
import { describe, expect, it } from "vitest";
import {
  MAX_TXT_BYTES,
  MAX_UDP_BYTES,
  compileCardToDnsPages,
} from "../src/dns/compiler.js";
import { encodeDnsQuery } from "../src/dns/codec.js";
import { DnsUiRouter } from "../src/dns/router.js";
import type { UiCard } from "../src/openui/library.js";
import { parseOpenUiProgram } from "../src/openui/parser.js";

function extractTxtStrings(buf: Buffer): string[] {
  const pkt = dnsPacket.decode(buf);
  const out: string[] = [];
  for (const ans of pkt.answers ?? []) {
    if (ans.type === "TXT") {
      if (Array.isArray(ans.data)) {
        out.push(ans.data.map((d) => d.toString()).join(""));
      } else {
        out.push(ans.data.toString());
      }
    }
  }
  return out;
}

describe("RFC 1035 DNS compiler & router", () => {
  it("keeps every preset and action transition within 512B UDP and 180B TXT caps", async () => {
    const router = new DnsUiRouter({ dnsPort: 2053 });
    const askRes = await router.handlePacketAsync(
      encodeDnsQuery("ask.tokyo-trip.openui.local")
    );
    expect(askRes.meta.rcode).toBe(0);
    expect(askRes.response.length).toBeLessThanOrEqual(MAX_UDP_BYTES);

    const txts = extractTxtStrings(askRes.response);
    expect(txts.length).toBeGreaterThan(2);
    for (const line of txts) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(MAX_TXT_BYTES);
    }

    const btnLine = txts.find((t) => t.startsWith("5|btn|Hotels|"));
    expect(btnLine).toBeDefined();
    const actionDomain = btnLine!.split("|")[3];

    const actRes = await router.handlePacketAsync(encodeDnsQuery(actionDomain));
    expect(actRes.meta.rcode).toBe(0);
    expect(actRes.response.length).toBeLessThanOrEqual(MAX_UDP_BYTES);
    const actTxts = extractTxtStrings(actRes.response);
    expect(actTxts.some((t) => t.includes("Tokyo Hotels"))).toBe(true);
  });

  it("auto-paginates oversized Cards into <=512B pages with p<n> links", () => {
    const hugeCard: UiCard = {
      kind: "Card",
      title: "Large Telemetry Screen",
      subtitle: "Automatic DNS UDP 512B pagination test",
      children: Array.from({ length: 12 }, (_, i) => ({
        kind: "Stat" as const,
        label: `Cluster Node ${i + 1}`,
        value: `${90 + i}%`,
        delta: `+${i}ms`,
      })),
    };

    const pages = compileCardToDnsPages(hugeCard, {
      sessionId: "s999",
      source: "preset",
      dnsPort: 2053,
      queryDomain: "ask.huge.openui.local",
    });

    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages[0].txtRecords.some((t) => t === "9|next|Page 2|p2.s999.openui.local")).toBe(true);

    for (const p of pages) {
      expect(p.byteLength).toBeLessThanOrEqual(MAX_UDP_BYTES);
      for (const line of p.txtRecords) {
        expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(MAX_TXT_BYTES);
      }
    }
  });

  it("returns FORMERR (rcode 1) on malformed binary packets without crashing", async () => {
    const router = new DnsUiRouter();
    const res = await router.handlePacketAsync(Buffer.from([0x00, 0x01, 0xff]));
    expect(res.meta.rcode).toBe(1);
    const decoded = dnsPacket.decode(res.response);
    expect((decoded.flags ?? 0) & 0x0f).toBe(1);
  });

  it("paginates index.openui.local cleanly to p2.idx.openui.local", async () => {
    const router = new DnsUiRouter();
    const p1Query = dnsPacket.encode({
      type: "query",
      id: 11,
      flags: dnsPacket.RECURSION_DESIRED,
      questions: [{ type: "TXT", name: "index.openui.local" }],
    });
    const p1 = await router.handlePacketAsync(p1Query);
    expect(p1.meta.rcode).toBe(0);
    expect(p1.meta.page).toBe(1);
    expect(p1.meta.totalPages).toBe(2);

    const p2Query = dnsPacket.encode({
      type: "query",
      id: 12,
      flags: dnsPacket.RECURSION_DESIRED,
      questions: [{ type: "TXT", name: "p2.idx.openui.local" }],
    });
    const p2 = await router.handlePacketAsync(p2Query);
    expect(p2.meta.rcode).toBe(0);
    expect(p2.meta.page).toBe(2);
    expect(p2.meta.bytes).toBeLessThanOrEqual(MAX_UDP_BYTES);
  });

  it("compiles all 12 OpenUI components into <=180B TXT records and <=512B UDP pages", () => {
    const rich = `root = Card("All Twelve", "Coverage", [s, l, c, tbl, bar, kv, tags, tl, inp, chk, btn])
s = Stat("Latency", "12ms", "-4ms")
l = List(["One", "Two"])
c = Callout("ok", "Healthy")
tbl = Table(["ColA", "ColB"], [["R1A", "R1B"], ["R2A", "R2B"]])
bar = Bar("Quota", 75, 100, "%")
kv = KV(["Region: us-east", "Tier: Pro"])
tags = Tags(["DNS", "OpenUI"])
tl = Timeline(["09:00 - Boot", "09:05 - Ready"])
inp = Input("name", "Guest Name", "Alvin", "Your name")
chk = Checklist(["Passport", "Ticket"])
btn = Button("Next", "next")`;
    const parsed = parseOpenUiProgram(rich);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const pages = compileCardToDnsPages(parsed.card, {
      sessionId: "s999",
      source: "gateway",
      dnsPort: 2053,
      queryDomain: "ask.all-twelve.openui.local",
    });

    expect(pages.length).toBeGreaterThanOrEqual(2);
    const allTxt = pages.flatMap((p) => p.txtRecords);
    expect(allTxt.some((t) => t.startsWith("6|tbl|"))).toBe(true);
    expect(allTxt.some((t) => t.startsWith("7|bar|"))).toBe(true);
    expect(allTxt.some((t) => t.startsWith("8|kv|"))).toBe(true);
    expect(allTxt.some((t) => t.startsWith("a|tags|"))).toBe(true);
    expect(allTxt.some((t) => t.startsWith("b|tl|"))).toBe(true);
    expect(allTxt.some((t) => t.startsWith("c|in|name|"))).toBe(true);
    expect(allTxt.some((t) => t.startsWith("d|chk|"))).toBe(true);

    for (const p of pages) {
      expect(p.byteLength).toBeLessThanOrEqual(MAX_UDP_BYTES);
      for (const line of p.txtRecords) {
        expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(MAX_TXT_BYTES);
      }
    }
  });

  it("decodes in-<field>-<value> DNS subdomain form labels on action routes", async () => {
    const router = new DnsUiRouter({ dnsPort: 2053 });
    const askRes = await router.handlePacketAsync(
      encodeDnsQuery("ask.tokyo-trip.openui.local")
    );
    expect(askRes.meta.rcode).toBe(0);
    const sid = askRes.meta.sessionId!;

    const formAction = await router.handlePacketAsync(
      encodeDnsQuery(`in-name-alvin.in-guests-3.in-checked-2.act-book.${sid}.openui.local`)
    );
    expect(formAction.meta.rcode).toBe(0);
    expect(formAction.response.length).toBeLessThanOrEqual(MAX_UDP_BYTES);
    const allTxts = [...extractTxtStrings(formAction.response)];
    if ((formAction.meta.totalPages ?? 1) > 1) {
      const p2 = await router.handlePacketAsync(encodeDnsQuery(`p2.${sid}.openui.local`));
      expect(p2.meta.rcode).toBe(0);
      allTxts.push(...extractTxtStrings(p2.response));
    }
    expect(allTxts.some((t) => t.includes("alvin") && t.includes("3 guests"))).toBe(true);
  });

  it("ignores backslash-containing form labels without breaking OpenUI Lang", async () => {
    const router = new DnsUiRouter({ dnsPort: 2053 });
    const askRes = await router.handlePacketAsync(
      encodeDnsQuery("ask.tokyo-trip.openui.local")
    );
    const sid = askRes.meta.sessionId!;

    const res = await router.handlePacketAsync(
      encodeDnsQuery(`in-name-foo\\.act-book.${sid}.openui.local`)
    );
    expect(res.meta.rcode).toBe(0);
    expect(res.response.length).toBeLessThanOrEqual(MAX_UDP_BYTES);
  });
});
