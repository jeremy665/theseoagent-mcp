/**
 * Free zero-key local SEO & AEO inspection tools:
 * 1. quick_seo_audit
 * 2. check_ai_crawlers
 * 3. compare_seo_pages
 *
 * Runs completely locally in Node using safeFetch (SSRF-protected, 15s timeout, 2MB cap).
 * Zero API key, zero signup, zero server cost.
 */

import {
  type RedirectHop,
  type SafeFetchFailureReason,
  type SafeFetchOptions,
  type SafeFetchResult,
  safeFetch,
} from "./safe-fetch.js";

export type SafeFetcher = (
  url: string,
  options?: SafeFetchOptions,
) => Promise<SafeFetchResult>;

export interface LocalToolOptions {
  fetcher?: SafeFetcher;
}

export const WORKSPACE_UPGRADE = {
  note: "For live Google Search Console clicks, measured search volume, full-site crawls, and CMS publishing, connect a workspace via OAuth in Claude (https://claude.ai/directory/connectors/the-seo-agent), ChatGPT (https://www.theseoagent.ai/go/chatgpt-plugin), or set THESEOAGENT_API_KEY.",
  hosted_mcp: "https://www.theseoagent.ai/mcp",
} as const;

export const CLAUDE_CONNECTOR_GO_URL =
  "https://www.theseoagent.ai/go/claude-connector";
export const CHATGPT_PLUGIN_GO_URL =
  "https://www.theseoagent.ai/go/chatgpt-plugin";

export type LocalSeoToolName =
  | "quick_seo_audit"
  | "check_ai_crawlers"
  | "compare_seo_pages";

export interface ContextualNextAction {
  tool: LocalSeoToolName;
  domain: string | null;
  summary: string;
  cli_command: string;
  recommended_hosted_tools: readonly string[];
  hosted_mcp: string;
  claude_connector: string;
  chatgpt_plugin: string;
}

const DISALLOWED_CONNECT_HOSTS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "acme.com",
  "acme.io",
  "mysite.com",
  "yoursite.com",
  "yourdomain.com",
  "domain.com",
  "website.com",
  "test.com",
  "demo.com",
  "foo.com",
  "bar.com",
  "theseoagent.ai",
  "stripe.com",
  "linear.app",
]);

const DISALLOWED_CONNECT_TLDS = new Set([
  "local",
  "localhost",
  "internal",
  "invalid",
  "test",
  "example",
  "arpa",
]);

const VALID_PUBLIC_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Extract a clean public domain suitable for `npx theseoagent-mcp connect <domain>`.
 * Returns null for sample/placeholder/self domains, localhost, reserved TLDs,
 * and IP literals so follow-up commands never suggest connecting junk domains.
 */
export function extractConnectableDomain(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
  if (!host || host.length > 253 || !VALID_PUBLIC_HOST_RE.test(host)) {
    return null;
  }
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  // Reject IPv4 literals (all-numeric TLD) and reserved local/test TLDs.
  if (!/^[a-z]{2,}$/.test(tld) || DISALLOWED_CONNECT_TLDS.has(tld)) {
    return null;
  }
  if (
    DISALLOWED_CONNECT_HOSTS.has(host) ||
    Array.from(DISALLOWED_CONNECT_HOSTS).some((blocked) =>
      host.endsWith(`.${blocked}`),
    )
  ) {
    return null;
  }
  return host;
}

export function buildContextualNextAction(
  tool: LocalSeoToolName,
  finalUrl: string,
): ContextualNextAction {
  const domain = extractConnectableDomain(finalUrl);
  const targetLabel = domain ?? "your site";
  const cliCommand = domain
    ? `npx theseoagent-mcp connect ${domain}`
    : "npx theseoagent-mcp connect";

  if (tool === "quick_seo_audit") {
    return {
      tool,
      domain,
      summary: `Run a full-site crawl and prioritized technical fix plan for ${targetLabel}.`,
      cli_command: cliCommand,
      recommended_hosted_tools: [
        "start_site_audit",
        "get_site_audit",
        "get_seo_opportunities",
      ],
      hosted_mcp: WORKSPACE_UPGRADE.hosted_mcp,
      claude_connector: CLAUDE_CONNECTOR_GO_URL,
      chatgpt_plugin: CHATGPT_PLUGIN_GO_URL,
    };
  }

  if (tool === "check_ai_crawlers") {
    return {
      tool,
      domain,
      summary: `Measure live AI search citations and competitor visibility for ${targetLabel}.`,
      cli_command: cliCommand,
      recommended_hosted_tools: ["get_ai_visibility", "get_workspace_status"],
      hosted_mcp: WORKSPACE_UPGRADE.hosted_mcp,
      claude_connector: CLAUDE_CONNECTOR_GO_URL,
      chatgpt_plugin: CHATGPT_PLUGIN_GO_URL,
    };
  }

  return {
    tool,
    domain,
    summary: `Research missing keywords and prepare an SEO content brief for ${targetLabel}.`,
    cli_command: cliCommand,
    recommended_hosted_tools: [
      "research_keywords",
      "get_article_brief",
      "add_to_plan",
    ],
    hosted_mcp: WORKSPACE_UPGRADE.hosted_mcp,
    claude_connector: CLAUDE_CONNECTOR_GO_URL,
    chatgpt_plugin: CHATGPT_PLUGIN_GO_URL,
  };
}

export interface AiCrawlerSpec {
  name: string;
  vendor: string;
  purpose: string;
}

export const AI_CRAWLERS: readonly AiCrawlerSpec[] = [
  {
    name: "OAI-SearchBot",
    vendor: "OpenAI",
    purpose: "ChatGPT Search indexing",
  },
  {
    name: "ChatGPT-User",
    vendor: "OpenAI",
    purpose: "ChatGPT live user browsing",
  },
  { name: "GPTBot", vendor: "OpenAI", purpose: "OpenAI model training" },
  {
    name: "Claude-SearchBot",
    vendor: "Anthropic",
    purpose: "Claude Search indexing",
  },
  {
    name: "Claude-User",
    vendor: "Anthropic",
    purpose: "Claude live user browsing",
  },
  {
    name: "ClaudeBot",
    vendor: "Anthropic",
    purpose: "Anthropic training & indexing",
  },
  {
    name: "PerplexityBot",
    vendor: "Perplexity",
    purpose: "Perplexity Search indexing",
  },
  {
    name: "Google-Extended",
    vendor: "Google",
    purpose: "Google Gemini & AI data control",
  },
  {
    name: "Applebot-Extended",
    vendor: "Apple",
    purpose: "Apple Intelligence training control",
  },
] as const;

export const AI_SEARCH_CRAWLERS = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
] as const;

export const AEO_SCHEMA_TYPES = [
  "Organization",
  "WebSite",
  "SoftwareApplication",
  "FAQPage",
  "Article",
  "Product",
  "HowTo",
  "BreadcrumbList",
] as const;

