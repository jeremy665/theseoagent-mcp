/**
 * 1-command CLI mode for theseoagent-mcp v2.1.0:
 *   theseoagent-mcp audit <url> [--json]
 *   theseoagent-mcp ai-check <url> [--json]
 *   theseoagent-mcp compare <url> <comp1> [comp2] [comp3] [--json]
 *   theseoagent-mcp connect [domain] [--no-browser] [--no-save] [--json]
 *   theseoagent-mcp status [--json]
 *   theseoagent-mcp disconnect [--json]
 *   theseoagent-mcp --help | --version
 *
 * When invoked with no args (or "serve"), src/index.ts starts the stdio MCP server instead.
 */

import {
  normalizeDomainArg,
  runConnectCommand,
  runDisconnectCommand,
  runStatusCommand,
} from "./connect.js";
import {
  type AiCrawlersCheckResult,
  type CompareSeoPagesResult,
  LocalToolError,
  type PageAuditSnapshot,
  type QuickSeoAuditResult,
  checkAiCrawlers,
  compareSeoPages,
  quickSeoAudit,
} from "./local-seo.js";

const CLI_UTM_QUERY =
  "utm_source=mcp_cli&utm_medium=cli&utm_campaign=zero_key_audit";
export const CLI_API_KEYS_URL = `https://www.theseoagent.ai/settings/api-keys?${CLI_UTM_QUERY}`;
export const CLI_CONNECT_MCP_URL = `https://www.theseoagent.ai/connect/mcp?${CLI_UTM_QUERY}`;

function pad(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width);
  return text + " ".repeat(width - text.length);
}

function truncate(text: string | null, maxLen: number): string {
  if (!text) return "(none)";
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

function formatSigned(val: number | null, suffix = ""): string {
  if (val === null) return "n/a";
  return `${val > 0 ? "+" : ""}${val}${suffix}`;
}

function shortHost(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname && u.pathname !== "/" ? u.pathname : "";
    return `${u.hostname}${path}`.slice(0, 26);
  } catch {
    return rawUrl.slice(0, 26);
  }
}

export function formatHelp(version: string): string {
  return [
    `theseoagent-mcp v${version}`,
    "Free local SEO/AEO audits + 23 hosted workspace MCP tools for The SEO Agent.",
    "",
    "USAGE:",
    "  theseoagent-mcp                               Start stdio MCP server (26 tools)",
    "  theseoagent-mcp serve                         Start stdio MCP server (26 tools)",
    "  theseoagent-mcp audit <url> [--json]          Run local technical & on-page SEO audit",
    "  theseoagent-mcp ai-check <url> [--json]       Check 9 AI crawlers, llms.txt & AEO schema",
    "  theseoagent-mcp compare <url> <c1> [c2] [c3] [--json]",
    "                                                Compare your page against 1-3 competitors",
    "  theseoagent-mcp connect [domain]              Connect workspace via 1-click browser approval",
    "                                                Flags: --no-browser, --no-save, --json",
    "  theseoagent-mcp status [--json]               Show workspace connection status",
    "  theseoagent-mcp disconnect [--json]           Remove locally saved credentials",
    "  theseoagent-mcp --version                     Print version",
    "  theseoagent-mcp --help                        Show this help",
    "",
    "ZERO-KEY LOCAL MODE:",
    "  audit, ai-check, and compare run locally with zero API key and zero signup.",
    "",
    "MCP SETUP:",
    "  1-Command Connect: npx -y theseoagent-mcp connect yoursite.com",
    "  Claude Code:       claude mcp add theseoagent -- npx -y theseoagent-mcp",
    "  Hosted OAuth:      https://claude.ai/directory/connectors/the-seo-agent",
    `  API Keys:          ${CLI_API_KEYS_URL} (or set THESEOAGENT_API_KEY)`,
    `  Connect MCP:       ${CLI_CONNECT_MCP_URL}`,
  ].join("\n");
}

