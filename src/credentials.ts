/**
 * Secure local credential storage for `theseoagent-mcp connect`.
 *
 * Security invariants:
 * - Stored outside project directories in user-private config storage:
 *     POSIX:   $XDG_CONFIG_HOME/theseoagent-mcp/credentials.json (or ~/.config/...)
 *     Windows: %APPDATA%\theseoagent-mcp\credentials.json
 * - Private directory mode 0700 and file mode 0600 on POSIX.
 * - Rejects symlinks, non-regular files, and overly permissive (group/world) modes.
 * - Atomic write via sibling temp file (0600) + rename so existing credentials
 *   remain intact if anything fails mid-write.
 * - Never persists poll tokens or raw browser URLs.
 */

import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const API_KEY_RE = /^sk_live_[A-Za-z0-9_-]{12,200}$/;
const CREDENTIALS_FILENAME = "credentials.json";
const MAX_CREDENTIALS_BYTES = 8 * 1024;

export interface SavedCredentials {
  version: 1;
  apiKey: string;
  domain: string | null;
  projectId: string | null;
  mcpUrl: string;
  savedAt: string;
}

export function isValidApiKeyFormat(value: unknown): value is string {
  return typeof value === "string" && API_KEY_RE.test(value.trim());
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 12) return "sk_live_****";
  return `sk_live_****${trimmed.slice(-4)}`;
}

export function getCredentialsDir(): string {
  const override = process.env.THESEOAGENT_CONFIG_DIR?.trim();
  if (override) {
    if (!isAbsolute(override)) {
      throw new Error("THESEOAGENT_CONFIG_DIR must be an absolute path.");
    }
    return resolve(override);
  }
  if (process.platform === "win32") {
    const appData =
      process.env.APPDATA?.trim() || join(homedir(), "AppData", "Roaming");
    return join(appData, "theseoagent-mcp");
  }
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base =
    xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".config");
  return join(base, "theseoagent-mcp");
}

export function getCredentialsPath(): string {
  return join(getCredentialsDir(), CREDENTIALS_FILENAME);
}

function assertSafeDir(dirPath: string): void {
  if (!existsSync(dirPath)) return;
  const st = lstatSync(dirPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(
      `Refusing unsafe credentials directory (not a regular directory): ${dirPath}`,
    );
  }
  if (process.platform !== "win32" && typeof process.getuid === "function") {
    if (st.uid !== process.getuid()) {
      throw new Error(
        `Refusing credentials directory owned by another user: ${dirPath}`,
      );
    }
  }
}

function assertSafeCredentialsFile(filePath: string): void {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(
      `Refusing unsafe credentials file (symlink or non-regular file): ${filePath}`,
    );
  }
  if (st.size > MAX_CREDENTIALS_BYTES) {
    throw new Error("Refusing oversized credentials file.");
  }
  if (process.platform !== "win32") {
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) {
      throw new Error(
        `Refusing credentials file owned by another user: ${filePath}`,
      );
    }
    if ((st.mode & 0o077) !== 0) {
      throw new Error(
        `Refusing credentials file with insecure permissions (${(st.mode & 0o777).toString(8)}). Run: chmod 600 "${filePath}"`,
      );
    }
  }
}

function ensurePrivateDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  assertSafeDir(dirPath);
  if (process.platform !== "win32") {
    try {
      chmodSync(dirPath, 0o700);
    } catch {
      // Best-effort tighten if filesystem supports POSIX modes.
    }
  }
}

/**
 * Verifies local credential storage is writable and safe BEFORE opening browser
 * approval so a one-time API key pickup is never wasted on an unwritable disk.
 */
export function preflightCredentialStorage(): {
  ok: true;
  path: string;
} | {
  ok: false;
  error: string;
} {
  try {
    const dir = getCredentialsDir();
    const targetPath = getCredentialsPath();
    ensurePrivateDir(dir);
    if (existsSync(targetPath)) {
      const st = lstatSync(targetPath);
      if (st.isSymbolicLink() || !st.isFile()) {
        return {
          ok: false,
          error: `Refusing to write credentials over symlink or non-regular file: ${targetPath}`,
        };
      }
    }
    const probe = join(dir, `.probe-${randomBytes(8).toString("hex")}`);
    writeFileSync(probe, "ok\n", { mode: 0o600, flag: "wx" });
    unlinkSync(probe);
    return { ok: true, path: targetPath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function saveCredentials(input: {
  apiKey: string;
  domain: string | null;
  projectId: string | null;
  mcpUrl: string;
}): string {
  const trimmedKey = input.apiKey.trim();
  if (!isValidApiKeyFormat(trimmedKey)) {
    throw new Error("Invalid API key format returned by server.");
  }

  const dir = getCredentialsDir();
  const targetPath = getCredentialsPath();
  ensurePrivateDir(dir);

  if (existsSync(targetPath)) {
    const st = lstatSync(targetPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(
        `Refusing to overwrite symlink or non-regular file: ${targetPath}`,
      );
    }
  }

  const payload: SavedCredentials = {
    version: 1,
    apiKey: trimmedKey,
    domain: input.domain ? input.domain.trim() : null,
    projectId: input.projectId ? input.projectId.trim() : null,
    mcpUrl: input.mcpUrl,
    savedAt: new Date().toISOString(),
  };

  const tmpPath = join(
    dir,
    `.credentials-${randomBytes(8).toString("hex")}.tmp`,
  );
  try {
    writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    if (process.platform !== "win32") {
      chmodSync(tmpPath, 0o600);
    }
    renameSync(tmpPath, targetPath);
    if (process.platform !== "win32") {
      chmodSync(targetPath, 0o600);
    }
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }

  return targetPath;
}

export function loadSavedCredentials(): {
  credentials: SavedCredentials | null;
  path: string;
  warning?: string;
} {
  let filePath: string;
  try {
    filePath = getCredentialsPath();
  } catch (err) {
    return {
      credentials: null,
      path: "",
      warning: err instanceof Error ? err.message : String(err),
    };
  }

  if (!existsSync(filePath)) {
    return { credentials: null, path: filePath };
  }

  try {
    assertSafeDir(getCredentialsDir());
    assertSafeCredentialsFile(filePath);
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<SavedCredentials>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.version !== 1 ||
      !isValidApiKeyFormat(parsed.apiKey)
    ) {
      return {
        credentials: null,
        path: filePath,
        warning: `Ignoring malformed credentials file at ${filePath}.`,
      };
    }
    return {
      credentials: {
        version: 1,
        apiKey: parsed.apiKey.trim(),
        domain: typeof parsed.domain === "string" ? parsed.domain.trim() || null : null,
        projectId: typeof parsed.projectId === "string" ? parsed.projectId.trim() || null : null,
        mcpUrl:
          typeof parsed.mcpUrl === "string" && parsed.mcpUrl.trim()
            ? parsed.mcpUrl.trim()
            : "https://www.theseoagent.ai/mcp",
        savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
      },
      path: filePath,
    };
  } catch (err) {
    return {
      credentials: null,
      path: filePath,
      warning: err instanceof Error ? err.message : String(err),
    };
  }
}

export function clearCredentials(): { removed: boolean; path: string } {
  const filePath = getCredentialsPath();
  if (!existsSync(filePath)) {
    return { removed: false, path: filePath };
  }
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing to remove symlink or non-regular file: ${filePath}`);
  }
  unlinkSync(filePath);
  return { removed: true, path: filePath };
}
