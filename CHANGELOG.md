# Changelog

## 1.0.0

First public release.

- stdio MCP server with 7 tools: `list_projects`, `list_articles`, `get_article`, `generate_article`, `keyword_research`, `run_audit`, `publish_article`.
- Long-running tools poll their job and send MCP progress notifications; on timeout they return `job_id` + `poll_url`.
- Starts and lists tools without an API key; tool calls explain how to set `THESEOAGENT_API_KEY`.
