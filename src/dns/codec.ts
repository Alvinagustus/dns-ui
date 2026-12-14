import dnsPacket, {
  type Answer,
  type Packet,
  type Question,
} from "dns-packet";

export class DnsFormatError extends Error {
  public readonly packetId?: number;
  public readonly rawQuestion?: Question;

  constructor(message: string, packetId?: number, rawQuestion?: Question) {
    super(message);
    this.name = "DnsFormatError";
    this.packetId = packetId;
    this.rawQuestion = rawQuestion;
  }
}

export interface DecodedDnsQuery {
  id: number;
  name: string;
  type: string;
  question: Question;
  rawPacket: Packet;
}

export function decodeDnsQuery(buf: Buffer): DecodedDnsQuery {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    throw new DnsFormatError("DNS packet shorter than 12-byte RFC 1035 header.");
  }

  let decoded: Packet;
  try {
    decoded = dnsPacket.decode(buf);
  } catch (err) {
    throw new DnsFormatError(
      `Malformed RFC 1035 packet: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const id = typeof decoded.id === "number" ? decoded.id : 0;
  if (!decoded.questions || decoded.questions.length === 0) {
    throw new DnsFormatError("DNS query contains zero questions.", id);
  }

  const question = decoded.questions[0];
  if (!question || typeof question.name !== "string") {
    throw new DnsFormatError("DNS question missing valid qname.", id);
  }

  return {
    id,
    name: question.name.replace(/\.$/, "").toLowerCase(),
    type: (question.type || "TXT").toUpperCase(),
    question,
    rawPacket: decoded,
  };
}

export function encodeDnsResponse(
  query: Pick<DecodedDnsQuery, "id" | "question">,
  answers: Answer[],
  additionals: Answer[] = [],
  rcode = 0
): Buffer {
  const flags = dnsPacket.AUTHORITATIVE_ANSWER | (rcode & 0x0f);
  return dnsPacket.encode({
    type: "response",
    id: query.id,
    flags,
    questions: [query.question],
    answers,
    additionals,
  });
}

export function encodeFormErrResponse(packetId = 0, question?: Question): Buffer {
  return dnsPacket.encode({
    type: "response",
    id: packetId,
    flags: dnsPacket.AUTHORITATIVE_ANSWER | 1,
    questions: question ? [question] : [],
    answers: [],
  });
}

export function encodeDnsQuery(name: string, type = "TXT", id = 1): Buffer {
  return dnsPacket.encode({
    type: "query",
    id,
    flags: dnsPacket.RECURSION_DESIRED,
    questions: [{ type, class: "IN", name }],
  });
}
