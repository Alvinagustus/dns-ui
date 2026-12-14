import dgram from "node:dgram";
import assert from "node:assert/strict";
import dnsPacket from "dns-packet";
import { encodeDnsQuery } from "../src/dns/codec.js";
import { MAX_UDP_BYTES } from "../src/dns/compiler.js";
import { DnsUiRouter } from "../src/dns/router.js";
import { startHttpServer } from "../src/server/http.js";
import { startUdpServer } from "../src/server/udp.js";

function sendUdpQuery(
  host: string,
  port: number,
  packet: Buffer
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = dgram.createSocket("udp4");
    const timer = setTimeout(() => {
      client.close();
      reject(new Error("UDP DNS query timed out"));
    }, 3000);

    client.once("message", (msg) => {
      clearTimeout(timer);
      client.close();
      resolve(msg);
    });

    client.once("error", (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });

    client.send(packet, port, host);
  });
}

function decodeTxts(buf: Buffer): string[] {
  const pkt = dnsPacket.decode(buf);
  const out: string[] = [];
  for (const ans of pkt.answers ?? []) {
    if (ans.type === "TXT") {
      out.push(
        Array.isArray(ans.data)
          ? ans.data.map((d) => d.toString()).join("")
          : ans.data.toString()
      );
    }
  }
  return out;
}

async function main(): Promise<void> {
  const router = new DnsUiRouter({ dnsPort: 0 });
  const udp = await startUdpServer(router, { host: "127.0.0.1", port: 0 });
  const httpSrv = await startHttpServer(router, {
    host: "127.0.0.1",
    port: 0,
    udpPort: udp.port,
  });

  try {
    // 1. Real UDP query for ask.tokyo-trip.openui.local
    const askQuery = encodeDnsQuery("ask.tokyo-trip.openui.local");
    const askResp = await sendUdpQuery(udp.host, udp.port, askQuery);
    assert.ok(askResp.length <= MAX_UDP_BYTES, `UDP response ${askResp.length}B > 512B`);
    const askTxts = decodeTxts(askResp);
    console.log("UDP ask.tokyo-trip.openui.local bytes:", askResp.length);
    console.log(askTxts.join("\n"));

    // 2. Extract action domain and fire second real UDP query
    const btn = askTxts.find((t) => t.startsWith("5|btn|Hotels|"));
    assert.ok(btn, "Expected Hotels button TXT record");
    const actionDomain = btn.split("|")[3];
    const actResp = await sendUdpQuery(udp.host, udp.port, encodeDnsQuery(actionDomain));
    assert.ok(actResp.length <= MAX_UDP_BYTES);
    const actTxts = decodeTxts(actResp);
    assert.ok(actTxts.some((t) => t.includes("Tokyo Hotels")), "Expected Tokyo Hotels screen");
    console.log(`UDP ${actionDomain} bytes:`, actResp.length);

    // 3. Real RFC 8484 POST /dns-query parity check
    const dohResp = await fetch(`http://${httpSrv.host}:${httpSrv.port}/dns-query`, {
      method: "POST",
      headers: { "Content-Type": "application/dns-message" },
      body: new Uint8Array(askQuery),
    });
    assert.equal(dohResp.status, 200);
    assert.equal(dohResp.headers.get("content-type"), "application/dns-message");
    const dohBuf = Buffer.from(await dohResp.arrayBuffer());
    const dohTxts = decodeTxts(dohBuf);
    assert.ok(dohTxts.some((t) => t.includes("Tokyo 4D/3N")));
    console.log("DoH POST /dns-query bytes:", dohBuf.length);

    // 4. Negative test: malformed binary body -> HTTP 400 FORMERR
    const badResp = await fetch(`http://${httpSrv.host}:${httpSrv.port}/dns-query`, {
      method: "POST",
      headers: { "Content-Type": "application/dns-message" },
      body: new Uint8Array([0x00, 0x01, 0xff]),
    });
    assert.equal(badResp.status, 400);
    console.log("DoH malformed packet status:", badResp.status);
  } finally {
    await Promise.all([udp.close(), httpSrv.close()]);
  }
}

void main();
