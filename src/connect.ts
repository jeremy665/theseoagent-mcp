/**
 * 1-command browser approval flow for `theseoagent-mcp connect [domain]`.
 *
 * Reuses the hosted Agent Connect protocol (`POST /api/v1/agent-connect` +
 * `GET /api/v1/agent-connect/[pollToken]`) so npm CLI and IDE users connect
 * their workspace and save credentials securely (0600) without manually
 * creating or pasting API keys.
 *
 * Security invariants:
 * - Pinned to https://www.theseoagent.ai (THESEOAGENT_API_BASE_URL override
 *   is accepted ONLY for canonical production or local loopback test harnesses).
 * - Validates `connectUrl` origin and `/connect/agent/` path before attempting
 *   browser open; uses `spawn(..., { shell: false })` with zero shell interpolation.
 * - Never prints raw API keys or credential-bearing shell commands to terminal.
 * - Post-connect readiness probe sends `X-SEOAgent-Setup-Probe: 1` so server
 *   telemetry excludes automated setup checks from human activation metrics.
 */

import { spawn } from "node:child_process";
import {
  clearCredentials,
  getCredentialsPath,
  isValidApiKeyFormat,
  loadSavedCredentials,
  maskApiKey,
  preflightCredentialStorage,
  saveCredentials,
} from "./credentials.js";
import {
  API_KEYS_URL,
  DEFAULT_HOSTED_MCP_URL,
  getApiKeySource,
  parseSseJsonRpc,
} from "./hosted-bridge.js";

export const CANONICAL_API_ORIGIN = "https://www.theseoagent.ai";
const DEFAULT_MAX_WAIT_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_TRANSIENT_ERRORS = 6;

export interface ConnectOptions {
  domain?: string;
  agentName?: string;
  noBrowser?: boolean;
  noSave?: boolean;
  json?: boolean;
  maxWaitMs?: number;
  pollIntervalMsOverride?: number;
}

export function resolveConnectApiOrigin(): string {
  const raw = process.env.THESEOAGENT_API_BASE_URL?.trim();
  if (!raw) return CANONICAL_API_ORIGIN;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Invalid THESEOAGENT_API_BASE_URL.");
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:" && host === "www.theseoagent.ai") {
    return CANONICAL_API_ORIGIN;
  }
  if (
    parsed.protocol === "http:" &&
    (host === "127.0.0.1" || host === "localhost")
  ) {
    return parsed.origin;
  }
  throw new Error(
    "THESEOAGENT_API_BASE_URL may only target https://www.theseoagent.ai or local loopback for tests.",
  );
}

