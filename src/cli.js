import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseOptions, HELP, VERSION } from "./options.js";
import { TrafficStore } from "./store.js";
import { startProxy } from "./proxy.js";
import { startAdmin } from "./admin.js";
import { reportHtml, reportJson, reportMarkdown } from "./report.js";

const cyan = (text) => `\u001b[36m${text}\u001b[0m`;
const dim = (text) => `\u001b[2m${text}\u001b[0m`;
const green = (text) => `\u001b[32m${text}\u001b[0m`;

function openUrl(url) {
  const platform = process.platform;
  const command = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

async function saveReports(directory, report) {
  const target = path.resolve(directory);
  await mkdir(target, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const base = path.join(target, `cc-context-${stamp}`);
  await Promise.all([
    writeFile(`${base}.json`, reportJson(report)),
    writeFile(`${base}.md`, reportMarkdown(report)),
    writeFile(`${base}.html`, reportHtml(report)),
  ]);
  return base;
}

function launchClaude(options, proxyOrigin, adminOrigin, sessionId) {
  const env = {
    ...process.env,
    ANTHROPIC_BASE_URL: proxyOrigin,
    CC_CONTEXT_ACTIVE: "1",
    CC_CONTEXT_UPSTREAM: options.upstream,
    CC_CONTEXT_ADMIN_URL: adminOrigin,
    CC_CONTEXT_SESSION_ID: sessionId,
  };
  return spawn(options.claudeBin, options.claudeArgs, {
    cwd: process.cwd(),
    env,
    stdio: "inherit",
  });
}

export async function run(args = process.argv.slice(2)) {
  const options = parseOptions(args);
  if (options.help) {
    console.log(HELP.trim());
    return;
  }
  if (options.version) {
    console.log(VERSION);
    return;
  }

  const store = new TrafficStore({ maxRequests: options.maxRequests });
  const proxy = await startProxy({
    port: options.proxyPort,
    host: options.host,
    upstream: options.upstream,
    store,
    captureLimit: options.captureLimit,
    contextWindow: options.contextWindow,
  });
  let admin;
  try {
    admin = await startAdmin({
      port: options.adminPort,
      host: options.host,
      store,
      meta: { upstream: options.upstream, proxyOrigin: proxy.origin, analysisModel: options.analysisModel },
      aiOptions: { upstream: options.upstream, claudeBin: options.claudeBin, claudeModel: options.analysisModel },
    });
  } catch (error) {
    await proxy.close();
    throw error;
  }

  console.log(`\n  ${cyan("cc/context")} ${dim(`v${VERSION}`)}`);
  console.log(`  ${green("●")} proxy     ${proxy.origin} ${dim(`→ ${options.upstream}`)}`);
  console.log(`  ${green("●")} dashboard ${cyan(admin.origin)}`);
  console.log(`  ${dim("Captured prompts stay in memory unless --save is provided.")}\n`);
  if (options.open) openUrl(admin.origin);

  let child;
  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (child && child.exitCode == null && !child.killed) child.kill("SIGTERM");
    if (options.saveDirectory) {
      const base = await saveReports(options.saveDirectory, store.report({ upstream: options.upstream }));
      console.log(`\n  reports   ${base}.{json,md,html}`);
    }
    await Promise.allSettled([admin.close(), proxy.close()]);
    process.exitCode = exitCode;
  };
  process.once("SIGINT", () => void shutdown(130));
  process.once("SIGTERM", () => void shutdown(143));

  if (!options.launch) {
    console.log(dim("  server-only mode · press Ctrl+C to stop\n"));
    return new Promise(() => {});
  }

  console.log(`  launching ${cyan(options.claudeBin)} ${dim(options.claudeArgs.join(" "))}\n`);
  child = launchClaude(options, proxy.origin, admin.origin, store.sessionId);
  child.once("error", async (error) => {
    console.error(`Unable to launch ${options.claudeBin}: ${error.message}`);
    await shutdown(error.code === "ENOENT" ? 127 : 1);
  });
  child.once("exit", async (code, signal) => {
    if (signal) console.log(dim(`\n  Claude Code exited via ${signal}`));
    await shutdown(code ?? 1);
  });
}
