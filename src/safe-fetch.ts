/**
 * SSRF-safe HTTP/HTTPS fetcher for local SEO/AEO inspection tools.
 *
 * Security invariants:
 * - Only http: and https: schemes are allowed (no file:, ftp:, data:, etc.).
 * - Blocks localhost, internal domains, private IPv4/IPv6 ranges, link-local / cloud
 *   metadata IPs (169.254.0.0/16), loopback, CGNAT, multicast, reserved, and IPv4-in-IPv6
 *   embeddings (::ffff:..., NAT64, 6to4, Teredo).
 * - Resolves DNS via lookup(..., { all: true }) and rejects if ANY returned IP is private.
 * - Pins the outbound TCP socket to a validated IP via custom lookup while preserving the
 *   original Host header and TLS SNI servername (prevents DNS rebinding TOCTOU).
 * - Re-validates every redirect hop manually (up to maxRedirects).
 * - Enforces a strict wall-clock timeout (default 15s) and body size cap (default 2MB,
 *   enforced on both compressed wire bytes and decompressed output bytes).
 */

import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import { isIP } from "node:net";
import { performance } from "node:perf_hooks";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const DEFAULT_MAX_REDIRECTS = 5;

export type SafeFetchFailureReason =
  | "invalid_url"
  | "blocked_scheme"
  | "private_ip"
  | "dns_lookup_failed"
  | "redirect_blocked"
  | "too_many_redirects"
  | "timeout"
  | "network_error";

export interface RedirectHop {
  url: string;
  status: number;
}

export interface SafeFetchSuccess {
  ok: true;
  requestedUrl: string;
  finalUrl: string;
  status: number;
  redirectChain: RedirectHop[];
  ttfbMs: number;
  totalMs: number;
  headers: Record<string, string>;
  bodyText: string;
  bytesRead: number;
  truncated: boolean;
}

export interface SafeFetchFailure {
  ok: false;
  reason: SafeFetchFailureReason;
  message: string;
  requestedUrl: string;
  redirectChain: RedirectHop[];
}

export type SafeFetchResult = SafeFetchSuccess | SafeFetchFailure;

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  userAgent?: string;
}

const { version: PKG_VERSION } = createRequire(import.meta.url)(
  "../package.json",
) as { version: string };

const DEFAULT_USER_AGENT =
  `theseoagent-mcp/${PKG_VERSION} (+https://www.theseoagent.ai/connect/mcp)`;

const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".localdomain",
];

export function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!lower) return true;
  if (BLOCKED_EXACT_HOSTS.has(lower)) return true;
  return BLOCKED_HOST_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/**
 * Canonicalize an IP literal (IPv4 dotted-quad, alternative IPv4 spellings like
 * decimal/octal/hex/short via URL parser, or IPv6 with optional brackets).
 * Returns null if the input is a domain name rather than an IP literal.
 */
function canonicalizeIpLiteral(
  input: string,
): { address: string; family: 4 | 6 } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const unbracketed =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const direct = isIP(unbracketed);
  if (direct === 4) return { address: unbracketed, family: 4 };
  if (direct === 6) return { address: unbracketed, family: 6 };

  // Catch alternative IPv4 forms (0x7f000001, 2130706433, 0177.0.0.1, 127.1).
  let parsedHost: string;
  try {
    parsedHost = new URL(`http://${unbracketed}`).hostname;
  } catch {
    return null;
  }
  const inner =
    parsedHost.startsWith("[") && parsedHost.endsWith("]")
      ? parsedHost.slice(1, -1)
      : parsedHost;
  const family = isIP(inner);
  if (family === 4) return { address: inner, family: 4 };
  if (family === 6) return { address: inner, family: 6 };
  return null;
}

