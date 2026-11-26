/**
 * The 7 MCP tools exposed by theseoagent-mcp.
 *
 * Every tool talks to the live REST API at https://www.theseoagent.ai/api/v1.
 * The server starts and serves tools/list even without THESEOAGENT_API_KEY;
 * tool calls without a key return a clear isError result.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { ApiError, TheSeoAgentClient } from './client.js'
import { isTerminal, pollJob, type Job } from './jobs.js'

const KEY_URL = 'https://www.theseoagent.ai/settings/api-keys'

const GENERATE_TIMEOUT_MS = 20 * 60 * 1000
const KEYWORD_RESEARCH_TIMEOUT_MS = 12 * 60 * 1000
const AUDIT_TIMEOUT_MS = 12 * 60 * 1000

type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>

function getClient(): TheSeoAgentClient | null {
  const apiKey = process.env.THESEOAGENT_API_KEY
  if (!apiKey || !apiKey.trim()) return null
  return new TheSeoAgentClient({ apiKey: apiKey.trim() })
}

function jsonResult(payload: unknown, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  }
}

function missingKeyResult(): CallToolResult {
  return jsonResult(
    {
      error: 'THESEOAGENT_API_KEY is not set',
      fix: `Set the THESEOAGENT_API_KEY environment variable to your sk_live_... key. Mint one at ${KEY_URL}`,
    },
    true,
  )
}

function apiErrorResult(err: unknown): CallToolResult {
  if (err instanceof ApiError) {
    return jsonResult(
      {
        error: {
          code: err.code,
          message: err.message,
          status: err.status,
          ...(Object.keys(err.extras).length > 0 ? { details: err.extras } : {}),
        },
        request_id: err.requestId,
      },
      true,
    )
  }
  return jsonResult(
    {
      error: {
        code: 'unexpected_error',
        message: err instanceof Error ? err.message : String(err),
      },
    },
    true,
  )
}

/**
 * Best-effort notifications/progress sender. Returns a callback that never throws;
 * undefined when the client did not request progress (no progressToken).
 */
function progressNotifier(
  extra: ToolExtra,
  label: string,
): ((message: string) => Promise<void>) | undefined {
  const progressToken = extra._meta?.progressToken
  if (progressToken === undefined) return undefined
  let tick = 0
  return async (message: string) => {
    try {
      await extra.sendNotification({
        method: 'notifications/progress',
        params: { progressToken, progress: ++tick, message: `${label}: ${message}` },
      })
    } catch {
      // A failed notification must never kill the poll.
    }
  }
}

function timedOutPayload(
  jobId: string,
  pollUrl: string | undefined,
  lastJob: Job | null,
  what: string,
) {
  return {
    timed_out: true,
    job_id: jobId,
    ...(pollUrl ? { poll_url: pollUrl } : {}),
    last_known_state: lastJob,
    note: `The ${what} is still running server-side. Check on it later with GET ${pollUrl ?? `/jobs/${jobId}`} (Authorization: Bearer <key>), or re-run this tool's read counterpart once it finishes.`,
  }
}

