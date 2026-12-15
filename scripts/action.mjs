#!/usr/bin/env node
/**
 * Zero-key GitHub Action runner for jeremy665/theseoagent-mcp.
 *
 * Reads all inputs exclusively from environment variables (INPUT_*), validates
 * the target URL as a public https:// endpoint, runs quickSeoAudit and
 * checkAiCrawlers in parallel, writes GITHUB_OUTPUT and GITHUB_STEP_SUMMARY,
 * optionally upserts a single sticky PR comment, and enforces CI gates.
 */

import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  AI_SEARCH_CRAWLERS,
  LocalToolError,
  checkAiCrawlers,
  quickSeoAudit,
} from "../dist/local-seo.js";
import { validatePublicUrl } from "../dist/safe-fetch.js";

export const COMMENT_MARKER = "<!-- theseoagent-seo-audit -->";
export const ACTION_UTM_URL =
  "https://www.theseoagent.ai/connect/mcp?utm_source=github_action&utm_medium=ci&utm_campaign=zero_key_audit";
const FOOTER_LINK = `Automated daily SEO & AEO monitoring + 23 hosted MCP tools: [The SEO Agent](${ACTION_UTM_URL})`;

const SEARCH_CRAWLER_SET = new Set(AI_SEARCH_CRAWLERS);

export function sanitizeMarkdownText(input, maxLen = 160) {
  if (input === null || input === undefined) return "";
  const cleaned = String(input)
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/`/g, "'")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 3))}...`;
}

export function sanitizeCodeSpanText(input, maxLen = 200) {
  if (input === null || input === undefined) return "";
  const cleaned = String(input)
    .replace(/[\x00-\x1f\x7f\s]/g, "")
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[`<>|\[\]]/g, "");
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 3))}...`;
}

function escapeWorkflowCommand(message) {
  return String(message)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

function parseStrictBoolean(rawValue, name, defaultValue) {
  const trimmed = (rawValue ?? "").trim().toLowerCase();
  if (trimmed === "") return defaultValue;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  throw new Error(
    `Invalid boolean input "${name}": expected "true" or "false", got "${sanitizeMarkdownText(trimmed, 40)}".`,
  );
}

function parseFailOnScore(rawValue) {
  const trimmed = (rawValue ?? "").trim();
  if (trimmed === "") return 0;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(
      `Invalid "fail-on-score" input: expected a number between 0 and 100, got "${sanitizeMarkdownText(trimmed, 40)}".`,
    );
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new Error(
      `Invalid "fail-on-score" input: expected a number between 0 and 100, got "${trimmed}".`,
    );
  }
  return num;
}

export function validateActionUrl(rawUrl) {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) {
    throw new Error('Required input "url" is missing or empty.');
  }
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new Error(
      'Invalid "url" input: URL must not contain whitespace or control characters.',
    );
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid "url" input: "${sanitizeMarkdownText(trimmed, 120)}" is not a valid URL.`,
    );
  }

  if (parsed.protocol !== "https:") {
    throw new Error(
      `Invalid "url" input: only public https:// URLs are allowed (got "${parsed.protocol}").`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      'Invalid "url" input: embedded username or password credentials are not allowed.',
    );
  }

  if (!parsed.hostname) {
    throw new Error('Invalid "url" input: URL is missing a hostname.');
  }

  return parsed.toString();
}

export function parseActionInputs(env = process.env) {
  return {
    url: validateActionUrl(env.INPUT_URL),
    failOnScore: parseFailOnScore(env.INPUT_FAIL_ON_SCORE),
    failOnBlockedAiBots: parseStrictBoolean(
      env.INPUT_FAIL_ON_BLOCKED_AI_BOTS,
      "fail-on-blocked-ai-bots",
      false,
    ),
    comment: parseStrictBoolean(env.INPUT_COMMENT, "comment", false),
    githubToken: (env.INPUT_GITHUB_TOKEN ?? "").trim(),
  };
}