const ARTICLE_SCHEMA_SUBTYPES = new Set([
  "Article",
  "BlogPosting",
  "NewsArticle",
  "TechArticle",
  "ScholarlyArticle",
  "Report",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "(c)",
  reg: "(R)",
  trade: "TM",
  hellip: "...",
  ndash: "-",
  mdash: "-",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  laquo: '"',
  raquo: '"',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (full, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const cp = Number.parseInt(entity.slice(2), 16);
        if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
          try {
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
        return full;
      }
      if (entity.startsWith("#")) {
        const cp = Number.parseInt(entity.slice(1), 10);
        if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
          try {
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
        return full;
      }
      const lower = entity.toLowerCase();
      return NAMED_ENTITIES[lower] ?? full;
    },
  );
}

function collapseWs(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripTags(htmlFragment: string): string {
  return collapseWs(decodeHtmlEntities(htmlFragment.replace(/<[^>]+>/g, " ")));
}

function parseTagAttributes(tagSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  // Skip the opening tag name itself (e.g. "<meta" or "<link").
  const afterTagName = tagSource.replace(/^<[a-zA-Z0-9:-]+/, "");
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(afterTagName)) !== null) {
    const key = (match[1] as string).toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(rawVal).trim();
  }
  return attrs;
}

function looksLikeHtmlDocument(body: string, contentType?: string): boolean {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return true;
  const trimmed = body
    .replace(/^\uFEFF/, "")
    .trimStart()
    .slice(0, 512)
    .toLowerCase();
  return (
    trimmed.startsWith("<!doctype html") ||
    trimmed.startsWith("<html") ||
    (trimmed.startsWith("<!--") &&
      (trimmed.includes("<!doctype html") || trimmed.includes("<html")))
  );
}

export function extractTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return null;
  const text = stripTags(match[1] ?? "");
  return text.length > 0 ? text : null;
}

export interface ParsedMetaInfo {
  description: string | null;
  metaRobots: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  ogImage: string | null;
}

export function extractMetaInfo(html: string): ParsedMetaInfo {
  let description: string | null = null;
  const robotsDirectives: string[] = [];
  let ogTitle: string | null = null;
  let ogDescription: string | null = null;
  let ogImage: string | null = null;

  const metaRegex = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = parseTagAttributes(match[0]);
    const name = (attrs["name"] ?? "").toLowerCase();
    const property = (attrs["property"] ?? "").toLowerCase();
    const content = attrs["content"] ?? "";
    if (!content) continue;

    if (name === "description" && description === null) {
      description = collapseWs(content);
    } else if (name === "robots" || name === "googlebot") {
      robotsDirectives.push(content);
    }

    const ogKey = property || name;
    if (ogKey === "og:title" && ogTitle === null) {
      ogTitle = collapseWs(content);
    } else if (ogKey === "og:description" && ogDescription === null) {
      ogDescription = collapseWs(content);
    } else if (ogKey === "og:image" && ogImage === null) {
      ogImage = content.trim();
    }
  }

  return {
    description,
    metaRobots:
      robotsDirectives.length > 0 ? robotsDirectives.join(", ") : null,
    ogTitle,
    ogDescription,
    ogImage,
  };
}

export function extractCanonical(html: string, baseUrl: string): string | null {
  const linkRegex = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null) {
    const attrs = parseTagAttributes(match[0]);
    const rel = (attrs["rel"] ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!rel.includes("canonical")) continue;
    const href = attrs["href"];
    if (!href) continue;
    try {
      return new URL(href, baseUrl).toString();
    } catch {
      return href;
    }
  }
  return null;
}

function normalizeUrlForCanonicalCompare(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    const pathname = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return raw.trim();
  }
}

export function extractHeadings(html: string, tag: "h1" | "h2"): string[] {
  const regex = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const items: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const text = stripTags(match[1] ?? "");
    if (text) items.push(text);
  }
  return items;
}

export function countVisibleWords(html: string): number {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  let source = bodyMatch ? (bodyMatch[1] ?? html) : html;
  source = source
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|svg|template|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(/<[^>]+>/g, " ");
  const plain = decodeHtmlEntities(source);
  const words = plain.match(/[\p{L}\p{N}]+(?:[''-][\p{L}\p{N}]+)*/gu);
  return words ? words.length : 0;
}

function collectJsonLdTypes(node: unknown, out: Set<string>): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, out);
    return;
  }
  if (typeof node !== "object") return;

  const obj = node as Record<string, unknown>;
  const rawType = obj["@type"];
  if (typeof rawType === "string" && rawType.trim()) {
    const cleaned = rawType.trim().replace(/^https?:\/\/schema\.org\//i, "");
    if (cleaned) out.add(cleaned);
  } else if (Array.isArray(rawType)) {
    for (const t of rawType) {
      if (typeof t === "string" && t.trim()) {
        const cleaned = t.trim().replace(/^https?:\/\/schema\.org\//i, "");
        if (cleaned) out.add(cleaned);
      }
    }
  }

  for (const [k, v] of Object.entries(obj)) {
    if (k === "@type" || k === "@context") continue;
    if (v && typeof v === "object") {
      collectJsonLdTypes(v, out);
    }
  }
}

export function extractJsonLdTypes(html: string): string[] {
  const types = new Set<string>();
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = parseTagAttributes(`<script ${match[1] ?? ""}>`);
    const type = (attrs["type"] ?? "").toLowerCase().split(";")[0]?.trim();
    if (type !== "application/ld+json") continue;
    const rawJson = (match[2] ?? "")
      .trim()
      .replace(/^<!--/, "")
      .replace(/-->$/, "")
      .replace(/^<!\[CDATA\[/, "")
      .replace(/\]\]>$/, "")
      .trim();
    if (!rawJson) continue;
    try {
      const parsed: unknown = JSON.parse(rawJson);
      collectJsonLdTypes(parsed, types);
    } catch {
      // Ignore malformed JSON-LD blocks rather than crashing the audit.
    }
  }
  return Array.from(types);
}

function stripWww(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

export function extractLinkCounts(
  html: string,
  finalUrl: string,
): { internal_count: number; external_count: number; total_count: number } {
  let base: URL;
  try {
    base = new URL(finalUrl);
  } catch {
    return { internal_count: 0, external_count: 0, total_count: 0 };
  }
  const baseHost = stripWww(base.hostname);
  let internal = 0;
  let external = 0;

  const aRegex = /<a\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = aRegex.exec(html)) !== null) {
    const attrs = parseTagAttributes(match[0]);
    const href = (attrs["href"] ?? "").trim();
    if (!href || href.startsWith("#")) continue;
    const lowerHref = href.toLowerCase();
    if (
      lowerHref.startsWith("mailto:") ||
      lowerHref.startsWith("tel:") ||
      lowerHref.startsWith("javascript:") ||
      lowerHref.startsWith("data:")
    ) {
      continue;
    }
    try {
      const resolved = new URL(href, base);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:")
        continue;
      if (stripWww(resolved.hostname) === baseHost) {
        internal += 1;
      } else {
        external += 1;
      }
    } catch {
      // Ignore unparseable hrefs.
    }
  }

  return {
    internal_count: internal,
    external_count: external,
    total_count: internal + external,
  };
}

