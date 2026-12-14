import { DnsUiRouter } from "../dns/router.js";
import { startHttpServer } from "./http.js";
import { startUdpServer } from "./udp.js";

async function main(): Promise<void> {
  const dnsPort = Number(process.env.DNS_PORT ?? 2053);
  const httpPort = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";

  const router = new DnsUiRouter({ dnsPort });
  const udp = await startUdpServer(router, { host, port: dnsPort });
  const httpSrv = await startHttpServer(router, {
    host,
    port: httpPort,
    udpPort: udp.port,
  });

  console.log(
    `DNS-UI listening: UDP ${udp.host}:${udp.port} | DoH http://${httpSrv.host}:${httpSrv.port}/dns-query`
  );

  const shutdown = async () => {
    await Promise.all([udp.close(), httpSrv.close()]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
