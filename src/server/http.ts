import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { DnsUiRouter } from "../dns/router.js";
import { GatewayError } from "../openui/gateway.js";
import { PRESET_TOPICS } from "../openui/presets.js";

export interface HttpServerOptions {
  host?: string;
  port?: number;
  udpPort: number;
  gatewayAvailable?: boolean;
  staticDir?: string;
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

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function tryServeStatic(
  staticDir: string,
  pathname: string,
  res: http.ServerResponse
): boolean {
  if (!fs.existsSync(staticDir)) return false;

  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(staticDir);
  const candidate = path.resolve(resolvedRoot, relPath);

  if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
    return false;
  }

  let filePath = candidate;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback to index.html for unknown non-API routes
    filePath = path.join(resolvedRoot, "index.html");
    if (!fs.existsSync(filePath)) return false;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600",
  });
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    }
    res.end("Static file read error");
  });
  stream.pipe(res);
  return true;
}

export function startHttpServer(
  router: DnsUiRouter,
  options: HttpServerOptions
): Promise<RunningHttpServer> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.PORT ?? 3000);
  const staticDir = options.staticDir ?? path.resolve(process.cwd(), "dist/web");

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${host}:${port}`);

      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          udpPort: options.udpPort,
          httpPort: port,
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/config") {
        sendJson(res, 200, {
          dnsPort: options.udpPort,
          httpPort: port,
          gatewayAvailable: Boolean(options.gatewayAvailable),
          presets: PRESET_TOPICS,
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/session") {
        const sid = url.searchParams.get("sid") ?? "";
        if (!/^[a-z0-9-]{1,32}$/.test(sid)) {
          sendJson(res, 400, { error: "Invalid session id" });
          return;
        }
        const openuiLang = router.getSessionOpenUiLang(sid);
        if (!openuiLang) {
          sendJson(res, 404, { error: "Session not found" });
          return;
        }
        sendJson(res, 200, { sessionId: sid, openuiLang });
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
            if (queryBuffer.length > MAX_DOH_BODY_BYTES) {
              sendJson(res, 413, { error: "DNS query exceeds 4096 bytes" });
              return;
            }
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

          const rawMode = req.headers["x-openui-mode"];
          const mode = rawMode === "gateway" ? "gateway" : "preset";
          const rawKey = req.headers["x-openui-key"];
          const byokApiKey = typeof rawKey === "string" ? rawKey : undefined;
          const clientId = req.socket.remoteAddress ?? "local";

          const { response, meta } = await router.handlePacketAsync(queryBuffer, {
            mode,
            byokApiKey,
            clientId,
          });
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
          if (err instanceof GatewayError) {
            sendJson(res, err.statusCode, { error: err.message });
            return;
          }
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Invalid DoH request",
          });
        }
        return;
      }

      if (req.method === "GET" && tryServeStatic(staticDir, url.pathname, res)) {
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch {
      if (!res.headersSent) {
        sendJson(res, 400, { error: "Malformed request" });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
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
