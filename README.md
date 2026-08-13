# cc-context

See what Claude Code is carrying before the context window carries you.

`cc-context` launches a local Anthropic-compatible proxy, points the system `claude` process at it, and opens a live dashboard for context composition, token usage, prompt caching, tool traffic, latency, and errors.

![cc-context live dashboard](assets/dashboard.png)

```bash
npx cc-context
```

That one command:

1. starts the proxy on `127.0.0.1:4317`;
2. starts the dashboard on `http://127.0.0.1:4318`;
3. sets `ANTHROPIC_BASE_URL` and cc-context session metadata for the child process;
4. launches the `claude` executable already installed on your system.

The real provider remains unchanged. If your shell already has `ANTHROPIC_BASE_URL`, cc-context forwards to that URL; otherwise it uses `https://api.anthropic.com`.

## Why

Claude Code requests are more than chat messages. System instructions, tool schemas, tool results, prompt-cache traffic, and previous turns all compete for the same context window. cc-context makes that invisible payload inspectable while the session is running.

The dashboard highlights:

- estimated context composition by source;
- authoritative input/output/cache usage returned by the provider;
- static prompt and tool-schema overhead;
- tool-call and tool-result pressure;
- request latency, errors, stop reasons, and response IDs;
- explainable green/yellow/red health signals;
- live request detail without page refreshes.

## Usage

```bash
# Default: proxy + dashboard + system Claude Code
npx cc-context

# Pick the dashboard port
npx cc-context --admin-port 7331

# Forward to an Anthropic-compatible gateway
npx cc-context --upstream https://gateway.example.com/anthropic

# Pass arguments to Claude Code after --
npx cc-context -- --model claude-sonnet-4-5

# Run only the proxy and dashboard
npx cc-context --no-launch

# Persist reports when Claude exits
npx cc-context --save .cc-context/reports
```

Run `npx cc-context --help` for every option.

## Reports

The dashboard exports four formats:

- JSON — complete machine-readable session data;
- CSV — one row per request for spreadsheets and notebooks;
- Markdown — a compact review artifact for issues and pull requests;
- HTML — a self-contained offline report with request details and health signals.

Captured request bodies can contain source code, prompts, file paths, and tool results. The proxy and dashboard bind to `127.0.0.1`, data stays in memory by default, and request headers are deliberately not recorded. Review exported files before sharing them.

## Environment passed to Claude Code

| Variable | Value |
|---|---|
| `ANTHROPIC_BASE_URL` | Local cc-context proxy origin |
| `CC_CONTEXT_ACTIVE` | `1` |
| `CC_CONTEXT_UPSTREAM` | Real provider URL |
| `CC_CONTEXT_ADMIN_URL` | Dashboard origin |
| `CC_CONTEXT_SESSION_ID` | Unique run identifier |

The child inherits the rest of your environment, so existing Claude Code authentication continues to work. cc-context never stores authentication headers.

## How it works

```text
Claude Code
    │ ANTHROPIC_BASE_URL=http://127.0.0.1:4317
    ▼
cc-context proxy ───────► Anthropic or your configured gateway
    │
    ├── local analysis
    ├── live SSE updates
    └── dashboard + exports on 127.0.0.1:4318
```

The proxy preserves request and streaming response bytes while collecting a bounded in-memory copy for analysis. Captures are capped at 8 MB per side by default; forwarding continues even when analysis capture is truncated.

## Programmatic API

The package also exports the building blocks:

```js
import { TrafficStore, startProxy, startAdmin } from "cc-context";

const store = new TrafficStore();
const proxy = await startProxy({ port: 4317, upstream: "https://api.anthropic.com", store });
const admin = await startAdmin({ port: 4318, store, meta: { upstream: "https://api.anthropic.com" } });
```

## Development

```bash
npm test
npm run check
npm pack --dry-run
```

Node.js 20 or newer is required. The runtime has zero third-party dependencies.

## Scope and limitations

- Token counts shown before a response are estimates; provider-reported usage replaces them when available.
- The default context-window estimate is 200,000 tokens and can be changed with `--context-window`.
- Only traffic sent through `ANTHROPIC_BASE_URL` is visible. Unrelated Claude Code telemetry is intentionally outside scope.
- Bedrock and Vertex provider modes use different base URL variables and are not yet wrapped automatically.

## License

MIT
