# The SEO Agent Plugin (Agent Plugins 1.1.0)

Hosted OAuth 2.1 MCP plugin + companion skill for [The SEO Agent](https://www.theseoagent.ai).

## What is included

- **Hosted Streamable HTTP MCP server:** `https://www.theseoagent.ai/mcp` (23 live tools covering Google Search Console insights, technical site audits, real keyword volume, AI visibility, brand-grounded article briefs/drafts, and confirmed CMS publishing; zero destructive delete tools).
- **Companion skill (`seo-agent`):** Teaches your bot which tools to call and enforces explicit user confirmation before `publish_article`.

## Authentication

- Uses OAuth 2.1 + PKCE + Dynamic Client Registration discovered automatically from `https://www.theseoagent.ai/.well-known/oauth-protected-resource`.
- Click **Sign in** after installing the plugin and authorize your workspace in the browser.
- Requires an active The SEO Agent account (starts at US$1 for a 3-day trial, then US$99/month; cancel anytime in one click).

## Links

- Setup & Docs: https://www.theseoagent.ai/connect/mcp
- Privacy Policy: https://www.theseoagent.ai/privacy
- Terms of Service: https://www.theseoagent.ai/terms
- Support: jeremy@theseoagent.ai