function isPrivateIpv4(addr: string): boolean {
  const parts = addr.split(".").map((s) => Number(s));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b, c] = parts as [number, number, number, number];
  // 0.0.0.0/8 current network / unspecified
  if (a === 0) return true;
  // 10.0.0.0/8 RFC 1918 private
  if (a === 10) return true;
  // 100.64.0.0/10 CGNAT
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 loopback
  if (a === 127) return true;
  // 169.254.0.0/16 link-local + cloud metadata
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 RFC 1918 private
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 0 && c === 2) return true;
  // 192.168.0.0/16 RFC 1918 private
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 benchmarking
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 TEST-NET-2
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 TEST-NET-3
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 multicast
  if (a >= 224 && a <= 239) return true;
  // 240.0.0.0/4 reserved + broadcast
  if (a >= 240) return true;
  return false;
}

function hextetsToIpv4(hi: number, lo: number): string {
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff].join(".");
}

function expandIpv6(addr: string): number[] | null {
  const stripped = (addr.split("%")[0] ?? addr).toLowerCase();
  const parts = stripped.split("::");
  if (parts.length > 2) return null;

  const toGroups = (segment: string | undefined): string[] | null => {
    if (!segment) return [];
    const groups = segment.split(":");
    if (groups.some((g) => g === "")) return null;
    return groups;
  };

  const left = toGroups(parts[0]);
  const right = parts.length === 2 ? toGroups(parts[1]) : [];
  if (!left || !right) return null;

  const all = [...left, ...right];
  const hextets: number[] = [];
  const push = (groups: string[]): boolean => {
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i] as string;
      if (g.includes(".")) {
        if (i !== groups.length - 1) return false;
        if (isIP(g) !== 4) return false;
        const octets = g.split(".").map(Number) as [
          number,
          number,
          number,
          number,
        ];
        hextets.push(
          (octets[0] << 8) | octets[1],
          (octets[2] << 8) | octets[3],
        );
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(g)) return false;
      hextets.push(Number.parseInt(g, 16));
    }
    return true;
  };

  const consumed = all.reduce((n, g) => n + (g.includes(".") ? 2 : 1), 0);
  if (parts.length === 1) {
    if (consumed !== 8) return null;
    return push(left) ? hextets : null;
  }
  const fill = 8 - consumed;
  if (fill < 0) return null;
  if (!push(left)) return null;
  for (let i = 0; i < fill; i++) hextets.push(0);
  if (!push(right)) return null;
  return hextets.length === 8 ? hextets : null;
}

function isPrivateIpv6(addr: string): boolean {
  const hextets = expandIpv6(addr);
  if (!hextets) return true;

  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  const firstFiveZero =
    h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;
  // ::ffff:a.b.c.d (IPv4-mapped IPv6)
  if (firstFiveZero && h5 === 0xffff)
    return isPrivateIpv4(hextetsToIpv4(h6, h7));
  // ::, ::1, and deprecated IPv4-compatible ::a.b.c.d
  if (firstFiveZero && h5 === 0) return isPrivateIpv4(hextetsToIpv4(h6, h7));
  // 64:ff9b::/96 and 64:ff9b:1::/48 NAT64
  if (
    h0 === 0x64 &&
    h1 === 0xff9b &&
    h2 === 0 &&
    h3 === 0 &&
    h4 === 0 &&
    h5 === 0
  ) {
    return isPrivateIpv4(hextetsToIpv4(h6, h7));
  }
  if (h0 === 0x64 && h1 === 0xff9b && h2 === 0x0001) return true;
  // 2002::/16 6to4
  if (h0 === 0x2002) return isPrivateIpv4(hextetsToIpv4(h1, h2));
  // fc00::/7 unique local
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // ff00::/8 multicast
  if ((h0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  // 2001:0000::/32 Teredo
  if (h0 === 0x2001 && h1 === 0x0000) return true;
  // 100::/64 discard-only
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  return false;
}

export function isPrivateIp(addr: string): boolean {
  const canonical = canonicalizeIpLiteral(addr);
  if (!canonical) return true;
  if (canonical.family === 4) return isPrivateIpv4(canonical.address);
  return isPrivateIpv6(canonical.address);
}

export function normalizeUrlInput(
  rawInput: string,
):
  | { ok: true; url: URL }
  | { ok: false; reason: "invalid_url" | "blocked_scheme"; message: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: "invalid_url",
      message: "URL cannot be empty.",
    };
  }

  // Reject explicit non-http(s) schemes like file://, ftp://, javascript:, data:
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  let candidate = trimmed;
  if (schemeMatch) {
    const scheme = (schemeMatch[1] as string).toLowerCase();
    const isHostPort =
      !trimmed.includes("://") &&
      /^[a-zA-Z0-9.-]+:\d+(\/|$|\?|#)/.test(trimmed);
    if (isHostPort) {
      candidate = `https://${trimmed}`;
    } else if (scheme !== "http" && scheme !== "https") {
      return {
        ok: false,
        reason: "blocked_scheme",
        message: `Blocked URL scheme "${scheme}:". Only http:// and https:// URLs are allowed.`,
      };
    }
  } else {
    candidate = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      reason: "invalid_url",
      message: `Invalid URL: "${rawInput}".`,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: "blocked_scheme",
      message: `Blocked URL scheme "${parsed.protocol}". Only http:// and https:// URLs are allowed.`,
    };
  }

  if (!parsed.hostname) {
    return {
      ok: false,
      reason: "invalid_url",
      message: `URL is missing a hostname: "${rawInput}".`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: "invalid_url",
      message:
        "URLs with embedded username or password credentials are not allowed.",
    };
  }

  return { ok: true, url: parsed };
}

