---
name: seo-agent
description: Run live SEO and AI search workflows with The SEO Agent MCP server. Use when the user asks for Google Search Console quick wins, technical site audits, real keyword search volume and difficulty, AI visibility checks, brand-aligned article briefs and drafts, or publishing to their connected CMS.
---

Use the connected `the-seo-agent` MCP server to work directly with the user's SEO Agent workspace.

## Authentication

If any tool call reports that the server is not connected or needs sign-in, ask the user to connect **The SEO Agent** in Integrations and complete the browser OAuth 2.1 sign-in.

## Core workflows

1. **Workspace health & quick wins**
   - Call `get_workspace_status` to check the active project, audit state, and connected integrations.
   - Call `get_seo_opportunities` for page-2 striking-distance keywords, low-CTR titles, and decaying pages.
   - Call `get_search_performance` and `get_search_breakdown` for 7-day or 28-day Google Search Console clicks, impressions, CTR, queries, and pages.

2. **Technical audits & AI visibility**
   - Call `get_site_audit` to inspect the latest crawl score, technical findings, title rewrites, and competitor overlap.
   - Call `start_site_audit` to trigger a fresh crawl, then check progress with `get_job_status`.
   - Call `get_ai_visibility` to check how the brand appears across AI search engines.

3. **Keyword research & content planning**
   - Call `research_keywords` to look up measured monthly search volume, keyword difficulty, CPC, and search intent.
   - Call `get_content_plan` to inspect queued topics, `add_to_plan` to queue new targets, and `update_plan_item` to adjust priority or metadata.

4. **Drafting & confirmed CMS publishing**
   - Call `get_site_pages` and `get_article_brief` before drafting so every draft uses the workspace's brand voice, writing rules, verified internal links, and duplicate checks.
   - Inspect existing drafts with `list_articles` and `get_article`, create or update drafts with `save_article` and `edit_article`, or trigger full server-side drafting with `generate_article`.
   - Check connected publishing destinations with `get_connections` and site config with `get_site_settings` (or `update_site_settings` after confirmation).
   - **Always ask the user for explicit confirmation before calling `publish_article`** so nothing goes live to WordPress, Shopify, Webflow, Ghost, Wix, or a custom webhook without approval.