export function normalizeDomainArg(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    return u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
  } catch {
    return trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split(/[/?#]/)[0]!
      .replace(/\.+$/, "");
  }
}

export function isApprovedConnectUrl(
  rawUrl: unknown,
  expectedOrigin: string,
): rawUrl is string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin !== expectedOrigin) return false;
    return /^\/connect\/agent\/[A-Za-z0-9_-]{8,128}$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function tryOpenBrowser(url: string, expectedOrigin: string): boolean {
  if (!isApprovedConnectUrl(url, expectedOrigin)) return false;
  try {
    let cmd: string;
    let args: string[];
    if (process.platform === "darwin") {
      cmd = "open";
      args = [url];
    } else if (process.platform === "win32") {
      cmd = "cmd.exe";
      args = ["/c", "start", "", url];
    } else {
      cmd = "xdg-open";
      args = [url];
    }
    const child = spawn(cmd, args, {
      shell: false,
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {
      // Headless / SSH environments have no browser opener; printable URL is always shown.
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
  if (!headerVal) return fallbackMs;
  const secs = Number(headerVal.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(Math.max(secs * 1000, 1_000), 60_000);
  }
  return fallbackMs;
}

async function verifyConnectedWorkspace(args: {
  origin: string;
  apiKey: string;
  version: string;
  domain?: string | null;
}): Promise<{ ok: boolean; domain?: string | null }> {
  const mcpUrl =
    args.origin === CANONICAL_API_ORIGIN
      ? DEFAULT_HOSTED_MCP_URL
      : `${args.origin}/mcp`;
  try {
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-03-26",
        Authorization: `Bearer ${args.apiKey}`,
        "X-Integration-Source": "mcp",
        "X-SEOAgent-Setup-Probe": "1",
        "User-Agent": `theseoagent-mcp/${args.version}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "get_workspace_status",
          arguments: args.domain ? { site: args.domain } : {},
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false };
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const rawBody = await res.text();
    type ProbePayload = {
      result?: { content?: Array<{ text?: string }>; isError?: boolean };
    };
    let data: ProbePayload | null = null;
    if (contentType.includes("text/event-stream")) {
      data = parseSseJsonRpc(rawBody, 1) as ProbePayload | null;
    } else {
      try {
        data = JSON.parse(rawBody) as ProbePayload | null;
      } catch {
        data = parseSseJsonRpc(rawBody, 1) as ProbePayload | null;
      }
    }
    if (!data?.result || data.result.isError) return { ok: false };
    const text = data.result.content?.[0]?.text ?? "";
    try {
      const parsed = JSON.parse(text) as {
        site?: { domain?: string };
        sites?: Array<{ domain?: string }>;
      };
      const dom =
        parsed?.site?.domain ??
        (Array.isArray(parsed?.sites) ? parsed.sites[0]?.domain : null) ??
        null;
      return { ok: true, domain: dom };
    } catch {
      return { ok: true };
    }
  } catch {
    return { ok: false };
  }
}

export async function runConnectCommand(
  opts: ConnectOptions,
  version: string,
): Promise<number> {
  const jsonMode = Boolean(opts.json);
  const log = (line: string) => {
    if (jsonMode) process.stderr.write(`${line}\n`);
    else process.stdout.write(`${line}\n`);
  };
  const emitResult = (payload: Record<string, unknown>, exitCode: number) => {
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    }
    return exitCode;
  };

  let origin: string;
  try {
    origin = resolveConnectApiOrigin();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!jsonMode) process.stderr.write(`Error: ${message}\n`);
    return emitResult({ ok: false, error: "invalid_origin", message }, 1);
  }

  // Preflight local credential storage BEFORE creating a browser approval session
  // so a one-time API key pickup is never wasted on an unwritable path.
  if (!opts.noSave) {
    const preflight = preflightCredentialStorage();
    if (!preflight.ok) {
      if (!jsonMode) {
        process.stderr.write(
          `Error: Cannot save credentials locally: ${preflight.error}\n`,
        );
      }
      return emitResult(
        {
          ok: false,
          error: "storage_unavailable",
          message: preflight.error,
        },
        1,
      );
    }
  }

  const cleanDomain = opts.domain ? normalizeDomainArg(opts.domain) : "";
  const agentName = (opts.agentName || "theseoagent-mcp CLI").trim().slice(0, 60);

  const createPayload: Record<string, unknown> = { agentName };
  if (cleanDomain) createPayload.domain = cleanDomain;

  let createData: {
    ok?: boolean;
    sessionId?: string;
    connectUrl?: string;
    userCode?: string;
    pollToken?: string;
    intervalSeconds?: number;
    expiresAt?: string;
    error?: string;
    message?: string;
  };

  try {
    const createRes = await fetch(`${origin}/api/v1/agent-connect`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `theseoagent-mcp/${version}`,
      },
      body: JSON.stringify(createPayload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    createData = (await createRes.json().catch(() => ({}))) as typeof createData;
    if (!createRes.ok || !createData.ok) {
      const msg =
        createData.message ||
        `Could not start connect session (HTTP ${createRes.status}).`;
      if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
      return emitResult(
        { ok: false, error: createData.error || `http_${createRes.status}`, message: msg },
        1,
      );
    }
  } catch (err) {
    const msg = `Could not reach ${origin}: ${err instanceof Error ? err.message : String(err)}`;
    if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
    return emitResult({ ok: false, error: "network_error", message: msg }, 1);
  }

  const { connectUrl, userCode, pollToken } = createData;
  if (
    !isApprovedConnectUrl(connectUrl, origin) ||
    typeof userCode !== "string" ||
    !userCode.trim() ||
    typeof pollToken !== "string" ||
    !pollToken.trim()
  ) {
    const msg = "Server returned an unexpected connect session response.";
    if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
    return emitResult({ ok: false, error: "invalid_session_response", message: msg }, 1);
  }

  const baseIntervalMs =
    opts.pollIntervalMsOverride ??
    Math.min(Math.max(Number(createData.intervalSeconds || 5) * 1000, 1_000), 30_000);
  const maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const deadline = Date.now() + maxWaitMs;

  log("");
  log("Connect The SEO Agent");
  if (cleanDomain) log(`  Website:           ${cleanDomain}`);
  log(`  Verification code: ${userCode}`);
  log(`  Approval URL:      ${connectUrl}`);
  log("");

  if (!opts.noBrowser) {
    const opened = tryOpenBrowser(connectUrl, origin);
    log(
      opened
        ? "Opened your browser to review workspace access. Confirm the verification code above."
        : "Open the Approval URL above in your browser and confirm the verification code.",
    );
  } else {
    log("Open the Approval URL above in your browser and confirm the verification code.");
  }
  log("Waiting for browser approval... (press Ctrl+C to cancel)");

  const abortController = new AbortController();
  const onSignal = () => {
    abortController.abort();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  let lastStageKey = "";
  let transientErrors = 0;

  try {
    while (Date.now() < deadline && !abortController.signal.aborted) {
      await sleep(baseIntervalMs, abortController.signal);
      if (abortController.signal.aborted) break;

      let pollRes: Response;
      try {
        pollRes = await fetch(
          `${origin}/api/v1/agent-connect/${encodeURIComponent(pollToken)}`,
          {
            method: "GET",
            headers: {
              Accept: "application/json",
              "User-Agent": `theseoagent-mcp/${version}`,
            },
            signal: AbortSignal.any([
              abortController.signal,
              AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            ]),
          },
        );
      } catch (err) {
        if (abortController.signal.aborted) break;
        transientErrors += 1;
        if (transientErrors >= MAX_TRANSIENT_ERRORS) {
          const msg = `Lost connection while waiting for approval: ${err instanceof Error ? err.message : String(err)}`;
          if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
          return emitResult({ ok: false, error: "poll_network_failed", message: msg }, 1);
        }
        const backoff = Math.min(baseIntervalMs * transientErrors, 20_000);
        await sleep(backoff, abortController.signal);
        continue;
      }

      if (pollRes.status === 429) {
        const waitMs = parseRetryAfterMs(
          pollRes.headers.get("retry-after"),
          baseIntervalMs * 2,
        );
        await sleep(waitMs, abortController.signal);
        continue;
      }

      if (pollRes.status === 404) {
        const msg = "Connect session expired or was not found. Run `npx theseoagent-mcp connect` again.";
        if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
        return emitResult({ ok: false, error: "expired", message: msg }, 1);
      }

      if (pollRes.status >= 500) {
        transientErrors += 1;
        if (transientErrors >= MAX_TRANSIENT_ERRORS) {
          const msg = `Server returned HTTP ${pollRes.status} while polling. Please try again shortly.`;
          if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
          return emitResult({ ok: false, error: `http_${pollRes.status}`, message: msg }, 1);
        }
        await sleep(Math.min(baseIntervalMs * transientErrors, 20_000), abortController.signal);
        continue;
      }

      transientErrors = 0;

      const pollData = (await pollRes.json().catch(() => ({}))) as {
        status?: string;
        stage?: string;
        domain?: string | null;
        projectId?: string | null;
        apiKey?: string | null;
        keyDelivered?: boolean;
        mcpUrl?: string;
        humanMessage?: string;
      };

      const stageKey = `${pollData.status ?? ""}:${pollData.stage ?? ""}`;
      if (pollData.status === "pending") {
        if (stageKey !== lastStageKey) {
          lastStageKey = stageKey;
          if (pollData.stage === "review") {
            log("Browser opened. Review workspace access and click Approve in your browser...");
          }
        }
        continue;
      }

      if (pollData.status === "awaiting_payment") {
        if (stageKey !== lastStageKey) {
          lastStageKey = stageKey;
          log("Complete the US$1 / 3-day trial checkout in your browser, then approve access...");
        }
        continue;
      }

      if (pollData.status === "denied") {
        const msg = "Connection request was declined in your browser. No API key was saved.";
        if (!jsonMode) process.stderr.write(`${msg}\n`);
        return emitResult({ ok: false, status: "denied", message: msg }, 1);
      }

      if (pollData.status === "expired") {
        const msg = "This connect request expired. Run `npx theseoagent-mcp connect` to start a new session.";
        if (!jsonMode) process.stderr.write(`${msg}\n`);
        return emitResult({ ok: false, status: "expired", message: msg }, 1);
      }

      if (pollData.status === "approved") {
        const rawKey = pollData.apiKey;
        if (!rawKey || !isValidApiKeyFormat(rawKey)) {
          const msg =
            pollData.humanMessage ||
            `Approval finished, but the one-time key pickup was already consumed or expired. Create a new key at ${API_KEYS_URL}.`;
          if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
          return emitResult(
            {
              ok: false,
              status: "approved",
              error: "key_unavailable",
              domain: pollData.domain ?? null,
              message: msg,
            },
            1,
          );
        }

        const masked = maskApiKey(rawKey);
        const resolvedDomain = pollData.domain ?? (cleanDomain || null);
        const mcpUrl =
          origin === CANONICAL_API_ORIGIN
            ? DEFAULT_HOSTED_MCP_URL
            : `${origin}/mcp`;

        let savedPath: string | null = null;
        if (!opts.noSave) {
          try {
            savedPath = saveCredentials({
              apiKey: rawKey,
              domain: resolvedDomain,
              projectId: pollData.projectId ?? null,
              mcpUrl: DEFAULT_HOSTED_MCP_URL,
            });
          } catch (err) {
            const msg = `Approved in browser, but failed to save credentials locally: ${err instanceof Error ? err.message : String(err)}`;
            if (!jsonMode) process.stderr.write(`Error: ${msg}\n`);
            return emitResult({ ok: false, error: "save_failed", message: msg }, 1);
          }
        }

        // Lightweight readiness check tagged with X-SEOAgent-Setup-Probe: 1 so
        // server telemetry excludes automated setup checks from human activation.
        const probe = await verifyConnectedWorkspace({
          origin,
          apiKey: rawKey,
          version,
          domain: resolvedDomain,
        });
        // Preserve the browser-approved project's domain first so multi-site
        // workspaces never misreport sites[0] paired with a different projectId.
        const finalDomain = resolvedDomain ?? probe.domain ?? null;

        log("");
        log(
          finalDomain
            ? `Connected to ${finalDomain}.`
            : "Connected to your The SEO Agent workspace.",
        );
        if (savedPath) {
          log(`  Credentials: ${savedPath} (${masked}, mode 0600)`);
        } else {
          log(`  Key received (${masked}). Skipped saving (--no-save).`);
          log(`  Manage keys any time at: ${API_KEYS_URL}`);
        }
        log(`  MCP endpoint: ${mcpUrl}`);
        log("  26 tools ready (3 free local + 23 hosted workspace).");
        log("");
        log("Use in Claude Code, Cursor, or VS Code (uses saved credentials automatically):");
        log("  claude mcp add theseoagent -- npx -y theseoagent-mcp");
        log("");

        return emitResult(
          {
            ok: true,
            status: "connected",
            domain: finalDomain,
            projectId: pollData.projectId ?? null,
            keyMasked: masked,
            credentialsPath: savedPath,
            verified: probe.ok,
            toolsAvailable: 26,
          },
          0,
        );
      }
    }

    if (abortController.signal.aborted) {
      const msg = "Connect canceled.";
      if (!jsonMode) process.stderr.write(`${msg}\n`);
      return emitResult({ ok: false, status: "canceled", message: msg }, 130);
    }

    const msg =
      "Timed out waiting for browser approval. You can still finish in your browser or run `npx theseoagent-mcp connect` again.";
    if (!jsonMode) process.stderr.write(`${msg}\n`);
    return emitResult({ ok: false, status: "timeout", message: msg }, 1);
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

export function runStatusCommand(jsonMode: boolean): number {
  const source = getApiKeySource();
  const saved = loadSavedCredentials();
  const payload = {
    connected: source.source !== "none",
    source: source.source,
    keyMasked: source.apiKey ? maskApiKey(source.apiKey) : null,
    domain: saved.credentials?.domain ?? null,
    credentialsPath: saved.path || getCredentialsPath(),
    savedAt: saved.credentials?.savedAt ?? null,
    ...(saved.warning ? { warning: saved.warning } : {}),
  };

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  if (!payload.connected) {
    process.stdout.write(
      [
        "Status: Not connected (3 free local SEO/AEO tools work with zero key)",
        "Run `npx theseoagent-mcp connect <your-domain>` to connect all 23 hosted workspace tools.",
        ...(saved.warning ? [`Warning: ${saved.warning}`] : []),
      ].join("\n") + "\n",
    );
    return 0;
  }

  process.stdout.write(
    [
      "Status: Connected (26 tools ready: 3 local + 23 hosted workspace)",
      `  Credential source: ${payload.source === "env" ? "THESEOAGENT_API_KEY env var" : payload.credentialsPath}`,
      `  API key:           ${payload.keyMasked}`,
      ...(payload.domain ? [`  Workspace domain:  ${payload.domain}`] : []),
      `  Revoke anytime:    ${API_KEYS_URL}`,
    ].join("\n") + "\n",
  );
  return 0;
}

export function runDisconnectCommand(jsonMode: boolean): number {
  try {
    const res = clearCredentials();
    const envStillSet = Boolean(process.env.THESEOAGENT_API_KEY?.trim());
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify(
          {
            ok: true,
            removed: res.removed,
            credentialsPath: res.path,
            envVarStillSet: envStillSet,
            revokeUrl: API_KEYS_URL,
          },
          null,
          2,
        )}\n`,
      );
      return 0;
    }

    if (res.removed) {
      process.stdout.write(`Removed local credentials at ${res.path}.\n`);
    } else {
      process.stdout.write(`No saved credentials found at ${res.path}.\n`);
    }
    if (envStillSet) {
      process.stdout.write(
        "Note: THESEOAGENT_API_KEY is still set in your current shell environment.\n",
      );
    }
    process.stdout.write(
      `To revoke the API key remotely as well, visit ${API_KEYS_URL}.\n`,
    );
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: msg }, null, 2)}\n`);
    } else {
      process.stderr.write(`Error: ${msg}\n`);
    }
    return 1;
  }
}
