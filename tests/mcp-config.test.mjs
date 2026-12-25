import test from 'node:test'
import assert from 'node:assert/strict'

import { OrgError } from '../src/contracts.js'
import {
  MCP_LIMITS,
  MCP_TRANSPORTS,
  mcpServersFingerprint,
  normalizeMcpServers,
} from '../src/mcp-config.js'

function expectMcpError(fn, pattern) {
  let caught
  try {
    fn()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof OrgError, `expected OrgError, got ${String(caught)}`)
  assert.equal(caught.status, 400)
  assert.equal(caught.code, 'ORG_BAD_MCP')
  if (pattern) assert.match(caught.message, pattern)
  return caught
}

function eightServers() {
  return Array.from({ length: MCP_LIMITS.servers }, (_, index) => ({
    serverName: `srv-${index}`,
    transport: 'stdio',
    command: 'run',
  }))
}

test('normalizes stdio server configs, defaults and JSON advanced fields', () => {
  assert.deepEqual(normalizeMcpServers([{ serverName: 'fs', transport: 'stdio', command: 'npx' }]), [
    { serverName: 'fs', transport: 'stdio', command: 'npx', args: [], env: {} },
  ])

  const [server] = normalizeMcpServers([{
    serverName: '  fs  ',
    transport: 'stdio',
    command: '  npx  ',
    args: ['-y', '@modelcontextprotocol/server-filesystem'],
    env: { '  ROOT  ': '/tmp/root', EMPTY: '' },
    cwd: '  /tmp/work  ',
    toolLoading: 'eager',
    startupTimeoutMs: 30_000,
    reconnect: { attempts: 3, backoff: [100, 200] },
    note: null,
    flags: [true, false],
    // Reserved keys for the other transport are dropped, never passed through.
    url: 'https://ignored.example.test',
    headers: { 'X-Ignored': 'yes' },
  }])

  assert.deepEqual(server, {
    serverName: 'fs',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem'],
    env: { ROOT: '/tmp/root', EMPTY: '' },
    cwd: '/tmp/work',
    toolLoading: 'eager',
    startupTimeoutMs: 30_000,
    reconnect: { attempts: 3, backoff: [100, 200] },
    note: null,
    flags: [true, false],
  })
  assert.equal('url' in server, false)
  assert.equal('headers' in server, false)
})

test('normalizes streamable-http server configs, headers and advanced fields', () => {
  assert.deepEqual(
    normalizeMcpServers([{
      serverName: 'api',
      transport: 'streamable-http',
      url: 'https://mcp.example.test/mcp',
    }]),
    [{
      serverName: 'api',
      transport: 'streamable-http',
      url: 'https://mcp.example.test/mcp',
      headers: {},
    }],
  )

  const [server] = normalizeMcpServers([{
    serverName: 'api',
    transport: 'streamable-http',
    url: '  https://mcp.example.test/mcp  ',
    headers: { '  Authorization  ': 'Bearer token', 'X-Trace': 'on' },
    // Reserved stdio keys are dropped for an HTTP server.
    command: 'ignored',
    args: ['ignored'],
    env: { IGNORED: '1' },
    cwd: '/ignored',
    startupTimeoutMs: 15_000,
  }])

  assert.deepEqual(server, {
    serverName: 'api',
    transport: 'streamable-http',
    url: 'https://mcp.example.test/mcp',
    headers: { Authorization: 'Bearer token', 'X-Trace': 'on' },
    startupTimeoutMs: 15_000,
  })
  assert.equal('command' in server, false)
  assert.equal('args' in server, false)
  assert.equal('env' in server, false)
  assert.equal('cwd' in server, false)
})

test('normalizes empty and null MCP server lists to an empty array', () => {
  assert.deepEqual(normalizeMcpServers(undefined), [])
  assert.deepEqual(normalizeMcpServers(null), [])
  assert.deepEqual(normalizeMcpServers([]), [])
})

test('rejects invalid or duplicate MCP server names', () => {
  const invalidNames = [
    '',
    '   ',
    'bad name',
    'bad.name',
    'bad/name',
    'a'.repeat(MCP_LIMITS.serverName + 1),
    42,
    null,
    true,
  ]
  for (const serverName of invalidNames) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName, transport: 'stdio', command: 'x' }]),
      /名称无效/,
    )
  }

  // Allowed characters, trimmed length boundary and uniqueness after trimming.
  const [longest] = normalizeMcpServers([{
    serverName: ` ${'a'.repeat(MCP_LIMITS.serverName)} `,
    transport: 'stdio',
    command: 'x',
  }])
  assert.equal(longest.serverName.length, MCP_LIMITS.serverName)
  const [punctuation] = normalizeMcpServers([{ serverName: 'A_b-9', transport: 'stdio', command: 'x' }])
  assert.equal(punctuation.serverName, 'A_b-9')

  expectMcpError(
    () => normalizeMcpServers([
      { serverName: 'dup', transport: 'stdio', command: 'x' },
      { serverName: ' dup ', transport: 'streamable-http', url: 'https://mcp.example.test/mcp' },
    ]),
    /名称重复：dup/,
  )
})

