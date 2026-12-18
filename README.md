# theseoagent-mcp

[![theseoagent-mcp MCP server](https://glama.ai/mcp/servers/jeremy665/theseoagent-mcp/badges/score.svg)](https://glama.ai/mcp/servers/jeremy665/theseoagent-mcp)
[![Theseoagent Mcp score on AI Agents Listing](https://aiagentslisting.com/theseoagent-mcp/badge.svg?variant=score)](https://aiagentslisting.com/mcp/theseoagent-mcp)

[The SEO Agent](https://www.theseoagent.ai) as 26 MCP tools, a 1-command SEO/AEO CLI, and a zero-key GitHub Action.

- **3 free zero-key local tools** run directly in Node on any public URL with zero API key and zero signup: technical SEO audit, 9-bot AI crawler & `llms.txt` check (RFC 9309), and competitor page comparison.
- **23 hosted workspace tools** bridge directly to `https://www.theseoagent.ai/mcp` when `THESEOAGENT_API_KEY` is set (or via 1-click OAuth 2.1 in Claude) for live Google Search Console clicks and quick wins, measured keyword search volume, full-site audits, AI visibility scans, content planning, and confirmed CMS publishing.

## 1-click install

| Client | Install link | Tools included |
| --- | --- | --- |
| **VS Code** | [Install in VS Code (1-click)](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522theseoagent%2522%252C%2522type%2522%253A%2522stdio%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522theseoagent-mcp%25402.2.0%2522%255D%257D) | 3 free zero-key local tools (+ 23 hosted via `npx theseoagent-mcp connect`) |
| **Cursor** | [Install in Cursor (1-click installer)](https://www.theseoagent.ai/connect/mcp#install-cursor) | 3 free zero-key local tools (+ 23 hosted via `npx theseoagent-mcp connect`) |
| **Claude.ai & Desktop** | [Connect in Claude (1-click OAuth 2.1)](https://www.theseoagent.ai/go/claude-connector) | All 23 hosted workspace tools (no Node or API key needed) |
| **ChatGPT** | [Add to ChatGPT (official plugin)](https://www.theseoagent.ai/go/chatgpt-plugin) | All 23 hosted workspace tools (no Node or API key needed) |

## Quick start: 1-command CLI (zero API key)

Run instant SEO & AEO checks straight from your terminal (Node 18+):

```sh
# Technical & on-page SEO audit (page + robots.txt + sitemap.xml + score_100)
npx -y theseoagent-mcp audit https://example.com

# Check 9 AI crawlers (OpenAI, Claude, Perplexity, Google, Apple), llms.txt & AEO JSON-LD
npx -y theseoagent-mcp ai-check https://example.com

# Side-by-side SEO gap comparison against 1 to 3 competitor URLs
npx -y theseoagent-mcp compare https://example.com https://competitor1.com https://competitor2.com

# Add --json to any command for machine-readable output
npx -y theseoagent-mcp audit https://example.com --json

# Connect your hosted 23-tool workspace in 1 command (browser approval, saves key with 0600 perms)
npx -y theseoagent-mcp connect yoursite.com

# Check connection status or remove locally saved credentials
npx -y theseoagent-mcp status
npx -y theseoagent-mcp disconnect
```

## GitHub Action (Zero-Key CI SEO & AI Crawler Audit)

Audit PR preview URLs or production sites directly in GitHub Actions with **zero API key** and **zero signup**. Writes a Markdown summary to the job step summary, optionally upserts a single sticky PR comment (`<!-- theseoagent-seo-audit -->`), and can gate merges on SEO score or blocked AI search crawlers.

```yaml
- name: Run zero-key SEO & AI crawler audit
  id: seo
  uses: jeremy665/theseoagent-mcp@v2
  with:
    url: https://example.com
    fail-on-score: '75'
    fail-on-blocked-ai-bots: 'true'
    comment: 'true'
    github-token: ${{ github.token }}
```

| Input | Required | Default | What it does |
| --- | --- | --- | --- |
| `url` | Yes | - | Public `https://` URL to audit (preview deployment or production URL). |
| `fail-on-score` | No | `'0'` | Minimum SEO score (`0`-`100`) required to pass. Fails the job if `score < fail-on-score`. |
| `fail-on-blocked-ai-bots` | No | `'false'` | When `'true'`, fails if any AI search/retrieval bot (`OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`) is blocked, or if `/robots.txt` cannot be verified (fails closed on 5xx, 403/429 WAF blocks, timeouts, or HTML challenge pages; HTTP 404/410 allows by default per RFC 9309). |
| `comment` | No | `'false'` | When `'true'` on `pull_request` / `pull_request_target` with `github-token`, upserts a single sticky PR comment. Warns gracefully on fork PRs lacking write permissions. |
| `github-token` | No | `''` | GitHub token (`${{ github.token }}`) for PR comments (requires `pull-requests: write`). |

**Outputs:** `score` (`0`-`100`), `blocked-count` (count of blocked AI search/retrieval bots), `blocked-bots` (comma-separated names), and `verified` (`true` or `false` for `/robots.txt` verification).

See [examples/seo-audit-workflow.yml](examples/seo-audit-workflow.yml) for a full PR preview + daily scheduled production workflow.

## Install as an MCP server

### Option A: Claude.ai & Claude Desktop (1-click OAuth 2.1, recommended)

Connect in one click via [The SEO Agent Claude connector](https://www.theseoagent.ai/go/claude-connector) (zero Node setup, zero API keys to copy, all 23 live workspace tools).

Or connect manually via Streamable HTTP OAuth 2.1 in Claude, ChatGPT, or any compatible MCP client:

```text
https://www.theseoagent.ai/mcp
```

### Option B: Local stdio MCP server (VS Code, Cursor, Claude Code, Claude Desktop)

Works immediately with **no API key** for the 3 local SEO/AEO tools. Add `THESEOAGENT_API_KEY` anytime to unlock all 23 hosted workspace tools (26 total).

#### VS Code

1-click install (3 free zero-key local tools + 23 hosted via `THESEOAGENT_API_KEY`):

[Install in VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522theseoagent%2522%252C%2522type%2522%253A%2522stdio%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522theseoagent-mcp%25402.2.0%2522%255D%257D)

Or add `.vscode/mcp.json` manually (`env` is optional when you run `npx theseoagent-mcp connect`):

```json
{
  "servers": {
    "theseoagent": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "theseoagent-mcp@2.2.0"],
      "env": {
        "THESEOAGENT_API_KEY": "sk_live_..."
      }
    }
  }
}
```

#### Cursor

1-click Cursor installer: [Install in Cursor](https://www.theseoagent.ai/connect/mcp#install-cursor)

Or add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global) (`env` is optional for the 3 free local tools):

```json
{
  "mcpServers": {
    "theseoagent": {
      "command": "npx",
      "args": ["-y", "theseoagent-mcp"],
      "env": {
        "THESEOAGENT_API_KEY": "sk_live_..."
      }
    }
  }
}
```

#### Claude Code

```sh
# Zero-key local tools only:
claude mcp add theseoagent -- npx -y theseoagent-mcp

# Full 26 tools (3 local + 23 hosted workspace tools):
claude mcp add theseoagent -e THESEOAGENT_API_KEY=sk_live_... -- npx -y theseoagent-mcp
```

#### Claude Desktop

Add to `claude_desktop_config.json` (`env` is optional if you only want the 3 free local tools):

```json
{
  "mcpServers": {
    "theseoagent": {
      "command": "npx",
      "args": ["-y", "theseoagent-mcp"],
      "env": {
        "THESEOAGENT_API_KEY": "sk_live_..."
      }
    }
  }
}
```

## All 26 tools

### Free zero-key local SEO & AEO tools (3 tools)

Run locally in Node with built-in SSRF protection (blocks localhost, private IPv4/IPv6, link-local/metadata IPs, and unsafe redirects; DNS-pinned sockets; 15s timeout; 2MB response cap).

| Tool                | What it does                                                                                                                                                                                                                                                                                                                                                                                                     | Auth required |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `quick_seo_audit`   | Fetches a live page + `robots.txt` + `sitemap.xml`. Checks HTTP status, redirect chain, TTFB latency, title, meta description, canonical, meta robots / `X-Robots-Tag`, H1/H2 headings, visible word count, Open Graph tags, JSON-LD `@type` list, internal/external links, newest sitemap `<lastmod>`, transparent issue list, and `score_100`.                                                                 | None          |
| `check_ai_crawlers` | Parses `/robots.txt` per RFC 9309 for 9 AI crawlers (`OAI-SearchBot`, `ChatGPT-User`, `GPTBot`, `Claude-SearchBot`, `Claude-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Applebot-Extended`), marks crawlers `unverified` on 5xx/WAF/timeout/HTML responses (never falsely claiming 9/9 allowed), checks `/llms.txt`, `/sitemap.xml`, and AEO JSON-LD schemas (`Organization`, `WebSite`, `SoftwareApplication`, `FAQPage`, `Article`, `Product`, `HowTo`, `BreadcrumbList`). | None          |
| `compare_seo_pages` | Runs `quick_seo_audit` in parallel on your URL and 1 to 3 competitor URLs, returning a side-by-side gap report (score delta, word count delta, missing JSON-LD schemas, heading depth, meta/canonical hygiene, and TTFB latency).                                                                                                                                                                                | None          |

### Hosted workspace tools (23 tools, require `THESEOAGENT_API_KEY` or OAuth)

Proxied cleanly over MCP Streamable HTTP JSON-RPC to `https://www.theseoagent.ai/mcp`.

| Category       | Tool                     | What it does                                                                                                                       |
| -------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Workspace      | `get_workspace_status`   | Fast overview of connected site(s), latest audit score, content plan count, recent articles, AI visibility, and connection status. |
| Workspace      | `get_site_settings`      | Read site profile, target market, audiences, competitors, brand voice, article length preset, and custom instructions.             |
| Workspace      | `update_site_settings`   | Update business description, audiences, competitors, brand voice, writing instructions, market, or blog URL.                       |
| Workspace      | `get_connections`        | Check status of Google Search Console, GA4, and connected CMS destinations (WordPress, Webflow, Shopify, Ghost, Wix, Webhook).     |
| Keywords       | `research_keywords`      | Look up real monthly search volume, keyword difficulty (0-100), CPC, and intent for up to 25 keywords.                             |
| Keywords       | `get_content_plan`       | List upcoming scheduled articles in your content calendar with volume, difficulty, intent, and scheduled date.                     |
| Keywords       | `add_to_plan`            | Schedule a keyword on your content calendar with optional title, angle guide, instructions, and date.                              |
| Keywords       | `update_plan_item`       | Edit title, editorial guide, instructions, or date of an upcoming planned article.                                                 |
| Keywords       | `get_site_pages`         | List known URLs and titles on your site for verified internal linking and duplicate checks.                                        |
| Articles       | `get_article_brief`      | Assemble a complete SEO writing brief with brand voice, metrics, verified internal links, and overlap checks.                      |
| Articles       | `list_articles`          | List drafted, in-progress, and published articles with status, word count, and live published URLs.                                |
| Articles       | `get_article`            | Fetch an article's full Markdown body, meta description, tags, published URL, and publish history.                                 |
| Articles       | `save_article`           | Save a Markdown article drafted in chat into your workspace as a draft (does not publish live).                                    |
| Articles       | `generate_article`       | Queue the full researched, source-checked SEO article pipeline in the background.                                                  |
| Articles       | `edit_article`           | Update title, meta description, excerpt, Markdown body, slug (drafts), or tags of an existing article.                             |
| Articles       | `publish_article`        | Two-step preview (`confirm: false`) and confirmed live publish (`confirm: true` + `confirmation_token`) to your connected CMS.     |
| Audits         | `start_site_audit`       | Start a comprehensive full-site technical, content, and ranking audit.                                                             |
| Audits         | `get_site_audit`         | Read your latest full SEO audit report, headline diagnosis, quick wins, and shareable report link.                                 |
| Search Console | `get_search_performance` | Get GSC clicks, impressions, CTR, average position, daily trend, and GA4 organic sessions (7d or 28d).                             |
| Search Console | `get_search_breakdown`   | Break down GSC clicks, impressions, CTR, and position by search query or landing page URL.                                         |
| Search Console | `get_seo_opportunities`  | Return prioritized GSC quick wins: `striking_distance`, `ctr_gap`, and `decay` linked to editable articles.                        |
| AI & Jobs      | `get_ai_visibility`      | Read your latest AI answer engine visibility scan and competitor citations per buyer-intent prompt.                                |
| AI & Jobs      | `get_job_status`         | Check status of a background site audit, article generation, or keyword plan job.                                                  |

## Getting a workspace API key

1. Start for US$1 (3-day trial, then $99/mo, cancel in-app anytime) at [theseoagent.ai/signup](https://www.theseoagent.ai/signup).
2. Mint a key at [theseoagent.ai/settings/api-keys](https://www.theseoagent.ai/settings/api-keys). The key is shown once, so copy it then.
3. Set `THESEOAGENT_API_KEY=sk_live_...`.

Or skip API keys altogether in Claude by connecting via OAuth at [theseoagent.ai/go/claude-connector](https://www.theseoagent.ai/go/claude-connector).

## Configuration

| Env var               | Required | Default                          | What it does                                                                                                  |
| --------------------- | -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `THESEOAGENT_API_KEY` | Optional | -                                | Your `sk_live_...` API key. Unlocks all 23 hosted workspace tools. The 3 local SEO/AEO tools work without it. |
| `THESEOAGENT_MCP_URL` | Optional | `https://www.theseoagent.ai/mcp` | Override the hosted MCP Streamable HTTP endpoint.                                                             |

## Example prompts

- "Run `quick_seo_audit` on https://example.com and list the top technical fixes."
- "Check `check_ai_crawlers` on https://example.com to see if ChatGPT, Claude, and Perplexity can crawl us."
- "Compare https://example.com/pricing against https://competitor.com/pricing using `compare_seo_pages`."
- "Check my `get_seo_opportunities` for page-2 quick wins, then load `get_article` for the top page."

## Version history

See [CHANGELOG.md](CHANGELOG.md).

## License

MIT