export function formatAuditReport(res: QuickSeoAuditResult): string {
  const lines: string[] = [];
  lines.push(`SEO AUDIT REPORT: ${res.final_url}`);
  lines.push("=".repeat(72));
  lines.push(
    `Score: ${res.score_100}/100  |  HTTP ${res.http_status}  |  TTFB: ${res.ttfb_ms}ms  |  Redirects: ${res.redirect_count}`,
  );
  lines.push(
    `Checks: ${res.issue_counts.critical} critical, ${res.issue_counts.warning} warnings, ${res.issue_counts.pass} passed`,
  );
  lines.push("");
  lines.push("ON-PAGE SUMMARY");
  lines.push(
    `  ${pad(`Title (${res.title.length}):`, 18)} ${truncate(res.title.text, 72)}`,
  );
  lines.push(
    `  ${pad(`Meta Desc (${res.meta_description.length}):`, 18)} ${truncate(res.meta_description.text, 72)}`,
  );
  lines.push(
    `  ${pad("Canonical:", 18)} ${res.canonical.url ?? "(missing)"}${res.canonical.matches_final_url === false ? " [differs from final URL]" : ""}`,
  );
  lines.push(
    `  ${pad("Indexability:", 18)} ${res.robots_directives.noindex ? "BLOCKED (noindex)" : "Indexable"}${res.robots_directives.nofollow ? ", nofollow" : ""}`,
  );
  lines.push(
    `  ${pad("Headings:", 18)} ${res.h1.count} H1, ${res.h2.count} H2${res.h1.texts[0] ? ` (H1: "${truncate(res.h1.texts[0], 50)}")` : ""}`,
  );
  lines.push(`  ${pad("Word Count:", 18)} ${res.word_count} visible words`);
  lines.push(
    `  ${pad("Links:", 18)} ${res.links.internal_count} internal, ${res.links.external_count} external`,
  );
  lines.push(
    `  ${pad("Open Graph:", 18)} ${res.open_graph.complete ? "Complete (title, description, image)" : "Incomplete"}`,
  );
  lines.push(
    `  ${pad("JSON-LD Schema:", 18)} ${res.jsonld_types.length > 0 ? res.jsonld_types.join(", ") : "(none)"}`,
  );
  lines.push(
    `  ${pad("robots.txt:", 18)} ${res.robots_txt.accessible ? `OK (HTTP ${res.robots_txt.status})` : `Missing/Error (HTTP ${res.robots_txt.status ?? "err"})`}`,
  );
  lines.push(
    `  ${pad("sitemap.xml:", 18)} ${res.sitemap_xml.accessible ? `OK (${res.sitemap_xml.url_count_estimate} URLs, newest lastmod: ${res.sitemap_xml.newest_lastmod ?? "none"})` : `Missing/Error (HTTP ${res.sitemap_xml.status ?? "err"})`}`,
  );
  lines.push("");
  lines.push("ISSUES & CHECKS");
  for (const severity of ["critical", "warning", "pass"] as const) {
    const group = res.issues.filter((i) => i.severity === severity);
    for (const item of group) {
      const badge =
        severity === "critical"
          ? "[CRIT]"
          : severity === "warning"
            ? "[WARN]"
            : "[PASS]";
      lines.push(`  ${badge} ${pad(item.check, 24)} ${item.detail}`);
    }
  }
  lines.push("");
  const auditedHost = normalizeDomainArg(res.final_url);
  lines.push(`Workspace upgrade: ${res.workspace_upgrade.note}`);
  lines.push(
    `Connect this site: npx theseoagent-mcp connect${auditedHost ? ` ${auditedHost}` : ""}`,
  );
  lines.push(`Connect & API keys: ${CLI_CONNECT_MCP_URL}`);
  return lines.join("\n");
}