// --- robots.txt parser (RFC 9309) ---

export interface RobotsRule {
  type: "allow" | "disallow";
  pattern: string;
}

export interface RobotsGroup {
  userAgents: string[];
  rules: RobotsRule[];
}

export interface ParsedRobotsTxt {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export function parseRobotsTxt(content: string): ParsedRobotsTxt {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let currentGroup: RobotsGroup | null = null;
  let sawRuleInCurrentGroup = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const commentIdx = rawLine.indexOf("#");
    const line = (
      commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine
    ).trim();
    if (!line) {
      // Blank line terminates the current group once rules have started.
      if (currentGroup && sawRuleInCurrentGroup) {
        currentGroup = null;
        sawRuleInCurrentGroup = false;
      }
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }

    if (field === "user-agent") {
      if (!value) continue;
      if (!currentGroup || sawRuleInCurrentGroup) {
        currentGroup = { userAgents: [value], rules: [] };
        groups.push(currentGroup);
        sawRuleInCurrentGroup = false;
      } else {
        currentGroup.userAgents.push(value);
      }
      continue;
    }

    if (field === "allow" || field === "disallow") {
      if (!currentGroup) continue;
      sawRuleInCurrentGroup = true;
      currentGroup.rules.push({ type: field, pattern: value });
    }
  }

  return { groups, sitemaps };
}

function robotsPatternMatches(pattern: string, path: string): boolean {
  if (!pattern) return false;
  const anchoredEnd = pattern.endsWith("$");
  const core = anchoredEnd ? pattern.slice(0, -1) : pattern;
  const escaped = core
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  const regex = new RegExp(`^${escaped}${anchoredEnd ? "$" : ""}`);
  return regex.test(path);
}

export interface CrawlerEvaluation {
  status: "allowed" | "blocked";
  matched_group: string | null;
  matched_rule: string | null;
}

export function evaluateRobotsForCrawler(
  parsed: ParsedRobotsTxt,
  crawlerName: string,
  targetPath = "/",
): CrawlerEvaluation {
  const lowerCrawler = crawlerName.toLowerCase();

  // RFC 9309: exact product token match takes precedence over wildcard '*'.
  const exactRules: RobotsRule[] = [];
  let exactGroupLabel: string | null = null;
  const wildcardRules: RobotsRule[] = [];

  for (const group of parsed.groups) {
    const exactMatch = group.userAgents.find(
      (ua) => ua.toLowerCase() === lowerCrawler,
    );
    if (exactMatch) {
      exactGroupLabel = exactMatch;
      exactRules.push(...group.rules);
    } else if (group.userAgents.some((ua) => ua === "*")) {
      wildcardRules.push(...group.rules);
    }
  }

  const applicableRules =
    exactRules.length > 0 || exactGroupLabel !== null
      ? exactRules
      : wildcardRules;
  const matchedGroup =
    exactGroupLabel ?? (wildcardRules.length > 0 ? "*" : null);

  if (applicableRules.length === 0) {
    return {
      status: "allowed",
      matched_group: matchedGroup,
      matched_rule: matchedGroup
        ? "(no disallow rules in group)"
        : "default (no matching rules)",
    };
  }

  let bestRule: RobotsRule | null = null;
  let bestLen = -1;

  for (const rule of applicableRules) {
    // Per RFC 9309: empty "Disallow:" means allow everything (does not block).
    if (rule.pattern === "") continue;
    if (!robotsPatternMatches(rule.pattern, targetPath)) continue;
    const len = rule.pattern.length;
    if (len > bestLen || (len === bestLen && rule.type === "allow")) {
      bestRule = rule;
      bestLen = len;
    }
  }

  if (!bestRule) {
    return {
      status: "allowed",
      matched_group: matchedGroup,
      matched_rule: "default allow (no matching Disallow)",
    };
  }

  const label = `${bestRule.type === "allow" ? "Allow" : "Disallow"}: ${bestRule.pattern}`;
  return {
    status: bestRule.type === "disallow" ? "blocked" : "allowed",
    matched_group: matchedGroup,
    matched_rule: label,
  };
}

// --- sitemap.xml parser ---

export interface SitemapSummary {
  url: string;
  status: number | null;
  accessible: boolean;
  is_sitemap_index: boolean;
  url_count_estimate: number;
  newest_lastmod: string | null;
  error?: string;
}

export function parseSitemapXml(xml: string): {
  is_sitemap_index: boolean;
  url_count_estimate: number;
  newest_lastmod: string | null;
} {
  const isSitemapIndex = /<sitemapindex\b/i.test(xml);
  const locMatches = xml.match(/<loc\b[^>]*>[\s\S]*?<\/loc>/gi);
  const urlCount = locMatches ? locMatches.length : 0;

  let newestTs = -Infinity;
  let newestRaw: string | null = null;
  const lastmodRegex = /<lastmod\b[^>]*>([\s\S]*?)<\/lastmod>/gi;
  let match: RegExpExecArray | null;
  while ((match = lastmodRegex.exec(xml)) !== null) {
    const raw = collapseWs(match[1] ?? "");
    if (!raw || !/^\d{4}-\d{2}-\d{2}/.test(raw)) continue;
    const ts = Date.parse(raw);
    if (Number.isFinite(ts) && ts > newestTs) {
      newestTs = ts;
      newestRaw = raw;
    }
  }

  return {
    is_sitemap_index: isSitemapIndex,
    url_count_estimate: urlCount,
    newest_lastmod: newestRaw,
  };
}

