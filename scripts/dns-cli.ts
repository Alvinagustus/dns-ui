import dgram from "node:dgram";
import dnsPacket from "dns-packet";
import { encodeDnsQuery } from "../src/dns/codec.js";

const qname = process.argv[2] ?? "ask.tokyo-trip.openui.local";
const host = process.env.DNS_HOST ?? "127.0.0.1";
const port = Number(process.env.DNS_PORT ?? 2053);

const client = dgram.createSocket("udp4");
const timer = setTimeout(() => {
  console.error(`Timeout waiting for UDP DNS response from ${host}:${port}`);
  client.close();
  process.exit(1);
}, 3000);

client.once("message", (msg) => {
  clearTimeout(timer);
  const pkt = dnsPacket.decode(msg);
  const rcode = (pkt.flags ?? 0) & 0x0f;
  console.log(`;; ${qname} -> ${host}:${port} (${msg.length} bytes, rcode=${rcode})`);
  for (const ans of pkt.answers ?? []) {
    if (ans.type === "TXT") {
      const txt = Array.isArray(ans.data)
        ? ans.data.map((d) => d.toString()).join("")
        : ans.data.toString();
      console.log(`"${txt}"`);
    }
  }
  client.close();
});

client.once("error", (err) => {
  clearTimeout(timer);
  console.error("UDP error:", err.message);
  client.close();
  process.exit(1);
});

client.send(encodeDnsQuery(qname, "TXT", 42), port, host);
