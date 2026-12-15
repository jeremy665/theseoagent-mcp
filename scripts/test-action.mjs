#!/usr/bin/env node
/**
 * End-to-end test suite for the zero-key GitHub Action (action.yml + scripts/action.mjs):
 * 1. Input validation (HTTPS-only, credentials ban, SSRF block, numeric & boolean bounds)
 * 2. Live subprocess E2E against https://www.theseoagent.ai (GITHUB_OUTPUT + GITHUB_STEP_SUMMARY)
 * 3. Live subprocess fail-on-score gate failure against https://example.com
 * 4. Fail-closed unverified robots.txt gate (HTTP 503 & HTML soft-404)
 * 5. Blocked AI search bot vs training-only bot gating
 * 6. Sticky PR comment upsert (POST new, PATCH existing marker, graceful 403 warning on forks)
 * 7. Untrusted HTML / Markdown injection sanitization
 * 8. Static action.yml security & zero em-dash invariants
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkAiCrawlers, quickSeoAudit } from "../dist/local-seo.js";
import {
  ACTION_UTM_URL,
  COMMENT_MARKER,
  formatGithubOutput,
  runAction,
  sanitizeMarkdownText,
} from "./action.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const actionScript = join(__dirname, "action.mjs");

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

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "theseoagent-action-test-"));
}

function parseGithubOutputFile(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq > 0) {
      out[line.slice(0, eq)] = line.slice(eq + 1);
    }
  }
  return out;
}

function spawnAction(envOverrides) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ...envOverrides };
    delete env.THESEOAGENT_API_KEY;
    const child = spawn(process.execPath, [actionScript], {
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

function makeMockFetcher({ pageHtml, robotsRes, llmsRes }) {
  return async (url) => {
    if (url.endsWith("/robots.txt")) return robotsRes;
    if (url.endsWith("/llms.txt")) {
      return (
        llmsRes ?? {
          ok: true,
          requestedUrl: url,
          finalUrl: url,
          status: 404,
          redirectChain: [],
          ttfbMs: 10,
          totalMs: 12,
          headers: { "content-type": "text/plain" },
          bodyText: "Not Found",
          bytesRead: 9,
          truncated: false,
        }
      );
    }
    if (url.endsWith("/sitemap.xml")) {
      return {
        ok: true,
        requestedUrl: url,
        finalUrl: url,
        status: 200,
        redirectChain: [],
        ttfbMs: 12,
        totalMs: 15,
        headers: { "content-type": "application/xml" },
        bodyText:
          '<?xml version="1.0"?><urlset><url><loc>https://mock.example.com/</loc><lastmod>2026-12-10</lastmod></url></urlset>',
        bytesRead: 118,
        truncated: false,
      };
    }
    return {
      ok: true,
      requestedUrl: url,
      finalUrl: url,
      status: 200,
      redirectChain: [],
      ttfbMs: 45,
      totalMs: 70,
      headers: { "content-type": "text/html; charset=utf-8" },
      bodyText:
        pageHtml ??
        `<!doctype html><html><head>
          <title>Mock SEO Audit Page With Healthy Length</title>
          <meta name="description" content="A clean mock page description with enough length to satisfy SEO meta description checks reliably across runs.">
          <link rel="canonical" href="${url}">
          <meta property="og:title" content="Mock">
          <meta property="og:description" content="Desc">
          <meta property="og:image" content="https://mock.example.com/og.png">
          <script type="application/ld+json">{"@type":"Organization","name":"Mock"}</script>
        </head><body><h1>Mock Heading</h1><h2>Subheading</h2><p>${"seo ".repeat(350)}</p></body></html>`,
      bytesRead: 2048,
      truncated: false,
    };
  };
}

// 1. Input validation & SSRF rejection
await test("Input validation rejects missing URL, non-HTTPS, credentials, private IPs, and invalid thresholds", async () => {
  const invalidCases = [
    { INPUT_URL: "" },
    { INPUT_URL: "http://example.com" },
    { INPUT_URL: "file:///etc/passwd" },
    { INPUT_URL: "https://user:pass@example.com/" },
    { INPUT_URL: "https://127.0.0.1/" },
    { INPUT_URL: "https://localhost/" },
    { INPUT_URL: "https://169.254.169.254/latest/meta-data/" },
    { INPUT_URL: "https://example.com/", INPUT_FAIL_ON_SCORE: "150" },
    { INPUT_URL: "https://example.com/", INPUT_FAIL_ON_SCORE: "-5" },
    { INPUT_URL: "https://example.com/", INPUT_FAIL_ON_SCORE: "abc" },
    { INPUT_URL: "https://example.com/", INPUT_FAIL_ON_BLOCKED_AI_BOTS: "maybe" },
    { INPUT_URL: "https://example.com/", INPUT_COMMENT: "yes" },
  ];

  for (const envCase of invalidCases) {
    let errBuf = "";
    const res = await runAction(envCase, {
      stderr: (s) => (errBuf += s),
      stdout: () => {},
    });
    assert.equal(
      res.exitCode,
      1,
      `Expected exitCode 1 for ${JSON.stringify(envCase)}`,
    );
    assert.ok(
      errBuf.includes("::error::"),
      `Expected ::error:: annotation for ${JSON.stringify(envCase)}`,
    );
  }
});

// 2. Live subprocess E2E against https://www.theseoagent.ai
await test("Live subprocess action run writes GITHUB_OUTPUT & GITHUB_STEP_SUMMARY and passes gates", async () => {
  const dir = makeTempDir();
  const outPath = join(dir, "github_output.txt");
  const sumPath = join(dir, "step_summary.md");
  writeFileSync(outPath, "", "utf8");
  writeFileSync(sumPath, "", "utf8");

  try {
    const proc = await spawnAction({
      INPUT_URL: "https://www.theseoagent.ai",
      INPUT_FAIL_ON_SCORE: "50",
      INPUT_FAIL_ON_BLOCKED_AI_BOTS: "true",
      INPUT_COMMENT: "false",
      GITHUB_OUTPUT: outPath,
      GITHUB_STEP_SUMMARY: sumPath,
    });

    assert.equal(
      proc.code,
      0,
      `Expected exit 0, got ${proc.code}. stderr=${proc.stderr}`,
    );
    const outputs = parseGithubOutputFile(outPath);
    const score = Number(outputs.score);
    assert.ok(score >= 50 && score <= 100, `Unexpected score: ${outputs.score}`);
    assert.equal(outputs["blocked-count"], "0");
    assert.equal(outputs["blocked-bots"], "");
    assert.equal(outputs.verified, "true");

    const summary = readFileSync(sumPath, "utf8");
    assert.ok(summary.includes(COMMENT_MARKER));
    assert.ok(summary.includes("## SEO & AI Crawler Audit"));
    assert.ok(summary.includes("### AI Crawlers (RFC 9309)"));
    assert.ok(summary.includes("OAI-SearchBot"));
    assert.ok(summary.includes("llms.txt"));
    const expectedActionUrl =
      "https://www.theseoagent.ai/connect/mcp?utm_source=github_action&utm_medium=ci&utm_campaign=zero_key_audit";
    assert.equal(ACTION_UTM_URL, expectedActionUrl);
    const parsedActionUrl = new URL(ACTION_UTM_URL);
    assert.equal(
      parsedActionUrl.searchParams.get("utm_source"),
      "github_action",
    );
    assert.equal(parsedActionUrl.searchParams.get("utm_medium"), "ci");
    assert.equal(
      parsedActionUrl.searchParams.get("utm_campaign"),
      "zero_key_audit",
    );
    assert.ok(
      summary.includes(
        `Automated daily SEO & AEO monitoring + 23 hosted MCP tools: [The SEO Agent](${expectedActionUrl})`,
      ),
    );
    assert.equal(summary.includes("\u2014"), false, "Summary must not contain em dashes");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 3. Live subprocess fail-on-score threshold exit code
await test("Live subprocess fails with exit code 1 when score is below fail-on-score while still writing outputs & summary", async () => {
  const dir = makeTempDir();
  const outPath = join(dir, "github_output.txt");
  const sumPath = join(dir, "step_summary.md");
  writeFileSync(outPath, "", "utf8");
  writeFileSync(sumPath, "", "utf8");

  try {
    const proc = await spawnAction({
      INPUT_URL: "https://example.com",
      INPUT_FAIL_ON_SCORE: "100",
      INPUT_FAIL_ON_BLOCKED_AI_BOTS: "false",
      INPUT_COMMENT: "false",
      GITHUB_OUTPUT: outPath,
      GITHUB_STEP_SUMMARY: sumPath,
    });

    assert.equal(proc.code, 1, "Expected fail-on-score=100 to fail on example.com");
    assert.ok(proc.stderr.includes("::error::SEO score"));
    const outputs = parseGithubOutputFile(outPath);
    assert.ok(Number(outputs.score) < 100);
    const summary = readFileSync(sumPath, "utf8");
    assert.ok(summary.includes("**FAIL**"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 4. Fail-closed unverified robots.txt gate (503 + HTML fallback)
await test("Fail-closed bot gate exits 1 when robots.txt returns 503 or HTML and fail-on-blocked-ai-bots=true", async () => {
  const dir = makeTempDir();
  const outPath = join(dir, "out.txt");
  const sumPath = join(dir, "sum.md");
  writeFileSync(outPath, "", "utf8");
  writeFileSync(sumPath, "", "utf8");

  try {
    const fetcher503 = makeMockFetcher({
      robotsRes: {
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 503,
        redirectChain: [],
        ttfbMs: 15,
        totalMs: 20,
        headers: { "content-type": "text/plain" },
        bodyText: "Service Unavailable",
        bytesRead: 19,
        truncated: false,
      },
    });

    let errLog = "";
    const resFailClosed = await runAction(
      {
        INPUT_URL: "https://mock.example.com/",
        INPUT_FAIL_ON_SCORE: "0",
        INPUT_FAIL_ON_BLOCKED_AI_BOTS: "true",
        GITHUB_OUTPUT: outPath,
        GITHUB_STEP_SUMMARY: sumPath,
      },
      {
        skipPublicUrlCheck: true,
        quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: fetcher503 }),
        checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: fetcher503 }),
        stdout: () => {},
        stderr: (s) => (errLog += s),
      },
    );

    assert.equal(resFailClosed.exitCode, 1);
    assert.equal(resFailClosed.outputs.verified, "false");
    assert.equal(resFailClosed.outputs["blocked-count"], "0");
    assert.ok(errLog.includes("fail-on-blocked-ai-bots fails closed"));

    const summary = readFileSync(sumPath, "utf8");
    assert.ok(summary.includes("UNVERIFIED"));
    assert.equal(summary.includes("5/5 allowed"), false);

    // Same 503 with fail-on-blocked-ai-bots=false -> exits 0, still marks verified=false
    const resWarnOnly = await runAction(
      {
        INPUT_URL: "https://mock.example.com/",
        INPUT_FAIL_ON_SCORE: "0",
        INPUT_FAIL_ON_BLOCKED_AI_BOTS: "false",
      },
      {
        skipPublicUrlCheck: true,
        quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: fetcher503 }),
        checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: fetcher503 }),
        stdout: () => {},
        stderr: () => {},
      },
    );
    assert.equal(resWarnOnly.exitCode, 0);
    assert.equal(resWarnOnly.outputs.verified, "false");

    // HTML soft-404 / challenge page on robots.txt with fail-on-blocked-ai-bots=true -> fails closed
    const fetcherHtml = makeMockFetcher({
      robotsRes: {
        ok: true,
        requestedUrl: "https://mock.example.com/robots.txt",
        finalUrl: "https://mock.example.com/robots.txt",
        status: 200,
        redirectChain: [],
        ttfbMs: 15,
        totalMs: 20,
        headers: { "content-type": "text/html" },
        bodyText: "<!doctype html><html><body>Challenge page</body></html>",
        bytesRead: 55,
        truncated: false,
      },
    });
    const resHtmlFailClosed = await runAction(
      {
        INPUT_URL: "https://mock.example.com/",
        INPUT_FAIL_ON_SCORE: "0",
        INPUT_FAIL_ON_BLOCKED_AI_BOTS: "true",
      },
      {
        skipPublicUrlCheck: true,
        quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: fetcherHtml }),
        checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: fetcherHtml }),
        stdout: () => {},
        stderr: () => {},
      },
    );
    assert.equal(resHtmlFailClosed.exitCode, 1);
    assert.equal(resHtmlFailClosed.outputs.verified, "false");
    assert.equal(resHtmlFailClosed.outputs["blocked-count"], "0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 5. Blocked search bots vs training-only bots
await test("fail-on-blocked-ai-bots passes when only training bots are blocked, and fails when search/retrieval bots are blocked", async () => {
  const fetcherTrainingOnly = makeMockFetcher({
    robotsRes: {
      ok: true,
      requestedUrl: "https://mock.example.com/robots.txt",
      finalUrl: "https://mock.example.com/robots.txt",
      status: 200,
      redirectChain: [],
      ttfbMs: 10,
      totalMs: 12,
      headers: { "content-type": "text/plain" },
      bodyText: "User-agent: GPTBot\nDisallow: /\n\nUser-agent: Google-Extended\nDisallow: /\n",
      bytesRead: 72,
      truncated: false,
    },
  });

  const trainingOnlyRes = await runAction(
    {
      INPUT_URL: "https://mock.example.com/",
      INPUT_FAIL_ON_BLOCKED_AI_BOTS: "true",
    },
    {
      skipPublicUrlCheck: true,
      quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: fetcherTrainingOnly }),
      checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: fetcherTrainingOnly }),
      stdout: () => {},
      stderr: () => {},
    },
  );
  assert.equal(trainingOnlyRes.exitCode, 0);
  assert.equal(trainingOnlyRes.outputs["blocked-count"], "0");
  assert.equal(trainingOnlyRes.outputs["blocked-bots"], "");
  assert.equal(trainingOnlyRes.outputs.verified, "true");

  const fetcherBlockedSearch = makeMockFetcher({
    robotsRes: {
      ok: true,
      requestedUrl: "https://mock.example.com/robots.txt",
      finalUrl: "https://mock.example.com/robots.txt",
      status: 200,
      redirectChain: [],
      ttfbMs: 10,
      totalMs: 12,
      headers: { "content-type": "text/plain" },
      bodyText:
        "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n",
      bytesRead: 78,
      truncated: false,
    },
  });

  const blockedSearchRes = await runAction(
    {
      INPUT_URL: "https://mock.example.com/",
      INPUT_FAIL_ON_BLOCKED_AI_BOTS: "true",
    },
    {
      skipPublicUrlCheck: true,
      quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: fetcherBlockedSearch }),
      checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: fetcherBlockedSearch }),
      stdout: () => {},
      stderr: () => {},
    },
  );
  assert.equal(blockedSearchRes.exitCode, 1);
  assert.equal(blockedSearchRes.outputs["blocked-count"], "2");
  assert.equal(
    blockedSearchRes.outputs["blocked-bots"],
    "OAI-SearchBot,PerplexityBot",
  );
  assert.equal(blockedSearchRes.outputs.verified, "true");
});

// 6. Sticky PR comment upsert (POST, PATCH, graceful 403)
await test("Sticky PR comment POSTs once, PATCHes on second run, and warns cleanly on 403 fork PR", async () => {
  const dir = makeTempDir();
  const eventPath = join(dir, "event.json");
  writeFileSync(eventPath, JSON.stringify({ pull_request: { number: 42 } }), "utf8");

  const storedComments = [];
  let force403 = false;
  let postCount = 0;
  let patchCount = 0;

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c.toString()));
    req.on("end", () => {
      if (force403 && req.method !== "GET") {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Resource not accessible by integration" }));
        return;
      }
      if (req.method === "GET" && req.url?.startsWith("/repos/acme/site/issues/42/comments")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(storedComments));
        return;
      }
      if (req.method === "POST" && req.url === "/repos/acme/site/issues/42/comments") {
        postCount += 1;
        const parsed = JSON.parse(body);
        const created = { id: 9001, body: parsed.body };
        storedComments.push(created);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify(created));
        return;
      }
      if (req.method === "PATCH" && req.url === "/repos/acme/site/issues/comments/9001") {
        patchCount += 1;
        const parsed = JSON.parse(body);
        storedComments[0].body = parsed.body;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(storedComments[0]));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  const okFetcher = makeMockFetcher({
    robotsRes: {
      ok: true,
      requestedUrl: "https://mock.example.com/robots.txt",
      finalUrl: "https://mock.example.com/robots.txt",
      status: 200,
      redirectChain: [],
      ttfbMs: 10,
      totalMs: 12,
      headers: { "content-type": "text/plain" },
      bodyText: "User-agent: *\nAllow: /\n",
      bytesRead: 23,
      truncated: false,
    },
  });

  const baseEnv = {
    INPUT_URL: "https://mock.example.com/",
    INPUT_COMMENT: "true",
    INPUT_GITHUB_TOKEN: "ghs_mock_token",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_REPOSITORY: "acme/site",
    GITHUB_API_URL: `http://127.0.0.1:${port}`,
  };

  try {
    // Run 1: POST new comment
    const run1 = await runAction(baseEnv, {
      skipPublicUrlCheck: true,
      quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: okFetcher }),
      checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: okFetcher }),
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(run1.exitCode, 0);
    assert.equal(run1.commentResult.action, "created");
    assert.equal(postCount, 1);
    assert.equal(patchCount, 0);
    assert.ok(storedComments[0].body.includes(COMMENT_MARKER));
    assert.ok(
      storedComments[0].body.includes(
        "Automated daily SEO & AEO monitoring + 23 hosted MCP tools: [The SEO Agent](https://www.theseoagent.ai/connect/mcp?utm_source=github_action&utm_medium=ci&utm_campaign=zero_key_audit)",
      ),
    );

    // Run 2: PATCH existing sticky comment (no duplicate)
    const run2 = await runAction(baseEnv, {
      skipPublicUrlCheck: true,
      quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: okFetcher }),
      checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: okFetcher }),
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(run2.exitCode, 0);
    assert.equal(run2.commentResult.action, "updated");
    assert.equal(postCount, 1);
    assert.equal(patchCount, 1);
    assert.equal(storedComments.length, 1);

    // Run 3: 403 Forbidden (fork PR) -> warns cleanly without failing the audit
    force403 = true;
    let warnLog = "";
    const run3 = await runAction(baseEnv, {
      skipPublicUrlCheck: true,
      quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: okFetcher }),
      checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: okFetcher }),
      stdout: () => {},
      stderr: (s) => (warnLog += s),
    });
    assert.equal(run3.exitCode, 0);
    assert.equal(run3.commentResult.ok, false);
    assert.equal(run3.commentResult.status, 403);
    assert.ok(warnLog.includes("::warning::"));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 7. Untrusted HTML / Markdown sanitization & multiline output safety
await test("Sanitizes untrusted HTML, backticks, pipes, links, and control chars in Markdown summary and outputs", async () => {
  const maliciousTitle =
    'Evil <script>alert(1)</script> `fence` | [Click](https://evil.test) \x07\r\n<!-- inject -->';
  const sanitized = sanitizeMarkdownText(maliciousTitle, 200);
  assert.equal(sanitized.includes("<script>"), false);
  assert.equal(sanitized.includes("`"), false);
  assert.equal(sanitized.includes("\x07"), false);
  assert.equal(sanitized.includes("\n"), false);
  assert.ok(sanitized.includes("&lt;script&gt;"));
  assert.ok(sanitized.includes("\\|"));
  assert.ok(sanitized.includes("\\[Click\\]"));

  const multiOut = formatGithubOutput("note", "line1\nline2");
  assert.ok(multiOut.startsWith("note<<ghadelim_"));
  assert.ok(multiOut.includes("line1\nline2\n"));

  const hostileFetcher = makeMockFetcher({
    pageHtml: `<!doctype html><html><head><title>${maliciousTitle}</title></head><body><h1><img src=x onerror=alert(1)> \`bad\` | [link](https://evil.test)</h1></body></html>`,
    robotsRes: {
      ok: true,
      requestedUrl: "https://mock.example.com/robots.txt",
      finalUrl: "https://mock.example.com/robots.txt",
      status: 200,
      redirectChain: [],
      ttfbMs: 10,
      totalMs: 12,
      headers: { "content-type": "text/plain" },
      bodyText: "User-agent: *\nAllow: /\n",
      bytesRead: 23,
      truncated: false,
    },
  });

  const res = await runAction(
    { INPUT_URL: "https://mock.example.com/" },
    {
      skipPublicUrlCheck: true,
      quickSeoAudit: (u) => quickSeoAudit(u, { fetcher: hostileFetcher }),
      checkAiCrawlers: (u) => checkAiCrawlers(u, { fetcher: hostileFetcher }),
      stdout: () => {},
      stderr: () => {},
    },
  );
  assert.equal(res.markdown.includes("<script>"), false);
  assert.equal(res.markdown.includes("<img "), false);
  assert.equal(res.markdown.includes("<!-- inject -->"), false);
  assert.equal(res.markdown.includes("[Click](https://evil.test)"), false);
});

// 8. Static action.yml security invariants
await test("action.yml passes inputs strictly via env (no direct shell interpolation) and uses npm ci --ignore-scripts", async () => {
  const yml = readFileSync(join(rootDir, "action.yml"), "utf8");
  assert.equal(yml.includes("\u2014"), false, "action.yml must not contain em dashes");
  assert.ok(yml.includes("npm ci --ignore-scripts"));
  assert.ok(yml.includes("npm run build"));
  assert.ok(yml.includes('node "$GITHUB_ACTION_PATH/scripts/action.mjs"'));
  assert.ok(yml.includes("INPUT_URL: ${{ inputs.url }}"));

  // Confirm no run: line directly interpolates ${{ inputs.
  const lines = yml.split(/\r?\n/);
  let inRunBlock = false;
  let runIndent = 0;
  for (const line of lines) {
    const runMatch = /^(\s*)run:\s*(.*)$/.exec(line);
    if (runMatch) {
      const rest = runMatch[2].trim();
      assert.equal(
        rest.includes("${{ inputs."),
        false,
        `Found direct inputs interpolation in run: ${line}`,
      );
      if (rest === "|" || rest === ">") {
        inRunBlock = true;
        runIndent = runMatch[1].length;
      } else {
        inRunBlock = false;
      }
      continue;
    }
    if (inRunBlock) {
      if (line.trim() === "") continue;
      const indent = /^(\s*)/.exec(line)[1].length;
      if (indent <= runIndent) {
        inRunBlock = false;
      } else {
        assert.equal(
          line.includes("${{ inputs."),
          false,
          `Found direct inputs interpolation inside run block: ${line}`,
        );
      }
    }
  }
});

console.log(`\nALL ${passed} GITHUB ACTION TEST SUITES PASSED!`);
