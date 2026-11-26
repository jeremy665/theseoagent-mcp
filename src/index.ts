#!/usr/bin/env node
/**
 * theseoagent-mcp: stdio MCP server exposing The SEO Agent's public REST API
 * (https://www.theseoagent.ai/api/v1) as MCP tools.
 *
 * IMPORTANT: stdout is the JSON-RPC protocol channel. All diagnostics go to stderr.
 */

import { createRequire } from 'node:module'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

import { registerTools } from './tools.js'

// Read the version from package.json (always in the npm tarball, one level up
// from dist/) so serverInfo.version can never drift from the published version.
const { version } = createRequire(import.meta.url)('../package.json') as { version: string }

async function main(): Promise<void> {
  const server = new McpServer({
    name: 'theseoagent',
    version,
  })

  registerTools(server)

  if (!process.env.THESEOAGENT_API_KEY) {
    console.error(
      '[theseoagent-mcp] THESEOAGENT_API_KEY is not set. The server will start, but tool calls will fail until you set it. Mint a key at https://www.theseoagent.ai/settings/api-keys',
    )
  }

  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error('[theseoagent-mcp] ready on stdio')
}

main().catch((err) => {
  console.error('[theseoagent-mcp] fatal:', err)
  process.exit(1)
})