test('rejects non-array lists, non-object entries and unsupported transports', () => {
  for (const value of ['not-an-array', {}, 42, true]) {
    expectMcpError(() => normalizeMcpServers(value), /必须是数组/)
  }
  for (const entry of [null, 'server', 42, []]) {
    expectMcpError(() => normalizeMcpServers([entry]), /配置必须是对象/)
  }
  for (const transport of ['sse', 'STDIO', '', undefined, null, 42]) {
    expectMcpError(
      () => normalizeMcpServers([{
        serverName: 'srv',
        transport,
        command: 'x',
        url: 'https://mcp.example.test/mcp',
      }]),
      /传输方式必须是 stdio 或 streamable-http/,
    )
  }
  assert.deepEqual(MCP_TRANSPORTS, ['stdio', 'streamable-http'])
})

test('enforces the per-employee MCP server count limit', () => {
  assert.equal(normalizeMcpServers(eightServers()).length, MCP_LIMITS.servers)
  expectMcpError(
    () => normalizeMcpServers([
      ...eightServers(),
      { serverName: 'extra', transport: 'stdio', command: 'x' },
    ]),
    /最多配置 8 个 MCP 服务器/,
  )
})

test('validates stdio command and args', () => {
  for (const command of [undefined, null, '', '   ', 42, ['x']]) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command }]),
      /缺少启动命令 command/,
    )
  }
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'c'.repeat(MCP_LIMITS.command + 1),
    }]),
    /启动命令不能超过 2000 个字符/,
  )
  assert.equal(
    normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'c'.repeat(MCP_LIMITS.command),
    }])[0].command.length,
    MCP_LIMITS.command,
  )

  for (const args of ['not-an-array', {}, 42]) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', args }]),
      /args 必须是字符串数组/,
    )
  }
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      args: ['ok', 2],
    }]),
    /第 2 个参数必须是字符串/,
  )
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      args: Array.from({ length: MCP_LIMITS.args + 1 }, () => 'a'),
    }]),
    /参数最多 128 个/,
  )
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      args: ['a'.repeat(MCP_LIMITS.argLength + 1)],
    }]),
    /第 1 个参数过长/,
  )

  const [boundary] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'stdio',
    command: 'x',
    args: Array.from(
      { length: MCP_LIMITS.args },
      (_, index) => (index === 0 ? 'a'.repeat(MCP_LIMITS.argLength) : 'b'),
    ),
  }])
  assert.equal(boundary.args.length, MCP_LIMITS.args)
  assert.equal(boundary.args[0].length, MCP_LIMITS.argLength)

  for (const args of [undefined, null]) {
    assert.deepEqual(
      normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', args }])[0].args,
      [],
    )
  }
})

test('validates stdio env and cwd fields', () => {
  for (const env of ['not-an-object', [], 42]) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', env }]),
      /环境变量必须是对象/,
    )
  }
  for (const [env, pattern] of [
    [{ '': 'x' }, /名称无效/],
    [{ ['k'.repeat(MCP_LIMITS.envKey + 1)]: 'x' }, /名称无效/],
    [{ 'BAD\nKEY': 'x' }, /名称无效/],
    [{ A: 1 }, /值无效/],
    [{ A: 'v'.repeat(MCP_LIMITS.envValue + 1) }, /值无效/],
    [{ A: 'bad\0value' }, /值无效/],
  ]) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', env }]),
      pattern,
    )
  }
  const envEntries = Object.fromEntries(
    Array.from({ length: MCP_LIMITS.envEntries }, (_, index) => [`K${index}`, 'v']),
  )
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      env: { ...envEntries, EXTRA: 'v' },
    }]),
    /环境变量最多 128 项/,
  )

  const [boundaryEnv] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'stdio',
    command: 'x',
    env: { ['k'.repeat(MCP_LIMITS.envKey)]: 'v'.repeat(MCP_LIMITS.envValue) },
  }])
  assert.equal(Object.keys(boundaryEnv.env)[0].length, MCP_LIMITS.envKey)
  assert.equal(Object.values(boundaryEnv.env)[0].length, MCP_LIMITS.envValue)
  assert.deepEqual(
    normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', env: null }])[0].env,
    {},
  )

  for (const cwd of [42, ['x'], 'c'.repeat(MCP_LIMITS.cwd + 1)]) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', cwd }]),
      /cwd 必须是字符串|cwd 不能超过 2000 个字符/,
    )
  }
  const [boundaryCwd] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'stdio',
    command: 'x',
    cwd: 'c'.repeat(MCP_LIMITS.cwd),
  }])
  assert.equal(boundaryCwd.cwd.length, MCP_LIMITS.cwd)
  for (const cwd of ['   ', null]) {
    const [server] = normalizeMcpServers([
      { serverName: 'srv', transport: 'stdio', command: 'x', cwd },
    ])
    assert.equal('cwd' in server, false)
  }
})

