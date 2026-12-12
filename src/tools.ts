/**
 * All 26 MCP tools exposed by theseoagent-mcp v2.0.0:
 * - 3 free zero-key local SEO & AEO tools (run locally with SSRF protection, zero API key required)
 * - 23 hosted workspace tools proxied cleanly over Streamable HTTP JSON-RPC to
 *   https://www.theseoagent.ai/mcp when THESEOAGENT_API_KEY is set.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  CallToolResult,
  ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import { z, type ZodRawShape } from "zod";

import { callHostedMcpTool, jsonToolResult } from "./hosted-bridge.js";
import {
  LocalToolError,
  checkAiCrawlers,
  compareSeoPages,
  quickSeoAudit,
} from "./local-seo.js";

export const FREE_LOCAL_TOOL_NAMES = [
  "quick_seo_audit",
  "check_ai_crawlers",
  "compare_seo_pages",
] as const;

export const HOSTED_WORKSPACE_TOOL_NAMES = [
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
] as const;

export const ALL_TOOL_NAMES = [
  ...FREE_LOCAL_TOOL_NAMES,
  ...HOSTED_WORKSPACE_TOOL_NAMES,
] as const;

const siteSchema = z
  .string()
  .optional()
  .describe(
    'Optional domain, URL, or site name (e.g. "acme.com"). Required only if the workspace has multiple sites.',
  );

interface HostedToolSpec {
  name: (typeof HOSTED_WORKSPACE_TOOL_NAMES)[number];
  title: string;
  description: string;
  inputSchema: ZodRawShape;
  annotations: ToolAnnotations;
}

const HOSTED_TOOL_SPECS: readonly HostedToolSpec[] = [
  // --- Workspace & Settings ---
  {
    name: "get_workspace_status",
    title: "Get workspace status",
    description:
      "Get a fast overview of your connected website(s): latest site audit score, instant scan findings, upcoming content plan count, recent articles, AI visibility snapshot, Search Console/GA4/CMS connection status, and running jobs. Good first call when the user asks about their site's SEO.",
    inputSchema: { site: siteSchema },
    annotations: {
      title: "Get workspace status",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_site_settings",
    title: "Get site settings",
    description:
      "Read your site profile and writing rules: domain, target country/language, business description, audiences, competitors, brand voice, article length preset, auto-publish setting, and custom instructions.",
    inputSchema: { site: siteSchema },
    annotations: {
      title: "Get site settings",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "update_site_settings",
    title: "Update site settings",
    description:
      "Update business description, target audiences, competitors, brand voice, article style, word count preset (short/standard/long), global writing instructions, keyword instructions, target country/language, or blog URL.",
    inputSchema: {
      site: siteSchema,
      business_description: z
        .string()
        .optional()
        .describe("Plain description of what the business sells."),
      audiences: z
        .array(z.string())
        .optional()
        .describe("Target buyer personas or segments."),
      competitors: z
        .array(z.string())
        .optional()
        .describe("Competitor domains."),
      brand_voice: z
        .string()
        .optional()
        .describe("Tone and voice notes for articles."),
      article_style: z.string().optional().describe("Preferred writing style."),
      word_count_preset: z.enum(["short", "standard", "long"]).optional(),
      global_instructions: z
        .string()
        .optional()
        .describe("Standing writing rules applied to every article."),
      keyword_instructions: z
        .string()
        .optional()
        .describe("Standing topic and keyword guidance."),
      country: z
        .string()
        .optional()
        .describe("2-letter ISO country code, e.g. US, AU, GB."),
      language: z.string().optional().describe("Language code, e.g. en."),
      blog_url: z
        .string()
        .optional()
        .describe("Full blog URL, e.g. https://example.com/blog."),
    },
    annotations: {
      title: "Update site settings",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_connections",
    title: "Get connected integrations",
    description:
      "Check status of Google Search Console, Google Analytics (GA4), and connected publishing CMS destinations (WordPress, Webflow, Shopify, Ghost, Wix, or Webhook), plus one-click connect URLs for anything not connected yet.",
    inputSchema: { site: siteSchema },
    annotations: {
      title: "Get connected integrations",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // --- Keywords & Content Plan ---
  {
    name: "research_keywords",
    title: "Research keywords",
    description:
      "Look up real monthly search volume, keyword difficulty (0-100), CPC, and search intent for up to 25 keywords in the site market, and flag which terms are already in your content plan.",
    inputSchema: {
      site: siteSchema,
      keywords: z
        .array(z.string())
        .min(1)
        .max(25)
        .describe("1 to 25 keywords to check (max 10 words each)."),
      country: z
        .string()
        .optional()
        .describe("Optional 2-letter country override (e.g. US, GB, AU)."),
      language: z
        .string()
        .optional()
        .describe("Optional language code override (e.g. en)."),
    },
    annotations: {
      title: "Research keywords",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "get_content_plan",
    title: "Get content plan",
    description:
      "List upcoming scheduled articles in your content calendar with target keyword, monthly search volume, difficulty, search intent, article subtype, rationale, and scheduled date.",
    inputSchema: {
      site: siteSchema,
      state: z
        .enum(["all", "queued", "pending_review", "creating", "published"])
        .optional()
        .describe("Filter by plan state. Defaults to upcoming items."),
      limit: z
        .number()
        .min(1)
        .max(60)
        .optional()
        .describe("Max rows to return (default 30)."),
    },
    annotations: {
      title: "Get content plan",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "add_to_plan",
    title: "Add keyword to content plan",
    description:
      "Schedule a keyword on your content calendar with an optional custom title, angle guide, writing instructions, and scheduled date. Automatically enriches search metrics in the background.",
    inputSchema: {
      site: siteSchema,
      keyword: z.string().describe("Target keyword to schedule (2-120 chars)."),
      title: z.string().optional().describe("Optional working article title."),
      guide: z
        .string()
        .optional()
        .describe("Optional editorial angle or focus."),
      custom_instructions: z
        .string()
        .optional()
        .describe("Optional writer instructions for this article."),
      scheduled_date: z
        .string()
        .optional()
        .describe("Optional YYYY-MM-DD date. Defaults to next open slot."),
    },
    annotations: {
      title: "Add keyword to content plan",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "update_plan_item",
    title: "Update planned article",
    description:
      "Edit the title, editorial guide, custom instructions, or scheduled date of an upcoming content plan item.",
    inputSchema: {
      site: siteSchema,
      plan_item_id: z
        .string()
        .describe("UUID of the plan item from get_content_plan."),
      title: z.string().optional().describe("Updated article title."),
      guide: z.string().optional().describe("Updated editorial angle."),
      custom_instructions: z
        .string()
        .optional()
        .describe("Updated writer instructions."),
      scheduled_date: z
        .string()
        .optional()
        .describe("Updated YYYY-MM-DD date."),
    },
    annotations: {
      title: "Update planned article",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_site_pages",
    title: "Get crawled site pages",
    description:
      "List known URLs and titles on your website so you can pick verified internal links and avoid topic duplication.",
    inputSchema: {
      site: siteSchema,
      search: z
        .string()
        .optional()
        .describe(
          "Optional substring filter matched against URL or page title.",
        ),
      limit: z
        .number()
        .min(1)
        .max(150)
        .optional()
        .describe("Max pages to return (default 50)."),
    },
    annotations: {
      title: "Get crawled site pages",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // --- Articles, Briefs & Publishing ---
  {
    name: "get_article_brief",
    title: "Get SEO article brief",
    description:
      "Assemble a complete SEO writing brief in one call: brand voice, target audience, standing writing instructions, keyword metrics (when cached/planned), verified internal links from your site, and overlapping existing articles to avoid cannibalization.",
    inputSchema: {
      site: siteSchema,
      keyword: z
        .string()
        .optional()
        .describe("Target keyword or topic to build a brief for."),
      plan_item_id: z
        .string()
        .optional()
        .describe("Optional plan_item_id from get_content_plan."),
    },
    annotations: {
      title: "Get SEO article brief",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "list_articles",
    title: "List articles",
    description:
      "List drafted, in-progress, and published articles in your workspace, newest first, with status, word count, and live published URLs.",
    inputSchema: {
      site: siteSchema,
      status: z
        .enum([
          "all",
          "draft",
          "ready",
          "needs_review",
          "in_progress",
          "published",
          "failed",
        ])
        .optional()
        .describe("Optional status filter (default all)."),
      limit: z
        .number()
        .min(1)
        .max(50)
        .optional()
        .describe("Max rows to return (default 20)."),
    },
    annotations: {
      title: "List articles",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_article",
    title: "Get article content",
    description:
      "Fetch one article with its full Markdown body, meta description, tags, published URL, and recent publish attempts. If article_id is omitted, returns the most recent article.",
    inputSchema: {
      site: siteSchema,
      article_id: z
        .string()
        .optional()
        .describe(
          "Article UUID from list_articles, save_article, or get_seo_opportunities.",
        ),
    },
    annotations: {
      title: "Get article content",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "save_article",
    title: "Save article draft",
    description:
      "Save an article drafted in chat into your SEO Agent workspace as a draft (sanitized HTML and word count generated automatically). Does not publish live until you call publish_article.",
    inputSchema: {
      site: siteSchema,
      title: z.string().describe("Article title (3-200 chars)."),
      content_markdown: z
        .string()
        .describe("Full article body in clean Markdown."),
      meta_description: z
        .string()
        .optional()
        .describe("Optional meta description (under 160 chars)."),
      excerpt: z
        .string()
        .optional()
        .describe("Optional short summary excerpt."),
      slug: z
        .string()
        .optional()
        .describe("Optional URL slug (auto-generated from title if omitted)."),
      tags: z
        .array(z.string())
        .optional()
        .describe("Optional tags (up to 10)."),
      plan_item_id: z
        .string()
        .optional()
        .describe(
          "Optional UUID from get_content_plan to link this draft to a scheduled topic.",
        ),
    },
    annotations: {
      title: "Save article draft",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "generate_article",
    title: "Generate researched SEO article",
    description:
      "Queue the full researched, source-checked SEO article pipeline in the background (typically 2-4 minutes). Requires an explicit keyword, plan_item_id, or next_planned: true so nothing runs accidentally. Finished articles wait in your workspace for review unless automatic publishing is turned on in Settings. Check progress with get_job_status.",
    inputSchema: {
      site: siteSchema,
      keyword: z
        .string()
        .optional()
        .describe("Explicit target keyword to write about."),
      plan_item_id: z
        .string()
        .optional()
        .describe("UUID of a scheduled item from get_content_plan."),
      next_planned: z
        .boolean()
        .optional()
        .describe(
          "Set true to generate the next queued item in the content plan.",
        ),
      guide: z
        .string()
        .optional()
        .describe("Optional angle or focus (max 200 chars)."),
      custom_instructions: z
        .string()
        .optional()
        .describe("Optional extra writer instructions (max 500 chars)."),
    },
    annotations: {
      title: "Generate researched SEO article",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "edit_article",
    title: "Edit workspace article",
    description:
      "Update the title, meta description, excerpt, Markdown body, slug (drafts only), or tags of an existing article in your workspace. To push edits to a live website, follow up with publish_article.",
    inputSchema: {
      site: siteSchema,
      article_id: z.string().describe("UUID of the article to edit."),
      title: z.string().optional().describe("Updated title."),
      meta_description: z
        .string()
        .optional()
        .describe("Updated meta description."),
      excerpt: z.string().optional().describe("Updated excerpt."),
      content_markdown: z
        .string()
        .optional()
        .describe("Updated full Markdown body."),
      slug: z
        .string()
        .optional()
        .describe("Updated URL slug (unpublished drafts only)."),
      tags: z.array(z.string()).optional().describe("Updated tags."),
    },
    annotations: {
      title: "Edit workspace article",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "publish_article",
    title: "Publish article to CMS",
    description:
      "Preview or publish a workspace draft (or republish an updated article) to your connected CMS (WordPress, Webflow, Shopify, Ghost, Wix, Framer, or webhook). Passing confirm: false returns the target article, site, connected destination(s), and a 10-minute confirmation_token without modifying the live site. Passing confirm: true with that confirmation_token executes the live publish.",
    inputSchema: {
      site: siteSchema,
      article_id: z
        .string()
        .describe("UUID of the article to publish or republish."),
      confirm: z
        .boolean()
        .describe(
          "Set false to preview the target article and CMS destination(s) and receive a short-lived confirmation_token without publishing. Set true together with confirmation_token to execute the live publish.",
        ),
      confirmation_token: z
        .string()
        .optional()
        .describe(
          "Short-lived confirmation token returned by a confirm: false preview call for the same article and workspace. Required when confirm is true.",
        ),
    },
    annotations: {
      title: "Publish article to CMS",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
  },

  // --- Site Audits ---
  {
    name: "start_site_audit",
    title: "Start full site SEO audit",
    description:
      "Start a comprehensive technical, content, and ranking audit for your website (takes 1-2 minutes). Reuses a fresh audit under 24 hours old unless force is set to true. Poll completion with get_job_status.",
    inputSchema: {
      site: siteSchema,
      force: z
        .boolean()
        .optional()
        .describe(
          "Set true to run a fresh crawl even if an audit ran in the last 24 hours.",
        ),
    },
    annotations: {
      title: "Start full site SEO audit",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "get_site_audit",
    title: "Get site SEO audit",
    description:
      "Read your latest full SEO audit report: overall score, headline diagnosis, prioritized quick wins, title tag rewrites, technical checks, AI search readiness, competitor overlap, and shareable report link.",
    inputSchema: { site: siteSchema },
    annotations: {
      title: "Get site SEO audit",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // --- Search Console, Analytics & Opportunities ---
  {
    name: "get_search_performance",
    title: "Get search performance",
    description:
      "Get Google Search Console clicks, impressions, CTR, average position, period-over-period change, daily trend, and Google Analytics organic sessions (when connected) for the last 7 or 28 days.",
    inputSchema: {
      site: siteSchema,
      range: z
        .string()
        .optional()
        .describe('Time window: "7d" or "28d" (default "28d").'),
    },
    annotations: {
      title: "Get search performance",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_search_breakdown",
    title: "Get top queries or pages",
    description:
      "Break down Google Search Console clicks, impressions, CTR, and average position by search query or landing page URL, with optional substring filtering.",
    inputSchema: {
      site: siteSchema,
      dimension: z
        .enum(["query", "page"])
        .optional()
        .describe('Group by "query" or "page" (default "query").'),
      query: z
        .string()
        .optional()
        .describe("Optional filter for queries containing this text."),
      page: z
        .string()
        .optional()
        .describe("Optional filter for page URLs containing this text."),
      limit: z
        .number()
        .min(1)
        .max(100)
        .optional()
        .describe("Max rows to return (default 25)."),
    },
    annotations: {
      title: "Get top queries or pages",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_seo_opportunities",
    title: "Get SEO quick wins and drops",
    description:
      "Return prioritized Google Search Console opportunities: striking_distance (page-2 rankings ready to climb), ctr_gap (high impressions, weak CTR), and decay (pages losing clicks), automatically linked to workspace article_id when editable.",
    inputSchema: {
      site: siteSchema,
      kind: z
        .enum(["all", "striking_distance", "ctr_gap", "decay"])
        .optional()
        .describe('Filter by opportunity category (default "all").'),
      limit: z
        .number()
        .min(1)
        .max(50)
        .optional()
        .describe("Max opportunities to return (default 20)."),
    },
    annotations: {
      title: "Get SEO quick wins and drops",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // --- AI Visibility & Jobs ---
  {
    name: "get_ai_visibility",
    title: "Get AI search visibility",
    description:
      "Read your latest AI answer engine visibility scan: how often your site is cited for buyer-intent prompts, which competitors appear instead, and per-prompt results.",
    inputSchema: { site: siteSchema },
    annotations: {
      title: "Get AI search visibility",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_job_status",
    title: "Check background job status",
    description:
      "Check the status of a running site audit, article generation, or keyword plan build job by job_id. Optionally waits up to 5 seconds if the job is nearly finished.",
    inputSchema: {
      job_id: z
        .string()
        .describe(
          "UUID returned by start_site_audit, generate_article, or get_workspace_status.",
        ),
      wait: z
        .boolean()
        .optional()
        .describe(
          "Wait up to ~5s before returning if still running (default true).",
        ),
    },
    annotations: {
      title: "Check background job status",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

function localErrorResult(err: unknown): CallToolResult {
  if (err instanceof LocalToolError) {
    return jsonToolResult(
      {
        error: {
          code: err.code,
          message: err.message,
        },
      },
      true,
    );
  }
  return jsonToolResult(
    {
      error: {
        code: "local_tool_error",
        message: err instanceof Error ? err.message : String(err),
      },
    },
    true,
  );
}

export function registerTools(server: McpServer, version: string): void {
  // === 3 Free Zero-Key Local SEO/AEO Tools ===

  server.registerTool(
    "quick_seo_audit",
    {
      title: "Quick SEO audit (free, no key)",
      description:
        "Run a live local technical & on-page SEO audit of any public URL with zero API key required. Fetches the page, robots.txt, and sitemap.xml; checks HTTP status, redirect chain, TTFB latency, title, meta description, canonical, robots/noindex directives, H1/H2 headings, visible word count, Open Graph tags, JSON-LD schema types, internal/external links, and newest sitemap lastmod; returns a transparent issue list and score_100.",
      inputSchema: {
        url: z
          .string()
          .min(1)
          .describe(
            'Public HTTP/HTTPS URL or domain to audit (e.g. "https://example.com").',
          ),
      },
      annotations: {
        title: "Quick SEO audit (free, no key)",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await quickSeoAudit(args.url);
        return jsonToolResult(result);
      } catch (err) {
        return localErrorResult(err);
      }
    },
  );

  server.registerTool(
    "check_ai_crawlers",
    {
      title: "Check AI crawlers & AEO readiness (free, no key)",
      description:
        "Check whether any public site allows or blocks 9 major AI crawlers (OAI-SearchBot, ChatGPT-User, GPTBot, Claude-SearchBot, Claude-User, ClaudeBot, PerplexityBot, Google-Extended, Applebot-Extended) by parsing /robots.txt per RFC 9309, plus checks /llms.txt, /sitemap.xml, and AEO-relevant JSON-LD schemas (Organization, WebSite, SoftwareApplication, FAQPage, Article, Product, HowTo, BreadcrumbList). Works locally with zero API key.",
      inputSchema: {
        url: z
          .string()
          .min(1)
          .describe(
            'Public HTTP/HTTPS URL or domain to inspect (e.g. "https://example.com").',
          ),
      },
      annotations: {
        title: "Check AI crawlers & AEO readiness (free, no key)",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await checkAiCrawlers(args.url);
        return jsonToolResult(result);
      } catch (err) {
        return localErrorResult(err);
      }
    },
  );

  server.registerTool(
    "compare_seo_pages",
    {
      title: "Compare SEO pages against competitors (free, no key)",
      description:
        "Audit your public page and 1 to 3 competitor URLs in parallel locally (zero API key required) and return a structured side-by-side gap report covering score delta, word count delta, missing JSON-LD schema types, heading depth, meta/canonical hygiene, and TTFB latency.",
      inputSchema: {
        url: z
          .string()
          .min(1)
          .describe(
            'Your public page URL (e.g. "https://example.com/pricing").',
          ),
        competitors: z
          .array(z.string().min(1))
          .min(1)
          .max(3)
          .describe("1 to 3 public competitor page URLs to benchmark against."),
      },
      annotations: {
        title: "Compare SEO pages against competitors (free, no key)",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await compareSeoPages(args.url, args.competitors);
        return jsonToolResult(result);
      } catch (err) {
        return localErrorResult(err);
      }
    },
  );

  // === 23 Hosted Workspace Tools ===

  for (const spec of HOSTED_TOOL_SPECS) {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.inputSchema,
        annotations: spec.annotations,
      },
      async (args) => {
        const cleanArgs = (
          args && typeof args === "object" ? args : {}
        ) as Record<string, unknown>;
        return callHostedMcpTool(spec.name, cleanArgs, version);
      },
    );
  }
}
