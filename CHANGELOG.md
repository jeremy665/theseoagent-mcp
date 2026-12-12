# Changelog

## 2.0.0

Major upgrade: zero-key local SEO/AEO tools, 1-command CLI mode, and full 23-tool hosted workspace bridge (26 tools total).

- **3 free zero-key local SEO & AEO tools** (run locally in Node with built-in SSRF/private-IP guard, DNS pinning, 15s timeout, and 2MB response cap; zero API key or signup required):
  - `quick_seo_audit`: live page + `robots.txt` + `sitemap.xml` technical & on-page audit with transparent issue list and `score_100`.
  - `check_ai_crawlers`: RFC 9309 `robots.txt` check for 9 major AI crawlers (`OAI-SearchBot`, `ChatGPT-User`, `GPTBot`, `Claude-SearchBot`, `Claude-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Applebot-Extended`), `/llms.txt`, `/sitemap.xml`, and AEO JSON-LD schemas.
  - `compare_seo_pages`: parallel side-by-side gap comparison against 1 to 3 competitor URLs (score delta, word count delta, missing schema types, heading depth, meta/canonical hygiene, and TTFB latency).
- **1-command CLI mode** on the same `theseoagent-mcp` binary:
  - `npx theseoagent-mcp audit <url> [--json]`
  - `npx theseoagent-mcp ai-check <url> [--json]`
  - `npx theseoagent-mcp compare <url> <comp1> [comp2] [comp3] [--json]`
  - `theseoagent-mcp --help` / `--version` (default or `serve` starts the stdio MCP server with zero stdout noise).
- **Full 23-tool hosted workspace bridge** over Streamable HTTP JSON-RPC (`https://www.theseoagent.ai/mcp`, `MCP-Protocol-Version: 2025-03-26`, handling JSON and SSE responses): brings local stdio parity with the official hosted connector across Google Search Console, keyword research, content calendar, article briefs, drafting/editing, two-step confirmed CMS publishing, full-site audits, AI visibility scans, and background jobs.

## 1.0.0

First public release.

- stdio MCP server with 7 tools: `list_projects`, `list_articles`, `get_article`, `generate_article`, `keyword_research`, `run_audit`, `publish_article`.
- Long-running tools poll their job and send MCP progress notifications; on timeout they return `job_id` + `poll_url`.
- Starts and lists tools without an API key; tool calls explain how to set `THESEOAGENT_API_KEY`.
