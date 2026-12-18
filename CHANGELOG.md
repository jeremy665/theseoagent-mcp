# Changelog

## 2.2.0

Task-matched contextual continuation for the 3 free local CLI & MCP tools, sample-domain filtering, and ChatGPT Plugin links.

- **Task-matched `next_action` continuation:** `quick_seo_audit`, `check_ai_crawlers`, and `compare_seo_pages` remain 100% free and zero-key while returning a structured `next_action` object (`tool`, `domain`, `summary`, `cli_command`, `recommended_hosted_tools`, `hosted_mcp`, `claude_connector`, `chatgpt_plugin`) tailored to the specific audit just completed.
- **Clean CLI `NEXT STEP` output & sample-domain filtering:** Replaces the generic upgrade footer with a task-specific `NEXT STEP` block (`npx theseoagent-mcp connect <domain>`) and automatically filters out sample, placeholder, self, local, and IP-literal hosts (`example.com`, `theseoagent.ai`, `stripe.com`, `linear.app`, `localhost`, IPs) so follow-up commands never suggest connecting junk domains.
- **ChatGPT Plugin + Claude Connector links:** Surfaces both official hosted connector entry points in CLI help, tool guidance, and `next_action`.

## 2.1.1

Patch release: multi-site `connect` verification fix and CLI cleanup.

- **Multi-site `connect` domain accuracy:** Readiness probe now passes the browser-approved `site` to `get_workspace_status` and preserves the approved project's domain rather than falling back to the first site in a multi-site workspace summary.
- **SSE & CLI cleanup:** Parses both JSON and `text/event-stream` responses during setup verification and removes duplicate unreachable CLI command branches.

## 2.1.0

1-command browser workspace connection (`connect`, `status`, `disconnect`) with secure local credential storage.

- **`npx theseoagent-mcp connect [domain]`:** Reuses the hosted Agent Connect browser approval flow (`POST /api/v1/agent-connect`) with verification code display, safe browser launch (`--no-browser` for SSH/headless), polling across sign-in/review/checkout, and setup verification (`X-SEOAgent-Setup-Probe: 1`).
- **Secure local credential persistence:** Atomically saves the approved workspace key in user-private config storage (`~/.config/theseoagent-mcp/credentials.json` on POSIX with `0700`/`0600` permissions; `%APPDATA%\theseoagent-mcp\credentials.json` on Windows). Rejects symlinks and overly permissive modes, never prints raw keys to terminal output, and never sends saved production credentials to a custom `THESEOAGENT_MCP_URL`.
- **Automatic stdio bridge pickup + lifecycle commands:** `theseoagent-mcp` stdio MCP mode checks `THESEOAGENT_API_KEY` first and falls back to saved credentials automatically so Claude Code, Cursor, and VS Code unlock all 23 hosted workspace tools with zero manual key pasting. Added `status` and `disconnect` subcommands plus `Connect this site: npx theseoagent-mcp connect <host>` follow-ups after local CLI audits.

## 2.0.1

Patch release: RFC 9309 robots.txt verification hardening, zero-key GitHub Action, CLI attribution links, and coordinated registry publishing.

- **RFC 9309 `robots.txt` `UNVERIFIED` handling:** `check_ai_crawlers` now reports `unverified` (never falsely `9/9 allowed`) when `/robots.txt` returns 5xx, 403/429 WAF blocks, timeouts, or non-text HTML challenge pages, while preserving RFC 9309 default-allow on HTTP 404/410.
- **Zero-key GitHub Action (`jeremy665/theseoagent-mcp@v2`):** Runs technical SEO and AI crawler checks directly in CI with step summaries, optional sticky PR comments, and fail-closed AI bot gating.
- **Zero-phone-home CLI attribution & dynamic User-Agent:** Adds standard `?utm_source=mcp_cli` and `?utm_source=github_action` links in human-readable CTA hints (zero telemetry sent) and derives the fetcher `User-Agent` version directly from `package.json`.
- **Coordinated release workflow:** `publish.yml` now chains Official MCP Registry publication cleanly after npm provenance publication and exact-version npm visibility verification.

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
