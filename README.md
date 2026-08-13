<!-- markdownlint-disable MD013 MD033 -->

# cc-context

**See what Claude Code is carrying before the context window carries you.**

[![CI](https://github.com/vectrasys/cc-context/actions/workflows/ci.yml/badge.svg)](https://github.com/vectrasys/cc-context/actions/workflows/ci.yml)
![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-6ee7c1?style=flat-square)
![Zero runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-71a7ff?style=flat-square)
![MIT](https://img.shields.io/badge/license-MIT-bd9cff?style=flat-square)

`cc-context` launches a local Anthropic-compatible proxy, points your installed Claude Code process at it, and opens a live request inspector. Every message, tool call, context segment, cache token, response, and provider error becomes visible while the session is still running.

```bash
npx --yes github:vectrasys/cc-context
```

No global install. No config file. Your existing Claude Code authentication and provider stay in place.

![Live Claude Code conversation inspector](assets/dashboard.png)

## What you get

- **Live traffic inspection** — watch requests arrive without refreshing the page.
- **Typed conversations** — separate system prompts, user and assistant turns, thinking, tool calls, tool results, and reconstructed SSE responses.
- **Honest context accounting** — provider-reported totals with source categories normalized to the same number, plus per-block timeline estimates.
- **AI review on demand** — run Codex or Claude against five qualitative context metrics, cancel slow runs, and retry failed metrics independently.
- **Visible failures** — HTTP and provider errors are terminal error states with the original type and message.
- **Portable reports** — export the session as JSON, CSV, Markdown, or a self-contained HTML report.

## See inside the context window

The Context view answers the question that token totals alone cannot: *what is occupying the window?* It separates system instructions, tool schemas, dialogue, thinking, tool calls, and tool results, then lays every captured input block out in order.

![Provider-normalized context composition and timeline](assets/context-composition.png)

## Review context quality with AI

Choose the installed Codex or Claude CLI and run five focused checks: signal/noise, stale context pollution, delegation, response quality, and instruction quality. Two checks run in parallel with a two-minute timeout per metric. Results are cached per request and harness.

![AI context analysis with deterministic signals and five metrics](assets/ai-analysis.png)

Runs have explicit `running`, `complete`, `partial`, `cancelled`, and `error` states. The dashboard shows elapsed time and active checks, offers cancellation while a run is active, and adds a targeted retry button to every failed metric.

## Errors are part of the trace

Provider failures do not disappear into raw payloads or masquerade as completed requests. The sidebar, detail header, conversation, filters, and exported reports all preserve the HTTP status and provider diagnostic.

![Provider rate-limit error shown in the conversation inspector](assets/provider-error.png)

## Built for the side of your screen

The inspector remains usable on narrow windows and mobile-sized viewports. Request filtering, detail tabs, context composition, and all four export formats stay available.

<p align="center">
  <img src="assets/mobile-dashboard.png" width="390" alt="cc-context responsive mobile dashboard">
</p>

## Quick start

Requirements: Node.js 20 or newer and an authenticated `claude` executable available in `PATH`.

```bash
# Proxy + dashboard + system Claude Code
npx --yes github:vectrasys/cc-context

# Pick the dashboard port
npx --yes github:vectrasys/cc-context --admin-port 7331

# Forward to an Anthropic-compatible gateway
npx --yes github:vectrasys/cc-context \
  --upstream https://gateway.example.com/anthropic

# Pass arguments to Claude Code after --
npx --yes github:vectrasys/cc-context -- --model claude-sonnet-4-5

# Run only the proxy and dashboard
npx --yes github:vectrasys/cc-context --no-launch

# Persist reports when Claude exits
npx --yes github:vectrasys/cc-context --save .cc-context/reports

# Pick the model used by the Claude analysis harness
npx --yes github:vectrasys/cc-context \
  --analysis-model claude-fable-5
```

Run `npx --yes github:vectrasys/cc-context --help` for every option.

If the package is published to npm later, the shorter `npx cc-context` command will become available. Today, the GitHub command above is the supported zero-install path.

## What the command does

1. Starts the proxy on `127.0.0.1:4317`.
2. Starts the dashboard on `http://127.0.0.1:4318`.
3. Sets `ANTHROPIC_BASE_URL` and cc-context session metadata for the child process.
4. Launches the `claude` executable already installed on your system.

The real provider remains unchanged. If your shell already has `ANTHROPIC_BASE_URL`, cc-context forwards to that URL; otherwise it uses `https://api.anthropic.com`.

```text
Claude Code
    │ ANTHROPIC_BASE_URL=http://127.0.0.1:4317
    ▼
cc-context proxy ───────► Anthropic or your configured gateway
    │
    ├── bounded in-memory capture
    ├── local deterministic analysis
    ├── live SSE updates
    └── dashboard + exports on 127.0.0.1:4318
```

The proxy preserves request and streaming response bytes while collecting a bounded copy for analysis. It reconstructs streamed messages into typed content blocks without delaying the client. Captures are capped at 8 MB per side by default; forwarding continues when the analysis copy is truncated.

## Reports

| Format | Best for | Includes |
| --- | --- | --- |
| JSON | automation and deeper analysis | complete session data and every AI harness |
| CSV | spreadsheets and notebooks | request metrics, statuses, AI risks, and errors |
| Markdown | issues and pull requests | compact session summary and AI findings |
| HTML | sharing and offline review | full conversation, thinking, tool activity, errors, signals, and AI findings |

Captured request bodies can contain source code, prompts, file paths, and tool results. The proxy and dashboard bind to `127.0.0.1`, data stays in memory by default, and request headers are deliberately not recorded. Review exported files before sharing them.

## Environment passed to Claude Code

| Variable | Value |
| --- | --- |
| `ANTHROPIC_BASE_URL` | Local cc-context proxy origin |
| `CC_CONTEXT_ACTIVE` | `1` |
| `CC_CONTEXT_UPSTREAM` | Real provider URL |
| `CC_CONTEXT_ADMIN_URL` | Dashboard origin |
| `CC_CONTEXT_SESSION_ID` | Unique run identifier |

The child inherits the rest of your environment, so existing Claude Code authentication continues to work. cc-context never stores authentication headers.

## Programmatic API

The package also exports the building blocks:

```js
import { TrafficStore, startProxy, startAdmin } from "cc-context";

const store = new TrafficStore();
const proxy = await startProxy({
  port: 4317,
  upstream: "https://api.anthropic.com",
  store,
});
const admin = await startAdmin({
  port: 4318,
  store,
  meta: { upstream: "https://api.anthropic.com" },
});
```

## Development

```bash
git clone git@github.com:vectrasys/cc-context.git
cd cc-context
npm test
npm run check
npm run demo
npm pack --dry-run
```

The runtime has zero third-party dependencies.

## Scope and limitations

- Timeline token counts are per-block estimates. When provider usage is available, composition categories are proportionally normalized so they sum exactly to the provider-reported input total.
- Known 1M-context model IDs are detected automatically; unknown models conservatively use 200,000 tokens. The fallback can be changed with `--context-window`.
- AI analysis requires the selected `codex` or `claude` executable to be installed and authenticated, and may consume model tokens.
- Only traffic sent through `ANTHROPIC_BASE_URL` is visible. Unrelated Claude Code telemetry is intentionally outside scope.
- Bedrock and Vertex provider modes use different base URL variables and are not yet wrapped automatically.

## License

MIT