export function formatAiCheckReport(res: AiCrawlersCheckResult): string {
  const lines: string[] = [];
  lines.push(`AI CRAWLERS & AEO CHECK: ${res.final_url}`);
  lines.push("=".repeat(72));
  const crawlerHeadline = res.robots_txt.verified
    ? `AI Crawlers Allowed: ${res.summary.allowed_count}/${res.summary.total_crawlers}`
    : `AI Crawlers: UNVERIFIED (${res.summary.unverified_count}/${res.summary.total_crawlers})`;
  const robotsHeadline = res.robots_txt.accessible
    ? `HTTP ${res.robots_txt.status}`
    : res.robots_txt.verified
      ? `HTTP ${res.robots_txt.status} (default allow)`
      : `UNVERIFIED (HTTP ${res.robots_txt.status ?? "err"})`;
  lines.push(
    `${crawlerHeadline}  |  robots.txt: ${robotsHeadline}  |  llms.txt: ${res.llms_txt.accessible ? `LIVE (${res.llms_txt.line_count} lines)` : "Missing"}`,
  );
  lines.push("");
  lines.push(
    `  ${pad("CRAWLER", 19)} ${pad("VENDOR", 12)} ${pad("STATUS", 12)} MATCHED RULE`,
  );
  lines.push("  " + "-".repeat(70));
  for (const c of res.crawlers) {
    const statusLabel =
      c.status === "allowed"
        ? "ALLOW"
        : c.status === "blocked"
          ? "BLOCK"
          : "UNVERIFIED";
    lines.push(
      `  ${pad(c.crawler, 19)} ${pad(c.vendor, 12)} ${pad(statusLabel, 12)} ${c.matched_rule ?? ""}`,
    );
  }
  lines.push("");
  lines.push("AEO SIGNALS");
  lines.push(
    `  llms.txt:        ${res.llms_txt.accessible ? `Accessible (${res.llms_txt.line_count} lines)` : `Not found (HTTP ${res.llms_txt.status ?? "err"})`}`,
  );
  lines.push(
    `  sitemap.xml:     ${res.sitemap_xml.accessible ? `Accessible (${res.sitemap_xml.url_count_estimate} URLs, newest lastmod: ${res.sitemap_xml.newest_lastmod ?? "none"})` : `Not found (HTTP ${res.sitemap_xml.status ?? "err"})`}`,
  );
  lines.push(
    `  AEO Schemas:     Present: ${res.aeo_schemas.present.length > 0 ? res.aeo_schemas.present.join(", ") : "(none)"}`,
  );
  lines.push(
    `                   Missing: ${res.aeo_schemas.missing.length > 0 ? res.aeo_schemas.missing.join(", ") : "(none)"}`,
  );
  if (res.aeo_schemas.all_jsonld_types.length > 0) {
    lines.push(
      `  All JSON-LD:     ${res.aeo_schemas.all_jsonld_types.join(", ")}`,
    );
  }
  lines.push("");
  lines.push("RECOMMENDATIONS");
  for (const rec of res.recommendations) {
    lines.push(`  - ${rec}`);
  }
  lines.push("");
  const checkedHost = normalizeDomainArg(res.final_url);
  lines.push(`Workspace upgrade: ${res.workspace_upgrade.note}`);
  lines.push(
    `Connect this site: npx theseoagent-mcp connect${checkedHost ? ` ${checkedHost}` : ""}`,
  );
  lines.push(`Connect & API keys: ${CLI_CONNECT_MCP_URL}`);
  return lines.join("\n");
}

