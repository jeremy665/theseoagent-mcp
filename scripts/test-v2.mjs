#!/usr/bin/env node
/**
 * Comprehensive v2.0.0 test suite for theseoagent-mcp:
 * 1. SSRF / private-IP blocking (loopback, RFC1918, metadata, IPv6, hex/decimal IPv4, schemes)
 * 2. RFC 9309 robots.txt parser & AI crawler evaluator unit tests
 * 3. Hosted MCP JSON-RPC bridge (JSON + SSE + 401 handling via local mock server)
 * 4. Live local tools: quick_seo_audit, check_ai_crawlers, compare_seo_pages
 * 5. 1-command CLI mode: audit, ai-check, compare, --json, --version, --help, SSRF error exit
 * 6. Full MCP stdio protocol E2E: initialize, tools/list (26 tools + annotations),
 *    tools/call free tools (no key), SSRF block via MCP, hosted tool no-key guidance
 * 7. Zero em-dash check across user-facing copy & source files
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

import {
  callHostedMcpTool,
  getApiKeySource,
  parseSseJsonRpc,
} from "../dist/hosted-bridge.js";
import { CLI_API_KEYS_URL, CLI_CONNECT_MCP_URL } from "../dist/cli.js";
import {
  isApprovedConnectUrl,
  resolveConnectApiOrigin,
  runConnectCommand,
} from "../dist/connect.js";
import {
  clearCredentials,
  loadSavedCredentials,
  maskApiKey,
  saveCredentials,
} from "../dist/credentials.js";
import {
  AI_CRAWLERS,
  buildContextualNextAction,
  checkAiCrawlers,
  compareSeoPages,
  evaluateRobotsForCrawler,
  extractConnectableDomain,
  parseRobotsTxt,
  quickSeoAudit,
} from "../dist/local-seo.js";
import {
  isPrivateIp,
  safeFetch,
  validatePublicUrl,
} from "../dist/safe-fetch.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const binPath = join(rootDir, "dist", "index.js");

let passed = 0;
async function test(name, fn) {
  const start = Date.now();
  try {
    await fn();
    passed += 1;
    console.log(`PASS [${Date.now() - start}ms] ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    console.error(err);
    process.exit(1);
  }
}

const ISOLATED_EMPTY_CONFIG_DIR = mkdtempSync(
  join(tmpdir(), "theseoagent-test-empty-"),
);
process.on("exit", () => {
  try {
    rmSync(ISOLATED_EMPTY_CONFIG_DIR, { recursive: true, force: true });
  } catch {}
});

function runCliProc(args, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      THESEOAGENT_CONFIG_DIR: ISOLATED_EMPTY_CONFIG_DIR,
      ...envOverrides,
    };
    delete env.THESEOAGENT_API_KEY;
    const child = spawn(process.execPath, [binPath, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString()));
    child.stderr.on("data", (c) => (stderr += c.toString()));
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

// 1. SSRF Private IP & Scheme Guard
await test("SSRF guard blocks all private/loopback/metadata IPs, localhost, and unsafe schemes", async () => {
  const blockedUrls = [
    "http://127.0.0.1",
    "http://127.0.0.1:8080/secret",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1",
    "http://172.16.0.1",
    "http://172.31.255.255",
    "http://192.168.1.1",
    "http://localhost",
    "http://localhost:3000",
    "http://sub.localhost",
    "http://metadata.google.internal",
    "http://[::1]",
    "http://[fc00::1]",
    "http://[fe80::1]",
    "http://[::ffff:127.0.0.1]",
    "http://0x7f000001",
    "http://2130706433",
    "http://0.0.0.0",
    "http://100.64.0.1",
    "file:///etc/passwd",
    "ftp://example.com",
  ];

  for (const url of blockedUrls) {
    const v = await validatePublicUrl(url);
    assert.equal(v.ok, false, `Expected validatePublicUrl to block ${url}`);
    const f = await safeFetch(url, { timeoutMs: 3000 });
    assert.equal(f.ok, false, `Expected safeFetch to block ${url}`);
    assert.ok(
      ["private_ip", "blocked_scheme", "invalid_url"].includes(f.reason),
      `Unexpected failure reason for ${url}: ${f.reason}`,
    );
  }

  // Sanity check public IPs are NOT flagged as private
  assert.equal(isPrivateIp("1.1.1.1"), false);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("93.184.216.34"), false);
  assert.equal(isPrivateIp("127.0.0.1"), true);
  assert.equal(isPrivateIp("169.254.169.254"), true);
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("fc00::1"), true);
});

// 2. RFC 9309 robots.txt parser
await test("RFC 9309 robots.txt evaluation handles exact override, wildcard, longest match, and empty Disallow", async () => {
  const sample = `
# Global rules
User-agent: *
Disallow: /private
Allow: /

User-agent: GPTBot
User-agent: ClaudeBot
Disallow: /

User-agent: OAI-SearchBot
Disallow: /
Allow: /public

User-agent: PerplexityBot
Disallow:

Sitemap: https://example.com/sitemap_index.xml
`;
  const parsed = parseRobotsTxt(sample);
  assert.deepEqual(parsed.sitemaps, ["https://example.com/sitemap_index.xml"]);

  assert.equal(
    evaluateRobotsForCrawler(parsed, "GPTBot", "/").status,
    "blocked",
  );
  assert.equal(
    evaluateRobotsForCrawler(parsed, "ClaudeBot", "/").status,
    "blocked",
  );
  assert.equal(
    evaluateRobotsForCrawler(parsed, "OAI-SearchBot", "/").status,
    "blocked",
  );
  assert.equal(
    evaluateRobotsForCrawler(parsed, "OAI-SearchBot", "/public/doc").status,
    "allowed",
  );
  assert.equal(
    evaluateRobotsForCrawler(parsed, "PerplexityBot", "/").status,
    "allowed",
  );
  assert.equal(
    evaluateRobotsForCrawler(parsed, "Claude-SearchBot", "/").status,
    "allowed",
  );
  assert.equal(
    evaluateRobotsForCrawler(parsed, "Claude-SearchBot", "/private/x").status,
    "blocked",
  );
});

// 2b. RFC 9309 robots.txt unverified vs 404/410 default-allow behavior
await test("checkAiCrawlers marks 503/403/429/HTML/timeout robots.txt as unverified (never 9/9 allowed) while 404/410 default-allow", async () => {
  const okPage = {
    ok: true,
    requestedUrl: "https://mock.example.com/",
    finalUrl: "https://mock.example.com/",
    status: 200,
    redirectChain: [],
    ttfbMs: 40,
    totalMs: 60,
    headers: { "content-type": "text/html; charset=utf-8" },
    bodyText: "<!doctype html><html><head><title>Mock</title></head><body><h1>Hi</h1></body></html>",
    bytesRead: 84,
    truncated: false,
  };
  const notFound = (url) => ({
    ok: true,
    requestedUrl: url,
    finalUrl: url,
    status: 404,
    redirectChain: [],
    ttfbMs: 10,
    totalMs: 15,
    headers: { "content-type": "text/html" },
    bodyText: "<!doctype html><html><body>404 Not Found</body></html>",
    bytesRead: 54,
    truncated: false,
  });

  const makeFetcher = (robotsResponse) => async (url) => {
    if (url.endsWith("/robots.txt")) return robotsResponse;
    if (url.endsWith("/sitemap.xml") || url.endsWith("/llms.txt")) {
      return notFound(url);
    }
    return okPage;
  };

  // Case 1: HTTP 503 -> unverified, NOT 9/9 allowed
  const res503 = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 503,
        redirectChain: [],
        ttfbMs: 25,
        totalMs: 30,
        headers: { "content-type": "text/plain" },
        bodyText: "Service Unavailable",
        bytesRead: 19,
        truncated: false,
      }),
    },
  );
  assert.equal(res503.robots_txt.accessible, false);
  assert.equal(res503.robots_txt.verified, false);
  assert.ok(res503.robots_txt.unverified_reason?.includes("503"));
  assert.equal(res503.summary.allowed_count, 0);
  assert.equal(res503.summary.blocked_count, 0);
  assert.equal(res503.summary.unverified_count, 9);
  assert.ok(res503.crawlers.every((c) => c.status === "unverified"));

  // Case 2: HTTP 200 HTML challenge / soft 404 -> unverified, NOT 9/9 allowed
  const resHtml = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 200,
        redirectChain: [],
        ttfbMs: 25,
        totalMs: 30,
        headers: { "content-type": "text/plain" },
        bodyText: "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>Challenge</body></html>",
        bytesRead: 95,
        truncated: false,
      }),
    },
  );
  assert.equal(resHtml.robots_txt.accessible, false);
  assert.equal(resHtml.robots_txt.verified, false);
  assert.ok(resHtml.robots_txt.unverified_reason?.includes("HTML"));
  assert.equal(resHtml.summary.allowed_count, 0);
  assert.equal(resHtml.summary.unverified_count, 9);
  assert.ok(resHtml.crawlers.every((c) => c.status === "unverified"));

  // Case 3: HTTP 403 WAF block -> unverified
  const res403 = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 403,
        redirectChain: [],
        ttfbMs: 20,
        totalMs: 25,
        headers: { "content-type": "text/html" },
        bodyText: "<html><body>Forbidden</body></html>",
        bytesRead: 35,
        truncated: false,
      }),
    },
  );
  assert.equal(res403.robots_txt.accessible, false);
  assert.equal(res403.robots_txt.verified, false);
  assert.equal(res403.summary.allowed_count, 0);
  assert.equal(res403.summary.unverified_count, 9);

  // Case 4: HTTP 429 rate limit -> unverified
  const res429 = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 429,
        redirectChain: [],
        ttfbMs: 20,
        totalMs: 25,
        headers: { "content-type": "text/plain" },
        bodyText: "Too Many Requests",
        bytesRead: 17,
        truncated: false,
      }),
    },
  );
  assert.equal(res429.robots_txt.verified, false);
  assert.equal(res429.summary.unverified_count, 9);

  // Case 5: Network timeout -> unverified
  const resTimeout = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ok: false,
        reason: "timeout",
        message: "Request timed out after 10000ms.",
        requestedUrl: "https://mock.example.com/robots.txt",
        redirectChain: [],
      }),
    },
  );
  assert.equal(resTimeout.robots_txt.accessible, false);
  assert.equal(resTimeout.robots_txt.verified, false);
  assert.equal(resTimeout.summary.allowed_count, 0);
  assert.equal(resTimeout.summary.unverified_count, 9);

  // Case 6: HTTP 404 (even with HTML 404 body) -> RFC 9309 default allow (verified: true)
  const res404 = await checkAiCrawlers(
    "https://mock.example.com/",
    { fetcher: makeFetcher(notFound("https://mock.example.com/robots.txt")) },
  );
  assert.equal(res404.robots_txt.accessible, false);
  assert.equal(res404.robots_txt.verified, true);
  assert.equal(res404.summary.allowed_count, 9);
  assert.equal(res404.summary.blocked_count, 0);
  assert.equal(res404.summary.unverified_count, 0);
  assert.ok(res404.crawlers.every((c) => c.status === "allowed"));

  // Case 7: HTTP 410 Gone -> RFC 9309 default allow (verified: true)
  const res410 = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ...notFound("https://mock.example.com/robots.txt"),
        status: 410,
      }),
    },
  );
  assert.equal(res410.robots_txt.accessible, false);
  assert.equal(res410.robots_txt.verified, true);
  assert.equal(res410.summary.allowed_count, 9);
  assert.equal(res410.summary.unverified_count, 0);

  // Case 8: HTTP 200 valid plain text -> parsed rules normally
  const res200 = await checkAiCrawlers(
    "https://mock.example.com/",
    {
      fetcher: makeFetcher({
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 200,
        redirectChain: [],
        ttfbMs: 15,
        totalMs: 20,
        headers: { "content-type": "text/plain; charset=utf-8" },
        bodyText: "User-agent: GPTBot\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n",
        bytesRead: 66,
        truncated: false,
      }),
    },
  );
  assert.equal(res200.robots_txt.accessible, true);
  assert.equal(res200.robots_txt.verified, true);
  assert.equal(res200.summary.allowed_count, 7);
  assert.equal(res200.summary.blocked_count, 2);
  assert.equal(res200.summary.unverified_count, 0);
});

// 3. Hosted MCP bridge (JSON, SSE, and 401 handling)
await test("Hosted MCP bridge proxies JSON-RPC, parses SSE responses, and surfaces 401 cleanly", async () => {
  const sseSample = `event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\\"ok\\":true}"}]}}\n\n`;
  const parsedSse = parseSseJsonRpc(sseSample, 1);
  assert.ok(parsedSse?.result);

  const server = http.createServer((req, res) => {
    const auth = req.headers["authorization"];
    const proto = req.headers["mcp-protocol-version"];
    let body = "";
    req.on("data", (c) => (body += c.toString()));
    req.on("end", () => {
      if (auth === "Bearer sk_live_bad") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      assert.equal(proto, "2025-03-26");
      const rpc = JSON.parse(body);
      if (rpc.params.name === "get_site_audit") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ status: "ok", sse: true }),
                },
              ],
            },
          })}\n\n`,
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "ok",
                  echoed_tool: rpc.params.name,
                  args: rpc.params.arguments,
                }),
              },
            ],
          },
        }),
      );
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const prevUrl = process.env.THESEOAGENT_MCP_URL;
  const prevKey = process.env.THESEOAGENT_API_KEY;

  try {
    process.env.THESEOAGENT_MCP_URL = `http://127.0.0.1:${port}/mcp`;

    // JSON response
    process.env.THESEOAGENT_API_KEY = "sk_live_test_mock";
    const jsonRes = await callHostedMcpTool(
      "get_workspace_status",
      { site: "acme.com" },
      PKG_VERSION,
    );
    assert.ok(!jsonRes.isError);
    const jsonBody = JSON.parse(jsonRes.content[0].text);
    assert.equal(jsonBody.echoed_tool, "get_workspace_status");
    assert.equal(jsonBody.args.site, "acme.com");

    // SSE response
    const sseRes = await callHostedMcpTool("get_site_audit", {}, PKG_VERSION);
    assert.ok(!sseRes.isError);
    assert.equal(JSON.parse(sseRes.content[0].text).sse, true);

    // 401 unauthorized
    process.env.THESEOAGENT_API_KEY = "sk_live_bad";
    const unauthRes = await callHostedMcpTool(
      "get_workspace_status",
      {},
      PKG_VERSION,
    );
    assert.equal(unauthRes.isError, true);
    assert.ok(unauthRes.content[0].text.includes("unauthorized"));
  } finally {
    if (prevUrl === undefined) delete process.env.THESEOAGENT_MCP_URL;
    else process.env.THESEOAGENT_MCP_URL = prevUrl;
    if (prevKey === undefined) delete process.env.THESEOAGENT_API_KEY;
    else process.env.THESEOAGENT_API_KEY = prevKey;
    server.close();
  }
});

// 4. Live public URL local tool tests
await test("Live quick_seo_audit on https://www.theseoagent.ai and https://example.com", async () => {
  const [seoAgent, example] = await Promise.all([
    quickSeoAudit("https://www.theseoagent.ai"),
    quickSeoAudit("https://example.com"),
  ]);

  assert.equal(seoAgent.http_status, 200);
  assert.ok(seoAgent.title.text && seoAgent.title.length > 5);
  assert.equal(seoAgent.h1.count, 1);
  assert.ok(seoAgent.h2.count >= 1);
  assert.ok(seoAgent.word_count > 100);
  assert.equal(seoAgent.robots_txt.accessible, true);
  assert.equal(seoAgent.sitemap_xml.accessible, true);
  assert.ok(seoAgent.score_100 >= 0 && seoAgent.score_100 <= 100);
  assert.ok(seoAgent.issues.length >= 10);
  assert.equal(
    seoAgent.workspace_upgrade.hosted_mcp,
    "https://www.theseoagent.ai/mcp",
  );
  assert.ok(seoAgent.workspace_upgrade.note.includes("THESEOAGENT_API_KEY"));

  assert.equal(example.http_status, 200);
  assert.equal(example.title.text, "Example Domain");
  assert.ok(example.word_count > 10);
  assert.ok(example.score_100 >= 0 && example.score_100 <= 100);

  // Verify redirect chain tracking (bare apex redirects to www)
  const apex = await quickSeoAudit("https://theseoagent.ai");
  assert.equal(apex.http_status, 200);
  assert.ok(apex.redirect_count >= 1);
  assert.ok(apex.final_url.startsWith("https://www.theseoagent.ai"));
});

await test("Live check_ai_crawlers on https://www.theseoagent.ai", async () => {
  const res = await checkAiCrawlers("https://www.theseoagent.ai");
  assert.equal(res.crawlers.length, 9);
  assert.equal(res.summary.total_crawlers, 9);
  const names = res.crawlers.map((c) => c.crawler);
  for (const spec of AI_CRAWLERS) {
    assert.ok(names.includes(spec.name), `Missing crawler ${spec.name}`);
  }
  assert.equal(res.robots_txt.accessible, true);
  assert.equal(res.robots_txt.verified, true);
  assert.equal(res.summary.unverified_count, 0);
  assert.ok(Array.isArray(res.aeo_schemas.present));
  assert.ok(Array.isArray(res.aeo_schemas.missing));
  assert.equal(
    res.workspace_upgrade.hosted_mcp,
    "https://www.theseoagent.ai/mcp",
  );
});

await test("Live compare_seo_pages on https://www.theseoagent.ai vs https://example.com", async () => {
  const res = await compareSeoPages("https://www.theseoagent.ai", [
    "https://example.com",
  ]);
  assert.equal(res.competitors.length, 1);
  assert.equal(res.comparison.competitors_audited, 1);
  assert.equal(typeof res.comparison.score_delta.delta_vs_avg, "number");
  assert.equal(typeof res.comparison.word_count_delta.delta_vs_avg, "number");
  assert.equal(typeof res.comparison.latency_ms.delta_vs_avg, "number");
  assert.ok(Array.isArray(res.comparison.priority_gaps));
  assert.equal(
    res.workspace_upgrade.hosted_mcp,
    "https://www.theseoagent.ai/mcp",
  );
});

// 5. CLI mode tests
await test("CLI --version and --help work cleanly with UTM attribution links", async () => {
  const expectedApiKeysUrl =
    "https://www.theseoagent.ai/settings/api-keys?utm_source=mcp_cli&utm_medium=cli&utm_campaign=zero_key_audit";
  const expectedConnectUrl =
    "https://www.theseoagent.ai/connect/mcp?utm_source=mcp_cli&utm_medium=cli&utm_campaign=zero_key_audit";

  assert.equal(CLI_API_KEYS_URL, expectedApiKeysUrl);
  assert.equal(CLI_CONNECT_MCP_URL, expectedConnectUrl);
  for (const rawUrl of [CLI_API_KEYS_URL, CLI_CONNECT_MCP_URL]) {
    const parsed = new URL(rawUrl);
    assert.equal(parsed.searchParams.get("utm_source"), "mcp_cli");
    assert.equal(parsed.searchParams.get("utm_medium"), "cli");
    assert.equal(parsed.searchParams.get("utm_campaign"), "zero_key_audit");
  }

  const ver = await runCliProc(["--version"]);
  assert.equal(ver.code, 0);
  assert.equal(ver.stdout.trim(), PKG_VERSION);

  const help = await runCliProc(["--help"]);
  assert.equal(help.code, 0);
  assert.ok(help.stdout.includes("audit <url>"));
  assert.ok(help.stdout.includes("ai-check <url>"));
  assert.ok(help.stdout.includes("compare <url>"));
  assert.ok(help.stdout.includes(expectedApiKeysUrl));
  assert.ok(help.stdout.includes(expectedConnectUrl));
});

await test("CLI audit, ai-check, compare (text + --json) include UTM CTA and SSRF rejection", async () => {
  const expectedConnectUrl =
    "https://www.theseoagent.ai/connect/mcp?utm_source=mcp_cli&utm_medium=cli&utm_campaign=zero_key_audit";
  const [auditTxt, auditJson, aiTxt, aiJson, cmpTxt, cmpJson, ssrfBlock] =
    await Promise.all([
      runCliProc(["audit", "https://example.com"]),
      runCliProc(["audit", "https://www.theseoagent.ai", "--json"]),
      runCliProc(["ai-check", "https://www.theseoagent.ai"]),
      runCliProc(["ai-check", "https://www.theseoagent.ai", "--json"]),
      runCliProc([
        "compare",
        "https://www.theseoagent.ai",
        "https://example.com",
      ]),
      runCliProc([
        "compare",
        "https://www.theseoagent.ai",
        "https://example.com",
        "--json",
      ]),
      runCliProc(["audit", "http://127.0.0.1"]),
    ]);

  assert.equal(auditTxt.code, 0);
  assert.ok(auditTxt.stdout.includes("SEO AUDIT REPORT"));
  assert.ok(auditTxt.stdout.includes("Example Domain"));
  assert.ok(auditTxt.stdout.includes("NEXT STEP"));
  assert.ok(
    !auditTxt.stdout.includes("npx theseoagent-mcp connect example.com"),
    "Sample domain example.com must never be suggested in connect command",
  );
  assert.ok(auditTxt.stdout.includes("npx theseoagent-mcp connect\n"));
  assert.ok(auditTxt.stdout.includes(expectedConnectUrl));

  assert.equal(auditJson.code, 0);
  const parsedAudit = JSON.parse(auditJson.stdout);
  assert.equal(parsedAudit.http_status, 200);
  assert.equal(typeof parsedAudit.score_100, "number");
  assert.equal(parsedAudit.next_action.tool, "quick_seo_audit");
  assert.equal(parsedAudit.next_action.domain, null);
  assert.equal(parsedAudit.next_action.cli_command, "npx theseoagent-mcp connect");

  assert.equal(aiTxt.code, 0);
  assert.ok(aiTxt.stdout.includes("AI CRAWLERS & AEO CHECK"));
  assert.ok(aiTxt.stdout.includes("NEXT STEP"));
  assert.ok(
    !aiTxt.stdout.includes("npx theseoagent-mcp connect theseoagent.ai"),
    "Self domain theseoagent.ai must never be suggested in connect command",
  );
  assert.ok(aiTxt.stdout.includes(expectedConnectUrl));

  assert.equal(aiJson.code, 0);
  const parsedAi = JSON.parse(aiJson.stdout);
  assert.equal(parsedAi.crawlers.length, 9);
  assert.equal(parsedAi.next_action.tool, "check_ai_crawlers");
  assert.equal(parsedAi.next_action.domain, null);

  assert.equal(cmpTxt.code, 0);
  assert.ok(cmpTxt.stdout.includes("SEO PAGE COMPARISON"));
  assert.ok(cmpTxt.stdout.includes("NEXT STEP"));
  assert.ok(cmpTxt.stdout.includes(expectedConnectUrl));

  assert.equal(cmpJson.code, 0);
  const parsedCmp = JSON.parse(cmpJson.stdout);
  assert.equal(parsedCmp.comparison.competitors_audited, 1);
  assert.equal(parsedCmp.next_action.tool, "compare_seo_pages");
  assert.equal(parsedCmp.next_action.domain, null);

  assert.equal(ssrfBlock.code, 1);
  assert.ok(ssrfBlock.stderr.includes("private_ip"));
});

// 5b. Contextual next_action domain filtering & task-matched continuation
await test("extractConnectableDomain and buildContextualNextAction match each tool and reject sample/invalid domains", async () => {
  assert.equal(extractConnectableDomain("https://www.northwind-app.co/listings"), "northwind-app.co");
  assert.equal(extractConnectableDomain("https://blog.riverstone-shop.com/guide"), "blog.riverstone-shop.com");
  assert.equal(extractConnectableDomain("pinecone-studio.io"), "pinecone-studio.io");

  const rejected = [
    "",
    "https://example.com",
    "https://sub.example.org/test",
    "https://www.theseoagent.ai/pricing",
    "https://stripe.com",
    "https://linear.app",
    "https://acme.com",
    "https://localhost:3000",
    "https://127.0.0.1",
    "https://1.1.1.1",
    "https://qa-test.invalid",
    "https://site.local",
    "ftp://northwind-app.co",
  ];
  for (const input of rejected) {
    assert.equal(
      extractConnectableDomain(input),
      null,
      `Expected extractConnectableDomain(${JSON.stringify(input)}) to return null`,
    );
  }

  const auditAction = buildContextualNextAction(
    "quick_seo_audit",
    "https://www.northwind-app.co/",
  );
  assert.equal(auditAction.domain, "northwind-app.co");
  assert.equal(auditAction.cli_command, "npx theseoagent-mcp connect northwind-app.co");
  assert.ok(auditAction.summary.includes("full-site crawl"));
  assert.ok(auditAction.summary.includes("northwind-app.co"));
  assert.deepEqual(auditAction.recommended_hosted_tools, [
    "start_site_audit",
    "get_site_audit",
    "get_seo_opportunities",
  ]);
  assert.equal(
    auditAction.chatgpt_plugin,
    "https://www.theseoagent.ai/go/chatgpt-plugin",
  );

  const aiAction = buildContextualNextAction(
    "check_ai_crawlers",
    "https://pinecone-studio.io/about",
  );
  assert.equal(aiAction.domain, "pinecone-studio.io");
  assert.equal(
    aiAction.cli_command,
    "npx theseoagent-mcp connect pinecone-studio.io",
  );
  assert.ok(aiAction.summary.includes("AI search citations"));
  assert.deepEqual(aiAction.recommended_hosted_tools, [
    "get_ai_visibility",
    "get_workspace_status",
  ]);

  const cmpAction = buildContextualNextAction(
    "compare_seo_pages",
    "https://example.com/pricing",
  );
  assert.equal(cmpAction.domain, null);
  assert.equal(cmpAction.cli_command, "npx theseoagent-mcp connect");
  assert.ok(cmpAction.summary.includes("missing keywords"));
  assert.ok(!cmpAction.summary.includes("example.com"));
  assert.deepEqual(cmpAction.recommended_hosted_tools, [
    "research_keywords",
    "get_article_brief",
    "add_to_plan",
  ]);
});

// 6. Full MCP stdio E2E test (no API key)
await test("MCP stdio E2E: initialize, 26 tools w/ annotations, free tools work no-key, SSRF blocked, hosted tool guidance", async () => {
  const env = { ...process.env };
  delete env.THESEOAGENT_API_KEY;
  const child = spawn(process.execPath, [binPath], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdoutBuf = "";
  const nonJson = [];
  const pending = new Map();

  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString();
    let idx;
    while ((idx = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {
        nonJson.push(line);
      }
    }
  });

  const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
  const req = (id, method, params) =>
    new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({ jsonrpc: "2.0", id, method, params });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`Timeout waiting for ${method}`));
        }
      }, 20_000);
    });

  try {
    const init = await req(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "v2-e2e", version: "1.0.0" },
    });
    assert.equal(init.serverInfo.name, "theseoagent");
    assert.equal(init.serverInfo.version, PKG_VERSION);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });

    const list = await req(2, "tools/list", {});
    assert.equal(
      list.tools.length,
      26,
      `Expected 26 tools, got ${list.tools.length}`,
    );
    for (const tool of list.tools) {
      assert.ok(tool.annotations, `Missing annotations on ${tool.name}`);
      assert.equal(
        typeof tool.annotations.readOnlyHint,
        "boolean",
        `readOnlyHint on ${tool.name}`,
      );
      assert.equal(
        typeof tool.annotations.destructiveHint,
        "boolean",
        `destructiveHint on ${tool.name}`,
      );
      assert.equal(
        typeof tool.annotations.idempotentHint,
        "boolean",
        `idempotentHint on ${tool.name}`,
      );
      assert.equal(
        typeof tool.annotations.openWorldHint,
        "boolean",
        `openWorldHint on ${tool.name}`,
      );
    }

    // Call free quick_seo_audit without API key
    const auditCall = await req(3, "tools/call", {
      name: "quick_seo_audit",
      arguments: { url: "https://example.com" },
    });
    assert.ok(
      !auditCall.isError,
      "quick_seo_audit should succeed without API key",
    );
    const auditPayload = JSON.parse(auditCall.content[0].text);
    assert.equal(auditPayload.title.text, "Example Domain");
    assert.equal(typeof auditPayload.score_100, "number");

    // Call free quick_seo_audit with SSRF target
    const ssrfCall = await req(4, "tools/call", {
      name: "quick_seo_audit",
      arguments: { url: "http://169.254.169.254/latest/meta-data/" },
    });
    assert.equal(
      ssrfCall.isError,
      true,
      "SSRF URL must fail with isError: true",
    );
    assert.ok(ssrfCall.content[0].text.includes("private_ip"));

    // Call hosted get_workspace_status without API key
    const hostedCall = await req(5, "tools/call", {
      name: "get_workspace_status",
      arguments: {},
    });
    assert.equal(hostedCall.isError, true);
    assert.ok(hostedCall.content[0].text.includes("quick_seo_audit"));
    assert.ok(hostedCall.content[0].text.includes("npx theseoagent-mcp connect"));
    assert.ok(
      hostedCall.content[0].text.includes(
        "https://www.theseoagent.ai/settings/api-keys",
      ),
    );

    assert.equal(
      nonJson.length,
      0,
      `Unexpected stdout noise: ${nonJson.join(" | ")}`,
    );
  } finally {
    child.kill();
  }
});

// 6b. Secure credential storage, origin pinning, and `connect` / `status` / `disconnect` E2E
await test("connect flow polls sign_in -> review -> awaiting_payment -> 429 -> approved, saves 0600 credentials, sends setup probe header, and never leaks raw key", async () => {
  const cfgDir = mkdtempSync(join(tmpdir(), "theseoagent-connect-test-"));
  const prevConfigDir = process.env.THESEOAGENT_CONFIG_DIR;
  const prevApiBase = process.env.THESEOAGENT_API_BASE_URL;
  const prevMcpUrl = process.env.THESEOAGENT_MCP_URL;
  const prevKey = process.env.THESEOAGENT_API_KEY;

  const issuedKey = ["sk", "live", "fixtureConnect9876543210"].join("_");
  let pollStep = 0;
  let receivedSetupProbeHeader = null;
  let receivedProbeSiteArg = null;
  let receivedCreateBody = null;

  const mockServer = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/api/v1/agent-connect") {
      let body = "";
      req.on("data", (c) => (body += c.toString()));
      req.on("end", () => {
        receivedCreateBody = JSON.parse(body || "{}");
        const addr = mockServer.address();
        const origin = `http://127.0.0.1:${addr.port}`;
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            sessionId: "ac_testsession12345678",
            connectUrl: `${origin}/connect/agent/ac_testsession12345678`,
            userCode: "SEO-4829",
            pollToken: "a".repeat(64),
            intervalSeconds: 1,
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
        );
      });
      return;
    }

    if (req.method === "GET" && req.url?.startsWith("/api/v1/agent-connect/")) {
      pollStep += 1;
      if (pollStep === 1) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "pending", stage: "sign_in" }));
        return;
      }
      if (pollStep === 2) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "pending", stage: "review" }));
        return;
      }
      if (pollStep === 3) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "awaiting_payment", stage: "checkout" }));
        return;
      }
      if (pollStep === 4) {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": "1",
        });
        res.end(JSON.stringify({ ok: false, error: "rate_limited" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "approved",
          stage: "approved",
          projectId: "11111111-1111-4111-8111-111111111111",
          domain: "acme-connect.example",
          apiKey: issuedKey,
          mcpUrl: "https://www.theseoagent.ai/mcp",
        }),
      );
      return;
    }

    if (req.method === "POST" && req.url === "/mcp") {
      receivedSetupProbeHeader = req.headers["x-seoagent-setup-probe"] ?? null;
      let mcpBody = "";
      req.on("data", (c) => (mcpBody += c.toString()));
      req.on("end", () => {
        const rpc = JSON.parse(mcpBody || "{}");
        receivedProbeSiteArg = rpc?.params?.arguments?.site ?? null;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    status: "ok",
                    // Simulate multi-site workspace where sites[0] is a different domain
                    // so connect must preserve the browser-approved project's domain.
                    sites: [
                      { domain: "other-first.example" },
                      { domain: "acme-connect.example" },
                    ],
                  }),
                },
              ],
            },
          }),
        );
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const { port } = mockServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    process.env.THESEOAGENT_CONFIG_DIR = cfgDir;
    process.env.THESEOAGENT_API_BASE_URL = baseUrl;
    delete process.env.THESEOAGENT_API_KEY;
    delete process.env.THESEOAGENT_MCP_URL;

    // Untrusted override must be rejected
    process.env.THESEOAGENT_API_BASE_URL = "https://evil.example";
    assert.throws(() => resolveConnectApiOrigin());
    assert.equal(
      isApprovedConnectUrl("https://evil.example/connect/agent/ac_12345678", "https://www.theseoagent.ai"),
      false,
    );
    assert.equal(
      isApprovedConnectUrl("https://www.theseoagent.ai/connect/agent/ac_12345678", "https://www.theseoagent.ai"),
      true,
    );
    process.env.THESEOAGENT_API_BASE_URL = baseUrl;

    // Run connect via CLI subprocess with --no-browser --json (using fast local mock)
    const conn = await runCliProc(
      ["connect", "https://www.acme-connect.example/blog", "--no-browser", "--json"],
      {
        THESEOAGENT_CONFIG_DIR: cfgDir,
        THESEOAGENT_API_BASE_URL: baseUrl,
      },
    );
    assert.equal(conn.code, 0, `connect failed: ${conn.stderr}\n${conn.stdout}`);
    assert.equal(receivedCreateBody?.domain, "acme-connect.example");
    assert.equal(receivedSetupProbeHeader, "1");
    assert.equal(receivedProbeSiteArg, "acme-connect.example");
    assert.ok(!conn.stdout.includes(issuedKey), "Raw API key must NEVER be printed to stdout");
    assert.ok(!conn.stderr.includes(issuedKey), "Raw API key must NEVER be printed to stderr");
    const parsedConn = JSON.parse(conn.stdout);
    assert.equal(parsedConn.ok, true);
    assert.equal(parsedConn.domain, "acme-connect.example");
    assert.equal(parsedConn.verified, true);
    assert.equal(parsedConn.keyMasked, maskApiKey(issuedKey));

    // Verify file mode 0600 on POSIX and saved credentials load cleanly
    const credPath = join(cfgDir, "credentials.json");
    assert.equal(existsSync(credPath), true);
    if (process.platform !== "win32") {
      assert.equal(statSync(credPath).mode & 0o777, 0o600);
    }
    const loaded = loadSavedCredentials();
    assert.equal(loaded.credentials?.apiKey, issuedKey);
    assert.equal(getApiKeySource().source, "file");

    // Saved production credentials must NEVER be sent to a custom THESEOAGENT_MCP_URL
    process.env.THESEOAGENT_MCP_URL = "https://untrusted.example/mcp";
    assert.equal(getApiKeySource().apiKey, null);
    delete process.env.THESEOAGENT_MCP_URL;

    // status and disconnect subcommands
    const stRes = await runCliProc(["status", "--json"], { THESEOAGENT_CONFIG_DIR: cfgDir });
    assert.equal(stRes.code, 0);
    const stJson = JSON.parse(stRes.stdout);
    assert.equal(stJson.connected, true);
    assert.equal(stJson.domain, "acme-connect.example");
    assert.ok(!stRes.stdout.includes(issuedKey));

    // Reject overly permissive mode 0644 on POSIX
    if (process.platform !== "win32") {
      chmodSync(credPath, 0o644);
      const unsafeLoaded = loadSavedCredentials();
      assert.equal(unsafeLoaded.credentials, null);
      assert.match(unsafeLoaded.warning ?? "", /insecure permissions/i);
      chmodSync(credPath, 0o600);
    }

    const discRes = await runCliProc(["disconnect", "--json"], { THESEOAGENT_CONFIG_DIR: cfgDir });
    assert.equal(discRes.code, 0);
    assert.equal(JSON.parse(discRes.stdout).removed, true);
    assert.equal(existsSync(credPath), false);

    // Symlink credentials file must be refused
    const targetFile = join(cfgDir, "other.json");
    writeFileSync(targetFile, "{}");
    symlinkSync(targetFile, credPath);
    assert.throws(() =>
      saveCredentials({
        apiKey: issuedKey,
        domain: "acme.example",
        projectId: null,
        mcpUrl: "https://www.theseoagent.ai/mcp",
      }),
    );
    clearCredentials; // ensure import stays referenced
  } finally {
    mockServer.close();
    if (prevConfigDir === undefined) delete process.env.THESEOAGENT_CONFIG_DIR;
    else process.env.THESEOAGENT_CONFIG_DIR = prevConfigDir;
    if (prevApiBase === undefined) delete process.env.THESEOAGENT_API_BASE_URL;
    else process.env.THESEOAGENT_API_BASE_URL = prevApiBase;
    if (prevMcpUrl === undefined) delete process.env.THESEOAGENT_MCP_URL;
    else process.env.THESEOAGENT_MCP_URL = prevMcpUrl;
    if (prevKey === undefined) delete process.env.THESEOAGENT_API_KEY;
    else process.env.THESEOAGENT_API_KEY = prevKey;
    rmSync(cfgDir, { recursive: true, force: true });
  }
});

// 6c. Connect failure modes: denied & approved-without-key never claim success
await test("connect handles denied and approved-with-null-key cleanly with non-zero exit", async () => {
  const cfgDir = mkdtempSync(join(tmpdir(), "theseoagent-connect-err-"));
  const prevConfigDir = process.env.THESEOAGENT_CONFIG_DIR;
  const prevApiBase = process.env.THESEOAGENT_API_BASE_URL;
  let mode = "denied";

  const mockServer = http.createServer((req, res) => {
    const addr = mockServer.address();
    const origin = `http://127.0.0.1:${addr.port}`;
    if (req.method === "POST" && req.url === "/api/v1/agent-connect") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          sessionId: "ac_errsession12345678",
          connectUrl: `${origin}/connect/agent/ac_errsession12345678`,
          userCode: "SEO-1111",
          pollToken: "b".repeat(64),
          intervalSeconds: 1,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        }),
      );
      return;
    }
    if (req.method === "GET" && req.url?.startsWith("/api/v1/agent-connect/")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      if (mode === "denied") {
        res.end(JSON.stringify({ status: "denied", stage: "denied" }));
      } else {
        res.end(
          JSON.stringify({
            status: "approved",
            stage: "approved",
            domain: "acme.example",
            apiKey: null,
            keyDelivered: true,
          }),
        );
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const { port } = mockServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    process.env.THESEOAGENT_CONFIG_DIR = cfgDir;
    process.env.THESEOAGENT_API_BASE_URL = baseUrl;

    const deniedCode = await runConnectCommand(
      { noBrowser: true, json: true, pollIntervalMsOverride: 25, maxWaitMs: 5000 },
      PKG_VERSION,
    );
    assert.equal(deniedCode, 1);

    mode = "null_key";
    const nullKeyCode = await runConnectCommand(
      { noBrowser: true, json: true, pollIntervalMsOverride: 25, maxWaitMs: 5000 },
      PKG_VERSION,
    );
    assert.equal(nullKeyCode, 1);
    assert.equal(existsSync(join(cfgDir, "credentials.json")), false);
  } finally {
    mockServer.close();
    if (prevConfigDir === undefined) delete process.env.THESEOAGENT_CONFIG_DIR;
    else process.env.THESEOAGENT_CONFIG_DIR = prevConfigDir;
    if (prevApiBase === undefined) delete process.env.THESEOAGENT_API_BASE_URL;
    else process.env.THESEOAGENT_API_BASE_URL = prevApiBase;
    rmSync(cfgDir, { recursive: true, force: true });
  }
});

// 7. Zero em-dash check across all source & user-facing docs
await test("Zero em dashes (U+2014) in src/, README.md, CHANGELOG.md, package.json, server.json, action.yml, scripts/action.mjs, examples/", async () => {
  const files = [
    join(rootDir, "README.md"),
    join(rootDir, "CHANGELOG.md"),
    join(rootDir, "package.json"),
    join(rootDir, "server.json"),
    join(rootDir, "action.yml"),
    join(rootDir, "scripts", "action.mjs"),
    join(rootDir, "examples", "seo-audit-workflow.yml"),
    ...readdirSync(join(rootDir, "src"))
      .filter((f) => f.endsWith(".ts"))
      .map((f) => join(rootDir, "src", f)),
  ];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    assert.equal(
      content.includes("\u2014"),
      false,
      `Found em dash (U+2014) in ${file}`,
    );
  }
});

console.log(`\nALL ${passed} TEST SUITES PASSED!`);
