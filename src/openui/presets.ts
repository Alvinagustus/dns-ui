export type PresetTopic = "tokyo-trip" | "incident-ops" | "market-desk";

export interface PresetScreenResult {
  topic: PresetTopic;
  screen: string;
  openuiLang: string;
}

export const PRESET_TOPICS: readonly PresetTopic[] = [
  "tokyo-trip",
  "incident-ops",
  "market-desk",
] as const;

export const INDEX_OPENUI_LANG = `root = Card("DNS-UI Directory", "Query ask.<topic>.openui.local via UDP or DoH", [info, topics, b1, b2, b3])
info = Callout("info", "Zero chat bubbles. Every screen is a live RFC 1035 DNS packet.")
topics = List(["tokyo-trip: 4D/3N planner", "incident-ops: prod triage", "market-desk: live macro desk"])
b1 = Button("Open Tokyo Trip", "tokyo-trip")
b2 = Button("Open Incident Ops", "incident-ops")
b3 = Button("Open Market Desk", "market-desk")`;

const PRESETS: Record<PresetTopic, Record<string, string>> = {
  "tokyo-trip": {
    home: `root = Card("Tokyo 4D/3N", "Shibuya & Tsukiji", [s1, l1, b1, b2])
s1 = Stat("Budget", "$1,420", "-8%")
l1 = List(["Shibuya Sky", "Tsukiji 07:00", "Senso-ji"])
b1 = Button("Hotels", "hotels")
b2 = Button("Food Picks", "food")`,

    hotels: `root = Card("Tokyo Hotels", "3 walkable picks", [s1, l1, b1, b2])
s1 = Stat("Avg Night", "$168", "Shibuya")
l1 = List(["Miyashita $175", "All Day $160", "Granbell $148"])
b1 = Button("Book Trip", "book")
b2 = Button("Back Home", "home")`,

    food: `root = Card("Tokyo Food Picks", "No-reservation gems", [l1, c1, b1, b2])
l1 = List(["Oreryu Shio Ramen", "Uogashi Standing Sushi", "Omoide Yokocho Yakitori"])
c1 = Callout("info", "Carry cash for standing counters and vending machines.")
b1 = Button("Book Trip", "book")
b2 = Button("Back Home", "home")`,

    book: `root = Card("Tokyo Confirmed", "Itinerary locked in DNS state", [c1, s1, b1, b2])
c1 = Callout("ok", "Hold placed: Sequence Miyashita + NRT Express pass.")
s1 = Stat("Ref Code", "DNS-TYO-42", "Active")
b1 = Button("View Hotels", "hotels")
b2 = Button("Reset Trip", "home")`,
  },

  "incident-ops": {
    home: `root = Card("INC-409 Checkout 5xx", "us-east-1 edge cluster", [c1, s1, s2, b1, b2, b3])
c1 = Callout("warn", "Elevated 502 rate on /api/checkout since 04:12 UTC.")
s1 = Stat("Error Rate", "4.8%", "+4.3%")
s2 = Stat("P99 Latency", "1,840ms", "+620ms")
b1 = Button("Shift Traffic", "mitigate")
b2 = Button("Inspect Logs", "logs")
b3 = Button("Resolve INC", "resolve")`,

    mitigate: `root = Card("Traffic Shifted", "us-west-2 absorbing 80% load", [c1, s1, s2, b1, b2])
c1 = Callout("ok", "Canary drained from us-east-1 pool-b.")
s1 = Stat("Error Rate", "0.3%", "-4.5%")
s2 = Stat("P99 Latency", "210ms", "Nominal")
b1 = Button("Resolve INC", "resolve")
b2 = Button("Back Alert", "home")`,

    logs: `root = Card("Edge Error Trace", "Top 3 upstream failures", [l1, s1, b1, b2])
l1 = List(["ECONNRESET checkout-db:5432", "Upstream timeout 1800ms", "Pool exhausted (64/64)"])
s1 = Stat("Dropped Req", "1,294", "Last 5m")
b1 = Button("Shift Traffic", "mitigate")
b2 = Button("Back Alert", "home")`,

    resolve: `root = Card("INC-409 Resolved", "Postmortem queued", [c1, s1, b1])
c1 = Callout("ok", "Pool limit raised to 256; error budget intact.")
s1 = Stat("MTTR", "6m 14s", "SLA Met")
b1 = Button("Reopen Overview", "home")`,
  },

  "market-desk": {
    home: `root = Card("Macro Desk Snapshot", "NY Open Session", [s1, s2, l1, b1, b2])
s1 = Stat("SPX", "5,942", "+0.64%")
s2 = Stat("US10Y", "4.18%", "-3bps")
l1 = List(["Semis leading +1.8%", "Crude WTI $71.40", "DXY steady 104.2"])
b1 = Button("Apply Hedge", "hedge")
b2 = Button("Sector Split", "detail")`,

    hedge: `root = Card("Delta Hedge Active", "Collar armed on QQQ", [c1, s1, b1, b2])
c1 = Callout("ok", "Long 505P / Short 525C executed at 0.42 debit.")
s1 = Stat("Net Delta", "0.18", "Protected")
b1 = Button("Sector Split", "detail")
b2 = Button("Back Desk", "home")`,

    detail: `root = Card("Sector Breadth", "S&P 500 leaders & laggards", [l1, s1, b1, b2])
l1 = List(["XLK Tech +1.4%", "XLF Financials +0.7%", "XLE Energy -0.5%"])
s1 = Stat("Adv/Dec", "342 / 158", "Bullish")
b1 = Button("Apply Hedge", "hedge")
b2 = Button("Back Desk", "home")`,
  },
};

export function isPresetTopic(value: string): value is PresetTopic {
  return (PRESET_TOPICS as readonly string[]).includes(value);
}

export function getPresetInitialScreen(topic: PresetTopic): PresetScreenResult {
  return {
    topic,
    screen: "home",
    openuiLang: PRESETS[topic].home,
  };
}

export function resolvePresetAction(
  topic: PresetTopic,
  actionId: string
): PresetScreenResult | null {
  const normalized = actionId.replace(/^act-/, "").toLowerCase();
  const screens = PRESETS[topic];
  if (normalized in screens) {
    return {
      topic,
      screen: normalized,
      openuiLang: screens[normalized],
    };
  }
  return null;
}
