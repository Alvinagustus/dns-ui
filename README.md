# DNS-UI

**Generative UI over real RFC 1035 DNS packets (`UDP/2053` + RFC 8484 DNS-over-HTTPS `/dns-query`) — zero chat bubbles.**

Built for **Burn The Chat** (Track 03: Wildcard — *Playing with Fire*).

---

## Why DNS?

Instead of rendering AI-generated interfaces inside another chat stream, **DNS-UI** treats DNS subdomains as application routes and DNS resource records as the UI wire format:

1. **Query as Route:** `ask.tokyo-trip.openui.local`, `act-hotels.s101.openui.local`, `p2.s101.openui.local`, `index.openui.local`.
2. **OpenUI Lang in the Loop:** Server resolves either deterministic offline presets (default, zero API key needed) or live **OpenUI Gateway** completions (`THESYS_API_KEY`), validated into an AST by `@openuidev/lang-core@1.3.0`.
3. **RFC 1035 DNS Compiler:** Translates **12 OpenUI Lang components** (`Card`, `Stat`, `List`, `Callout`, `Button`, `Table`, `Bar`, `KV`, `Tags`, `Timeline`, `Input`, `Checklist`) into compact pipe-delimited `TXT` records (`<= 180` bytes/record) and `SRV` action targets, strictly measured to fit within the **512-byte UDP DNS payload cap** with automatic multi-page `p<n>.<sid>.openui.local` pagination, DNS-encoded form inputs (`in-<field>-<value>.act-<id>.<sid>.openui.local`), and multi-packet assembly in the browser.
4. **Two Live Surfaces (No Mockups):**
   - **Real UDP DNS Server (`node:dgram` on `:2053`):** Queryable from any terminal via `dig` or the included `npm run dns` RFC 1035 UDP client.
   - **Web DoH Console (`:3000`):** Sends real binary `application/dns-message` `POST /dns-query` requests, inspects the raw hex packet + decoded `TXT`/`SRV` records alongside the rendered UI, and triggers follow-up subdomain actions on click.

---

## Architecture

```text
  Terminal (dig / npm run dns)                 Browser (Web DoH Console)
         |                                                |
         | RFC 1035 UDP :2053                             | RFC 8484 POST /dns-query
         v                                                v (application/dns-message)
  +-------------------------------------------------------------------------+
  |                         DNS Router & Session Store                      |
  |  ask.<topic>  |  act-<id>.<sid>  |  p<n>.<sid>  |  index.openui.local   |
  +-------------------------------------------------------------------------+
         |
         v
  +-------------------------------------------------------------------------+
  |  OpenUI Lang Source: Offline Presets (default) OR OpenUI Gateway (BYOK) |
  |  Validated via @openuidev/lang-core@1.3.0 (12 components: Card..Checklist) |
  +-------------------------------------------------------------------------+
         |
         v
  +-------------------------------------------------------------------------+
  |  RFC 1035 DNS Compiler (dns-packet@5.6.1)                               |
  |  TXT records <= 180 B | SRV action additionals | Packet <= 512 B/page   |
  +-------------------------------------------------------------------------+
```

---

## 30-Second Quickstart (Clean Checkout)

**Requirements:** Node.js `>= 20` and npm.

```bash
npm install --legacy-peer-deps
npm run demo
```

`npm run demo` builds the Vite React console and starts both servers:
- **Web DoH Console:** `http://127.0.0.1:3000`
- **UDP DNS Server:** `127.0.0.1:2053`

> Note: `--legacy-peer-deps` avoids a peer range mismatch between `openai` (`zod@^3.23.8`) and `@openuidev/lang-core@1.3.0` (`zod@4.6.7`).

---

## Terminal UDP Query Examples

### macOS / Linux (`dig`)

```bash
dig @127.0.0.1 -p 2053 ask.tokyo-trip.openui.local TXT +short
dig @127.0.0.1 -p 2053 act-hotels.s101.openui.local TXT +short
dig @127.0.0.1 -p 2053 p2.s101.openui.local TXT +short
```

