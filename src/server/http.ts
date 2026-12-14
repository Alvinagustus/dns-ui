import http from "node:http";
import type { DnsUiRouter } from "../dns/router.js";

export interface HttpServerOptions {
  host?: string;
  port?: number;
  udpPort: number;
}

export interface RunningHttpServer {
  server: http.Server;
  host: string;
  port: number;
  close: () => Promise<void>;
}

const MAX_DOH_BODY_BYTES = 4096;

function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_DOH_BODY_BYTES) {
        reject(new Error("DNS query body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

export function startHttpServer(
  router: DnsUiRouter,
  options: HttpServerOptions
): Promise<RunningHttpServer> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.PORT ?? 3000);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        udpPort: options.udpPort,
        httpPort: port,
      });
      return;
    }

    if (url.pathname === "/dns-query") {
      try {
        let queryBuffer: Buffer;
        if (req.method === "POST") {
          queryBuffer = await readRequestBody(req);
        } else if (req.method === "GET") {
          const encoded = url.searchParams.get("dns");
          if (!encoded) {
            sendJson(res, 400, { error: "Missing dns query parameter" });
            return;
          }
          queryBuffer = Buffer.from(encoded, "base64url");
        } else {
          sendJson(res, 405, { error: "Method not allowed" });
          return;
        }

        if (queryBuffer.length < 12) {
          const { response } = await router.handlePacketAsync(queryBuffer);
          res.writeHead(400, {
            "Content-Type": "application/dns-message",
            "Cache-Control": "no-store",
            "X-DNS-Packet-Bytes": String(response.length),
          });
          res.end(response);
          return;
        }

        const { response, meta } = await router.handlePacketAsync(queryBuffer);
        const status = meta.rcode === 1 ? 400 : 200;
        res.writeHead(status, {
          "Content-Type": "application/dns-message",
          "Cache-Control": "no-store",
          "X-DNS-Packet-Bytes": String(response.length),
          "X-DNS-Rcode": String(meta.rcode),
          ...(meta.sessionId ? { "X-DNS-Session": meta.sessionId } : {}),
        });
        res.end(response);
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : "Invalid DoH request",
        });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        server,
        host,
        port: boundPort,
        close: () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()));
          }),
      });
    });
  });
}