interface ResolvedTarget {
  address: string;
  family: 4 | 6;
  isLiteralIp: boolean;
}

type ResolveHostResult =
  | { ok: true; target: ResolvedTarget }
  | { ok: false; reason: "private_ip" | "dns_lookup_failed"; message: string };

export async function resolveAndValidateHost(
  hostname: string,
): Promise<ResolveHostResult> {
  if (isBlockedHostname(hostname)) {
    return {
      ok: false,
      reason: "private_ip",
      message: `Blocked private or local hostname: "${hostname}".`,
    };
  }

  const literal = canonicalizeIpLiteral(hostname);
  if (literal) {
    if (isPrivateIp(literal.address)) {
      return {
        ok: false,
        reason: "private_ip",
        message: `Blocked private, loopback, or reserved IP address: ${literal.address}.`,
      };
    }
    return {
      ok: true,
      target: {
        address: literal.address,
        family: literal.family,
        isLiteralIp: true,
      },
    };
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch (err) {
    return {
      ok: false,
      reason: "dns_lookup_failed",
      message: `DNS lookup failed for "${hostname}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (addresses.length === 0) {
    return {
      ok: false,
      reason: "dns_lookup_failed",
      message: `DNS returned no addresses for "${hostname}".`,
    };
  }

  // Every resolved address must be public.
  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      return {
        ok: false,
        reason: "private_ip",
        message: `Blocked hostname "${hostname}" because it resolves to private/reserved IP ${entry.address}.`,
      };
    }
  }

  // Prefer IPv4 when both A and AAAA are public to avoid broken IPv6 egress routes.
  const preferred = addresses.find((a) => a.family === 4) ?? addresses[0]!;
  return {
    ok: true,
    target: {
      address: preferred.address,
      family: preferred.family === 6 ? 6 : 4,
      isLiteralIp: false,
    },
  };
}

export async function validatePublicUrl(
  rawInput: string,
): Promise<
  | { ok: true; url: URL; target: ResolvedTarget }
  | { ok: false; reason: SafeFetchFailureReason; message: string }
> {
  const normalized = normalizeUrlInput(rawInput);
  if (!normalized.ok) return normalized;
  const resolved = await resolveAndValidateHost(normalized.url.hostname);
  if (!resolved.ok) return resolved;
  return { ok: true, url: normalized.url, target: resolved.target };
}

function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const fromHeader = /charset\s*=\s*["']?([\w.:-]+)/i.exec(
    contentType ?? "",
  )?.[1];
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const fromMeta =
    /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] ??
    /<meta[^>]+content\s*=\s*["'][^"']*charset=([\w.:-]+)/i.exec(head)?.[1];
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const label = hasBom ? "utf-8" : (fromHeader ?? fromMeta ?? "utf-8");
  try {
    return new TextDecoder(label, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function normalizeHeaders(
  raw: http.IncomingHttpHeaders,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
  }
  return out;
}

interface SingleHopSuccess {
  ok: true;
  status: number;
  headers: Record<string, string>;
  ttfbMs: number;
  bodyBytes: Uint8Array;
  truncated: boolean;
}

interface SingleHopFailure {
  ok: false;
  reason: "timeout" | "network_error";
  message: string;
}

function fetchSingleHop(
  url: URL,
  target: ResolvedTarget,
  opts: {
    timeoutMs: number;
    maxBytes: number;
    headers: Record<string, string>;
  },
): Promise<SingleHopSuccess | SingleHopFailure> {
  return new Promise((resolve) => {
    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;
    const hopStart = performance.now();
    let settled = false;

    const finish = (result: SingleHopSuccess | SingleHopFailure) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const requestOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        Host: url.host,
        "Accept-Encoding": "gzip, deflate, br",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ...opts.headers,
      },
      // Pin DNS to the already-validated IP to prevent DNS rebinding TOCTOU.
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions && lookupOptions.all) {
          (
            callback as unknown as (
              err: NodeJS.ErrnoException | null,
              addresses: Array<{ address: string; family: number }>,
            ) => void
          )(null, [{ address: target.address, family: target.family }]);
          return;
        }
        (
          callback as unknown as (
            err: NodeJS.ErrnoException | null,
            address: string,
            family: number,
          ) => void
        )(null, target.address, target.family);
      },
      ...(isHttps && !target.isLiteralIp ? { servername: url.hostname } : {}),
    };

    const req = transport.request(requestOptions, (res) => {
      const ttfbMs = Math.max(0, Math.round(performance.now() - hopStart));
      const status = res.statusCode ?? 0;
      const headers = normalizeHeaders(res.headers);

      // For redirects, discard body and return immediately so caller validates next hop.
      if (status >= 300 && status < 400 && headers["location"]) {
        res.resume();
        finish({
          ok: true,
          status,
          headers,
          ttfbMs,
          bodyBytes: new Uint8Array(0),
          truncated: false,
        });
        return;
      }

      const encoding = (headers["content-encoding"] ?? "").toLowerCase().trim();
      let stream: NodeJS.ReadableStream = res;
      let wireBytes = 0;
      let truncated = false;

      // Enforce wire cap before decompression so a huge compressed payload stops early.
      res.on("data", (chunk: Buffer) => {
        wireBytes += chunk.byteLength;
        if (wireBytes > opts.maxBytes && !truncated) {
          truncated = true;
          res.destroy();
        }
      });

      if (encoding === "gzip" || encoding === "x-gzip") {
        const gunzip = createGunzip();
        res.pipe(gunzip);
        stream = gunzip;
      } else if (encoding === "deflate") {
        const inflate = createInflate();
        res.pipe(inflate);
        stream = inflate;
      } else if (encoding === "br") {
        const brotli = createBrotliDecompress();
        res.pipe(brotli);
        stream = brotli;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      const finalizeBody = () => {
        const combined = Buffer.concat(chunks, totalBytes);
        finish({
          ok: true,
          status,
          headers,
          ttfbMs,
          bodyBytes: new Uint8Array(
            combined.buffer,
            combined.byteOffset,
            combined.byteLength,
          ),
          truncated,
        });
      };

      stream.on("data", (chunk: Buffer | string) => {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        const remaining = opts.maxBytes - totalBytes;
        if (remaining <= 0) {
          truncated = true;
          res.destroy();
          finalizeBody();
          return;
        }
        if (buf.byteLength > remaining) {
          chunks.push(buf.subarray(0, remaining));
          totalBytes += remaining;
          truncated = true;
          res.destroy();
          finalizeBody();
          return;
        }
        chunks.push(buf);
        totalBytes += buf.byteLength;
      });

      stream.on("end", finalizeBody);
      stream.on("close", () => {
        if (!settled && truncated) finalizeBody();
      });
      stream.on("error", (err) => {
        if (truncated) {
          finalizeBody();
          return;
        }
        finish({
          ok: false,
          reason: "network_error",
          message: `Failed reading response body: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    });

    const timer = setTimeout(() => {
      req.destroy();
      finish({
        ok: false,
        reason: "timeout",
        message: `Request timed out after ${opts.timeoutMs}ms.`,
      });
    }, opts.timeoutMs);

    req.on("error", (err) => {
      finish({
        ok: false,
        reason: "network_error",
        message: `Request failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    });

    req.end();
  });
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const baseHeaders: Record<string, string> = {
    "User-Agent": userAgent,
    ...(options.headers ?? {}),
  };

  const startedAt = performance.now();
  const redirectChain: RedirectHop[] = [];
  let currentRaw = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remainingMs = Math.max(
      100,
      Math.round(timeoutMs - (performance.now() - startedAt)),
    );
    if (performance.now() - startedAt >= timeoutMs) {
      return {
        ok: false,
        reason: "timeout",
        message: `Request timed out after ${timeoutMs}ms.`,
        requestedUrl: rawUrl,
        redirectChain,
      };
    }

    const validated = await validatePublicUrl(currentRaw);
    if (!validated.ok) {
      return {
        ok: false,
        reason:
          hop > 0 && validated.reason === "private_ip"
            ? "redirect_blocked"
            : validated.reason,
        message:
          hop > 0
            ? `Redirect blocked (${currentRaw}): ${validated.message}`
            : validated.message,
        requestedUrl: rawUrl,
        redirectChain,
      };
    }

    const hopResult = await fetchSingleHop(validated.url, validated.target, {
      timeoutMs: remainingMs,
      maxBytes,
      headers: baseHeaders,
    });

    if (!hopResult.ok) {
      return {
        ok: false,
        reason: hopResult.reason,
        message: hopResult.message,
        requestedUrl: rawUrl,
        redirectChain,
      };
    }

    if (
      hopResult.status >= 300 &&
      hopResult.status < 400 &&
      hopResult.headers["location"]
    ) {
      const location = hopResult.headers["location"];
      redirectChain.push({
        url: validated.url.toString(),
        status: hopResult.status,
      });
      if (hop >= maxRedirects) {
        return {
          ok: false,
          reason: "too_many_redirects",
          message: `Exceeded maximum of ${maxRedirects} redirects (last location: ${location}).`,
          requestedUrl: rawUrl,
          redirectChain,
        };
      }
      try {
        currentRaw = new URL(location, validated.url).toString();
      } catch {
        return {
          ok: false,
          reason: "redirect_blocked",
          message: `Invalid redirect Location header: "${location}".`,
          requestedUrl: rawUrl,
          redirectChain,
        };
      }
      continue;
    }

    const totalMs = Math.max(0, Math.round(performance.now() - startedAt));
    const bodyText = decodeBody(
      hopResult.bodyBytes,
      hopResult.headers["content-type"] ?? null,
    );

    return {
      ok: true,
      requestedUrl: rawUrl,
      finalUrl: validated.url.toString(),
      status: hopResult.status,
      redirectChain,
      ttfbMs: hopResult.ttfbMs,
      totalMs,
      headers: hopResult.headers,
      bodyText,
      bytesRead: hopResult.bodyBytes.byteLength,
      truncated: hopResult.truncated,
    };
  }

  return {
    ok: false,
    reason: "too_many_redirects",
    message: `Exceeded maximum of ${maxRedirects} redirects.`,
    requestedUrl: rawUrl,
    redirectChain,
  };
}
