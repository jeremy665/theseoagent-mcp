/**
 * Hosted MCP Streamable HTTP JSON-RPC bridge for all 23 workspace tools on
 * https://www.theseoagent.ai/mcp.
 *
 * Authenticates with Authorization: Bearer <THESEOAGENT_API_KEY> (sk_live_...)
 * and supports both application/json and text/event-stream responses per MCP
 * Streamable HTTP (2025-03-26).
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { loadSavedCredentials } from "./credentials.js";

export const DEFAULT_HOSTED_MCP_URL = "https://www.theseoagent.ai/mcp";
export const CLAUDE_CONNECTOR_URL =
  "https://claude.ai/directory/connectors/the-seo-agent";
export const CHATGPT_PLUGIN_URL =
  "https://www.theseoagent.ai/go/chatgpt-plugin";
export const API_KEYS_URL = "https://www.theseoagent.ai/settings/api-keys";
const MCP_PROTOCOL_VERSION = "2025-03-26";
const BRIDGE_TIMEOUT_MS = 120_000;

export function getHostedMcpUrl(): string {
  const custom = process.env.THESEOAGENT_MCP_URL?.trim();
  return custom && custom.length > 0 ? custom : DEFAULT_HOSTED_MCP_URL;
}

/**
 * Resolves explicit THESEOAGENT_API_KEY first, then saved local credentials
 * ONLY when talking to the canonical production MCP endpoint (never leaks
 * saved production credentials to a custom THESEOAGENT_MCP_URL).
 */
export function getApiKeySource(): {
  apiKey: string | null;
  source: "env" | "file" | "none";
} {
  const envKey = process.env.THESEOAGENT_API_KEY?.trim();
  if (envKey && envKey.length > 0) {
    return { apiKey: envKey, source: "env" };
  }
  if (getHostedMcpUrl() === DEFAULT_HOSTED_MCP_URL) {
    const saved = loadSavedCredentials();
    if (saved.credentials?.apiKey) {
      return { apiKey: saved.credentials.apiKey, source: "file" };
    }
  }
  return { apiKey: null, source: "none" };
}

export function getApiKey(): string | null {
  return getApiKeySource().apiKey;
}

