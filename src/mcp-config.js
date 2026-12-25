/**
 * Per-employee MCP server configuration: validation and normalization shared
 * by the organization store and HTTP host. No DSH runtime imports here so the
 * module is usable from the store and standalone tests.
 */

import { OrgError } from './contracts.js'

export const MCP_TRANSPORTS = Object.freeze(['stdio', 'streamable-http'])

export const MCP_LIMITS = Object.freeze({
  servers: 8,
  serverName: 32,
  command: 2000,
  args: 128,
  argLength: 4000,
  envEntries: 128,
  envKey: 200,
  envValue: 8000,
  cwd: 2000,
  url: 2000,
  headers: 128,
  headerKey: 200,
  headerValue: 8000,
  extraBytes: 32768,
})

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const RESERVED_KEYS = new Set(['serverName', 'transport', 'command', 'args', 'env', 'cwd', 'url', 'headers'])
const BLOCKED_EXTRA_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function bad(message) {
  throw new OrgError(message, 400, 'ORG_BAD_MCP')
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStringMap(value, where, { entries, key, val }, label) {
  if (value === undefined || value === null) return {}
  if (!isPlainObject(value)) bad(`${where}的${label}必须是对象`)
  const raw = Object.entries(value)
  if (raw.length > entries) bad(`${where}的${label}最多 ${entries} 项`)
  const result = {}
  for (const [rawKey, rawValue] of raw) {
    const itemKey = typeof rawKey === 'string' ? rawKey.trim() : ''
    if (!itemKey || itemKey.length > key || /[\r\n\0]/.test(itemKey)) {
      bad(`${where}的${label}名称无效（最多 ${key} 个字符，不能包含换行）`)
    }
    if (typeof rawValue !== 'string' || rawValue.length > val || /[\0]/.test(rawValue)) {
      bad(`${where}的${label}「${itemKey}」值无效（必须是字符串，最多 ${val} 个字符）`)
    }
    if (label === '请求头' && /[\r\n]/.test(rawValue)) {
      bad(`${where}的${label}「${itemKey}」不能包含换行`)
    }
    result[itemKey] = rawValue
  }
  return result
}

function normalizeOne(raw, index, seen) {
  const where = `第 ${index + 1} 个 MCP 服务器`
  if (!isPlainObject(raw)) bad(`${where}配置必须是对象`)

  const serverName = typeof raw.serverName === 'string' ? raw.serverName.trim() : ''
  if (!SERVER_NAME_PATTERN.test(serverName)) {
    bad(`${where}的名称无效：只能使用字母、数字、下划线和连字符，长度 1–${MCP_LIMITS.serverName}`)
  }
  if (seen.has(serverName)) bad(`MCP 服务器名称重复：${serverName}`)
  seen.add(serverName)

  const transport = raw.transport
  if (!MCP_TRANSPORTS.includes(transport)) {
    bad(`${where}（${serverName}）的传输方式必须是 stdio 或 streamable-http`)
  }

  const normalized = { serverName, transport }
  if (transport === 'stdio') {
    const command = typeof raw.command === 'string' ? raw.command.trim() : ''
    if (!command) bad(`${where}（${serverName}）缺少启动命令 command`)
    if (command.length > MCP_LIMITS.command) {
      bad(`${where}（${serverName}）的启动命令不能超过 ${MCP_LIMITS.command} 个字符`)
    }
    normalized.command = command

    const rawArgs = raw.args === undefined || raw.args === null ? [] : raw.args
    if (!Array.isArray(rawArgs)) bad(`${where}（${serverName}）的 args 必须是字符串数组`)
    if (rawArgs.length > MCP_LIMITS.args) {
      bad(`${where}（${serverName}）的参数最多 ${MCP_LIMITS.args} 个`)
    }
    normalized.args = rawArgs.map((arg, argIndex) => {
      if (typeof arg !== 'string') bad(`${where}（${serverName}）的第 ${argIndex + 1} 个参数必须是字符串`)
      if (arg.length > MCP_LIMITS.argLength) {
        bad(`${where}（${serverName}）的第 ${argIndex + 1} 个参数过长`)
      }
      return arg
    })
    normalized.env = normalizeStringMap(raw.env, where, {
      entries: MCP_LIMITS.envEntries,
      key: MCP_LIMITS.envKey,
      val: MCP_LIMITS.envValue,
    }, '环境变量')
    if (raw.cwd !== undefined && raw.cwd !== null) {
      if (typeof raw.cwd !== 'string') bad(`${where}（${serverName}）的 cwd 必须是字符串`)
      const cwd = raw.cwd.trim()
      if (cwd.length > MCP_LIMITS.cwd) bad(`${where}（${serverName}）的 cwd 不能超过 ${MCP_LIMITS.cwd} 个字符`)
      if (cwd) normalized.cwd = cwd
    }
  } else {
    const url = typeof raw.url === 'string' ? raw.url.trim() : ''
    let parsedUrl
    try {
      parsedUrl = new URL(url)
    } catch {
      bad(`${where}（${serverName}）需要合法的 http(s) URL`)
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol) || !parsedUrl.hostname || /\s/.test(url)) {
      bad(`${where}（${serverName}）需要合法的 http(s) URL`)
    }
    if (url.length > MCP_LIMITS.url) bad(`${where}（${serverName}）的 URL 不能超过 ${MCP_LIMITS.url} 个字符`)
    normalized.url = url
    normalized.headers = normalizeStringMap(raw.headers, where, {
      entries: MCP_LIMITS.headers,
      key: MCP_LIMITS.headerKey,
      val: MCP_LIMITS.headerValue,
    }, '请求头')
  }

  // Everything else is passed through to the native mcp-client schema. This
  // keeps DSH-only fields (toolLoading, timeouts, reconnect, ...) available
  // without duplicating its schema here; the host validates them through the
  // real mcp-client implementation before saving.
  const extras = {}
  for (const [key, value] of Object.entries(raw)) {
    if (RESERVED_KEYS.has(key)) continue
    if (BLOCKED_EXTRA_KEYS.has(key)) bad(`${where}（${serverName}）包含不支持的字段：${key}`)
    if (key === 'oauth' && value !== undefined) {
      bad(`${where}（${serverName}）暂不支持 OAuth；请改用请求头/环境变量，或 ${'${credential:REF}'} 模板配合 expandTemplates`)
    }
    extras[key] = value
  }
  if (Object.keys(extras).length > 0) {
    let encoded
    try {
      encoded = JSON.stringify(extras)
    } catch {
      bad(`${where}（${serverName}）的高级配置无法序列化为 JSON`)
    }
    if (Buffer.byteLength(encoded, 'utf8') > MCP_LIMITS.extraBytes) {
      bad(`${where}（${serverName}）的高级配置不能超过 ${MCP_LIMITS.extraBytes} 字节`)
    }
    Object.assign(normalized, extras)
  }

  return normalized
}

/** Validate and normalize one employee's MCP server list. */
export function normalizeMcpServers(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) bad('MCP 服务器配置必须是数组')
  if (value.length > MCP_LIMITS.servers) {
    bad(`每个员工最多配置 ${MCP_LIMITS.servers} 个 MCP 服务器`)
  }
  const seen = new Set()
  return value.map((raw, index) => normalizeOne(raw, index, seen))
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (isPlainObject(value)) {
    const sorted = {}
    for (const key of Object.keys(value).sort()) sorted[key] = stableValue(value[key])
    return sorted
  }
  return value
}

/** Stable comparison for normalized employee MCP lists. */
export function mcpServersFingerprint(value) {
  return JSON.stringify(stableValue(Array.isArray(value) ? value : []))
}

/** Resolve UI-facing limits without exposing internal regexes. */
export function mcpLimitsSnapshot() {
  return { ...MCP_LIMITS, transports: [...MCP_TRANSPORTS] }
}