### Windows / Cross-Platform (`npm run dns`)

```bash
npm run dns -- ask.tokyo-trip.openui.local
npm run dns -- act-hotels.s101.openui.local
npm run dns -- p2.s101.openui.local
npm run dns -- ask.incident-ops.openui.local
```

---

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run smoke:dns
```

---

## Optional: Live OpenUI Gateway Mode

Offline presets work out of the box with no credentials. To enable live **OpenUI Gateway** generation in the console's Gateway mode:

1. Copy `.env.example` to `.env.local`:
   ```env
   DNS_PORT=2053
   PORT=3000
   THESYS_API_KEY=your_key_here
   OPENUI_MODEL=google/gemini-3.6-flash-free
   ```
2. Restart `npm run demo`. Your key stays strictly server-side (`src/openui/gateway.ts`) and is never exposed to browser code.

---

## RFC 1035 Wire Grammar

Each `TXT` record encodes a compact pipe-delimited UI primitive (`<= 180` bytes):

| Prefix | Meaning | Example |
| :--- | :--- | :--- |
| `v=1\|` | Packet header (`sid`, `p=n/total`, `src`) | `v=1\|sid=s101\|p=1/1\|src=preset` |
| `1\|card\|` | Card title & subtitle | `1\|card\|Tokyo 4D/3N\|Shibuya & Tsukiji` |
| `2\|stat\|` | Stat label, value, optional delta | `2\|stat\|Budget\|$1,420\|-8%` |
| `3\|list\|` | Semicolon-separated list items | `3\|list\|Shibuya Sky;Tsukiji 07:00;Senso-ji` |
| `4\|callout\|` | Callout tone & message | `4\|callout\|info\|ICOCA/Suica works on all metro lines` |
| `5\|btn\|` | Action button label & target domain | `5\|btn\|Hotels\|act-hotels.s101.openui.local` |
| `6\|tbl\|` | Table columns & rows | `6\|tbl\|Ticker,Last\|NVDA,$142.80;QQQ,$518.10` |
| `7\|bar\|` | Progress/allocation bar | `7\|bar\|Budget Used\|980\|1420\|USD` |
| `8\|kv\|` | Key-value spec grid | `8\|kv\|Transit: Suica;Airport: NRT Express` |
| `a\|tags\|` | Badge/tag list | `a\|tags\|Peak Sakura;JR Pass;Walkable` |
| `b\|tl\|` | Chronological timeline steps | `b\|tl\|Day 1 - Shibuya;Day 2 - Tsukiji` |
| `c\|in\|` | Interactive form input (encoded to `in-<field>-<val>`) | `c\|in\|name\|Guest Name\|Alvin\|Your name` |
| `d\|chk\|` | Interactive checklist items | `d\|chk\|Valid passport;Suica card` |
| `9\|next\|` | Pagination pointer (when > 1 page) | `9\|next\|Page 2\|p2.s101.openui.local` |

Action targets are also emitted as `SRV` records in the DNS `additional` section (`priority=10`, `weight=10`, `port=2053`, `name=<action-subdomain>`, `target=openui.local`).

---

## Known Limitations

- **Windows `nslookup.exe`:** The built-in Windows `nslookup` ignores `-port=2053` and queries port 53. Use `npm run dns -- <qname>` on Windows or `dig @127.0.0.1 -p 2053 <qname> TXT +short` on macOS/Linux.
- **512-Byte UDP Cap & Uncompressed `TXT` Qnames:** Because `dns-packet` does not compress repeated `TXT` owner names, multi-record screens automatically split across `p1.<sid>.openui.local`, `p2.<sid>.openui.local`, etc.
- **Live Gateway Quotas:** Using `OPENUI_MODEL=google/gemini-3.6-flash-free` against `https://api.thesys.dev/v1` works with a free `THESYS_API_KEY` (or BYOK); offline presets remain available at all times with zero key.

---

## License

[MIT](LICENSE)
