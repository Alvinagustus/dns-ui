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
    home: `root = Card("Tokyo 4D/3N", "Shibuya · Tsukiji · Asakusa", [s1, b1, t1, b0, tbl1, kv1, tl1, b2])
s1 = Stat("Budget", "$1,420", "-8% vs avg")
t1 = Tags(["Peak Sakura", "JR Pass", "Walkable", "Cash+IC"])
b0 = Bar("Budget Used", 980, 1420, "USD")
tbl1 = Table(["District", "Focus", "Est/Day"], [["Shibuya", "Sky + Dining", "$140"], ["Tsukiji", "Sushi 07:00", "$85"], ["Asakusa", "Senso-ji", "$65"]])
kv1 = KV(["Transit: Suica/ICOCA", "Airport: NRT Express 53m", "Stay: Shibuya West", "SIM: eSIM 10GB"])
tl1 = Timeline(["Day 1 - Shibuya Sky sunset", "Day 2 - Tsukiji + Ginza", "Day 3 - Asakusa + Akihabara", "Day 4 - Meiji Shrine + NRT"])
b1 = Button("Hotels", "hotels")
b2 = Button("Food Picks", "food")`,

    hotels: `root = Card("Tokyo Hotels", "3 walkable picks near JR Yamanote", [s1, tbl1, in1, in2, chk1, kv1, c1, b1, b2])
s1 = Stat("Avg Night", "$168", "Shibuya")
tbl1 = Table(["Hotel", "Area", "Rate", "Walk"], [["Sequence Miyashita", "Shibuya", "$175", "4m"], ["All Day Place", "Shibuya", "$160", "3m"], ["Granbell", "Shinjuku", "$148", "6m"]])
in1 = Input("name", "Guest Name", "Alvin", "Your name")
in2 = Input("guests", "Guests", "2", "1-6")
chk1 = Checklist(["Valid passport", "Suica / ICOCA card", "Shibuya Sky sunset slot"])
kv1 = KV(["Check-in: 15:00 JST", "Check-out: 11:00 JST", "Breakfast: Included"])
c1 = Callout("ok", "All 3 hotels include luggage forwarding from Narita.")
b1 = Button("Book Trip", "book")
b2 = Button("Back Home", "home")`,

    food: `root = Card("Tokyo Food Picks", "No-reservation gems & standing bars", [t1, tbl1, c1, b1, b2])
t1 = Tags(["Ramen", "Standing Sushi", "Yakitori", "Cash Only"])
tbl1 = Table(["Spot", "Dish", "Avg", "Peak"], [["Oreryu Shio", "Yuzu Shio Ramen", "$9", "19:30"], ["Uogashi", "Omakase 8pc", "$18", "12:15"], ["Omoide", "Negima + Beer", "$22", "20:30"]])
c1 = Callout("info", "Carry ¥3,000-¥5,000 cash for ticket machines and standing counters.")
b1 = Button("Book Trip", "book")
b2 = Button("Back Home", "home")`,

    book: `root = Card("Tokyo Confirmed", "Itinerary locked in DNS state", [c1, s1, kv1, b1, b2])
c1 = Callout("ok", "Hold placed: Sequence Miyashita + NRT Express pass.")
s1 = Stat("Ref Code", "DNS-TYO-42", "Active")
kv1 = KV(["Guest: OpenUI Traveler", "Dates: Apr 04 - Apr 08", "Total Hold: $1,180"])
b1 = Button("View Hotels", "hotels")
b2 = Button("Reset Trip", "home")`,
  },

  "incident-ops": {
    home: `root = Card("INC-409 Checkout 5xx", "us-east-1 edge cluster", [c1, t1, s1, s2, b0, tbl1, kv1, b1, b2, b3])
c1 = Callout("warn", "Elevated 502 rate on /api/checkout since 04:12 UTC.")
t1 = Tags(["SEV-1", "us-east-1", "checkout-api", "pg-pool"])
s1 = Stat("Error Rate", "4.8%", "+4.3%")
s2 = Stat("P99 Latency", "1,840ms", "+620ms")
b0 = Bar("Pool Saturation", 64, 64, "conns")
tbl1 = Table(["Node", "5xx/min", "CPU", "Status"], [["edge-1a", "412", "89%", "Degraded"], ["edge-1b", "388", "84%", "Degraded"], ["west-2a", "2", "31%", "Healthy"]])
kv1 = KV(["Owner: Payments SRE", "Runbook: RB-409", "Deploy: v2.41.8"])
b1 = Button("Shift Traffic", "mitigate")
b2 = Button("Inspect Logs", "logs")
b3 = Button("Resolve INC", "resolve")`,

    mitigate: `root = Card("Traffic Shifted", "us-west-2 absorbing 80% load", [c1, s1, s2, b0, b1, b2])
c1 = Callout("ok", "Canary drained from us-east-1 pool-b.")
s1 = Stat("Error Rate", "0.3%", "-4.5%")
s2 = Stat("P99 Latency", "210ms", "Nominal")
b0 = Bar("Pool Saturation", 18, 64, "conns")
b1 = Button("Resolve INC", "resolve")
b2 = Button("Back Alert", "home")`,

    logs: `root = Card("Edge Error Trace", "Top 3 upstream failures", [tl1, s1, b1, b2])
tl1 = Timeline(["04:12:04 - Pool exhausted (64/64)", "04:12:19 - ECONNRESET checkout-db:5432", "04:13:02 - Upstream timeout 1800ms"])
s1 = Stat("Dropped Req", "1,294", "Last 5m")
b1 = Button("Shift Traffic", "mitigate")
b2 = Button("Back Alert", "home")`,

    resolve: `root = Card("INC-409 Resolved", "Postmortem queued", [c1, s1, b1])
c1 = Callout("ok", "Pool limit raised to 256; error budget intact.")
s1 = Stat("MTTR", "6m 14s", "SLA Met")
b1 = Button("Reopen Overview", "home")`,
  },

  "market-desk": {
    home: `root = Card("Macro Desk Snapshot", "NY Open Session", [t1, s1, s2, tbl1, kv1, b1, b2])
t1 = Tags(["Risk-On", "FOMC Week", "Semis +1.8%"])
s1 = Stat("SPX", "5,942", "+0.64%")
s2 = Stat("US10Y", "4.18%", "-3bps")
tbl1 = Table(["Ticker", "Last", "Chg", "Flow"], [["NVDA", "$142.80", "+2.4%", "Buy"], ["QQQ", "$518.10", "+0.9%", "Bid"], ["WTI", "$71.40", "-0.4%", "Flat"]])
kv1 = KV(["DXY: 104.2", "VIX: 13.8", "Breadth: 68% Adv"])
b1 = Button("Apply Hedge", "hedge")
b2 = Button("Sector Split", "detail")`,

    hedge: `root = Card("Delta Hedge Active", "Collar armed on QQQ", [c1, s1, b1, b2])
c1 = Callout("ok", "Long 505P / Short 525C executed at 0.42 debit.")
s1 = Stat("Net Delta", "0.18", "Protected")
b1 = Button("Sector Split", "detail")
b2 = Button("Back Desk", "home")`,

    detail: `root = Card("Sector Breadth", "S&P 500 leaders & laggards", [tbl1, b0, s1, b1, b2])
tbl1 = Table(["Sector", "Move", "Leader"], [["XLK Tech", "+1.4%", "NVDA"], ["XLF Financials", "+0.7%", "JPM"], ["XLE Energy", "-0.5%", "XOM"]])
b0 = Bar("Advancing Issues", 342, 500, "stocks")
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

function cleanInput(val: string | undefined, fallback: string): string {
  const cleaned = (val ?? "").replace(/["\\\r\n]/g, "").trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

export function resolvePresetAction(
  topic: PresetTopic,
  actionId: string,
  inputs?: Record<string, string>
): PresetScreenResult | null {
  const normalized = actionId.replace(/^act-/, "").toLowerCase();
  const screens = PRESETS[topic];
  if (normalized in screens) {
    if (topic === "tokyo-trip" && normalized === "book" && inputs && Object.keys(inputs).length > 0) {
      const guest = cleanInput(inputs.name, "OpenUI Traveler");
      const guests = cleanInput(inputs.guests, "2");
      const checkedRaw = cleanInput(inputs.checked, "");
      const checkedSummary = checkedRaw ? `#${checkedRaw.replaceAll(" ", ",#")}` : "none";
      return {
        topic,
        screen: normalized,
        openuiLang: `root = Card("Tokyo Confirmed", "Locked in DNS", [c1, s1, kv1, b1, b2])
c1 = Callout("ok", "Hold: ${guest} (${guests} guests) @ Miyashita")
s1 = Stat("Ref Code", "DNS-TYO-42", "${checkedRaw ? "Verified" : "Pending"}")
kv1 = KV(["Guest: ${guest}", "Party Size: ${guests} guests", "Checked Items: ${checkedSummary}"])
b1 = Button("View Hotels", "hotels")
b2 = Button("Reset Trip", "home")`,
      };
    }
    return {
      topic,
      screen: normalized,
      openuiLang: screens[normalized],
    };
  }
  return null;
}