export function formatGithubOutput(key, value) {
  if (!/^[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error(`Invalid GITHUB_OUTPUT key: "${key}"`);
  }
  const text = String(value ?? "");
  if (!text.includes("\n") && !text.includes("\r")) {
    return `${key}=${text}\n`;
  }
  const delimiter = `ghadelim_${randomBytes(12).toString("hex")}`;
  const safeBody = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return `${key}<<${delimiter}\n${safeBody}\n${delimiter}\n`;
}

export function writeGithubOutputs(outputPath, outputs) {
  if (!outputPath) return;
  let payload = "";
  for (const [key, value] of Object.entries(outputs)) {
    payload += formatGithubOutput(key, value);
  }
  appendFileSync(outputPath, payload, "utf8");
}

export function evaluateActionGates({
  score,
  verified,
  unverifiedReason,
  blockedSearchBots,
  failOnScore,
  failOnBlockedAiBots,
}) {
  const failures = [];
  if (failOnScore > 0 && score < failOnScore) {
    failures.push(
      `SEO score ${score}/100 is below fail-on-score threshold (${failOnScore}).`,
    );
  }
  if (failOnBlockedAiBots) {
    if (!verified) {
      failures.push(
        `robots.txt could not be verified (${sanitizeMarkdownText(unverifiedReason || "unreachable", 140)}); fail-on-blocked-ai-bots fails closed.`,
      );
    } else if (blockedSearchBots.length > 0) {
      failures.push(
        `Blocked AI search/retrieval crawlers detected: ${blockedSearchBots.join(", ")}.`,
      );
    }
  }
  return failures;
}

export function renderAuditMarkdown({
  audit,
  crawlers,
  blockedSearchBots,
  gateFailures,
}) {
  const verified = crawlers.robots_txt.verified === true;
  const searchCrawlers = crawlers.crawlers.filter((c) =>
    SEARCH_CRAWLER_SET.has(c.crawler),
  );
  const allowedSearchCount = searchCrawlers.filter(
    (c) => c.status === "allowed",
  ).length;

  const displayUrl = sanitizeCodeSpanText(audit.final_url || audit.url, 200);
  const robotsSummary = crawlers.robots_txt.accessible
    ? `Verified (HTTP ${crawlers.robots_txt.status})`
    : verified
      ? `Verified (HTTP ${crawlers.robots_txt.status}, default allow)`
      : `Unverified (${sanitizeMarkdownText(crawlers.robots_txt.unverified_reason || `HTTP ${crawlers.robots_txt.status ?? "unreachable"}`, 120)})`;

  const llmsSummary = crawlers.llms_txt.accessible
    ? `Live (${crawlers.llms_txt.line_count} lines)`
    : `Missing (HTTP ${crawlers.llms_txt.status ?? "unreachable"})`;

  const sitemapSummary = audit.sitemap_xml.accessible
    ? `Accessible (${audit.sitemap_xml.url_count_estimate} URLs)`
    : `Missing (HTTP ${audit.sitemap_xml.status ?? "unreachable"})`;

  const aiSearchSummary = verified
    ? blockedSearchBots.length === 0
      ? `${allowedSearchCount}/${searchCrawlers.length} allowed`
      : `${allowedSearchCount}/${searchCrawlers.length} allowed (blocked: ${blockedSearchBots.join(", ")})`
    : "Unverified (robots.txt could not be verified)";

  const gateSummary =
    gateFailures.length === 0
      ? "PASS"
      : `FAIL (${gateFailures.map((f) => sanitizeMarkdownText(f, 160)).join("; ")})`;

  const titleDisplay = audit.title.text
    ? `${sanitizeMarkdownText(audit.title.text, 90)} (${audit.title.length} chars)`
    : "(missing)";

  const lines = [
    COMMENT_MARKER,
    "## SEO & AI Crawler Audit",
    "",
    `**URL:** \`${displayUrl}\` | **Score:** **${audit.score_100}/100** | **HTTP:** \`${audit.http_status}\` | **TTFB:** \`${audit.ttfb_ms}ms\` | **Gate:** ${gateFailures.length === 0 ? "**PASS**" : "**FAIL**"}`,
    "",
    "### Summary",
    "",
    "| Metric | Result |",
    "| --- | --- |",
    `| SEO Score | ${audit.score_100}/100 (${audit.issue_counts.critical} critical, ${audit.issue_counts.warning} warnings, ${audit.issue_counts.pass} passed) |`,
    `| Gate Status | ${gateSummary} |`,
    `| HTTP Status | ${audit.http_status} (${audit.redirect_count} redirects) |`,
    `| TTFB | ${audit.ttfb_ms}ms |`,
    `| Title | ${titleDisplay} |`,
    `| Visible Words | ${audit.word_count} |`,
    `| robots.txt | ${robotsSummary} |`,
    `| llms.txt | ${llmsSummary} |`,
    `| sitemap.xml | ${sitemapSummary} |`,
    `| AI Search Crawlers | ${aiSearchSummary} |`,
    "",
    "### Top Issues",
    "",
  ];

  const nonPassIssues = [
    ...audit.issues.filter((i) => i.severity === "critical"),
    ...audit.issues.filter((i) => i.severity === "warning"),
  ].slice(0, 10);

  if (nonPassIssues.length === 0) {
    lines.push("No critical or warning SEO issues detected.");
  } else {
    lines.push("| Severity | Check | Detail |");
    lines.push("| --- | --- | --- |");
    for (const issue of nonPassIssues) {
      const sev = issue.severity === "critical" ? "CRITICAL" : "WARNING";
      lines.push(
        `| ${sev} | ${sanitizeMarkdownText(issue.check, 50)} | ${sanitizeMarkdownText(issue.detail, 160)} |`,
      );
    }
  }

  lines.push("");
  lines.push("### AI Crawlers (RFC 9309)");
  lines.push("");
  lines.push("| Crawler | Vendor | Role | Status | Rule |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const c of crawlers.crawlers) {
    const role = SEARCH_CRAWLER_SET.has(c.crawler)
      ? "Search/Retrieval"
      : "Training/Control";
    const statusLabel =
      c.status === "allowed"
        ? "ALLOWED"
        : c.status === "blocked"
          ? "BLOCKED"
          : "UNVERIFIED";
    lines.push(
      `| ${sanitizeMarkdownText(c.crawler, 40)} | ${sanitizeMarkdownText(c.vendor, 30)} | ${role} | ${statusLabel} | ${sanitizeMarkdownText(c.matched_rule ?? "", 120)} |`,
    );
  }

  lines.push("");
  lines.push("---");
  lines.push(FOOTER_LINK);
  lines.push("");

  return lines.join("\n");
}

export async function upsertPrComment({
  body,
  token,
  env = process.env,
  fetchImpl = globalThis.fetch,
  warn = (msg) => process.stderr.write(`::warning::${escapeWorkflowCommand(msg)}\n`),
}) {
  const eventName = (env.GITHUB_EVENT_NAME ?? "").trim();
  if (eventName !== "pull_request" && eventName !== "pull_request_target") {
    return {
      ok: true,
      skipped: true,
      reason: `Event "${eventName || "unknown"}" is not a pull_request event.`,
    };
  }

  if (!token) {
    const msg = "Skipping PR comment: github-token input was not provided.";
    warn(msg);
    return { ok: false, skipped: true, reason: msg };
  }

  const repo = (env.GITHUB_REPOSITORY ?? "").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    const msg = "Skipping PR comment: GITHUB_REPOSITORY is missing or invalid.";
    warn(msg);
    return { ok: false, skipped: true, reason: msg };
  }

  const eventPath = (env.GITHUB_EVENT_PATH ?? "").trim();
  if (!eventPath) {
    const msg = "Skipping PR comment: GITHUB_EVENT_PATH is not set.";
    warn(msg);
    return { ok: false, skipped: true, reason: msg };
  }

  let prNumber = null;
  try {
    const eventJson = JSON.parse(readFileSync(eventPath, "utf8"));
    const candidate = eventJson?.pull_request?.number;
    if (
      typeof candidate === "number" &&
      Number.isInteger(candidate) &&
      candidate > 0
    ) {
      prNumber = candidate;
    }
  } catch (err) {
    const msg = `Skipping PR comment: failed to read GITHUB_EVENT_PATH (${err instanceof Error ? err.message : String(err)}).`;
    warn(msg);
    return { ok: false, skipped: true, reason: msg };
  }

  if (!prNumber) {
    const msg = "Skipping PR comment: pull_request.number not found in event payload.";
    warn(msg);
    return { ok: false, skipped: true, reason: msg };
  }

  const apiBase = (env.GITHUB_API_URL || "https://api.github.com").replace(
    /\/+$/,
    "",
  );
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "theseoagent-mcp-action",
  };

  try {
    let existingId = null;
    for (let page = 1; page <= 10; page++) {
      const listUrl = `${apiBase}/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`;
      const listRes = await fetchImpl(listUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(15_000),
      });

      if (!listRes.ok) {
        const msg = `Could not list PR comments (HTTP ${listRes.status}); skipping sticky comment (check pull-requests: write permission or fork PR restrictions).`;
        warn(msg);
        return { ok: false, skipped: false, status: listRes.status, reason: msg };
      }

      const comments = await listRes.json();
      if (!Array.isArray(comments) || comments.length === 0) break;

      const found = comments.find(
        (c) =>
          c &&
          typeof c.id === "number" &&
          typeof c.body === "string" &&
          c.body.includes(COMMENT_MARKER),
      );
      if (found) {
        existingId = found.id;
        break;
      }
      if (comments.length < 100) break;
    }

    if (existingId !== null) {
      const patchUrl = `${apiBase}/repos/${repo}/issues/comments/${existingId}`;
      const patchRes = await fetchImpl(patchUrl, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!patchRes.ok) {
        const msg = `Could not update existing PR comment #${existingId} (HTTP ${patchRes.status}); continuing without failing audit.`;
        warn(msg);
        return { ok: false, skipped: false, status: patchRes.status, reason: msg };
      }
      return { ok: true, skipped: false, action: "updated", commentId: existingId };
    }

    const postUrl = `${apiBase}/repos/${repo}/issues/${prNumber}/comments`;
    const postRes = await fetchImpl(postUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ body }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!postRes.ok) {
      const msg = `Could not create PR comment (HTTP ${postRes.status}); check pull-requests: write permission or fork PR restrictions. Continuing without failing audit.`;
      warn(msg);
      return { ok: false, skipped: false, status: postRes.status, reason: msg };
    }
    const created = await postRes.json().catch(() => ({}));
    return {
      ok: true,
      skipped: false,
      action: "created",
      commentId: typeof created?.id === "number" ? created.id : null,
    };
  } catch (err) {
    const msg = `PR comment request failed (${err instanceof Error ? err.message : String(err)}); continuing without failing audit.`;
    warn(msg);
    return { ok: false, skipped: false, reason: msg };
  }
}

