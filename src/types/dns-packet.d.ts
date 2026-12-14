declare module "dns-packet" {
  export const AUTHORITATIVE_ANSWER: number;
  export const RECURSION_DESIRED: number;
  export const RECURSION_AVAILABLE: number;

  export interface Question {
    type: string;
    class?: string;
    name: string;
  }

  export interface TxtAnswer {
    type: "TXT";
    class?: "IN";
    name: string;
    ttl?: number;
    data: string | Buffer | Array<string | Buffer>;
  }

  export interface SrvAnswer {
    type: "SRV";
    class?: "IN";
    name: string;
    ttl?: number;
    data: {
      priority: number;
      weight: number;
      port: number;
      target: string;
    };
  }

  export type Answer = TxtAnswer | SrvAnswer;

  export interface Packet {
    type?: "query" | "response";
    id?: number;
    flags?: number;
    questions?: Question[];
    answers?: Answer[];
    additionals?: Answer[];
    authorities?: Answer[];
  }

  export function encode(packet: Packet, buf?: Buffer, offset?: number): Buffer;
  export function decode(buf: Buffer, offset?: number): Packet;
}
