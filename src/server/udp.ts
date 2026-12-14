import dgram from "node:dgram";
import type { DnsUiRouter } from "../dns/router.js";

export interface UdpServerOptions {
  host?: string;
  port?: number;
}

export interface RunningUdpServer {
  socket: dgram.Socket;
  host: string;
  port: number;
  close: () => Promise<void>;
}

export function startUdpServer(
  router: DnsUiRouter,
  options: UdpServerOptions = {}
): Promise<RunningUdpServer> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.DNS_PORT ?? 2053);

  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");

    socket.once("error", (err) => {
      reject(err);
    });

    socket.on("message", (msg, rinfo) => {
      if (msg.length > 4096) return;
      void router
        .handlePacketAsync(msg, { clientId: rinfo.address })
        .then(({ response }) => {
          socket.send(response, rinfo.port, rinfo.address);
        })
        .catch(() => {
          // Ignore unexpected send/handle failure to keep socket alive.
        });
    });

    socket.bind(port, host, () => {
      const addr = socket.address();
      resolve({
        socket,
        host: addr.address,
        port: addr.port,
        close: () =>
          new Promise<void>((res) => {
            socket.close(() => res());
          }),
      });
    });
  });
}
