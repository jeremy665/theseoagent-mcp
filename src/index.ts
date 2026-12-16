#!/usr/bin/env node
/**
 * theseoagent-mcp v2.0.0
 *
 * Dual-mode binary:
 * - Default (no args or "serve"): starts the stdio MCP server exposing 26 tools
 *   (3 free zero-key local SEO/AEO tools + 23 hosted workspace tools).
 *   IMPORTANT: stdout is the JSON-RPC protocol channel. All diagnostics go to stderr.
 * - CLI subcommands:
 *   theseoagent-mcp audit <url> [--json]
 *   theseoagent-mcp ai-check <url> [--json]
 *   theseoagent-mcp compare <url> <comp1> [comp2] [comp3] [--json]
 *   theseoagent-mcp --help | --version
 */

import { createRequire } from "node:module";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { runCli } from "./cli.js";
import { CLAUDE_CONNECTOR_URL, getApiKey } from "./hosted-bridge.js";
import { registerTools } from "./tools.js";

const { version } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

const SERVER_INSTRUCTIONS = [
  "The SEO Agent MCP server provides 26 tools: 3 free zero-key local SEO/AEO tools (quick_seo_audit, check_ai_crawlers, compare_seo_pages) that run locally on any public URL immediately with no API key, plus 23 hosted workspace tools for live Google Search Console clicks and quick wins, measured keyword search volume, full-site audits, AI search visibility scans, content planning, and confirmed CMS publishing.",
  "When no workspace is connected yet, use the 3 free local tools immediately, or run `npx theseoagent-mcp connect` in a terminal (or connect via OAuth in Claude) to unlock all 23 workspace tools.",
  "For workspace sessions, start with get_workspace_status. Only cite real numbers returned by tools.",
].join(" ");

async function startStdioServer(): Promise<void> {
  const server = new McpServer(
    {
      name: "theseoagent",
      version,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  registerTools(server, version);

  if (!getApiKey()) {
    console.error(
      `[theseoagent-mcp] No workspace connected yet. 3 free local SEO/AEO tools (quick_seo_audit, check_ai_crawlers, compare_seo_pages) are ready now; run \`npx theseoagent-mcp connect\` or connect via OAuth at ${CLAUDE_CONNECTOR_URL} to unlock all 23 workspace tools.`,
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[theseoagent-mcp] v${version} ready on stdio (26 tools)`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "serve") {
    await startStdioServer();
    return;
  }

  const exitCode = await runCli(argv, version);
  process.exit(exitCode);
}

main().catch((err) => {
  console.error("[theseoagent-mcp] fatal:", err);
  process.exit(1);
});