async function fetchOriginRobotsAndSitemap(
  origin: string,
  fetcher: SafeFetcher = safeFetch,
): Promise<{
  robots: {
    url: string;
    status: number | null;
    accessible: boolean;
    verified: boolean;
    bytes: number;
    parsed: ParsedRobotsTxt | null;
    declared_sitemaps: string[];
    unverified_reason?: string;
    error?: string;
  };
  sitemap: SitemapSummary;
}> {
  const robotsUrl = `${origin}/robots.txt`;
  const defaultSitemapUrl = `${origin}/sitemap.xml`;

  const [robotsRes, defaultSitemapRes] = await Promise.all([
    fetcher(robotsUrl, { timeoutMs: 10_000, maxBytes: 512 * 1024 }),
    fetcher(defaultSitemapUrl, {
      timeoutMs: 10_000,
      maxBytes: 2 * 1024 * 1024,
    }),
  ]);

  let robotsParsed: ParsedRobotsTxt | null = null;
  let robotsAccessible = false;
  let robotsVerified = false;
  let robotsStatus: number | null = null;
  let robotsBytes = 0;
  let robotsError: string | undefined;
  let robotsUnverifiedReason: string | undefined;

  if (robotsRes.ok) {
    robotsStatus = robotsRes.status;
    robotsBytes = robotsRes.bytesRead;
    const isHtmlFallback = looksLikeHtmlDocument(
      robotsRes.bodyText,
      robotsRes.headers["content-type"],
    );
    if (robotsRes.status >= 200 && robotsRes.status < 300 && !isHtmlFallback) {
      robotsAccessible = true;
      robotsVerified = true;
      robotsParsed = parseRobotsTxt(robotsRes.bodyText);
    } else if (robotsRes.status === 404 || robotsRes.status === 410) {
      // RFC 9309 Section 2.3.1.3: HTTP 404/410 means no robots.txt exists (default allow).
      robotsAccessible = false;
      robotsVerified = true;
    } else if (
      isHtmlFallback &&
      robotsRes.status >= 200 &&
      robotsRes.status < 300
    ) {
      robotsAccessible = false;
      robotsVerified = false;
      robotsError =
        "Returned HTML instead of plain-text robots.txt (soft 404 or challenge page).";
      robotsUnverifiedReason = robotsError;
    } else if (robotsRes.status === 403 || robotsRes.status === 429) {
      robotsAccessible = false;
      robotsVerified = false;
      robotsError = `robots.txt blocked by WAF or access control (HTTP ${robotsRes.status}).`;
      robotsUnverifiedReason = robotsError;
    } else if (robotsRes.status >= 500) {
      robotsAccessible = false;
      robotsVerified = false;
      robotsError = `robots.txt returned server error (HTTP ${robotsRes.status}).`;
      robotsUnverifiedReason = robotsError;
    } else {
      robotsAccessible = false;
      robotsVerified = false;
      robotsError = `robots.txt returned HTTP ${robotsRes.status}; rules could not be verified.`;
      robotsUnverifiedReason = robotsError;
    }
  } else {
    robotsAccessible = false;
    robotsVerified = false;
    robotsError = robotsRes.message;
    robotsUnverifiedReason = `robots.txt fetch failed (${robotsRes.reason}): ${robotsRes.message}`;
  }

  const declaredSitemaps = robotsParsed?.sitemaps ?? [];

  const buildSitemapSummary = (
    url: string,
    res: Awaited<ReturnType<typeof safeFetch>>,
  ): SitemapSummary => {
    if (!res.ok) {
      return {
        url,
        status: null,
        accessible: false,
        is_sitemap_index: false,
        url_count_estimate: 0,
        newest_lastmod: null,
        error: res.message,
      };
    }
    const isHtml = looksLikeHtmlDocument(
      res.bodyText,
      res.headers["content-type"],
    );
    const looksLikeXml =
      /<(urlset|sitemapindex)\b/i.test(res.bodyText) ||
      res.bodyText.trimStart().startsWith("<?xml");
    if (res.status >= 200 && res.status < 300 && !isHtml && looksLikeXml) {
      const parsed = parseSitemapXml(res.bodyText);
      return {
        url: res.finalUrl,
        status: res.status,
        accessible: true,
        ...parsed,
      };
    }
    return {
      url: res.finalUrl,
      status: res.status,
      accessible: false,
      is_sitemap_index: false,
      url_count_estimate: 0,
      newest_lastmod: null,
      ...(isHtml && res.status >= 200 && res.status < 300
        ? { error: "Returned HTML instead of XML sitemap (soft 404)." }
        : {}),
    };
  };

  let sitemapSummary = buildSitemapSummary(
    defaultSitemapUrl,
    defaultSitemapRes,
  );

  // Fallback: if /sitemap.xml was not valid XML, try the first Sitemap declared in robots.txt.
  if (!sitemapSummary.accessible && declaredSitemaps.length > 0) {
    const firstDeclared = declaredSitemaps[0]!;
    if (firstDeclared !== defaultSitemapUrl) {
      const fallbackRes = await fetcher(firstDeclared, {
        timeoutMs: 10_000,
        maxBytes: 2 * 1024 * 1024,
      });
      const candidate = buildSitemapSummary(firstDeclared, fallbackRes);
      if (candidate.accessible) {
        sitemapSummary = candidate;
      }
    }
  }

  return {
    robots: {
      url: robotsRes.ok ? robotsRes.finalUrl : robotsUrl,
      status: robotsStatus,
      accessible: robotsAccessible,
      verified: robotsVerified,
      bytes: robotsBytes,
      parsed: robotsParsed,
      declared_sitemaps: declaredSitemaps,
      ...(robotsUnverifiedReason
        ? { unverified_reason: robotsUnverifiedReason }
        : {}),
      ...(robotsError ? { error: robotsError } : {}),
    },
    sitemap: sitemapSummary,
  };
}

// --- Tool 1: quick_seo_audit ---

export type AuditSeverity = "critical" | "warning" | "pass";

export interface AuditIssue {
  id: string;
  severity: AuditSeverity;
  check: string;
  detail: string;
}

export interface QuickSeoAuditResult {
  url: string;
  final_url: string;
  http_status: number;
  redirect_chain: RedirectHop[];
  redirect_count: number;
  ttfb_ms: number;
  total_ms: number;
  score_100: number;
  title: {
    text: string | null;
    length: number;
  };
  meta_description: {
    text: string | null;
    length: number;
  };
  canonical: {
    url: string | null;
    matches_final_url: boolean | null;
  };
  robots_directives: {
    meta_robots: string | null;
    x_robots_tag: string | null;
    noindex: boolean;
    nofollow: boolean;
  };
  h1: {
    count: number;
    texts: string[];
  };
  h2: {
    count: number;
    texts: string[];
  };
  word_count: number;
  open_graph: {
    title: string | null;
    description: string | null;
    image: string | null;
    complete: boolean;
  };
  jsonld_types: string[];
  links: {
    internal_count: number;
    external_count: number;
    total_count: number;
  };
  robots_txt: {
    url: string;
    status: number | null;
    accessible: boolean;
    verified: boolean;
    declared_sitemaps: string[];
    unverified_reason?: string;
    error?: string;
  };
  sitemap_xml: SitemapSummary;
  issues: AuditIssue[];
  issue_counts: {
    critical: number;
    warning: number;
    pass: number;
  };
  next_action: ContextualNextAction;
  workspace_upgrade: typeof WORKSPACE_UPGRADE;
}

export class LocalToolError extends Error {
  readonly code: SafeFetchFailureReason | "invalid_input";
  constructor(code: SafeFetchFailureReason | "invalid_input", message: string) {
    super(message);
    this.name = "LocalToolError";
    this.code = code;
  }
}

