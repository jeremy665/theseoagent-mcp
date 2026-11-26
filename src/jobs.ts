/**
 * Job polling for the async agent endpoints (/agents/generate, /agents/keyword-research, /agents/audit).
 *
 * Polls GET /jobs/:id until the job reaches a terminal status (succeeded | failed | canceled),
 * waiting out 429s using retry_after_seconds. On overall timeout it does NOT throw: it returns
 * the last seen job state with timedOut=true so the caller can hand back job_id + poll_url.
 */

import { ApiError, TheSeoAgentClient } from './client.js'

export interface Job {
  id: string
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled' | string
  current_stage?: string | null
  error?: string | null
  [key: string]: unknown
}

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'canceled'])

export function isTerminal(status: string | undefined): boolean {
  return status !== undefined && TERMINAL_STATUSES.has(status)
}

export interface PollOptions {
  /** Overall wall-clock budget in milliseconds. */
  timeoutMs: number
  /** Delay between polls in milliseconds. Default 5000. */
  intervalMs?: number
  /** Best-effort progress callback. Failures inside it are ignored by the caller's wrapper. */
  onProgress?: (message: string) => void | Promise<void>
}

export interface PollResult {
  job: Job | null
  timedOut: boolean
  /** Milliseconds elapsed while polling. */
  elapsedMs: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function pollJob(
  client: TheSeoAgentClient,
  jobId: string,
  opts: PollOptions,
): Promise<PollResult> {
  const intervalMs = opts.intervalMs ?? 5000
  const startedAt = Date.now()
  let lastJob: Job | null = null
  let consecutiveErrors = 0

  for (;;) {
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs >= opts.timeoutMs) {
      return { job: lastJob, timedOut: true, elapsedMs }
    }

    try {
      const { data } = await client.get<{ job: Job }>(`/jobs/${jobId}`)
      lastJob = data.job
      consecutiveErrors = 0

      if (isTerminal(lastJob.status)) {
        return { job: lastJob, timedOut: false, elapsedMs: Date.now() - startedAt }
      }

      if (opts.onProgress) {
        const stage = lastJob.current_stage ? ` stage=${lastJob.current_stage}` : ''
        const minutes = Math.floor((Date.now() - startedAt) / 60000)
        const seconds = Math.floor(((Date.now() - startedAt) % 60000) / 1000)
        await opts.onProgress(`status=${lastJob.status}${stage} elapsed=${minutes}m${seconds}s`)
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const waitSeconds = err.retryAfterSeconds ?? Math.ceil(intervalMs / 1000)
        await sleep(
          Math.min(waitSeconds * 1000, Math.max(0, opts.timeoutMs - (Date.now() - startedAt))),
        )
        continue
      }
      // Tolerate a few transient failures (network blip, 500) before giving up.
      consecutiveErrors += 1
      if (consecutiveErrors >= 3) {
        throw err
      }
    }

    const remaining = opts.timeoutMs - (Date.now() - startedAt)
    if (remaining <= 0) {
      return { job: lastJob, timedOut: true, elapsedMs: Date.now() - startedAt }
    }
    await sleep(Math.min(intervalMs, remaining))
  }
}
