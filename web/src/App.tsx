import { useCallback, useEffect, useState } from "react";
import {
  decodeDnsResponse,
  encodeTxtQuery,
  formatHexDump,
  parseWireScreen,
  type DecodedDnsPacket,
  type ParsedDnsScreen,
} from "./dnsWire.js";

interface ServerConfig {
  dnsPort: number;
  httpPort: number;
  gatewayAvailable: boolean;
  presets: string[];
}

interface WireExchange {
  qname: string;
  rttMs: number;
  packetBytes: number;
  decoded: DecodedDnsPacket;
  screen: ParsedDnsScreen;
  hexDump: string;
}

const PRESET_PILLS = [
  { label: "tokyo-trip", qname: "ask.tokyo-trip.openui.local" },
  { label: "incident-ops", qname: "ask.incident-ops.openui.local" },
  { label: "market-desk", qname: "ask.market-desk.openui.local" },
  { label: "index", qname: "index.openui.local" },
];

function normalizeQueryInput(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed === "openui.local" || trimmed.endsWith(".openui.local")) {
    return trimmed;
  }
  const slug = trimmed
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug ? `ask.${slug}.openui.local` : "index.openui.local";
}

export function App() {
  const [config, setConfig] = useState<ServerConfig>({
    dnsPort: 2053,
    httpPort: 3000,
    gatewayAvailable: false,
    presets: ["tokyo-trip", "incident-ops", "market-desk"],
  });
  const [queryInput, setQueryInput] = useState("ask.tokyo-trip.openui.local");
  const [mode, setMode] = useState<"preset" | "gateway">("preset");
  const [byokKey, setByokKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exchange, setExchange] = useState<WireExchange | null>(null);
  const [openuiLang, setOpenuiLang] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const resolveDomain = useCallback(
    async (targetDomain: string, overrideMode?: "preset" | "gateway") => {
      const qname = normalizeQueryInput(targetDomain);
      if (!qname) return;

      setQueryInput(qname);
      setLoading(true);
      setError(null);

      const activeMode = overrideMode ?? mode;
      const queryBytes = encodeTxtQuery(qname, Math.floor(Math.random() * 65535));
      const t0 = performance.now();

      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/dns-message",
          "X-OpenUI-Mode": activeMode,
        };
        if (activeMode === "gateway" && byokKey.trim()) {
          headers["X-OpenUI-Key"] = byokKey.trim();
        }

        const resp = await fetch("/dns-query", {
          method: "POST",
          headers,
          body: new Uint8Array(queryBytes),
        });

        const rttMs = Math.max(1, Math.round(performance.now() - t0));

        if (!resp.ok) {
          const contentType = resp.headers.get("content-type") ?? "";
          if (contentType.includes("application/json")) {
            const payload = (await resp.json()) as { error?: string };
            throw new Error(payload.error ?? `DoH error ${resp.status}`);
          }
          throw new Error(`DNS query failed with HTTP ${resp.status}`);
        }

        const rawBuf = new Uint8Array(await resp.arrayBuffer());
        const decoded = decodeDnsResponse(rawBuf);
        if (decoded.rcode === 3) {
          throw new Error(`NXDOMAIN (rcode=3): ${qname} not found`);
        }
        if (decoded.rcode !== 0) {
          throw new Error(`DNS rcode=${decoded.rcode} for ${qname}`);
        }

        const screen = parseWireScreen(decoded.txtRecords);
        setExchange({
          qname,
          rttMs,
          packetBytes: rawBuf.length,
          decoded,
          screen,
          hexDump: formatHexDump(rawBuf),
        });
        if (screen.sessionId) {
          void fetch(`/api/session?sid=${encodeURIComponent(screen.sessionId)}`)
            .then((r) => (r.ok ? (r.json() as Promise<{ openuiLang?: string }>) : null))
            .then((data) => {
              setOpenuiLang(data?.openuiLang ?? null);
            })
            .catch(() => {
              setOpenuiLang(null);
            });
        } else {
          setOpenuiLang(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [mode, byokKey]
  );

  useEffect(() => {
    void fetch("/api/config")
      .then((r) => (r.ok ? (r.json() as Promise<ServerConfig>) : null))
      .then((cfg) => {
        if (cfg) setConfig(cfg);
      })
      .catch(() => {
        // Fallback defaults already set.
      });

    void resolveDomain("ask.tokyo-trip.openui.local", "preset");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copyCommand = async (cmd: string, label: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(label);
      setTimeout(() => setCopiedCmd(null), 1500);
    } catch {
      // Clipboard unavailable in non-secure context.
    }
  };

  const activeQname = exchange?.qname ?? queryInput;
  const digCmd = `dig @127.0.0.1 -p ${config.dnsPort} ${activeQname} TXT +short`;
  const cliCmd = `npm run dns -- ${activeQname}`;
  const budgetPct = exchange
    ? Math.min(100, Math.round((exchange.packetBytes / 512) * 100))
    : 0;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">DNS-UI</span>
          <span className="brand-tag">RFC 1035 + OpenUI Lang</span>
        </div>

        <nav className="presets" aria-label="Preset DNS topics">
          {PRESET_PILLS.map((pill) => (
            <button
              key={pill.label}
              type="button"
              className={`pill ${activeQname === pill.qname ? "pill-active" : ""}`}
              onClick={() => void resolveDomain(pill.qname, "preset")}
            >
              {pill.label}
            </button>
          ))}
        </nav>

        <form
          className="query-form"
          onSubmit={(e) => {
            e.preventDefault();
            void resolveDomain(queryInput);
          }}
        >
          <input
            type="text"
            className="query-input"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="paris coffee or ask.tokyo-trip.openui.local"
            aria-label="DNS subdomain query"
          />
          <button type="submit" className="btn-resolve" disabled={loading}>
            {loading ? "Resolving..." : "Resolve"}
          </button>
        </form>

        <div className="mode-controls">
          <button
            type="button"
            className={`mode-btn ${mode === "preset" ? "mode-active" : ""}`}
            onClick={() => setMode("preset")}
          >
            Presets
          </button>
          <button
            type="button"
            className={`mode-btn ${mode === "gateway" ? "mode-active" : ""}`}
            onClick={() => setMode("gateway")}
            title={
              config.gatewayAvailable
                ? "Server THESYS_API_KEY ready"
                : "Requires session BYOK key"
            }
          >
            Live Gateway
          </button>
          {mode === "gateway" && (
            <input
              type="password"
              className="byok-input"
              value={byokKey}
              onChange={(e) => setByokKey(e.target.value)}
              placeholder={
                config.gatewayAvailable ? "Server key active (or BYOK)" : "THESYS_API_KEY (session)"
              }
              aria-label="Optional session OpenUI Gateway key"
            />
          )}
        </div>
      </header>

      <main className="split">
        <section
          className="pane pane-ui"
          aria-label="DNS-Rendered OpenUI Surface"
          aria-live="polite"
        >
          <div className="pane-head">
            <span className="pane-label">RENDERED DNS SURFACE</span>
            {exchange && (
              <span className="session-badge">
                sid={exchange.screen.sessionId} · p{exchange.screen.page}/{exchange.screen.totalPages} · src={exchange.screen.source}
              </span>
            )}
          </div>

          {error && (
            <div className="callout callout-warn" role="alert">
              <strong>DNS Error:</strong> {error}{" "}
              <span className="error-hint">
                Select a preset above or switch back to Presets mode.
              </span>
            </div>
          )}

          {exchange && (
            <article className="ui-card">
              <div className="ui-card-head">
                <h1>{exchange.screen.title}</h1>
                {exchange.screen.subtitle && (
                  <p className="ui-subtitle">{exchange.screen.subtitle}</p>
                )}
              </div>

              <div className="ui-stats-grid">
                {exchange.screen.nodes
                  .filter((n) => n.kind === "stat")
                  .map((stat, idx) => (
                    <div key={idx} className="ui-stat">
                      <span className="stat-label">{stat.label}</span>
                      <span className="stat-value">{stat.value}</span>
                      {stat.delta && <span className="stat-delta">{stat.delta}</span>}
                    </div>
                  ))}
              </div>

              {exchange.screen.nodes
                .filter((n) => n.kind === "callout")
                .map((c, idx) => (
                  <div key={idx} className={`callout callout-${c.tone}`}>
                    {c.text}
                  </div>
                ))}

              {exchange.screen.nodes
                .filter((n) => n.kind === "list")
                .map((list, idx) => (
                  <ul key={idx} className="ui-list">
                    {list.items.map((item, j) => (
                      <li key={j}>{item}</li>
                    ))}
                  </ul>
                ))}

              <div className="ui-actions">
                {exchange.screen.nodes
                  .filter((n) => n.kind === "button")
                  .map((btn, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="dns-action-btn"
                      disabled={loading}
                      onClick={() => void resolveDomain(btn.domain)}
                    >
                      <span className="btn-title">{btn.label}</span>
                      <code className="btn-domain">{btn.domain}</code>
                    </button>
                  ))}

                {exchange.screen.nextPage && (
                  <button
                    type="button"
                    className="dns-action-btn dns-next-btn"
                    disabled={loading}
                    onClick={() => void resolveDomain(exchange.screen.nextPage!.domain)}
                  >
                    <span className="btn-title">{exchange.screen.nextPage.label} →</span>
                    <code className="btn-domain">{exchange.screen.nextPage.domain}</code>
                  </button>
                )}
              </div>
            </article>
          )}
        </section>

        <section className="pane pane-wire" aria-label="RFC 1035 Wire Inspector">
          <div className="pane-head">
            <span className="pane-label">RFC 1035 WIRE INSPECTOR</span>
            {exchange && (
              <span className="wire-meta">
                POST /dns-query · {exchange.rttMs} ms · id=0x{exchange.decoded.id.toString(16).padStart(4, "0")}
              </span>
            )}
          </div>

          <div className="budget-box">
            <div className="budget-row">
              <span>UDP 512B Payload Budget</span>
              <span className={exchange && exchange.packetBytes > 512 ? "text-warn" : "text-ok"}>
                {exchange ? `${exchange.packetBytes} / 512 B (${budgetPct}%)` : "—"}
              </span>
            </div>
            <div className="budget-track">
              <div
                className={`budget-fill ${budgetPct > 90 ? "fill-warn" : ""}`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          <div className="cli-box">
            <div className="cli-row">
              <code>{digCmd}</code>
              <button
                type="button"
                className="copy-btn"
                onClick={() => void copyCommand(digCmd, "dig")}
              >
                {copiedCmd === "dig" ? "Copied" : "Copy dig"}
              </button>
            </div>
            <div className="cli-row">
              <code>{cliCmd}</code>
              <button
                type="button"
                className="copy-btn"
                onClick={() => void copyCommand(cliCmd, "cli")}
              >
                {copiedCmd === "cli" ? "Copied" : "Copy npm"}
              </button>
            </div>
          </div>

          {exchange && (
            <>
              {openuiLang && (
                <div className="wire-section">
                  <div className="wire-section-title">
                    OPENUI LANG SOURCE (@openuidev/lang-core · {exchange.screen.source ?? "preset"})
                  </div>
                  <pre className="hex-dump">{openuiLang}</pre>
                </div>
              )}

              <div className="wire-section">
                <div className="wire-section-title">
                  TXT RECORDS ({exchange.decoded.txtRecords.length}) · SRV ({exchange.decoded.srvRecords.length})
                </div>
                <div className="txt-list">
                  {exchange.decoded.txtRecords.map((rec, idx) => (
                    <div key={idx} className="txt-row">
                      <span className="txt-type">TXT</span>
                      <code className="txt-val">{rec.text}</code>
                    </div>
                  ))}
                  {exchange.decoded.srvRecords.map((srv, idx) => (
                    <div key={`srv-${idx}`} className="txt-row srv-row">
                      <span className="txt-type srv-type">SRV</span>
                      <code className="txt-val">
                        {srv.name} → {srv.target}:{srv.port}
                      </code>
                    </div>
                  ))}
                </div>
              </div>

              <div className="wire-section">
                <div className="wire-section-title">RAW RFC 1035 HEX DUMP</div>
                <pre className="hex-dump">{exchange.hexDump}</pre>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
