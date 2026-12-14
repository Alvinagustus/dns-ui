import dnsPacket from "dns-packet";
import { describe, expect, it } from "vitest";
import { encodeDnsQuery } from "../src/dns/codec.js";
import { MAX_UDP_BYTES } from "../src/dns/compiler.js";
import { DnsUiRouter } from "../src/dns/router.js";
import { GatewayError, OpenUiGatewayAdapter } from "../src/openui/gateway.js";

describe("OpenUI Gateway Adapter", () => {
  it("parses valid Gateway OpenUI Lang and compiles to <=512B DNS TXT with src=gateway", async () => {
    const adapter = new OpenUiGatewayAdapter({
      defaultApiKey: "test-key",
      completionFn: async ({ systemPrompt }) => {
        expect(systemPrompt).toContain("Card");
        return `root = Card("Kyoto Sprint", "Live Gateway", [s1, b1])
s1 = Stat("Train", "Shinkansen", "2h 15m")
b1 = Button("Book Rail", "rail")`;
      },
    });

    const router = new DnsUiRouter({
      dnsPort: 2053,
      gatewayResolver: (params) => adapter.resolve(params),
    });

    const res = await router.handlePacketAsync(
      encodeDnsQuery("ask.kyoto.openui.local"),
      { mode: "gateway", clientId: "test-client" }
    );

    expect(res.meta.rcode).toBe(0);
    expect(res.meta.source).toBe("gateway");
    expect(res.response.length).toBeLessThanOrEqual(MAX_UDP_BYTES);

    const decoded = dnsPacket.decode(res.response);
    const txts = (decoded.answers ?? [])
      .filter((a) => a.type === "TXT")
      .map((a) => (Array.isArray(a.data) ? a.data.join("") : a.data.toString()));

    expect(txts[0]).toContain("src=gateway");
    expect(txts.some((t) => t.includes("Kyoto Sprint"))).toBe(true);
  });

  it("rejects malformed OpenUI Lang from Gateway", async () => {
    const adapter = new OpenUiGatewayAdapter({
      defaultApiKey: "test-key",
      completionFn: async () => `root = BogusComponent("bad")`,
    });

    await expect(
      adapter.resolve({ topic: "kyoto", clientId: "c1" })
    ).rejects.toThrow(GatewayError);
  });

  it("enforces sliding-window rate limits per client", async () => {
    const adapter = new OpenUiGatewayAdapter({
      defaultApiKey: "test-key",
      maxRequestsPerWindow: 2,
      windowMs: 60_000,
      completionFn: async () =>
        `root = Card("Ok", null, [s1])
s1 = Stat("A", "1")`,
    });

    await adapter.resolve({ topic: "t1", clientId: "client-a" });
    await adapter.resolve({ topic: "t2", clientId: "client-a" });

    await expect(
      adapter.resolve({ topic: "t3", clientId: "client-a" })
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it("strips markdown fences and retries once if Gateway returns invalid OpenUI Lang", async () => {
    let calls = 0;
    const adapter = new OpenUiGatewayAdapter({
      defaultApiKey: "test-key",
      completionFn: async () => {
        calls += 1;
        if (calls === 1) {
          return `root = BogusWidget("oops")`;
        }
        return [
          "```openui-lang",
          'root = Card("Recovered", "Retry worked", [s1])',
          's1 = Stat("Status", "OK")',
          "```",
        ].join("\n");
      },
    });

    const out = await adapter.resolve({ topic: "recover-me", clientId: "c-retry" });
    expect(calls).toBe(2);
    expect(out.openuiLang).toContain('root = Card("Recovered"');
  });
});