test('validates streamable-http URL and headers', () => {
  const invalidUrls = [
    undefined,
    null,
    '',
    'not-a-url',
    'ftp://mcp.example.test',
    'file:///tmp/mcp.sock',
    '//mcp.example.test/mcp',
    'http://',
    'https://',
    'http://?',
    'http:///',
    'http://?x=1',
    'https://exa mple.test/mcp',
    'https://mcp.example.test/pa th',
    42,
  ]
  for (const url of invalidUrls) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'streamable-http', url }]),
      /需要合法的 http\(s\) URL/,
    )
  }
  for (const url of ['http://127.0.0.1:3000/mcp', 'https://mcp.example.test/mcp?x=1']) {
    assert.equal(
      normalizeMcpServers([{ serverName: 'srv', transport: 'streamable-http', url }])[0].url,
      url,
    )
  }
  const prefix = 'https://mcp.example.test/'
  const [longest] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'streamable-http',
    url: `${prefix}${'a'.repeat(MCP_LIMITS.url - prefix.length)}`,
  }])
  assert.equal(longest.url.length, MCP_LIMITS.url)
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'streamable-http',
      url: `${prefix}${'a'.repeat(MCP_LIMITS.url - prefix.length + 1)}`,
    }]),
    /URL 不能超过 2000 个字符/,
  )

  for (const headers of ['not-an-object', [], 42]) {
    expectMcpError(
      () => normalizeMcpServers([{
        serverName: 'srv',
        transport: 'streamable-http',
        url: 'https://mcp.example.test/mcp',
        headers,
      }]),
      /请求头必须是对象/,
    )
  }
  for (const [headers, pattern] of [
    [{ '': 'x' }, /名称无效/],
    [{ ['h'.repeat(MCP_LIMITS.headerKey + 1)]: 'x' }, /名称无效/],
    [{ 'BAD\nKEY': 'x' }, /名称无效/],
    [{ 'X-A': 1 }, /值无效/],
    [{ 'X-A': 'v'.repeat(MCP_LIMITS.headerValue + 1) }, /值无效/],
    [{ 'X-A': 'a\r\nb' }, /不能包含换行/],
    [{ 'X-A': 'a\nb' }, /不能包含换行/],
  ]) {
    expectMcpError(
      () => normalizeMcpServers([{
        serverName: 'srv',
        transport: 'streamable-http',
        url: 'https://mcp.example.test/mcp',
        headers,
      }]),
      pattern,
    )
  }
  const headerEntries = Object.fromEntries(
    Array.from({ length: MCP_LIMITS.headers }, (_, index) => [`X-H${index}`, 'v']),
  )
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'streamable-http',
      url: 'https://mcp.example.test/mcp',
      headers: { ...headerEntries, EXTRA: 'v' },
    }]),
    /请求头最多 128 项/,
  )

  const [boundaryHeaders] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'streamable-http',
    url: 'https://mcp.example.test/mcp',
    headers: { ['h'.repeat(MCP_LIMITS.headerKey)]: 'v'.repeat(MCP_LIMITS.headerValue) },
  }])
  assert.equal(Object.keys(boundaryHeaders.headers)[0].length, MCP_LIMITS.headerKey)
  assert.equal(Object.values(boundaryHeaders.headers)[0].length, MCP_LIMITS.headerValue)
  assert.deepEqual(
    normalizeMcpServers([{
      serverName: 'srv',
      transport: 'streamable-http',
      url: 'https://mcp.example.test/mcp',
      headers: null,
    }])[0].headers,
    {},
  )
})