export function jsonToolResult(
  payload: unknown,
  isError = false,
): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function missingApiKeyResult(toolName: string): CallToolResult {
  return jsonToolResult(
    {
      error: "THESEOAGENT_API_KEY is not set",
      tool: toolName,
      message: `The workspace tool "${toolName}" requires a connected The SEO Agent workspace.`,
      free_tools_ready_now: {
        note: "You can run these 3 local SEO/AEO tools right now with zero API key and zero signup:",
        tools: ["quick_seo_audit", "check_ai_crawlers", "compare_seo_pages"],
      },
      connect_workspace: {
        one_command_cli: "npx theseoagent-mcp connect",
        oauth_claude: CLAUDE_CONNECTOR_URL,
        oauth_chatgpt: CHATGPT_PLUGIN_URL,
        hosted_mcp: DEFAULT_HOSTED_MCP_URL,
        mint_api_key: API_KEYS_URL,
        env_var: "THESEOAGENT_API_KEY",
      },
    },
    true,
  );
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

/**
 * Parse an SSE (text/event-stream) payload into the matching JSON-RPC response.
 */
export function parseSseJsonRpc(
  sseBody: string,
  expectedId: number,
): JsonRpcResponse | null {
  const events = sseBody.split(/\r?\n\r?\n/);
  let lastParsed: JsonRpcResponse | null = null;

  for (const eventBlock of events) {
    const dataLines: string[] = [];
    for (const rawLine of eventBlock.split(/\r?\n/)) {
      if (rawLine.startsWith("data:")) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const rawData = dataLines.join("\n").trim();
    if (!rawData || rawData === "[DONE]") continue;
    try {
      const parsed = JSON.parse(rawData) as JsonRpcResponse;
      if (parsed && typeof parsed === "object") {
        lastParsed = parsed;
        if (
          parsed.id === expectedId &&
          (parsed.result !== undefined || parsed.error !== undefined)
        ) {
          return parsed;
        }
      }
    } catch {
      // Ignore non-JSON keepalive comments or partial data lines.
    }
  }

  return lastParsed;
}

function isCallToolResult(value: unknown): value is CallToolResult {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  if (!Array.isArray(rec.content)) return false;
  return rec.content.every(
    (item) =>
      item !== null &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).type === "string",
  );
}

export async function callHostedMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  version: string,
): Promise<CallToolResult> {
  const apiKey = getApiKey();
  if (!apiKey) {
    return missingApiKeyResult(toolName);
  }

  const endpoint = getHostedMcpUrl();
  const requestId = 1;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        Authorization: `Bearer ${apiKey}`,
        "X-Integration-Source": "mcp",
        "User-Agent": `theseoagent-mcp/${version}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        method: "tools/call",
        params: {
          name: toolName,
          arguments: args,
        },
      }),
      signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
    });
  } catch (err) {
    return jsonToolResult(
      {
        error: {
          code: "hosted_mcp_network_error",
          message: `Could not reach ${endpoint}: ${err instanceof Error ? err.message : String(err)}`,
        },
      },
      true,
    );
  }

  const contentType = (
    response.headers.get("content-type") ?? ""
  ).toLowerCase();
  const bodyText = await response.text();

  if (response.status === 401 || response.status === 403) {
    return jsonToolResult(
      {
        error: {
          code: "unauthorized",
          status: response.status,
          message:
            "Hosted MCP rejected THESEOAGENT_API_KEY. Verify your key is active at https://www.theseoagent.ai/settings/api-keys or connect via OAuth at https://claude.ai/directory/connectors/the-seo-agent.",
        },
        free_tools_available: [
          "quick_seo_audit",
          "check_ai_crawlers",
          "compare_seo_pages",
        ],
      },
      true,
    );
  }

  if (!response.ok) {
    let parsedError: unknown = undefined;
    try {
      parsedError = JSON.parse(bodyText);
    } catch {
      parsedError = bodyText.slice(0, 400);
    }
    return jsonToolResult(
      {
        error: {
          code: `http_${response.status}`,
          status: response.status,
          message: `Hosted MCP returned HTTP ${response.status}.`,
          details: parsedError,
        },
      },
      true,
    );
  }

  let rpc: JsonRpcResponse | null = null;
  if (contentType.includes("text/event-stream")) {
    rpc = parseSseJsonRpc(bodyText, requestId);
  } else {
    try {
      const parsed = JSON.parse(bodyText) as
        | JsonRpcResponse
        | JsonRpcResponse[];
      if (Array.isArray(parsed)) {
        rpc =
          parsed.find((item) => item?.id === requestId) ?? parsed[0] ?? null;
      } else {
        rpc = parsed;
      }
    } catch {
      return jsonToolResult(
        {
          error: {
            code: "invalid_hosted_response",
            message: "Hosted MCP returned a non-JSON response.",
            preview: bodyText.slice(0, 300),
          },
        },
        true,
      );
    }
  }

  if (!rpc) {
    return jsonToolResult(
      {
        error: {
          code: "empty_hosted_response",
          message: "Hosted MCP returned an empty JSON-RPC response.",
        },
      },
      true,
    );
  }

  if (rpc.error) {
    return jsonToolResult(
      {
        error: {
          code: rpc.error.code ?? -32000,
          message: rpc.error.message ?? "Hosted MCP tool error.",
          ...(rpc.error.data !== undefined ? { data: rpc.error.data } : {}),
        },
      },
      true,
    );
  }

  if (isCallToolResult(rpc.result)) {
    return {
      content: rpc.result.content,
      ...(rpc.result.isError ? { isError: true } : {}),
    };
  }

  return jsonToolResult(rpc.result ?? {});
}
