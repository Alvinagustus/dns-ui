import { DnsUiRouter } from "../dns/router.js";
import { OpenUiGatewayAdapter } from "../openui/gateway.js";
import { startHttpServer } from "./http.js";
import { startUdpServer } from "./udp.js";

function loadLocalEnv(): void {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // .env.local is optional; preset mode runs without any API key.
  }
}

async function main(): Promise<void> {
  loadLocalEnv();

  const dnsPort = Number(process.env.DNS_PORT ?? 2053);
  const httpPort = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";

  const gateway = new OpenUiGatewayAdapter();
  const router = new DnsUiRouter({
    dnsPort,
    gatewayResolver: (params) => gateway.resolve(params),
  });

  const udp = await startUdpServer(router, { host, port: dnsPort });
  const httpSrv = await startHttpServer(router, {
    host,
    port: httpPort,
    udpPort: udp.port,
    gatewayAvailable: gateway.isConfigured(),
  });

  console.log(
    `DNS-UI listening: UDP ${udp.host}:${udp.port} | DoH http://${httpSrv.host}:${httpSrv.port}/dns-query | Gateway=${gateway.isConfigured() ? "ready" : "byok-only"}`
  );

  const shutdown = async () => {
    await Promise.all([udp.close(), httpSrv.close()]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