export function formatCompareReport(res: CompareSeoPagesResult): string {
  const lines: string[] = [];
  const validComps = res.competitors.filter(
    (c): c is PageAuditSnapshot => !("error" in c),
  );
  const failedComps = res.competitors.filter((c) => "error" in c);

  lines.push(`SEO PAGE COMPARISON: ${res.your_page.final_url}`);
  lines.push("=".repeat(78));

  const colW = 18;
  const metricW = 18;
  const headerCells = [
    pad("METRIC", metricW),
    pad("YOU", colW),
    ...validComps.map((c, idx) => pad(`COMP ${idx + 1}`, colW)),
  ];
  lines.push(headerCells.join(" "));
  lines.push("-".repeat(headerCells.join(" ").length));

  const row = (label: string, yourVal: string, compVals: string[]) => {
    lines.push(
      [
        pad(label, metricW),
        pad(yourVal, colW),
        ...compVals.map((v) => pad(v, colW)),
      ].join(" "),
    );
  };

  row(
    "URL",
    shortHost(res.your_page.final_url),
    validComps.map((c) => shortHost(c.final_url)),
  );
  row(
    "Score (0-100)",
    String(res.your_page.score_100),
    validComps.map((c) => String(c.score_100)),
  );
  row(
    "TTFB (ms)",
    `${res.your_page.ttfb_ms}ms`,
    validComps.map((c) => `${c.ttfb_ms}ms`),
  );
  row(
    "Word Count",
    String(res.your_page.word_count),
    validComps.map((c) => String(c.word_count)),
  );
  row(
    "Title Length",
    `${res.your_page.title.length} ch`,
    validComps.map((c) => `${c.title.length} ch`),
  );
  row(
    "Meta Desc Len",
    `${res.your_page.meta_description.length} ch`,
    validComps.map((c) => `${c.meta_description.length} ch`),
  );
  row(
    "H1 / H2",
    `${res.your_page.h1_count} / ${res.your_page.h2_count}`,
    validComps.map((c) => `${c.h1_count} / ${c.h2_count}`),
  );
  row(
    "Canonical OK",
    res.your_page.canonical.matches_final_url ? "Yes" : "No",
    validComps.map((c) => (c.canonical.matches_final_url ? "Yes" : "No")),
  );
  row(
    "JSON-LD Count",
    String(res.your_page.jsonld_types.length),
    validComps.map((c) => String(c.jsonld_types.length)),
  );
  row(
    "Int / Ext Links",
    `${res.your_page.internal_links} / ${res.your_page.external_links}`,
    validComps.map((c) => `${c.internal_links} / ${c.external_links}`),
  );

  if (failedComps.length > 0) {
    lines.push("");
    lines.push("FAILED COMPETITOR FETCHES");
    for (const fc of failedComps) {
      if ("error" in fc) lines.push(`  - ${fc.url}: ${fc.error}`);
    }
  }

  lines.push("");
  lines.push("DELTAS VS COMPETITOR AVERAGE");
  lines.push(
    `  Score Delta:     ${formatSigned(res.comparison.score_delta.delta_vs_avg)} pts (you ${res.comparison.score_delta.your_score} vs avg ${res.comparison.score_delta.competitor_avg_score ?? "n/a"})`,
  );
  lines.push(
    `  Word Count:      ${formatSigned(res.comparison.word_count_delta.delta_vs_avg)} words (you ${res.comparison.word_count_delta.your_words} vs avg ${res.comparison.word_count_delta.competitor_avg_words ?? "n/a"})`,
  );
  lines.push(
    `  H2 Depth:        ${formatSigned(res.comparison.heading_depth.h2_delta_vs_avg)} H2s (you ${res.comparison.heading_depth.your_h2_count} vs avg ${res.comparison.heading_depth.competitor_avg_h2_count ?? "n/a"})`,
  );
  lines.push(
    `  TTFB Latency:    ${formatSigned(res.comparison.latency_ms.delta_vs_avg, "ms")} (you ${res.comparison.latency_ms.your_ttfb_ms}ms vs avg ${res.comparison.latency_ms.competitor_avg_ttfb_ms ?? "n/a"}ms)`,
  );
  lines.push(
    `  Missing Schema:  ${res.comparison.missing_schema_types.length > 0 ? res.comparison.missing_schema_types.map((s) => s.schema_type).join(", ") : "(none)"}`,
  );
  lines.push("");
  lines.push("PRIORITY GAPS");
  for (const gap of res.comparison.priority_gaps) {
    lines.push(`  - ${gap}`);
  }
  lines.push("");
  const comparedHost = normalizeDomainArg(res.your_page.final_url);
  lines.push(`Workspace upgrade: ${res.workspace_upgrade.note}`);
  lines.push(
    `Connect this site: npx theseoagent-mcp connect${comparedHost ? ` ${comparedHost}` : ""}`,
  );
  lines.push(`Connect & API keys: ${CLI_CONNECT_MCP_URL}`);
  return lines.join("\n");
}