export function registerTools(server: McpServer): void {
  // 1. list_projects
  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description:
        'List the projects (sites) on your The SEO Agent account. Returns id, name, domain, status, default_language, created_at, updated_at for each project. Call this first to get a project_id for the other tools.',
      inputSchema: {},
    },
    async () => {
      const client = getClient()
      if (!client) return missingKeyResult()
      try {
        const { data, requestId } = await client.get<{ projects: unknown[] }>('/projects')
        return jsonResult({ projects: data.projects, request_id: requestId })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )

  // 2. list_articles
  server.registerTool(
    'list_articles',
    {
      title: 'List articles',
      description:
        'List generated articles, newest first. Filter by project and status. Returns articles plus next_cursor for pagination (pass it back as cursor on a follow-up call; null means end of list).',
      inputSchema: {
        project_id: z
          .string()
          .uuid()
          .optional()
          .describe('Filter to one project (UUID from list_projects).'),
        status: z.string().optional().describe('Filter by article status (e.g. draft, published).'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Page size, 1-100. Default 20.'),
        cursor: z
          .string()
          .optional()
          .describe('Pagination cursor: the next_cursor value from the previous page.'),
      },
    },
    async (args) => {
      const client = getClient()
      if (!client) return missingKeyResult()
      try {
        const { data, requestId } = await client.get<{
          articles: unknown[]
          next_cursor: string | null
        }>('/articles', {
          project_id: args.project_id,
          status: args.status,
          limit: args.limit,
          cursor: args.cursor,
        })
        return jsonResult({
          articles: data.articles,
          next_cursor: data.next_cursor,
          request_id: requestId,
        })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )

  // 3. get_article
  server.registerTool(
    'get_article',
    {
      title: 'Get an article',
      description:
        'Fetch one article by id, including the full content: content_markdown, content_html, meta_description, image_url and tags, on top of the summary fields list_articles returns.',
      inputSchema: {
        article_id: z
          .string()
          .uuid()
          .describe('Article UUID from list_articles or generate_article.'),
      },
    },
    async (args) => {
      const client = getClient()
      if (!client) return missingKeyResult()
      try {
        const { data, requestId } = await client.get<{ article: unknown }>(
          `/articles/${args.article_id}`,
        )
        return jsonResult({ article: data.article, request_id: requestId })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )

  // 4. generate_article
  server.registerTool(
    'generate_article',
    {
      title: 'Generate an article',
      description:
        'Queue a fact-checked SEO article for a keyword and wait for it to finish (typically several minutes; this call polls up to 20 minutes). Cap: 1 article per project per day. On success the result includes article_id; use get_article to read the content and publish_article to push it to the connected CMS.',
      inputSchema: {
        project_id: z.string().uuid().describe('Project UUID from list_projects.'),
        keyword: z
          .string()
          .min(2)
          .max(120)
          .describe('Target keyword or topic for the article (2-120 chars).'),
        guide: z
          .string()
          .max(200)
          .optional()
          .describe('Optional short angle/guide for the article (max 200 chars).'),
        custom_instructions: z
          .string()
          .max(500)
          .optional()
          .describe('Optional extra instructions for the writer (max 500 chars).'),
      },
    },
    async (args, extra) => {
      const client = getClient()
      if (!client) return missingKeyResult()
      const notify = progressNotifier(extra, 'generate_article')
      try {
        const { data } = await client.post<{ job_id: string; status: string; poll_url: string }>(
          '/agents/generate',
          {
            project_id: args.project_id,
            keyword: args.keyword,
            ...(args.guide ? { guide: args.guide } : {}),
            ...(args.custom_instructions ? { custom_instructions: args.custom_instructions } : {}),
          },
        )
        await notify?.('queued, polling for completion')

        const result = await pollJob(client, data.job_id, {
          timeoutMs: GENERATE_TIMEOUT_MS,
          onProgress: notify,
        })

        if (result.timedOut || !result.job || !isTerminal(result.job.status)) {
          return jsonResult(
            timedOutPayload(data.job_id, data.poll_url, result.job, 'article generation'),
          )
        }
        if (result.job.status !== 'succeeded') {
          return jsonResult({ job: result.job }, true)
        }
        return jsonResult({
          job: result.job,
          next_steps:
            'Article generated. Use get_article with the article_id above to read the full content, and publish_article to push it to the connected CMS.',
        })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )

  // 5. keyword_research
  server.registerTool(
    'keyword_research',
    {
      title: 'Run keyword research',
      description:
        'Run the full keyword research pipeline for a project (live keyword data, clustering, article planning) and wait for it to finish (this call polls up to 12 minutes). Cap: 10 runs per day. The project must have a domain set.',
      inputSchema: {
        project_id: z.string().uuid().describe('Project UUID from list_projects.'),
      },
    },
    async (args, extra) => {
      const client = getClient()
      if (!client) return missingKeyResult()
      const notify = progressNotifier(extra, 'keyword_research')
      try {
        const { data } = await client.post<{
          job_id?: string
          status: string
          keywords_requested?: number
          poll_url?: string
          message?: string
        }>('/agents/keyword-research', { project_id: args.project_id })
        // 202 `finding_more`: the project's keywords are kept topped up automatically and
        // more are already being found. No job was started, so there is nothing to poll.
        if (!data.job_id || !data.poll_url) {
          return jsonResult({
            status: data.status,
            message:
              data.message ??
              'More keywords are being found for this project now. They appear in its plan shortly.',
          })
        }
        await notify?.('queued, polling for completion')

        const result = await pollJob(client, data.job_id, {
          timeoutMs: KEYWORD_RESEARCH_TIMEOUT_MS,
          onProgress: notify,
        })

        if (result.timedOut || !result.job || !isTerminal(result.job.status)) {
          return jsonResult(
            timedOutPayload(data.job_id, data.poll_url, result.job, 'keyword research run'),
          )
        }
        if (result.job.status !== 'succeeded') {
          return jsonResult({ job: result.job }, true)
        }
        return jsonResult({ job: result.job, keywords_requested: data.keywords_requested })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )

  // 6. run_audit
  server.registerTool(
    'run_audit',
    {
      title: 'Run an SEO audit',
      description:
        'Run a deep SEO audit on any domain (crawl, on-page parsing, ranking data, AI-content scoring, strategic findings) and wait for it to finish (this call polls up to 12 minutes). Cap: 5 audits per day. The result includes a shareable report_url.',
      inputSchema: {
        domain: z
          .string()
          .min(4)
          .max(253)
          .describe('Bare domain to audit, e.g. example.com (no protocol).'),
      },
    },
    async (args, extra) => {
      const client = getClient()
      if (!client) return missingKeyResult()
      const notify = progressNotifier(extra, 'run_audit')

      let jobId: string
      let pollUrl: string | undefined
      let reportUrl: string | undefined
      try {
        const { data } = await client.post<{
          job_id: string
          status: string
          domain: string
          report_url: string
          poll_url: string
        }>('/agents/audit', { domain: args.domain })
        jobId = data.job_id
        pollUrl = data.poll_url
        reportUrl = data.report_url
      } catch (err) {
        // An audit for this domain is already running: poll the existing job instead of failing.
        if (
          err instanceof ApiError &&
          err.code === 'audit_already_running' &&
          typeof err.extras['job_id'] === 'string'
        ) {
          jobId = err.extras['job_id'] as string
          pollUrl =
            typeof err.extras['poll_url'] === 'string'
              ? (err.extras['poll_url'] as string)
              : undefined
          await notify?.('audit already running for this domain, attaching to the existing job')
        } else {
          return apiErrorResult(err)
        }
      }

      try {
        const result = await pollJob(client, jobId, {
          timeoutMs: AUDIT_TIMEOUT_MS,
          onProgress: notify,
        })

        if (result.timedOut || !result.job || !isTerminal(result.job.status)) {
          return jsonResult(timedOutPayload(jobId, pollUrl, result.job, 'audit'))
        }
        if (result.job.status !== 'succeeded') {
          return jsonResult({ job: result.job }, true)
        }
        const finalReportUrl =
          (typeof result.job.report_url === 'string' && result.job.report_url) || reportUrl || null
        return jsonResult({
          report_url: finalReportUrl,
          note: finalReportUrl ? `Full audit report: ${finalReportUrl}` : undefined,
          job: result.job,
        })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )

  // 7. publish_article
  server.registerTool(
    'publish_article',
    {
      title: 'Publish an article',
      description:
        "Publish a generated article to the project's connected CMS (WordPress, Webflow, Shopify, Wix, Ghost, or webhook). Synchronous: returns the dispatch result directly.",
      inputSchema: {
        article_id: z
          .string()
          .uuid()
          .describe('Article UUID from list_articles or generate_article.'),
      },
    },
    async (args) => {
      const client = getClient()
      if (!client) return missingKeyResult()
      try {
        const { data, requestId } = await client.post<{ dispatch: unknown }>('/agents/publish', {
          article_id: args.article_id,
        })
        return jsonResult({ dispatch: data.dispatch, request_id: requestId })
      } catch (err) {
        return apiErrorResult(err)
      }
    },
  )
}