export async function runAction(env = process.env, deps = {}) {
  const stdout = deps.stdout ?? ((s) => process.stdout.write(s));
  const stderr = deps.stderr ?? ((s) => process.stderr.write(s));
  const auditFn = deps.quickSeoAudit ?? quickSeoAudit;
  const crawlersFn = deps.checkAiCrawlers ?? checkAiCrawlers;
  const validateUrlFn = deps.validatePublicUrl ?? validatePublicUrl;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

  let inputs;
  try {
    inputs = parseActionInputs(env);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    stderr(`::error::${escapeWorkflowCommand(msg)}\n`);
    return { exitCode: 1, error: msg };
  }

  // Upfront SSRF check when using the default real fetch path.
  if (!deps.skipPublicUrlCheck) {
    const publicCheck = await validateUrlFn(inputs.url);
    if (!publicCheck.ok) {
      const msg = `URL validation failed (${publicCheck.reason}): ${publicCheck.message}`;
      stderr(`::error::${escapeWorkflowCommand(msg)}\n`);
      return { exitCode: 1, error: msg };
    }
  }

  let audit;
  let crawlers;
  try {
    [audit, crawlers] = await Promise.all([
      auditFn(inputs.url),
      crawlersFn(inputs.url),
    ]);
  } catch (err) {
    const msg =
      err instanceof LocalToolError
        ? `Audit failed (${err.code}): ${err.message}`
        : `Audit failed: ${err instanceof Error ? err.message : String(err)}`;
    stderr(`::error::${escapeWorkflowCommand(msg)}\n`);
    return { exitCode: 1, error: msg };
  }

  const verified = crawlers.robots_txt.verified === true;
  const blockedSearchBots = crawlers.crawlers
    .filter((c) => c.status === "blocked" && SEARCH_CRAWLER_SET.has(c.crawler))
    .map((c) => c.crawler);

  const outputs = {
    score: String(audit.score_100),
    "blocked-count": String(blockedSearchBots.length),
    "blocked-bots": blockedSearchBots.join(","),
    verified: verified ? "true" : "false",
  };

  const gateFailures = evaluateActionGates({
    score: audit.score_100,
    verified,
    unverifiedReason: crawlers.robots_txt.unverified_reason,
    blockedSearchBots,
    failOnScore: inputs.failOnScore,
    failOnBlockedAiBots: inputs.failOnBlockedAiBots,
  });

  writeGithubOutputs(env.GITHUB_OUTPUT, outputs);

  const markdown = renderAuditMarkdown({
    audit,
    crawlers,
    blockedSearchBots,
    gateFailures,
  });

  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`, "utf8");
  }

  let commentResult = null;
  if (inputs.comment) {
    commentResult = await upsertPrComment({
      body: markdown,
      token: inputs.githubToken,
      env,
      fetchImpl,
      warn: (msg) => stderr(`::warning::${escapeWorkflowCommand(msg)}\n`),
    });
  }

  stdout(
    `SEO Audit: ${sanitizeCodeSpanText(audit.final_url, 200)} | score=${outputs.score}/100 | http=${audit.http_status} | ttfb=${audit.ttfb_ms}ms | robots_verified=${outputs.verified} | blocked_search_bots=${outputs["blocked-count"]}${outputs["blocked-bots"] ? ` (${outputs["blocked-bots"]})` : ""}\n`,
  );

  if (gateFailures.length > 0) {
    for (const reason of gateFailures) {
      stderr(`::error::${escapeWorkflowCommand(reason)}\n`);
    }
    return { exitCode: 1, outputs, markdown, gateFailures, commentResult };
  }

  return { exitCode: 0, outputs, markdown, gateFailures, commentResult };
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  runAction(process.env)
    .then((res) => {
      process.exit(res.exitCode);
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`::error::${escapeWorkflowCommand(msg)}\n`);
      process.exit(1);
    });
}