export async function runCli(argv: string[], version: string): Promise<number> {
  const first = argv[0];

  if (first === "--help" || first === "-h" || first === "help") {
    process.stdout.write(`${formatHelp(version)}\n`);
    return 0;
  }

  if (first === "--version" || first === "-v") {
    process.stdout.write(`${version}\n`);
    return 0;
  }

  const jsonFlag = argv.includes("--json");
  const positionals = argv.slice(1).filter((arg) => arg !== "--json");

  const printError = (code: string, message: string): number => {
    if (jsonFlag) {
      process.stdout.write(
        `${JSON.stringify({ error: { code, message } }, null, 2)}\n`,
      );
    } else {
      process.stderr.write(`Error (${code}): ${message}\n`);
    }
    return 1;
  };

  try {
    if (first === "connect") {
      const rest = argv.slice(1);
      let domainArg: string | undefined;
      let agentName: string | undefined;
      let noBrowser = false;
      let noSave = false;
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i]!;
        if (arg === "--json") continue;
        if (arg === "--no-browser") {
          noBrowser = true;
          continue;
        }
        if (arg === "--no-save") {
          noSave = true;
          continue;
        }
        if (arg === "--name" && rest[i + 1]) {
          agentName = rest[++i]!;
          continue;
        }
        if (arg.startsWith("-")) {
          return printError(
            "invalid_flag",
            `Unknown flag "${arg}". Usage: theseoagent-mcp connect [domain] [--no-browser] [--no-save] [--json]`,
          );
        }
        if (!domainArg) {
          domainArg = arg;
        }
      }
      return await runConnectCommand(
        {
          domain: domainArg,
          agentName,
          noBrowser,
          noSave,
          json: jsonFlag,
        },
        version,
      );
    }

    if (first === "status") {
      return runStatusCommand(jsonFlag);
    }

    if (first === "disconnect" || first === "logout") {
      return runDisconnectCommand(jsonFlag);
    }

    if (first === "audit") {
      const targetUrl = positionals[0];
      if (!targetUrl) {
        return printError(
          "missing_argument",
          "Usage: theseoagent-mcp audit <url> [--json]",
        );
      }
      const result = await quickSeoAudit(targetUrl);
      process.stdout.write(
        jsonFlag
          ? `${JSON.stringify(result, null, 2)}\n`
          : `${formatAuditReport(result)}\n`,
      );
      return 0;
    }

    if (first === "ai-check") {
      const targetUrl = positionals[0];
      if (!targetUrl) {
        return printError(
          "missing_argument",
          "Usage: theseoagent-mcp ai-check <url> [--json]",
        );
      }
      const result = await checkAiCrawlers(targetUrl);
      process.stdout.write(
        jsonFlag
          ? `${JSON.stringify(result, null, 2)}\n`
          : `${formatAiCheckReport(result)}\n`,
      );
      return 0;
    }

    if (first === "compare") {
      const targetUrl = positionals[0];
      const competitors = positionals.slice(1);
      if (!targetUrl || competitors.length < 1 || competitors.length > 3) {
        return printError(
          "invalid_arguments",
          "Usage: theseoagent-mcp compare <url> <comp1> [comp2] [comp3] [--json]",
        );
      }
      const result = await compareSeoPages(targetUrl, competitors);
      process.stdout.write(
        jsonFlag
          ? `${JSON.stringify(result, null, 2)}\n`
          : `${formatCompareReport(result)}\n`,
      );
      return 0;
    }

    if (first === "connect") {
      const rest = argv.slice(1);
      let domainArg: string | undefined;
      let agentName: string | undefined;
      let noBrowser = false;
      let noSave = false;
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i]!;
        if (arg === "--json") continue;
        if (arg === "--no-browser") {
          noBrowser = true;
          continue;
        }
        if (arg === "--no-save") {
          noSave = true;
          continue;
        }
        if (arg === "--name" && rest[i + 1]) {
          agentName = rest[++i]!;
          continue;
        }
        if (arg.startsWith("-")) {
          return printError(
            "invalid_flag",
            `Unknown flag "${arg}". Usage: theseoagent-mcp connect [domain] [--no-browser] [--no-save] [--json]`,
          );
        }
        if (!domainArg) {
          domainArg = arg;
        }
      }
      return await runConnectCommand(
        {
          domain: domainArg,
          agentName,
          noBrowser,
          noSave,
          json: jsonFlag,
        },
        version,
      );
    }

    if (first === "status") {
      return runStatusCommand(jsonFlag);
    }

    if (first === "disconnect" || first === "logout") {
      return runDisconnectCommand(jsonFlag);
    }

    process.stderr.write(
      `Unknown command: ${first}\n\n${formatHelp(version)}\n`,
    );
    return 1;
  } catch (err) {
    if (err instanceof LocalToolError) {
      return printError(err.code, err.message);
    }
    return printError(
      "unexpected_error",
      err instanceof Error ? err.message : String(err),
    );
  }
}
