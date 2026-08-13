const VERSION = "0.3.0";

const HELP = `
cc-context ${VERSION}

Launch Claude Code through a local context-analysis proxy.

Usage:
  cc-context [options] [-- claude arguments]

Options:
  -p, --proxy-port <port>   Anthropic-compatible proxy port (default: 4317)
  -a, --admin-port <port>   Dashboard port (default: 4318)
  -u, --upstream <url>      Real provider base URL (default: inherited
                            ANTHROPIC_BASE_URL or https://api.anthropic.com)
      --claude-bin <path>   Claude Code executable (default: claude)
      --analysis-model <id> Claude model used when AI harness is Claude
                            (default: claude-fable-5)
      --context-window <n>  Context window used for utilization estimates
                            (default: 200000)
      --max-requests <n>    Requests retained in memory (default: 250)
      --capture-limit <n>   Bytes captured per request/response (default: 8MB)
      --save <directory>    Save JSON, Markdown and HTML reports on exit
      --no-open             Do not open the dashboard automatically
      --no-launch           Start servers without launching Claude Code
  -h, --help                Show help
  -v, --version             Show version

Examples:
  npx cc-context
  npx cc-context --admin-port 7331
  npx cc-context --upstream https://gateway.example.com/anthropic
  npx cc-context -- --model claude-sonnet-4-5
`;

function readValue(args, index, flag) {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

function positiveInteger(value, flag, { allowZero = false } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < (allowZero ? 0 : 1)) {
    throw new Error(`${flag} must be ${allowZero ? "a non-negative" : "a positive"} integer`);
  }
  return number;
}

export function parseOptions(args = process.argv.slice(2), env = process.env) {
  const inheritedUpstream = env.CC_CONTEXT_UPSTREAM || env.ANTHROPIC_BASE_URL;
  const options = {
    proxyPort: 4317,
    adminPort: 4318,
    host: "127.0.0.1",
    upstream: inheritedUpstream || "https://api.anthropic.com",
    claudeBin: env.CC_CONTEXT_CLAUDE_BIN || "claude",
    analysisModel: env.CC_CONTEXT_ANALYSIS_MODEL || "claude-fable-5",
    contextWindow: 200_000,
    maxRequests: 250,
    captureLimit: 8 * 1024 * 1024,
    open: true,
    launch: true,
    saveDirectory: undefined,
    claudeArgs: [],
    help: false,
    version: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") {
      options.claudeArgs = args.slice(index + 1);
      break;
    }
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "-v" || arg === "--version") options.version = true;
    else if (arg === "--no-open") options.open = false;
    else if (arg === "--no-launch") options.launch = false;
    else if (arg === "-p" || arg === "--proxy-port") {
      options.proxyPort = positiveInteger(readValue(args, index, arg), arg, { allowZero: true });
      index += 1;
    } else if (arg === "-a" || arg === "--admin-port") {
      options.adminPort = positiveInteger(readValue(args, index, arg), arg, { allowZero: true });
      index += 1;
    } else if (arg === "-u" || arg === "--upstream") {
      options.upstream = readValue(args, index, arg);
      index += 1;
    } else if (arg === "--claude-bin") {
      options.claudeBin = readValue(args, index, arg);
      index += 1;
    } else if (arg === "--analysis-model") {
      options.analysisModel = readValue(args, index, arg);
      index += 1;
    } else if (arg === "--context-window") {
      options.contextWindow = positiveInteger(readValue(args, index, arg), arg);
      index += 1;
    } else if (arg === "--max-requests") {
      options.maxRequests = positiveInteger(readValue(args, index, arg), arg);
      index += 1;
    } else if (arg === "--capture-limit") {
      options.captureLimit = positiveInteger(readValue(args, index, arg), arg);
      index += 1;
    } else if (arg === "--save") {
      options.saveDirectory = readValue(args, index, arg);
      index += 1;
    } else {
      throw new Error(`unknown option: ${arg}\nRun cc-context --help for usage.`);
    }
  }

  let upstream;
  try {
    upstream = new URL(options.upstream);
  } catch {
    throw new Error(`invalid upstream URL: ${options.upstream}`);
  }
  if (!/^https?:$/.test(upstream.protocol)) throw new Error("upstream must use http or https");
  options.upstream = upstream.toString().replace(/\/$/, "");
  return options;
}

export { HELP, VERSION };