test('rejects dangerous, OAuth or non-JSON-serializable advanced fields', () => {
  const withProto = JSON.parse(
    '{"serverName":"proto","transport":"stdio","command":"run","__proto__":{"polluted":true}}',
  )
  expectMcpError(() => normalizeMcpServers([withProto]), /不支持的字段：__proto__/)

  for (const key of ['constructor', 'prototype']) {
    expectMcpError(
      () => normalizeMcpServers([{ serverName: 'srv', transport: 'stdio', command: 'x', [key]: 'x' }]),
      new RegExp(`不支持的字段：${key}`),
    )
  }

  // OAuth is not supported as an advanced field yet, even as an explicit null.
  for (const oauth of [{ clientId: 'client-id' }, null]) {
    expectMcpError(
      () => normalizeMcpServers([{
        serverName: 'srv',
        transport: 'streamable-http',
        url: 'https://mcp.example.test/mcp',
        oauth,
      }]),
      /暂不支持 OAuth/,
    )
  }

  const circular = { name: 'loop' }
  circular.self = circular
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      advanced: circular,
    }]),
    /高级配置无法序列化为 JSON/,
  )
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      advanced: 10n,
    }]),
    /高级配置无法序列化为 JSON/,
  )
})

test('enforces the advanced-field UTF-8 byte size limit', () => {
  const wrapper = '{"padding":""}'
  const wrapperBytes = Buffer.byteLength(wrapper, 'utf8')
  const asciiPadding = (totalBytes) => 'a'.repeat(totalBytes - wrapperBytes)

  const [asciiBoundary] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'stdio',
    command: 'x',
    padding: asciiPadding(MCP_LIMITS.extraBytes),
  }])
  assert.equal(
    Buffer.byteLength(JSON.stringify({ padding: asciiBoundary.padding }), 'utf8'),
    MCP_LIMITS.extraBytes,
  )
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      padding: asciiPadding(MCP_LIMITS.extraBytes + 1),
    }]),
    /高级配置不能超过 32768 字节/,
  )

  // Multi-byte characters count by UTF-8 bytes, not by JS string length. The
  // over-limit payload stays well below 32768 UTF-16 code units.
  const chineseCount = (MCP_LIMITS.extraBytes - wrapperBytes) / 3
  assert.equal(Number.isInteger(chineseCount), true)
  const [chineseBoundary] = normalizeMcpServers([{
    serverName: 'srv',
    transport: 'stdio',
    command: 'x',
    padding: '汉'.repeat(chineseCount),
  }])
  assert.equal(
    Buffer.byteLength(JSON.stringify({ padding: chineseBoundary.padding }), 'utf8'),
    MCP_LIMITS.extraBytes,
  )
  assert.ok(wrapperBytes + chineseCount < MCP_LIMITS.extraBytes)
  expectMcpError(
    () => normalizeMcpServers([{
      serverName: 'srv',
      transport: 'stdio',
      command: 'x',
      padding: '汉'.repeat(chineseCount + 1),
    }]),
    /高级配置不能超过 32768 字节/,
  )
})

test('fingerprint is stable across object key order and sensitive to values and list order', () => {
  const first = [{
    serverName: 'srv',
    transport: 'stdio',
    command: 'x',
    env: { B: '2', A: '1' },
    advanced: { y: 1, x: [1, 2] },
  }]
  const reorderedKeys = [{
    advanced: { x: [1, 2], y: 1 },
    env: { A: '1', B: '2' },
    command: 'x',
    transport: 'stdio',
    serverName: 'srv',
  }]
  assert.equal(mcpServersFingerprint(first), mcpServersFingerprint(reorderedKeys))

  // Server list order, nested array order and values are all significant.
  assert.notEqual(
    mcpServersFingerprint([{ serverName: 'a' }, { serverName: 'b' }]),
    mcpServersFingerprint([{ serverName: 'b' }, { serverName: 'a' }]),
  )
  assert.notEqual(
    mcpServersFingerprint([{ serverName: 'a', tags: ['x', 'y'] }]),
    mcpServersFingerprint([{ serverName: 'a', tags: ['y', 'x'] }]),
  )
  assert.notEqual(
    mcpServersFingerprint(first),
    mcpServersFingerprint([{ ...first[0], command: 'y' }]),
  )
  assert.notEqual(
    mcpServersFingerprint(first),
    mcpServersFingerprint([{ ...first[0], env: { A: '1', B: '3' } }]),
  )

  // Non-array values compare as an empty list.
  assert.equal(mcpServersFingerprint(undefined), '[]')
  assert.equal(mcpServersFingerprint(null), '[]')
  assert.equal(mcpServersFingerprint([]), '[]')
  assert.equal(mcpServersFingerprint({}), '[]')
})
