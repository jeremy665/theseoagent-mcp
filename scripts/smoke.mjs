#!/usr/bin/env node
/**
 * Smoke test: spawns the built server (dist/index.js) with NO API key,
 * performs the MCP stdio handshake (initialize -> notifications/initialized -> tools/list),
 * and asserts all 7 tool names are present.
 *
 * Framing: the stdio transport uses newline-delimited JSON.
 * Exits 0 on PASS, 1 on FAIL.
 */

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const serverPath = join(__dirname, '..', 'dist', 'index.js')
const pkgVersion = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')).version

const EXPECTED_TOOLS = [
  'list_projects',
  'list_articles',
  'get_article',
  'generate_article',
  'keyword_research',
  'run_audit',
  'publish_article',
]

const TIMEOUT_MS = 10_000

const env = { ...process.env }
delete env.THESEOAGENT_API_KEY // on purpose: server must serve tools/list without a key

const child = spawn(process.execPath, [serverPath], {
  env,
  stdio: ['pipe', 'pipe', 'pipe'],
})

let stderrBuf = ''
child.stderr.on('data', (chunk) => {
  stderrBuf += chunk.toString()
})

let stdoutBuf = ''
const pending = new Map() // id -> {resolve, reject}

child.stdout.on('data', (chunk) => {
  stdoutBuf += chunk.toString()
  let newlineIndex
  while ((newlineIndex = stdoutBuf.indexOf('\n')) !== -1) {
    const line = stdoutBuf.slice(0, newlineIndex).trim()
    stdoutBuf = stdoutBuf.slice(newlineIndex + 1)
    if (!line) continue
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      continue
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(`JSON-RPC error: ${JSON.stringify(msg.error)}`))
      else resolve(msg.result)
    }
  }
})

function send(message) {
  child.stdin.write(JSON.stringify(message) + '\n')
}

function request(id, method, params) {
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    send({ jsonrpc: '2.0', id, method, params })
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        reject(new Error(`Timed out waiting for response to ${method}`))
      }
    }, TIMEOUT_MS)
  })
}

function fail(message) {
  console.error(`FAIL: ${message}`)
  if (stderrBuf) console.error(`--- server stderr ---\n${stderrBuf}`)
  try {
    child.kill()
  } catch {}
  process.exit(1)
}

child.on('error', (err) => fail(`could not spawn server: ${err.message}`))
child.on('exit', (code, signal) => {
  if (!done) fail(`server exited early (code=${code}, signal=${signal})`)
})

let done = false

try {
  // Give the process a beat to boot before the handshake.
  await new Promise((r) => setTimeout(r, 500))

  const initResult = await request(1, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke-test', version: '0.0.0' },
  })
  if (!initResult || !initResult.serverInfo) {
    fail('initialize returned no serverInfo')
  }
  if (initResult.serverInfo.name !== 'theseoagent') {
    fail(`unexpected server name: ${initResult.serverInfo.name}`)
  }
  if (initResult.serverInfo.version !== pkgVersion) {
    fail(
      `serverInfo.version ${initResult.serverInfo.version} does not match package.json ${pkgVersion}`,
    )
  }

  send({ jsonrpc: '2.0', method: 'notifications/initialized' })

  const toolsResult = await request(2, 'tools/list', {})
  const names = (toolsResult.tools ?? []).map((t) => t.name)
  const missing = EXPECTED_TOOLS.filter((name) => !names.includes(name))
  if (missing.length > 0) {
    fail(`missing tools: ${missing.join(', ')} (got: ${names.join(', ')})`)
  }
  if (names.length !== EXPECTED_TOOLS.length) {
    fail(
      `expected exactly ${EXPECTED_TOOLS.length} tools, got ${names.length}: ${names.join(', ')}`,
    )
  }

  done = true
  console.log(
    `PASS: server initialized and all ${EXPECTED_TOOLS.length} tools listed (${names.join(', ')})`,
  )
  child.kill()
  process.exit(0)
} catch (err) {
  fail(err instanceof Error ? err.message : String(err))
}
