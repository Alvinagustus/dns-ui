import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  decodeDnsResponse,
  encodeTxtQuery,
  formatHexDump,
  mergeWireScreens,
  parseWireScreen,
  type DecodedDnsPacket,
  type ParsedDnsScreen,
  type ParsedUiNode,
} from "./dnsWire.js";

interface ServerConfig {
  dnsPort: number;
  httpPort: number;
  gatewayAvailable: boolean;
  presets: string[];
}

interface PacketTrace {
  qname: string;
  page: number;
  rttMs: number;
  packetBytes: number;
  decoded: DecodedDnsPacket;
  hexDump: string;
}

interface WireExchange {
  qname: string;
  totalRttMs: number;
  totalBytes: number;
  screen: ParsedDnsScreen;
  packets: PacketTrace[];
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

function buildActionDomain(
  baseDomain: string,
  formValues: Record<string, string>,
  checkedItems: Record<string, boolean>,
  checklistOrder: string[]
): string {
  const labels: string[] = [];
  for (const [field, raw] of Object.entries(formValues)) {
    const cleanField = field.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16);
    const maxValLen = Math.max(1, 59 - cleanField.length);
    const valSlug = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, maxValLen)
      .replace(/-+$/g, "");
    if (cleanField && valSlug) {
      labels.push(`in-${cleanField}-${valSlug}`);
    }
  }
  const checkedIndices = checklistOrder
    .map((key, i) => (checkedItems[key] ? String(i + 1) : null))
    .filter((v): v is string => v !== null);
  if (checkedIndices.length > 0) {
    const idxSlug = checkedIndices.join("-").slice(0, 52).replace(/-+$/g, "");
    if (idxSlug) {
      labels.push(`in-checked-${idxSlug}`);
    }
  }
  if (labels.length === 0) return baseDomain;
  let result = baseDomain;
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const next = `${labels[i]}.${result}`;
    if (next.length <= 245) {
      result = next;
    }
  }
  return result;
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
  const [selectedPacketIdx, setSelectedPacketIdx] = useState(0);
  const [autoAssemble, setAutoAssemble] = useState(true);
  const [openuiLang, setOpenuiLang] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const sessionAbortRef = useRef<AbortController | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const sendSingleDohQuery = useCallback(
    async (
      qname: string,
      activeMode: "preset" | "gateway"
    ): Promise<{ trace: PacketTrace; screen: ParsedDnsScreen }> => {
      const queryBytes = encodeTxtQuery(qname, Math.floor(Math.random() * 65535));
      const t0 = performance.now();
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
      return {
        trace: {
          qname,
          page: screen.page,
          rttMs,
          packetBytes: rawBuf.length,
          decoded,
          hexDump: formatHexDump(rawBuf),
        },
        screen,
      };
    },
    [byokKey]
  );

  const resolveDomain = useCallback(
    async (targetDomain: string, overrideMode?: "preset" | "gateway") => {
      const qname = normalizeQueryInput(targetDomain);
      if (!qname) return;

      setQueryInput(qname);
      setLoading(true);
      setError(null);

      const activeMode = overrideMode ?? mode;
      const isManualPage = /^p\d+\./.test(qname);

      try {
        const first = await sendSingleDohQuery(qname, activeMode);
        const traces: PacketTrace[] = [first.trace];
        const screens: ParsedDnsScreen[] = [first.screen];

        let nextDomain = first.screen.nextPage?.domain;
        if (autoAssemble && !isManualPage) {
          while (nextDomain && screens.length < 20) {
            const nextRes = await sendSingleDohQuery(nextDomain, activeMode);
            traces.push(nextRes.trace);
            screens.push(nextRes.screen);
            nextDomain = nextRes.screen.nextPage?.domain;
          }
        }

        const merged = mergeWireScreens(screens);
        const assembledScreen: ParsedDnsScreen =
          autoAssemble && !isManualPage && !nextDomain && screens.length > 1
            ? { ...merged, nextPage: undefined }
            : merged;

        setSelectedPacketIdx(0);
        const initialInputs: Record<string, string> = {};
        for (const node of assembledScreen.nodes) {
          if (node.kind === "input") {
            initialInputs[node.field] = node.defaultValue ?? "";
          }
        }
        setFormValues(initialInputs);
        setCheckedItems({});
        setExchange({
          qname,
          totalRttMs: traces.reduce((sum, p) => sum + p.rttMs, 0),
          totalBytes: traces.reduce((sum, p) => sum + p.packetBytes, 0),
          screen: assembledScreen,
          packets: traces,
        });

        sessionAbortRef.current?.abort();
        if (first.screen.sessionId) {
          const controller = new AbortController();
          sessionAbortRef.current = controller;
          void fetch(`/api/session?sid=${encodeURIComponent(first.screen.sessionId)}`, {
            signal: controller.signal,
          })
            .then((r) => (r.ok ? (r.json() as Promise<{ openuiLang?: string }>) : null))
            .then((data) => {
              setOpenuiLang(data?.openuiLang ?? null);
            })
            .catch((err: unknown) => {
              if (err instanceof Error && err.name === "AbortError") return;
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
    [autoAssemble, mode, sendSingleDohQuery]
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
    return () => {
      sessionAbortRef.current?.abort();
    };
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

  const activePacket = exchange?.packets[selectedPacketIdx] ?? exchange?.packets[0] ?? null;
  const activeQname = activePacket?.qname ?? exchange?.qname ?? queryInput;
  const digCmd = `dig @127.0.0.1 -p ${config.dnsPort} ${activeQname} TXT +short`;
  const cliCmd = `npm run dns -- ${activeQname}`;
  const budgetPct = activePacket
    ? Math.min(100, Math.round((activePacket.packetBytes / 512) * 100))
    : 0;

  const checklistOrder: string[] = [];
  if (exchange) {
    exchange.screen.nodes.forEach((node, idx) => {
      if (node.kind === "checklist") {
        node.items.forEach((item) => {
          checklistOrder.push(`${idx}:${item}`);
        });
      }
    });
  }

  const renderOrderedNodes = (screen: ParsedDnsScreen): ReactNode[] => {
    const elements: ReactNode[] = [];
    const nodes = screen.nodes;
    let i = 0;

    while (i < nodes.length) {
      const node = nodes[i];

      if (node.kind === "stat") {
        const stats: Array<Extract<ParsedUiNode, { kind: "stat" }>> = [];
        const start = i;
        while (i < nodes.length && nodes[i].kind === "stat") {
          stats.push(nodes[i] as Extract<ParsedUiNode, { kind: "stat" }>);
          i += 1;
        }
        elements.push(
          <div key={`stats-${start}`} className="ui-stats-grid">
            {stats.map((stat, idx) => (
              <div key={idx} className="ui-stat">
                <span className="stat-label">{stat.label}</span>
                <span className="stat-value">{stat.value}</span>
                {stat.delta && <span className="stat-delta">{stat.delta}</span>}
              </div>
            ))}
          </div>
        );
        continue;
      }

      if (node.kind === "input") {
        const inputs: Array<Extract<ParsedUiNode, { kind: "input" }>> = [];
        const start = i;
        while (i < nodes.length && nodes[i].kind === "input") {
          inputs.push(nodes[i] as Extract<ParsedUiNode, { kind: "input" }>);
          i += 1;
        }
        elements.push(
          <div key={`inputs-${start}`} className="ui-inputs">
            {inputs.map((inp, idx) => (
              <label key={idx} className="ui-input-field">
                <span className="ui-input-label">{inp.label}</span>
                <input
                  type="text"
                  className="ui-text-input"
                  value={formValues[inp.field] ?? ""}
                  placeholder={inp.placeholder ?? inp.field}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [inp.field]: e.target.value }))
                  }
                />
              </label>
            ))}
          </div>
        );
        continue;
      }

      if (node.kind === "button") {
        const buttons: Array<Extract<ParsedUiNode, { kind: "button" }>> = [];
        const start = i;
        while (i < nodes.length && nodes[i].kind === "button") {
          buttons.push(nodes[i] as Extract<ParsedUiNode, { kind: "button" }>);
          i += 1;
        }
        elements.push(
          <div key={`actions-${start}`} className="ui-actions">
            {buttons.map((btn, idx) => {
              const liveDomain = buildActionDomain(
                btn.domain,
                formValues,
                checkedItems,
                checklistOrder
              );
              return (
                <button
                  key={idx}
                  type="button"
                  className="dns-action-btn"
                  disabled={loading}
                  onClick={() => void resolveDomain(liveDomain)}
                >
                  <span className="btn-title">{btn.label}</span>
                  <code className="btn-domain">{liveDomain}</code>
                </button>
              );
            })}
          </div>
        );
        continue;
      }

      if (node.kind === "tags") {
        elements.push(
          <div key={`tags-${i}`} className="ui-tags">
            {node.items.map((tag, j) => (
              <span key={j} className="ui-tag">
                {tag}
              </span>
            ))}
          </div>
        );
      } else if (node.kind === "bar") {
        const pct = Math.max(0, Math.min(100, Math.round((node.value / node.max) * 100)));
        elements.push(
          <div key={`bar-${i}`} className="ui-bar">
            <div className="ui-bar-head">
              <span>{node.label}</span>
              <span>
                {node.value} / {node.max}
                {node.unit ? ` ${node.unit}` : ""} ({pct}%)
              </span>
            </div>
            <div className="budget-track">
              <div className="budget-fill" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      } else if (node.kind === "callout") {
        elements.push(
          <div key={`callout-${i}`} className={`callout callout-${node.tone}`}>
            {node.text}
          </div>
        );
      } else if (node.kind === "table") {
        elements.push(
          <div key={`table-${i}`} className="ui-table-wrap" tabIndex={0} role="region" aria-label="Data table">
            <table className="ui-table">
              <thead>
                <tr>
                  {node.columns.map((col, j) => (
                    <th key={j}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {node.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {node.columns.map((_, cIdx) => (
                      <td key={cIdx}>{row[cIdx] ?? ""}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      } else if (node.kind === "kv") {
        elements.push(
          <div key={`kv-${i}`} className="ui-kv-grid">
            {node.entries.map((entry, j) => {
              const sep = entry.indexOf(":");
              const k = sep > 0 ? entry.slice(0, sep).trim() : `Spec ${j + 1}`;
              const v = sep > 0 ? entry.slice(sep + 1).trim() : entry;
              return (
                <div key={j} className="ui-kv-item">
                  <span className="ui-kv-key">{k}</span>
                  <span className="ui-kv-val">{v}</span>
                </div>
              );
            })}
          </div>
        );
      } else if (node.kind === "timeline") {
        elements.push(
          <ol key={`tl-${i}`} className="ui-timeline">
            {node.steps.map((step, j) => (
              <li key={j} className="ui-timeline-step">
                {step}
              </li>
            ))}
          </ol>
        );
      } else if (node.kind === "list") {
        elements.push(
          <ul key={`list-${i}`} className="ui-list">
            {node.items.map((item, j) => (
              <li key={j}>{item}</li>
            ))}
          </ul>
        );
      } else if (node.kind === "checklist") {
        const chkIdx = i;
        elements.push(
          <div key={`chk-${i}`} className="ui-checklist">
            {node.items.map((item) => {
              const key = `${chkIdx}:${item}`;
              const checked = Boolean(checkedItems[key]);
              return (
                <label key={key} className="ui-check-item">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setCheckedItems((prev) => ({
                        ...prev,
                        [key]: e.target.checked,
                      }))
                    }
                  />
                  <span className={checked ? "ui-check-done" : ""}>{item}</span>
                </label>
              );
            })}
          </div>
        );
      }

      i += 1;
    }

    if (screen.nextPage) {
      elements.push(
        <div key="next-page-actions" className="ui-actions">
          <button
            type="button"
            className="dns-action-btn dns-next-btn"
            disabled={loading}
            onClick={() => void resolveDomain(screen.nextPage!.domain)}
          >
            <span className="btn-title">{screen.nextPage.label} →</span>
            <code className="btn-domain">{screen.nextPage.domain}</code>
          </button>
        </div>
      );
    }

    return elements;
  };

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
              disabled={loading}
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
            if (!loading) void resolveDomain(queryInput);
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
            aria-pressed={mode === "preset"}
            className={`mode-btn ${mode === "preset" ? "mode-active" : ""}`}
            onClick={() => setMode("preset")}
          >
            Presets
          </button>
          <button
            type="button"
            aria-pressed={mode === "gateway"}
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
        >
          <div className="pane-head">
            <span className="pane-label">RENDERED DNS SURFACE</span>
            {exchange && (
              <span className="session-badge" aria-live="polite">
                sid={exchange.screen.sessionId} ·{" "}
                {exchange.packets.length > 1
                  ? `${exchange.packets.length} pkts (${exchange.totalBytes} B)`
                  : `p${exchange.screen.page}/${exchange.screen.totalPages}`}{" "}
                · src={exchange.screen.source}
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

              {renderOrderedNodes(exchange.screen)}
            </article>
          )}
        </section>

        <section className="pane pane-wire" aria-label="RFC 1035 Wire Inspector">
          <div className="pane-head">
            <span className="pane-label">RFC 1035 WIRE INSPECTOR</span>
            <div className="wire-head-right">
              <button
                type="button"
                className={`pill ${autoAssemble ? "pill-active" : ""}`}
                onClick={() => setAutoAssemble((prev) => !prev)}
                title="Automatically fetch all paginated DNS packets and assemble them into one screen"
              >
                Auto-Pages: {autoAssemble ? "ON" : "OFF"}
              </button>
              {activePacket && (
                <span className="wire-meta">
                  POST /dns-query · {activePacket.rttMs} ms · id=0x{activePacket.decoded.id.toString(16).padStart(4, "0")}
                </span>
              )}
            </div>
          </div>

          {exchange && exchange.packets.length > 1 && (
            <div className="packet-chain" role="group" aria-label="Assembled DNS packets">
              {exchange.packets.map((pkt, idx) => (
                <button
                  key={pkt.qname}
                  type="button"
                  aria-pressed={idx === selectedPacketIdx}
                  className={`pill ${idx === selectedPacketIdx ? "pill-active" : ""}`}
                  onClick={() => setSelectedPacketIdx(idx)}
                >
                  P{pkt.page} · {pkt.packetBytes} B
                </button>
              ))}
            </div>
          )}

          <div className="budget-box">
            <div className="budget-row">
              <span>UDP 512B Payload Budget{activePacket ? ` (P${activePacket.page})` : ""}</span>
              <span className={activePacket && activePacket.packetBytes > 512 ? "text-warn" : "text-ok"}>
                {activePacket ? `${activePacket.packetBytes} / 512 B (${budgetPct}%)` : "—"}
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
              <code tabIndex={0} role="region" aria-label="dig command">{digCmd}</code>
              <button
                type="button"
                className="copy-btn"
                onClick={() => void copyCommand(digCmd, "dig")}
              >
                {copiedCmd === "dig" ? "Copied" : "Copy dig"}
              </button>
            </div>
            <div className="cli-row">
              <code tabIndex={0} role="region" aria-label="npm dns command">{cliCmd}</code>
              <button
                type="button"
                className="copy-btn"
                onClick={() => void copyCommand(cliCmd, "cli")}
              >
                {copiedCmd === "cli" ? "Copied" : "Copy npm"}
              </button>
            </div>
          </div>

          {exchange && activePacket && (
            <>
              {openuiLang && (
                <div className="wire-section">
                  <div className="wire-section-title">
                    OPENUI LANG SOURCE (@openuidev/lang-core · {exchange.screen.source ?? "preset"})
                  </div>
                  <pre className="hex-dump" tabIndex={0} role="region" aria-label="OpenUI Lang source">{openuiLang}</pre>
                </div>
              )}

              <div className="wire-section">
                <div className="wire-section-title">
                  TXT RECORDS ({activePacket.decoded.txtRecords.length}) · SRV ({activePacket.decoded.srvRecords.length})
                </div>
                <div className="txt-list">
                  {activePacket.decoded.txtRecords.map((rec, idx) => (
                    <div key={idx} className="txt-row">
                      <span className="txt-type">TXT</span>
                      <code className="txt-val">{rec.text}</code>
                    </div>
                  ))}
                  {activePacket.decoded.srvRecords.map((srv, idx) => (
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
                <pre className="hex-dump" tabIndex={0} role="region" aria-label="Raw RFC 1035 hex dump">{activePacket.hexDump}</pre>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
