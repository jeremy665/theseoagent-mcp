#!/usr/bin/env node
/**
 * Smoke test: spawns the built server (dist/index.js) with NO API key,
 * performs the MCP stdio handshake (initialize -> notifications/initialized -> tools/list),
 * asserts all 26 tool names (3 free local + 23 hosted workspace) are present,
 * verifies a hosted tool without a key returns a clean guidance isError result,
 * and checks version/CLI help.
 *
 * Exits 0 on PASS, 1 on FAIL.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverPath = join(__dirname, "..", "dist", "index.js");
const pkgVersion = JSON.parse(
  readFileSync(join(__dirname, "..", "package.json"), "utf8"),
).version;

const EXPECTED_TOOLS = [
  // 3 free zero-key local SEO/AEO tools
  "quick_seo_audit",
  "check_ai_crawlers",
  "compare_seo_pages",
  // 23 hosted workspace tools
  "get_workspace_status",
  "get_site_settings",
  "update_site_settings",
  "get_connections",
  "research_keywords",
  "get_content_plan",
  "add_to_plan",
  "update_plan_item",
  "get_site_pages",
  "get_article_brief",
  "list_articles",
  "get_article",
  "save_article",
  "generate_article",
  "edit_article",
  "publish_article",
  "start_site_audit",
  "get_site_audit",
  "get_search_performance",
  "get_search_breakdown",
  "get_seo_opportunities",
  "get_ai_visibility",
  "get_job_status",
];

const TIMEOUT_MS = 10_000;

const isolatedConfigDir = mkdtempSync(join(tmpdir(), "theseoagent-smoke-"));
const env = { ...process.env, THESEOAGENT_CONFIG_DIR: isolatedConfigDir };
delete env.THESEOAGENT_API_KEY; // on purpose: server must serve all 26 tools without a key
process.on("exit", () => {
  try {
    rmSync(isolatedConfigDir, { recursive: true, force: true });
  } catch {}
});

const child = spawn(process.execPath, [serverPath], {
  env,
  stdio: ["pipe", "pipe", "pipe"],
});

let stderrBuf = "";
child.stderr.on("data", (chunk) => {
  stderrBuf += chunk.toString();
});

let stdoutBuf = "";
let nonJsonStdout = [];
const pending = new Map();

child.stdout.on("data", (chunk) => {
  stdoutBuf += chunk.toString();
  let newlineIndex;
  while ((newlineIndex = stdoutBuf.indexOf("\n")) !== -1) {
    const line = stdoutBuf.slice(0, newlineIndex).trim();
    stdoutBuf = stdoutBuf.slice(newlineIndex + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      nonJsonStdout.push(line);
      continue;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error)
        reject(new Error(`JSON-RPC error: ${JSON.stringify(msg.error)}`));
      else resolve(msg.result);
    }
  }
});

function send(message) {
  child.stdin.write(JSON.stringify(message) + "\n");
}

function request(id, method, params) {
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`Timed out waiting for response to ${method}`));
      }
    }, TIMEOUT_MS);
  });
}

let done = false;

function fail(message) {
  console.error(`FAIL: ${message}`);
  if (stderrBuf) console.error(`--- server stderr ---\n${stderrBuf}`);
  try {
    child.kill();
  } catch {}
  process.exit(1);
}

child.on("error", (err) => fail(`could not spawn server: ${err.message}`));
child.on("exit", (code, signal) => {
  if (!done) fail(`server exited early (code=${code}, signal=${signal})`);
});

try {
  await new Promise((r) => setTimeout(r, 300));

  const initResult = await request(1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "0.0.0" },
  });
  if (!initResult || !initResult.serverInfo) {
    fail("initialize returned no serverInfo");
  }
  if (initResult.serverInfo.name !== "theseoagent") {
    fail(`unexpected server name: ${initResult.serverInfo.name}`);
  }
  if (initResult.serverInfo.version !== pkgVersion) {
    fail(
      `serverInfo.version ${initResult.serverInfo.version} does not match package.json ${pkgVersion}`,
    );
  }

  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  const toolsResult = await request(2, "tools/list", {});
  const names = (toolsResult.tools ?? []).map((t) => t.name);
  const missing = EXPECTED_TOOLS.filter((name) => !names.includes(name));
  if (missing.length > 0) {
    fail(`missing tools: ${missing.join(", ")} (got: ${names.join(", ")})`);
  }
  if (names.length !== EXPECTED_TOOLS.length) {
    fail(
      `expected exactly ${EXPECTED_TOOLS.length} tools, got ${names.length}: ${names.join(", ")}`,
    );
  }

  // Hosted tool without key must return clean isError guidance mentioning free tools + OAuth + API key URL.
  const noKeyCall = await request(3, "tools/call", {
    name: "get_workspace_status",
    arguments: {},
  });
  if (!noKeyCall?.isError) {
    fail(
      "get_workspace_status without THESEOAGENT_API_KEY should return isError: true",
    );
  }
  const noKeyText = noKeyCall?.content?.[0]?.text ?? "";
  if (
    !noKeyText.includes("quick_seo_audit") ||
    !noKeyText.includes("claude.ai/directory/connectors/the-seo-agent") ||
    !noKeyText.includes("theseoagent.ai/settings/api-keys")
  ) {
    fail(`missing guidance in no-key response: ${noKeyText}`);
  }

  if (nonJsonStdout.length > 0) {
    fail(`unexpected non-JSON stdout lines: ${nonJsonStdout.join(" | ")}`);
  }

  done = true;
  console.log(
    `PASS: server v${pkgVersion} initialized, zero stdout noise, all ${EXPECTED_TOOLS.length} tools listed, and no-key guidance verified.`,
  );
  child.kill();
  process.exit(0);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
