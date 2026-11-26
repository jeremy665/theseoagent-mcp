/**
 * Minimal fetch client for The SEO Agent public REST API (v1).
 *
 * - Base URL from THESEOAGENT_API_BASE (default https://www.theseoagent.ai/api/v1)
 * - Auth via Authorization: Bearer <THESEOAGENT_API_KEY>
 * - Unwraps the { data, request_id } envelope
 * - Throws a typed ApiError on { error, request_id } envelopes
 *
 * Node 18+ global fetch. No dependencies.
 */

export const DEFAULT_BASE_URL = 'https://www.theseoagent.ai/api/v1'

export interface ApiErrorBody {
  code: string
  message: string
  [key: string]: unknown
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId: string | null
  /** Extra fields the error envelope carried (e.g. job_id, poll_url, retry_after_seconds). */
  readonly extras: Record<string, unknown>
  /** Populated on 429 responses, in seconds. */
  readonly retryAfterSeconds: number | null

  constructor(args: {
    status: number
    code: string
    message: string
    requestId: string | null
    extras?: Record<string, unknown>
    retryAfterSeconds?: number | null
  }) {
    super(args.message)
    this.name = 'ApiError'
    this.status = args.status
    this.code = args.code
    this.requestId = args.requestId
    this.extras = args.extras ?? {}
    this.retryAfterSeconds = args.retryAfterSeconds ?? null
  }
}

export interface ApiResponse<T> {
  data: T
  requestId: string | null
}

export interface ClientOptions {
  apiKey: string
  baseUrl?: string
}

export class TheSeoAgentClient {
  private readonly apiKey: string
  private readonly baseUrl: string

  constructor(options: ClientOptions) {
    this.apiKey = options.apiKey
    this.baseUrl = (
      options.baseUrl ??
      process.env.THESEOAGENT_API_BASE ??
      DEFAULT_BASE_URL
    ).replace(/\/+$/, '')
  }

  async get<T>(
    path: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<ApiResponse<T>> {
    return this.request<T>('GET', path, undefined, query)
  }

  async post<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>('POST', path, body)
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>,
  ): Promise<ApiResponse<T>> {
    let url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`
    if (query) {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') {
          params.set(key, String(value))
        }
      }
      const qs = params.toString()
      if (qs) url += `?${qs}`
    }

    let res: Response
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'X-Integration-Source': 'mcp',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
    } catch (err) {
      throw new ApiError({
        status: 0,
        code: 'network_error',
        message: `Could not reach ${url}: ${err instanceof Error ? err.message : String(err)}`,
        requestId: null,
      })
    }

    let parsed: unknown = null
    const text = await res.text()
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
    }

    const envelope = (parsed ?? {}) as {
      data?: T
      error?: ApiErrorBody
      request_id?: string
    }
    const requestId = typeof envelope.request_id === 'string' ? envelope.request_id : null

    if (!res.ok || envelope.error) {
      const errBody = envelope.error
      const { code, message, ...extras } = errBody ?? {
        code: `http_${res.status}`,
        message: text ? text.slice(0, 300) : `HTTP ${res.status}`,
      }
      const retryAfterHeader = res.headers.get('Retry-After')
      const retryFromBody =
        typeof extras['retry_after_seconds'] === 'number'
          ? (extras['retry_after_seconds'] as number)
          : null
      const retryAfterSeconds =
        res.status === 429
          ? (retryFromBody ??
            (retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) || null : null))
          : null
      throw new ApiError({
        status: res.status,
        code: typeof code === 'string' ? code : `http_${res.status}`,
        message: typeof message === 'string' ? message : `HTTP ${res.status}`,
        requestId,
        extras,
        retryAfterSeconds,
      })
    }

    return { data: envelope.data as T, requestId }
  }
}