export async function quickSeoAudit(
  rawUrl: string,
  options: LocalToolOptions = {},
): Promise<QuickSeoAuditResult> {
  const fetcher = options.fetcher ?? safeFetch;
  const pageRes = await fetcher(rawUrl);
  if (!pageRes.ok) {
    throw new LocalToolError(pageRes.reason, pageRes.message);
  }

  const finalOrigin = new URL(pageRes.finalUrl).origin;
  const { robots, sitemap } = await fetchOriginRobotsAndSitemap(
    finalOrigin,
    fetcher,
  );

  const html = pageRes.bodyText;
  const titleText = extractTitle(html);
  const meta = extractMetaInfo(html);
  const canonicalUrl = extractCanonical(html, pageRes.finalUrl);
  const canonicalMatchesFinal =
    canonicalUrl !== null
      ? normalizeUrlForCanonicalCompare(canonicalUrl) ===
        normalizeUrlForCanonicalCompare(pageRes.finalUrl)
      : null;

  const xRobotsTag = pageRes.headers["x-robots-tag"] ?? null;
  const combinedRobots =
    `${meta.metaRobots ?? ""} ${xRobotsTag ?? ""}`.toLowerCase();
  const hasNoindex = /\b(noindex|none)\b/.test(combinedRobots);
  const hasNofollow = /\b(nofollow|none)\b/.test(combinedRobots);

  const h1List = extractHeadings(html, "h1");
  const h2List = extractHeadings(html, "h2");
  const wordCount = countVisibleWords(html);
  const jsonldTypes = extractJsonLdTypes(html);
  const links = extractLinkCounts(html, pageRes.finalUrl);
  const ogComplete = Boolean(
    meta.ogTitle && meta.ogDescription && meta.ogImage,
  );

  const issues: AuditIssue[] = [];
  let score = 100;

  const addIssue = (
    id: string,
    severity: AuditSeverity,
    check: string,
    detail: string,
    penalty = 0,
  ) => {
    issues.push({ id, severity, check, detail });
    score -= penalty;
  };

  // 1. HTTP status
  if (pageRes.status >= 200 && pageRes.status < 300) {
    addIssue(
      "http_status",
      "pass",
      "HTTP status",
      `Page returned HTTP ${pageRes.status}.`,
    );
  } else {
    addIssue(
      "http_status",
      "critical",
      "HTTP status",
      `Page returned non-2xx HTTP status ${pageRes.status}.`,
      30,
    );
  }

  // 2. Redirect chain
  if (pageRes.redirectChain.length > 2) {
    addIssue(
      "redirect_chain",
      "warning",
      "Redirect chain",
      `${pageRes.redirectChain.length} redirects before reaching final URL. Trim to 1 hop.`,
      5,
    );
  } else {
    addIssue(
      "redirect_chain",
      "pass",
      "Redirect chain",
      pageRes.redirectChain.length === 0
        ? "Direct response with no redirects."
        : `${pageRes.redirectChain.length} redirect hop(s) to ${pageRes.finalUrl}.`,
    );
  }

  // 3. TTFB latency
  if (pageRes.ttfbMs > 3000) {
    addIssue(
      "ttfb",
      "critical",
      "Server latency (TTFB)",
      `Slow TTFB of ${pageRes.ttfbMs}ms (target under 800ms).`,
      12,
    );
  } else if (pageRes.ttfbMs > 1500) {
    addIssue(
      "ttfb",
      "warning",
      "Server latency (TTFB)",
      `Elevated TTFB of ${pageRes.ttfbMs}ms (target under 800ms).`,
      6,
    );
  } else {
    addIssue(
      "ttfb",
      "pass",
      "Server latency (TTFB)",
      `TTFB measured at ${pageRes.ttfbMs}ms.`,
    );
  }

  // 4. Indexability (meta robots / X-Robots-Tag)
  if (hasNoindex) {
    addIssue(
      "indexability",
      "critical",
      "Indexability",
      `Page is marked noindex (${meta.metaRobots ?? xRobotsTag ?? "robots directive"}).`,
      25,
    );
  } else {
    addIssue(
      "indexability",
      "pass",
      "Indexability",
      "No noindex directive found in meta robots or X-Robots-Tag.",
    );
  }

  // 5. Title tag
  const titleLen = titleText ? titleText.length : 0;
  if (!titleText) {
    addIssue("title", "critical", "Title tag", "Missing <title> tag.", 15);
  } else if (titleLen < 20 || titleLen > 65) {
    addIssue(
      "title",
      "warning",
      "Title tag",
      `Title length is ${titleLen} chars (recommended 20-65 chars).`,
      5,
    );
  } else {
    addIssue(
      "title",
      "pass",
      "Title tag",
      `Title tag present (${titleLen} chars).`,
    );
  }

  // 6. Meta description
  const descLen = meta.description ? meta.description.length : 0;
  if (!meta.description) {
    addIssue(
      "meta_description",
      "warning",
      "Meta description",
      'Missing <meta name="description">.',
      8,
    );
  } else if (descLen < 70 || descLen > 165) {
    addIssue(
      "meta_description",
      "warning",
      "Meta description",
      `Meta description is ${descLen} chars (recommended 70-165 chars).`,
      3,
    );
  } else {
    addIssue(
      "meta_description",
      "pass",
      "Meta description",
      `Meta description present (${descLen} chars).`,
    );
  }

  // 7. Canonical tag
  if (!canonicalUrl) {
    addIssue(
      "canonical",
      "warning",
      "Canonical tag",
      'Missing <link rel="canonical"> tag.',
      6,
    );
  } else if (canonicalMatchesFinal === false) {
    addIssue(
      "canonical",
      "warning",
      "Canonical tag",
      `Canonical (${canonicalUrl}) points to a different URL than final_url (${pageRes.finalUrl}).`,
      4,
    );
  } else {
    addIssue(
      "canonical",
      "pass",
      "Canonical tag",
      `Self-referencing canonical set to ${canonicalUrl}.`,
    );
  }

  // 8. H1 heading
  if (h1List.length === 0) {
    addIssue(
      "h1",
      "critical",
      "H1 heading",
      "Missing <h1> heading on page.",
      12,
    );
  } else if (h1List.length > 1) {
    addIssue(
      "h1",
      "warning",
      "H1 heading",
      `Found ${h1List.length} <h1> tags (recommended exactly 1 primary <h1>).`,
      4,
    );
  } else {
    addIssue(
      "h1",
      "pass",
      "H1 heading",
      `Single <h1> found: "${h1List[0]!.slice(0, 80)}".`,
    );
  }

  // 9. H2 headings
  if (h2List.length === 0) {
    addIssue(
      "h2",
      "warning",
      "H2 subheadings",
      "No <h2> subheadings found to structure content.",
      4,
    );
  } else {
    addIssue(
      "h2",
      "pass",
      "H2 subheadings",
      `Found ${h2List.length} <h2> subheadings.`,
    );
  }

  // 10. Content depth
  if (wordCount < 300) {
    addIssue(
      "word_count",
      "warning",
      "Visible word count",
      `Low visible word count (${wordCount} words; thin pages under 300 words often struggle to rank).`,
      8,
    );
  } else {
    addIssue(
      "word_count",
      "pass",
      "Visible word count",
      `Page contains ${wordCount} visible words.`,
    );
  }

  // 11. Open Graph tags
  if (!ogComplete) {
    const missingOg = [
      !meta.ogTitle ? "og:title" : null,
      !meta.ogDescription ? "og:description" : null,
      !meta.ogImage ? "og:image" : null,
    ].filter(Boolean);
    addIssue(
      "open_graph",
      "warning",
      "Open Graph tags",
      `Missing Open Graph tag(s): ${missingOg.join(", ")}.`,
      4,
    );
  } else {
    addIssue(
      "open_graph",
      "pass",
      "Open Graph tags",
      "og:title, og:description, and og:image are present.",
    );
  }

  // 12. Structured data (JSON-LD)
  if (jsonldTypes.length === 0) {
    addIssue(
      "jsonld",
      "warning",
      "JSON-LD structured data",
      "No application/ld+json structured data found on this page.",
      5,
    );
  } else {
    addIssue(
      "jsonld",
      "pass",
      "JSON-LD structured data",
      `Found JSON-LD types: ${jsonldTypes.join(", ")}.`,
    );
  }

  // 13. robots.txt
  if (!robots.accessible) {
    addIssue(
      "robots_txt",
      "warning",
      "robots.txt",
      robots.error
        ? `robots.txt check issue: ${robots.error}`
        : `robots.txt returned HTTP ${robots.status ?? "unreachable"}.`,
      4,
    );
  } else {
    addIssue(
      "robots_txt",
      "pass",
      "robots.txt",
      `robots.txt accessible (HTTP ${robots.status}).`,
    );
  }

  // 14. sitemap.xml
  if (!sitemap.accessible) {
    addIssue(
      "sitemap_xml",
      "warning",
      "sitemap.xml",
      sitemap.error
        ? `sitemap.xml check issue: ${sitemap.error}`
        : `XML sitemap missing or unreachable (HTTP ${sitemap.status ?? "unreachable"}).`,
      5,
    );
  } else {
    addIssue(
      "sitemap_xml",
      "pass",
      "sitemap.xml",
      `XML sitemap accessible (${sitemap.url_count_estimate} entries${sitemap.newest_lastmod ? `, newest lastmod ${sitemap.newest_lastmod}` : ""}).`,
    );
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const issueCounts = {
    critical: issues.filter((i) => i.severity === "critical").length,
    warning: issues.filter((i) => i.severity === "warning").length,
    pass: issues.filter((i) => i.severity === "pass").length,
  };

  return {
    url: rawUrl,
    final_url: pageRes.finalUrl,
    http_status: pageRes.status,
    redirect_chain: pageRes.redirectChain,
    redirect_count: pageRes.redirectChain.length,
    ttfb_ms: pageRes.ttfbMs,
    total_ms: pageRes.totalMs,
    score_100: finalScore,
    title: {
      text: titleText,
      length: titleLen,
    },
    meta_description: {
      text: meta.description,
      length: descLen,
    },
    canonical: {
      url: canonicalUrl,
      matches_final_url: canonicalMatchesFinal,
    },
    robots_directives: {
      meta_robots: meta.metaRobots,
      x_robots_tag: xRobotsTag,
      noindex: hasNoindex,
      nofollow: hasNofollow,
    },
    h1: {
      count: h1List.length,
      texts: h1List.slice(0, 10),
    },
    h2: {
      count: h2List.length,
      texts: h2List.slice(0, 30),
    },
    word_count: wordCount,
    open_graph: {
      title: meta.ogTitle,
      description: meta.ogDescription,
      image: meta.ogImage,
      complete: ogComplete,
    },
    jsonld_types: jsonldTypes,
    links,
    robots_txt: {
      url: robots.url,
      status: robots.status,
      accessible: robots.accessible,
      verified: robots.verified,
      declared_sitemaps: robots.declared_sitemaps,
      ...(robots.unverified_reason
        ? { unverified_reason: robots.unverified_reason }
        : {}),
      ...(robots.error ? { error: robots.error } : {}),
    },
    sitemap_xml: sitemap,
    issues,
    issue_counts: issueCounts,
    next_action: buildContextualNextAction("quick_seo_audit", pageRes.finalUrl),
    workspace_upgrade: WORKSPACE_UPGRADE,
  };
}

// --- Tool 2: check_ai_crawlers ---

export interface AiCrawlerCheckEntry {
  crawler: string;
  vendor: string;
  purpose: string;
  status: "allowed" | "blocked" | "unverified";
  matched_group: string | null;
  matched_rule: string | null;
}

export interface AiCrawlersCheckResult {
  url: string;
  final_url: string;
  checked_path: string;
  robots_txt: {
    url: string;
    status: number | null;
    accessible: boolean;
    verified: boolean;
    bytes: number;
    unverified_reason?: string;
    error?: string;
  };
  crawlers: AiCrawlerCheckEntry[];
  summary: {
    allowed_count: number;
    blocked_count: number;
    unverified_count: number;
    total_crawlers: number;
  };
  llms_txt: {
    url: string;
    status: number | null;
    accessible: boolean;
    line_count: number;
    preview: string | null;
    error?: string;
  };
  sitemap_xml: SitemapSummary;
  aeo_schemas: {
    present: string[];
    missing: string[];
    all_jsonld_types: string[];
  };
  recommendations: string[];
  next_action: ContextualNextAction;
  workspace_upgrade: typeof WORKSPACE_UPGRADE;
}

export async function checkAiCrawlers(
  rawUrl: string,
  options: LocalToolOptions = {},
): Promise<AiCrawlersCheckResult> {
  const fetcher = options.fetcher ?? safeFetch;
  const pageRes = await fetcher(rawUrl);
  if (!pageRes.ok) {
    throw new LocalToolError(pageRes.reason, pageRes.message);
  }

  const finalParsed = new URL(pageRes.finalUrl);
  const origin = finalParsed.origin;
  const checkedPath = finalParsed.pathname || "/";
  const llmsUrl = `${origin}/llms.txt`;

  const [{ robots, sitemap }, llmsRes] = await Promise.all([
    fetchOriginRobotsAndSitemap(origin, fetcher),
    fetcher(llmsUrl, { timeoutMs: 10_000, maxBytes: 512 * 1024 }),
  ]);

  const crawlers: AiCrawlerCheckEntry[] = AI_CRAWLERS.map((spec) => {
    if (!robots.verified) {
      return {
        crawler: spec.name,
        vendor: spec.vendor,
        purpose: spec.purpose,
        status: "unverified",
        matched_group: null,
        matched_rule:
          robots.unverified_reason ??
          `unverified (robots.txt HTTP ${robots.status ?? "unreachable"})`,
      };
    }
    if (!robots.accessible || !robots.parsed) {
      return {
        crawler: spec.name,
        vendor: spec.vendor,
        purpose: spec.purpose,
        status: "allowed",
        matched_group: null,
        matched_rule: `default allow (robots.txt returned ${robots.status})`,
      };
    }
    const evaluated = evaluateRobotsForCrawler(
      robots.parsed,
      spec.name,
      checkedPath,
    );
    return {
      crawler: spec.name,
      vendor: spec.vendor,
      purpose: spec.purpose,
      ...evaluated,
    };
  });

  const allowedCount = crawlers.filter((c) => c.status === "allowed").length;
  const blockedCount = crawlers.filter((c) => c.status === "blocked").length;
  const unverifiedCount = crawlers.filter(
    (c) => c.status === "unverified",
  ).length;

  let llmsAccessible = false;
  let llmsStatus: number | null = null;
  let llmsLineCount = 0;
  let llmsPreview: string | null = null;
  let llmsError: string | undefined;

  if (llmsRes.ok) {
    llmsStatus = llmsRes.status;
    const isHtml = looksLikeHtmlDocument(
      llmsRes.bodyText,
      llmsRes.headers["content-type"],
    );
    if (
      llmsRes.status >= 200 &&
      llmsRes.status < 300 &&
      !isHtml &&
      llmsRes.bodyText.trim().length > 0
    ) {
      llmsAccessible = true;
      const lines = llmsRes.bodyText.split(/\r?\n/);
      llmsLineCount = lines.length;
      llmsPreview = lines.slice(0, 5).join("\n").slice(0, 300);
    } else if (isHtml && llmsRes.status >= 200 && llmsRes.status < 300) {
      llmsError = "Returned HTML instead of plain-text llms.txt (soft 404).";
    }
  } else {
    llmsError = llmsRes.message;
  }

  const allJsonLdTypes = extractJsonLdTypes(pageRes.bodyText);
  const detectedLower = new Set(allJsonLdTypes.map((t) => t.toLowerCase()));
  const hasArticleSubtype = allJsonLdTypes.some((t) =>
    ARTICLE_SCHEMA_SUBTYPES.has(t),
  );

  const presentAeo: string[] = [];
  const missingAeo: string[] = [];
  for (const schemaType of AEO_SCHEMA_TYPES) {
    const found =
      detectedLower.has(schemaType.toLowerCase()) ||
      (schemaType === "Article" && hasArticleSubtype);
    if (found) presentAeo.push(schemaType);
    else missingAeo.push(schemaType);
  }

  const recommendations: string[] = [];
  if (!robots.verified) {
    recommendations.push(
      `Could not verify /robots.txt (${robots.unverified_reason ?? "unreachable"}). Ensure /robots.txt serves HTTP 200 text/plain (or HTTP 404 if intentionally absent) without WAF blocks or HTML challenge pages.`,
    );
  }
  const blockedSearchBots = crawlers.filter(
    (c) =>
      c.status === "blocked" &&
      (AI_SEARCH_CRAWLERS as readonly string[]).includes(c.crawler),
  );
  if (blockedSearchBots.length > 0) {
    recommendations.push(
      `AI search & browsing crawlers blocked in robots.txt: ${blockedSearchBots.map((c) => c.crawler).join(", ")}. Allow search crawlers if you want citations in ChatGPT, Claude, and Perplexity.`,
    );
  }
  if (!llmsAccessible) {
    recommendations.push(
      "Publish /llms.txt with concise Markdown links to your core product, pricing, docs, and top guides.",
    );
  }
  if (!sitemap.accessible) {
    recommendations.push(
      "Publish a valid XML sitemap at /sitemap.xml and declare it in robots.txt.",
    );
  }
  if (presentAeo.length === 0) {
    recommendations.push(
      "Add JSON-LD structured data (starting with Organization, WebSite, and page-specific schema like FAQPage, Product, or Article).",
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      "Core AI crawlability signals look healthy (AI search bots allowed, llms.txt live, XML sitemap valid, and AEO JSON-LD detected).",
    );
  }

  return {
    url: rawUrl,
    final_url: pageRes.finalUrl,
    checked_path: checkedPath,
    robots_txt: {
      url: robots.url,
      status: robots.status,
      accessible: robots.accessible,
      verified: robots.verified,
      bytes: robots.bytes,
      ...(robots.unverified_reason
        ? { unverified_reason: robots.unverified_reason }
        : {}),
      ...(robots.error ? { error: robots.error } : {}),
    },
    crawlers,
    summary: {
      allowed_count: allowedCount,
      blocked_count: blockedCount,
      unverified_count: unverifiedCount,
      total_crawlers: crawlers.length,
    },
    llms_txt: {
      url: llmsRes.ok ? llmsRes.finalUrl : llmsUrl,
      status: llmsStatus,
      accessible: llmsAccessible,
      line_count: llmsLineCount,
      preview: llmsPreview,
      ...(llmsError ? { error: llmsError } : {}),
    },
    sitemap_xml: sitemap,
    aeo_schemas: {
      present: presentAeo,
      missing: missingAeo,
      all_jsonld_types: allJsonLdTypes,
    },
    recommendations,
    next_action: buildContextualNextAction("check_ai_crawlers", pageRes.finalUrl),
    workspace_upgrade: WORKSPACE_UPGRADE,
  };
}

// --- Tool 3: compare_seo_pages ---

export interface PageAuditSnapshot {
  url: string;
  final_url: string;
  http_status: number;
  score_100: number;
  ttfb_ms: number;
  word_count: number;
  title: { text: string | null; length: number };
  meta_description: { text: string | null; length: number };
  canonical: { url: string | null; matches_final_url: boolean | null };
  noindex: boolean;
  h1_count: number;
  h2_count: number;
  open_graph_complete: boolean;
  jsonld_types: string[];
  internal_links: number;
  external_links: number;
  robots_txt_accessible: boolean;
  sitemap_accessible: boolean;
  issue_counts: { critical: number; warning: number; pass: number };
}

export interface CompetitorAuditError {
  url: string;
  error: string;
}

export interface CompareSeoPagesResult {
  your_page: PageAuditSnapshot;
  competitors: Array<PageAuditSnapshot | CompetitorAuditError>;
  comparison: {
    competitors_audited: number;
    score_delta: {
      your_score: number;
      competitor_avg_score: number | null;
      delta_vs_avg: number | null;
      per_competitor: Array<{ url: string; score_100: number; delta: number }>;
    };
    word_count_delta: {
      your_words: number;
      competitor_avg_words: number | null;
      delta_vs_avg: number | null;
      per_competitor: Array<{ url: string; word_count: number; delta: number }>;
    };
    heading_depth: {
      your_h1_count: number;
      your_h2_count: number;
      competitor_avg_h2_count: number | null;
      h2_delta_vs_avg: number | null;
    };
    latency_ms: {
      your_ttfb_ms: number;
      competitor_avg_ttfb_ms: number | null;
      delta_vs_avg: number | null;
    };
    missing_schema_types: Array<{ schema_type: string; used_by: string[] }>;
    unique_schema_types: string[];
    meta_canonical_hygiene: {
      your_page: {
        title_ok: boolean;
        meta_description_ok: boolean;
        canonical_ok: boolean;
        indexable: boolean;
        open_graph_complete: boolean;
      };
      competitors: Array<{
        url: string;
        title_ok: boolean;
        meta_description_ok: boolean;
        canonical_ok: boolean;
        indexable: boolean;
        open_graph_complete: boolean;
      }>;
    };
    priority_gaps: string[];
  };
  next_action: ContextualNextAction;
  workspace_upgrade: typeof WORKSPACE_UPGRADE;
}

function toSnapshot(audit: QuickSeoAuditResult): PageAuditSnapshot {
  return {
    url: audit.url,
    final_url: audit.final_url,
    http_status: audit.http_status,
    score_100: audit.score_100,
    ttfb_ms: audit.ttfb_ms,
    word_count: audit.word_count,
    title: audit.title,
    meta_description: audit.meta_description,
    canonical: audit.canonical,
    noindex: audit.robots_directives.noindex,
    h1_count: audit.h1.count,
    h2_count: audit.h2.count,
    open_graph_complete: audit.open_graph.complete,
    jsonld_types: audit.jsonld_types,
    internal_links: audit.links.internal_count,
    external_links: audit.links.external_count,
    robots_txt_accessible: audit.robots_txt.accessible,
    sitemap_accessible: audit.sitemap_xml.accessible,
    issue_counts: audit.issue_counts,
  };
}

function hygieneOf(snap: PageAuditSnapshot) {
  return {
    title_ok: snap.title.length >= 20 && snap.title.length <= 65,
    meta_description_ok:
      snap.meta_description.length >= 70 && snap.meta_description.length <= 165,
    canonical_ok:
      snap.canonical.url !== null && snap.canonical.matches_final_url === true,
    indexable:
      !snap.noindex && snap.http_status >= 200 && snap.http_status < 300,
    open_graph_complete: snap.open_graph_complete,
  };
}

export async function compareSeoPages(
  rawUrl: string,
  competitorUrls: string[],
): Promise<CompareSeoPagesResult> {
  if (
    !Array.isArray(competitorUrls) ||
    competitorUrls.length < 1 ||
    competitorUrls.length > 3
  ) {
    throw new LocalToolError(
      "invalid_input",
      "Provide between 1 and 3 competitor URLs in competitors.",
    );
  }

  const [yourAudit, ...compSettled] = await Promise.all([
    quickSeoAudit(rawUrl),
    ...competitorUrls.map(
      async (compUrl): Promise<PageAuditSnapshot | CompetitorAuditError> => {
        try {
          const res = await quickSeoAudit(compUrl);
          return toSnapshot(res);
        } catch (err) {
          return {
            url: compUrl,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
    ),
  ]);

  const yourSnap = toSnapshot(yourAudit);
  const validComps = compSettled.filter(
    (c): c is PageAuditSnapshot => !("error" in c),
  );

  const avg = (nums: number[]): number | null =>
    nums.length === 0
      ? null
      : Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);

  const avgScore = avg(validComps.map((c) => c.score_100));
  const avgWords = avg(validComps.map((c) => c.word_count));
  const avgH2 = avg(validComps.map((c) => c.h2_count));
  const avgTtfb = avg(validComps.map((c) => c.ttfb_ms));

  const yourSchemasLower = new Set(
    yourSnap.jsonld_types.map((t) => t.toLowerCase()),
  );
  const compSchemaUsers = new Map<
    string,
    { canonicalName: string; users: string[] }
  >();
  for (const comp of validComps) {
    for (const schemaType of comp.jsonld_types) {
      const key = schemaType.toLowerCase();
      const existing = compSchemaUsers.get(key);
      if (existing) {
        if (!existing.users.includes(comp.final_url))
          existing.users.push(comp.final_url);
      } else {
        compSchemaUsers.set(key, {
          canonicalName: schemaType,
          users: [comp.final_url],
        });
      }
    }
  }

  const missingSchemaTypes = Array.from(compSchemaUsers.entries())
    .filter(([key]) => !yourSchemasLower.has(key))
    .map(([, val]) => ({ schema_type: val.canonicalName, used_by: val.users }));

  const uniqueSchemaTypes = yourSnap.jsonld_types.filter(
    (t) => !compSchemaUsers.has(t.toLowerCase()),
  );

  const priorityGaps: string[] = [];
  if (avgScore !== null && yourSnap.score_100 < avgScore) {
    priorityGaps.push(
      `Technical SEO score trails competitor average by ${avgScore - yourSnap.score_100} points (${yourSnap.score_100} vs ${avgScore}).`,
    );
  }
  if (avgWords !== null && yourSnap.word_count < avgWords * 0.75) {
    priorityGaps.push(
      `Content length is ${avgWords - yourSnap.word_count} words below competitor average (${yourSnap.word_count} vs ${avgWords} words).`,
    );
  }
  if (missingSchemaTypes.length > 0) {
    priorityGaps.push(
      `Missing JSON-LD schema types used by competitors: ${missingSchemaTypes.map((s) => s.schema_type).join(", ")}.`,
    );
  }
  if (avgH2 !== null && yourSnap.h2_count < avgH2) {
    priorityGaps.push(
      `Heading depth trails competitors (${yourSnap.h2_count} H2s vs competitor average ${avgH2}).`,
    );
  }
  if (avgTtfb !== null && yourSnap.ttfb_ms > avgTtfb + 300) {
    priorityGaps.push(
      `Server TTFB is ${yourSnap.ttfb_ms - avgTtfb}ms slower than competitor average (${yourSnap.ttfb_ms}ms vs ${avgTtfb}ms).`,
    );
  }
  const yourHygiene = hygieneOf(yourSnap);
  if (!yourHygiene.canonical_ok) {
    priorityGaps.push(
      'Add or fix a self-referencing <link rel="canonical"> tag.',
    );
  }
  if (!yourHygiene.meta_description_ok) {
    priorityGaps.push(
      'Write a concise 70-165 char <meta name="description"> tag.',
    );
  }
  if (priorityGaps.length === 0) {
    priorityGaps.push(
      "No major on-page gaps detected against the compared competitor URLs.",
    );
  }

  return {
    your_page: yourSnap,
    competitors: compSettled,
    comparison: {
      competitors_audited: validComps.length,
      score_delta: {
        your_score: yourSnap.score_100,
        competitor_avg_score: avgScore,
        delta_vs_avg: avgScore !== null ? yourSnap.score_100 - avgScore : null,
        per_competitor: validComps.map((c) => ({
          url: c.final_url,
          score_100: c.score_100,
          delta: yourSnap.score_100 - c.score_100,
        })),
      },
      word_count_delta: {
        your_words: yourSnap.word_count,
        competitor_avg_words: avgWords,
        delta_vs_avg: avgWords !== null ? yourSnap.word_count - avgWords : null,
        per_competitor: validComps.map((c) => ({
          url: c.final_url,
          word_count: c.word_count,
          delta: yourSnap.word_count - c.word_count,
        })),
      },
      heading_depth: {
        your_h1_count: yourSnap.h1_count,
        your_h2_count: yourSnap.h2_count,
        competitor_avg_h2_count: avgH2,
        h2_delta_vs_avg: avgH2 !== null ? yourSnap.h2_count - avgH2 : null,
      },
      latency_ms: {
        your_ttfb_ms: yourSnap.ttfb_ms,
        competitor_avg_ttfb_ms: avgTtfb,
        delta_vs_avg: avgTtfb !== null ? yourSnap.ttfb_ms - avgTtfb : null,
      },
      missing_schema_types: missingSchemaTypes,
      unique_schema_types: uniqueSchemaTypes,
      meta_canonical_hygiene: {
        your_page: yourHygiene,
        competitors: validComps.map((c) => ({
          url: c.final_url,
          ...hygieneOf(c),
        })),
      },
      priority_gaps: priorityGaps,
    },
    next_action: buildContextualNextAction(
      "compare_seo_pages",
      yourSnap.final_url,
    ),
    workspace_upgrade: WORKSPACE_UPGRADE,
  };
}
