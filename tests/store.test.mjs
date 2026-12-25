import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  DEFAULT_AGENT_PRESET,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  LEGACY_EMPLOYEE_AGENT_PRESET,
  LIMITS,
  MAX_AGENT_PRESET_LENGTH,
  OrgError,
  createDefaultState,
} from '../src/contracts.js'
import { createOrganizationStore, resolveDataFile } from '../src/store.js'

/** Deterministic UUID-shaped ID factory whose first 8 chars vary per call. */
function makeIds(start = 1) {
  let n = start
  return () => {
    const head = (n++).toString(16).padStart(8, '0')
    return `${head}-0000-4000-8000-000000000000`
  }
}

function setup(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-store-'))
  const filePath = path.join(dir, 'profile', 'organization', 'data.json')
  let clock = 1_700_000_000_000
  const now = () => clock++
  const store = createOrganizationStore({
    filePath,
    now,
    idFactory: makeIds(),
    ...overrides,
  })
  return { store, filePath, dir }
}

function expectOrgError(fn, status = 400) {
  let caught
  try {
    fn()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof OrgError, `expected OrgError, got ${caught}`)
  assert.equal(caught.status, status)
  return caught
}

const stdioMcp = {
  serverName: 'fs',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/root'],
  env: { ROOT: '/tmp/root' },
  cwd: '/tmp/work',
  toolLoading: 'eager',
}

const httpMcp = {
  serverName: 'api',
  transport: 'streamable-http',
  url: 'https://mcp.example.test/mcp',
  headers: { Authorization: 'Bearer token' },
  startupTimeoutMs: 15_000,
}

test('resolveDataFile honors DSH_PROFILE_DIR, DSH_HOME + DSH_PROFILE, and the home fallback', () => {
  const saved = {
    DSH_PROFILE_DIR: process.env.DSH_PROFILE_DIR,
    DSH_HOME: process.env.DSH_HOME,
    DSH_PROFILE: process.env.DSH_PROFILE,
  }
  try {
    const profileDir = path.join(os.tmpdir(), 'dsh-profile-dir-test')
    const homeDir = path.join(os.tmpdir(), 'dsh-home-test')

    process.env.DSH_PROFILE_DIR = profileDir
    process.env.DSH_HOME = homeDir
    process.env.DSH_PROFILE = 'ignored'
    assert.equal(resolveDataFile(), path.join(profileDir, 'organization', 'data.json'))

    delete process.env.DSH_PROFILE_DIR
    process.env.DSH_HOME = homeDir
    process.env.DSH_PROFILE = 'custom'
    assert.equal(resolveDataFile(), path.join(homeDir, 'profiles', 'custom', 'organization', 'data.json'))

    delete process.env.DSH_PROFILE
    assert.equal(resolveDataFile(), path.join(homeDir, 'profiles', 'web', 'organization', 'data.json'))

    delete process.env.DSH_HOME
    delete process.env.DSH_PROFILE
    assert.equal(
      resolveDataFile(),
      path.join(os.homedir(), '.dsh', 'profiles', 'web', 'organization', 'data.json'),
    )

    process.env.DSH_PROFILE = 'work'
    assert.equal(
      resolveDataFile(),
      path.join(os.homedir(), '.dsh', 'profiles', 'work', 'organization', 'data.json'),
    )
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('seeds six employees, default hierarchy/router and chats, and persists immediately', () => {
  const { store, filePath } = setup()
  const state = store.snapshot()

  assert.deepEqual(Object.keys(state).sort(), ['chats', 'employees', 'team', 'version'])
  assert.equal(state.version, 1)
  assert.equal(state.employees.length, 6)
  assert.deepEqual(
    state.employees.map((employee) => employee.id),
    [
      'emp-project-manager',
      'emp-product-manager',
      'emp-ui-designer',
      'emp-frontend',
      'emp-backend',
      'emp-operations',
    ],
  )
  for (const employee of state.employees) {
    assert.equal(employee.agentPreset, DEFAULT_AGENT_PRESET)
    assert.deepEqual(employee.orgPermissions, { chatVisibility: 'all' })
    assert.deepEqual(employee.mcpServers, [])
    assert.equal('subagentDepth' in employee, false)
    assert.equal('subagentCount' in employee, false)
  }
  const reportsTo = Object.fromEntries(state.employees.map((employee) => [employee.id, employee.reportsTo]))
  assert.deepEqual(reportsTo, {
    'emp-project-manager': null,
    'emp-product-manager': 'emp-project-manager',
    'emp-ui-designer': 'emp-product-manager',
    'emp-frontend': 'emp-product-manager',
    'emp-backend': 'emp-product-manager',
    'emp-operations': 'emp-project-manager',
  })
  assert.equal(state.team.name, 'AI 产品团队')
  assert.equal(state.team.routerEmployeeId, 'emp-project-manager')

  const groupMain = state.chats.find((chat) => chat.id === 'group-main')
  assert.ok(groupMain)
  assert.equal(groupMain.kind, 'group')
  assert.equal(groupMain.memberIds.length, 6)
  assert.deepEqual(groupMain.messages, [])

  const dms = state.chats.filter((chat) => chat.kind === 'dm')
  assert.equal(dms.length, 6)
  for (const employee of state.employees) {
    assert.equal(employee.hasApiKey, false)
    assert.equal(Object.prototype.hasOwnProperty.call(employee, 'apiKey'), false)
    const dm = state.chats.find((chat) => chat.id === `dm-${employee.id}`)
    assert.ok(dm, `missing DM for ${employee.id}`)
    assert.equal(dm.kind, 'dm')
    assert.equal(dm.employeeId, employee.id)
    assert.equal(dm.name, employee.name)
    assert.deepEqual(dm.memberIds, [employee.id])
    assert.deepEqual(dm.messages, [])
  }

  assert.ok(fs.existsSync(filePath))
  const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  assert.equal(onDisk.employees.length, 6)
  assert.equal(onDisk.chats.length, 7)
  assert.equal(onDisk.team.routerEmployeeId, 'emp-project-manager')
})

test('creates an employee with defaults, a DM chat, and never exposes the raw api key', () => {
  const { store, filePath } = setup()
  const created = store.saveEmployee({
    name: '  测试员  ',
    reportsTo: 'emp-product-manager',
    apiKey: 'sk-test-123',
  })

  assert.match(created.id, /^emp-[0-9a-f]{8}$/)
  assert.equal(created.name, '测试员')
  assert.equal(created.role, '')
  assert.equal(created.avatar, '🙂')
  assert.match(created.color, /^#[0-9a-f]{6}$/i)
  assert.equal(created.duties, '')
  assert.equal(created.scope, '')
  assert.equal(created.reportsTo, 'emp-product-manager')
  assert.equal(created.provider, DEFAULT_MODEL.provider)
  assert.equal(created.model, DEFAULT_MODEL.model)
  assert.equal(created.reasoningEffort, DEFAULT_MODEL.reasoningEffort)
  assert.equal(created.baseUrl, DEFAULT_BASE_URL)
  assert.equal(created.agentPreset, DEFAULT_AGENT_PRESET)
  assert.deepEqual(created.orgPermissions, { chatVisibility: 'all' })
  assert.deepEqual(created.mcpServers, [])
  assert.equal('subagentDepth' in created, false)
  assert.equal('subagentCount' in created, false)
  assert.equal(created.sessionId, null)
  assert.equal(created.hasApiKey, true)
  assert.equal(Object.prototype.hasOwnProperty.call(created, 'apiKey'), false)
  assert.equal(typeof created.createdAt, 'number')
  assert.equal(created.createdAt, created.updatedAt)

  const raw = store.getEmployee(created.id)
  assert.ok(raw)
  assert.equal(raw.apiKey, 'sk-test-123')
  assert.equal(store.snapshot().employees.length, 7)
  assert.equal(store.getRawState().employees.length, 7)

  const dm = store.getChat(`dm-${created.id}`)
  assert.ok(dm)
  assert.equal(dm.kind, 'dm')
  assert.equal(dm.name, '测试员')
  assert.equal(dm.employeeId, created.id)
  assert.deepEqual(dm.memberIds, [created.id])
  assert.deepEqual(dm.messages, [])

  const snapshotEmployee = store.snapshot().employees.find((employee) => employee.id === created.id)
  assert.equal(snapshotEmployee.hasApiKey, true)
  assert.equal('apiKey' in snapshotEmployee, false)

  const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  assert.equal(onDisk.employees.find((employee) => employee.id === created.id).apiKey, 'sk-test-123')
})

test('updating preserves omitted fields, sessionId, createdAt and apiKey unless explicitly cleared', () => {
  const { store } = setup()
  const created = store.saveEmployee({
    name: '原名',
    role: '工程师',
    apiKey: 'sk-keep',
    reportsTo: 'emp-project-manager',
    duties: '职责',
    scope: '范围',
    color: '#123456',
    avatar: '🤖',
    model: 'custom-model',
    baseUrl: 'https://example.com/v1',
  })
  const withSession = store.setSessionId(created.id, 'session-abc')
  assert.equal(withSession.sessionId, 'session-abc')
  const createdAt = store.getEmployee(created.id).createdAt

  const updated = store.saveEmployee({ id: created.id, name: '新名' })
  assert.equal(updated.name, '新名')
  assert.equal(updated.role, '工程师')
  assert.equal(updated.duties, '职责')
  assert.equal(updated.scope, '范围')
  assert.equal(updated.color, '#123456')
  assert.equal(updated.avatar, '🤖')
  assert.equal(updated.reportsTo, 'emp-project-manager')
  assert.equal(updated.model, 'custom-model')
  assert.equal(updated.baseUrl, 'https://example.com/v1')
  assert.equal(updated.sessionId, 'session-abc')
  assert.equal(updated.createdAt, createdAt)
  assert.equal(updated.hasApiKey, true)
  assert.equal(store.getEmployee(created.id).apiKey, 'sk-keep')
  assert.equal(store.getChat(`dm-${created.id}`).name, '新名')

  const cleared = store.saveEmployee({ id: created.id, apiKey: '' })
  assert.equal(cleared.hasApiKey, false)
  assert.equal(store.getEmployee(created.id).apiKey, '')
  assert.equal(cleared.role, '工程师')
  assert.equal(cleared.name, '新名')
  assert.equal(cleared.sessionId, 'session-abc')
  assert.equal(cleared.createdAt, createdAt)

  // sessionId/createdAt sent by the caller are ignored.
  const tampered = store.saveEmployee({
    id: created.id,
    sessionId: 'hacked',
    createdAt: 1,
    updatedAt: 2,
  })
  assert.equal(tampered.sessionId, 'session-abc')
  assert.equal(tampered.createdAt, createdAt)

  // Switching the preset only updates the employee record; the host decides
  // whether an existing session must be reset.
  const switched = store.saveEmployee({ id: created.id, agentPreset: 'organization-employee' })
  assert.equal(switched.agentPreset, 'organization-employee')
  assert.equal(switched.sessionId, 'session-abc')
  const keptAfterSwitch = store.saveEmployee({ id: created.id, name: '再改名' })
  assert.equal(keptAfterSwitch.agentPreset, 'organization-employee')
  assert.equal(keptAfterSwitch.sessionId, 'session-abc')

  expectOrgError(() => store.saveEmployee({ id: 'emp-missing', name: 'x' }), 404)

  const another = store.saveEmployee({ id: '', name: '另一人' })
  assert.notEqual(another.id, created.id)
  assert.match(another.id, /^emp-/)
  assert.equal(store.getRawState().employees.length, 8)
})

test('stores, preserves, normalizes and clears employee MCP server configs', () => {
  const { store, filePath } = setup()
  const created = store.saveEmployee({
    name: 'MCP 员工',
    mcpServers: [stdioMcp, httpMcp],
  })
  assert.deepEqual(created.mcpServers, [stdioMcp, httpMcp])

  // Omitted on update: the stored configuration is kept.
  const renamed = store.saveEmployee({ id: created.id, name: '改名' })
  assert.deepEqual(renamed.mcpServers, [stdioMcp, httpMcp])

  // Minimal configs are normalized with defaults and persisted.
  const normalized = store.saveEmployee({
    id: created.id,
    mcpServers: [{ serverName: 'minimal', transport: 'stdio', command: ' run ' }],
  })
  assert.deepEqual(normalized.mcpServers, [
    { serverName: 'minimal', transport: 'stdio', command: 'run', args: [], env: {} },
  ])
  const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  assert.deepEqual(
    onDisk.employees.find((employee) => employee.id === created.id).mcpServers,
    normalized.mcpServers,
  )

  // Invalid updates fail with ORG_BAD_MCP without touching the stored value.
  const before = JSON.stringify(store.snapshot())
  for (const mcpServers of [
    'not-an-array',
    {},
    [{ serverName: 'bad name', transport: 'stdio', command: 'x' }],
    [{ serverName: 'srv', transport: 'sse', url: 'https://mcp.example.test/mcp' }],
    Array.from({ length: 9 }, (_, index) => ({
      serverName: `srv-${index}`,
      transport: 'stdio',
      command: 'x',
    })),
  ]) {
    const error = expectOrgError(
      () => store.saveEmployee({ id: created.id, mcpServers }),
      400,
    )
    assert.equal(error.code, 'ORG_BAD_MCP')
  }
  assert.equal(JSON.stringify(store.snapshot()), before)

  // An explicit empty list (or null) clears the configuration.
  assert.deepEqual(store.saveEmployee({ id: created.id, mcpServers: [] }).mcpServers, [])
  assert.deepEqual(store.saveEmployee({ id: created.id, mcpServers: [httpMcp] }).mcpServers, [httpMcp])
  assert.deepEqual(store.saveEmployee({ id: created.id, mcpServers: null }).mcpServers, [])

  // Reloading keeps the normalized configuration and defaults other employees to [].
  store.saveEmployee({ id: created.id, mcpServers: [stdioMcp] })
  const reloaded = createOrganizationStore({ filePath, now: () => 1, idFactory: makeIds(70) })
  assert.deepEqual(reloaded.getEmployee(created.id).mcpServers, [stdioMcp])
  assert.deepEqual(reloaded.getEmployee('emp-frontend').mcpServers, [])
})

test('validates agent presets, organization permissions, model fields, names, base URL and reportsTo without partial mutation', () => {
  const { store, filePath } = setup()
  const before = JSON.stringify(store.snapshot())
  const fileBefore = fs.readFileSync(filePath, 'utf8')

  const invalidAgentPresets = [
    '',
    '   ',
    42,
    null,
    true,
    ['standard'],
    'Standard',
    'bad preset',
    'bad_preset',
    '-leading',
    'a'.repeat(MAX_AGENT_PRESET_LENGTH + 1),
  ]
  for (const agentPreset of invalidAgentPresets) {
    const error = expectOrgError(() => store.saveEmployee({ name: 'x', agentPreset }), 400)
    assert.equal(error.code, 'ORG_BAD_AGENT_PRESET', `agentPreset ${JSON.stringify(agentPreset)}`)
  }
  expectOrgError(() => store.saveEmployee({ name: 'x', orgPermissions: 'none' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', orgPermissions: [] }), 400)
  expectOrgError(
    () => store.saveEmployee({ name: 'x', orgPermissions: { chatVisibility: 'everyone' } }),
    400,
  )
  expectOrgError(() => store.saveEmployee({ name: '   ' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 42 }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', role: 42 }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', role: 'r'.repeat(LIMITS.role + 1) }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x'.repeat(LIMITS.name + 1) }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', duties: 'd'.repeat(LIMITS.text + 1) }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', scope: 's'.repeat(LIMITS.text + 1) }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', provider: '' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', model: '' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', reasoningEffort: '' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', baseUrl: 'not a url' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', baseUrl: 'ftp://example.com' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', reportsTo: 'emp-nope' }), 400)
  expectOrgError(() => store.saveEmployee({ name: 'x', reportsTo: 7 }), 400)
  expectOrgError(() => store.saveEmployee(null), 400)

  // MCP configs go through normalizeMcpServers and surface ORG_BAD_MCP.
  for (const mcpServers of [
    'not-an-array',
    {},
    [{ serverName: 'bad name', transport: 'stdio', command: 'x' }],
    [{ serverName: 'srv', transport: 'sse', url: 'https://mcp.example.test/mcp' }],
    Array.from({ length: 9 }, (_, index) => ({
      serverName: `srv-${index}`,
      transport: 'stdio',
      command: 'x',
    })),
  ]) {
    const error = expectOrgError(() => store.saveEmployee({ name: 'x', mcpServers }), 400)
    assert.equal(error.code, 'ORG_BAD_MCP')
  }

  assert.equal(JSON.stringify(store.snapshot()), before)
  assert.equal(fs.readFileSync(filePath, 'utf8'), fileBefore)

  const boundary = store.saveEmployee({
    name: '边界',
    agentPreset: `custom-${'a'.repeat(MAX_AGENT_PRESET_LENGTH - 'custom-'.length)}`,
    orgPermissions: { chatVisibility: 'groups' },
    reasoningEffort: 'low',
    baseUrl: 'http://localhost:8080/v1',
  })
  assert.equal(boundary.agentPreset.length, MAX_AGENT_PRESET_LENGTH)
  assert.match(boundary.agentPreset, /^custom-a+$/)
  assert.deepEqual(boundary.orgPermissions, { chatVisibility: 'groups' })
  assert.equal(boundary.reasoningEffort, 'low')
  assert.equal(boundary.baseUrl, 'http://localhost:8080/v1')

  const legacy = store.saveEmployee({ name: '旧会话预设', agentPreset: '  organization-employee  ' })
  assert.equal(legacy.agentPreset, LEGACY_EMPLOYEE_AGENT_PRESET)

  // Legacy delegation/subagent fields are dropped instead of being validated.
  const stripped = store.saveEmployee({
    name: '旧组织权限',
    agentPreset: 'standard',
    subagentDepth: 3,
    subagentCount: 6,
    orgPermissions: {
      delegation: 'custom',
      delegateTo: ['emp-backend'],
      chatVisibility: 'own',
    },
  })
  assert.deepEqual(stripped.orgPermissions, { chatVisibility: 'own' })
  assert.equal('subagentDepth' in stripped, false)
  assert.equal('subagentCount' in stripped, false)

  const invalidLegacyDelegation = store.saveEmployee({
    name: '无效旧派活',
    orgPermissions: { delegation: 'not-a-mode', delegateTo: 'not-an-array', chatVisibility: 'all' },
  })
  assert.deepEqual(invalidLegacyDelegation.orgPermissions, { chatVisibility: 'all' })

  // Update also validates and preserves state on failure.
  const snapshotAfterCreate = JSON.stringify(store.snapshot())
  expectOrgError(() => store.saveEmployee({ id: boundary.id, agentPreset: 'Bad Preset' }), 400)
  expectOrgError(() => store.saveEmployee({ id: boundary.id, name: '' }), 400)
  assert.equal(JSON.stringify(store.snapshot()), snapshotAfterCreate)
})

test('migrates legacy records to agentPreset, chatVisibility-only permissions and MCP defaults on load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-store-legacy-'))
  const filePath = path.join(dir, 'organization', 'data.json')
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const legacyMcp = {
    serverName: 'legacy',
    transport: 'stdio',
    command: 'run',
    args: [],
    env: {},
  }
  const legacyState = {
    version: 1,
    team: {
      name: 'Legacy Team',
      description: '',
      routerEmployeeId: 'emp-project-manager',
      createdAt: 1,
      updatedAt: 1,
    },
    employees: [
      {
        id: 'emp-project-manager',
        name: '项目经理',
        sessionId: 'legacy-session',
        // mcpServers intentionally absent: it must migrate to [].
        orgPermissions: { delegation: 'subtree', delegateTo: [], chatVisibility: 'groups' },
        subagentDepth: 2,
        subagentCount: 6,
      },
      {
        id: 'emp-frontend',
        name: '前端开发',
        sessionId: null,
        mcpServers: 'not-an-array',
        orgPermissions: {
          delegation: 'custom',
          delegateTo: ['emp-backend'],
          chatVisibility: 'own',
        },
        subagentDepth: 3,
        subagentCount: 6,
      },
      {
        id: 'emp-custom',
        name: '自定义预设',
        sessionId: 'legacy-session-2',
        agentPreset: '  custom-preset  ',
        mcpServers: [{ serverName: '  legacy  ', transport: 'stdio', command: '  run  ' }],
        orgPermissions: {},
        subagentDepth: 1,
        subagentCount: 2,
      },
      {
        id: 'emp-blank-session',
        name: '空白会话',
        sessionId: '   ',
        mcpServers: [{ serverName: 'bad name', transport: 'stdio', command: 'x' }],
        orgPermissions: { delegation: 'reports', chatVisibility: 'everyone' },
        subagentDepth: 2,
        subagentCount: 4,
      },
      {
        id: 'emp-null-mcp',
        name: '空 MCP',
        sessionId: null,
        mcpServers: null,
      },
    ],
    chats: [
      {
        id: 'dm-emp-project-manager',
        kind: 'dm',
        name: '项目经理',
        employeeId: 'emp-project-manager',
        memberIds: ['emp-project-manager'],
        messages: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  }
  fs.writeFileSync(filePath, JSON.stringify(legacyState), 'utf8')

  let clock = 5_000
  const store = createOrganizationStore({ filePath, now: () => clock++, idFactory: makeIds() })
  const byId = new Map(store.snapshot().employees.map((employee) => [employee.id, employee]))

  // A legacy employee with a live session is pinned to the bundled employee preset.
  const projectManager = byId.get('emp-project-manager')
  assert.equal(projectManager.agentPreset, LEGACY_EMPLOYEE_AGENT_PRESET)
  assert.equal(projectManager.permissionPreset, '')
  assert.deepEqual(projectManager.orgPermissions, { chatVisibility: 'groups' })
  assert.deepEqual(projectManager.mcpServers, [])
  assert.equal('delegation' in projectManager.orgPermissions, false)
  assert.equal('delegateTo' in projectManager.orgPermissions, false)
  assert.equal('subagentDepth' in projectManager, false)
  assert.equal('subagentCount' in projectManager, false)

  // No session means the native default preset; old delegation is dropped.
  const frontend = byId.get('emp-frontend')
  assert.equal(frontend.agentPreset, DEFAULT_AGENT_PRESET)
  assert.equal(frontend.permissionPreset, '')
  assert.deepEqual(frontend.orgPermissions, { chatVisibility: 'own' })
  assert.deepEqual(frontend.mcpServers, [])
  assert.equal('delegation' in frontend.orgPermissions, false)
  assert.equal('delegateTo' in frontend.orgPermissions, false)
  assert.equal('subagentDepth' in frontend, false)
  assert.equal('subagentCount' in frontend, false)

  // A recorded preset is trimmed and kept even when a session exists.
  const custom = byId.get('emp-custom')
  assert.equal(custom.agentPreset, 'custom-preset')
  assert.deepEqual(custom.orgPermissions, { chatVisibility: 'all' })
  assert.deepEqual(custom.mcpServers, [legacyMcp])

  // Whitespace-only session ids count as no session; invalid visibility falls back to all.
  const blankSession = byId.get('emp-blank-session')
  assert.equal(blankSession.agentPreset, DEFAULT_AGENT_PRESET)
  assert.deepEqual(blankSession.orgPermissions, { chatVisibility: 'all' })
  assert.deepEqual(blankSession.mcpServers, [])

  // A null MCP list and missing preset both fall back to their defaults.
  const nullMcp = byId.get('emp-null-mcp')
  assert.equal(nullMcp.agentPreset, DEFAULT_AGENT_PRESET)
  assert.deepEqual(nullMcp.mcpServers, [])

  // The migrated shape is written back on the next state change.
  store.saveEmployee({ name: '新员工' })
  const onDisk = new Map(
    JSON.parse(fs.readFileSync(filePath, 'utf8')).employees.map((employee) => [employee.id, employee]),
  )
  assert.equal(onDisk.get('emp-project-manager').agentPreset, LEGACY_EMPLOYEE_AGENT_PRESET)
  assert.deepEqual(onDisk.get('emp-project-manager').orgPermissions, { chatVisibility: 'groups' })
  assert.deepEqual(onDisk.get('emp-project-manager').mcpServers, [])
  assert.equal('subagentDepth' in onDisk.get('emp-project-manager'), false)
  assert.equal('subagentCount' in onDisk.get('emp-project-manager'), false)
  assert.equal('delegation' in onDisk.get('emp-frontend').orgPermissions, false)
  assert.deepEqual(onDisk.get('emp-frontend').mcpServers, [])
  assert.deepEqual(onDisk.get('emp-custom').mcpServers, [legacyMcp])
})

test('rejects self-reporting and reporting cycles', () => {
  const { store } = setup()
  const a = store.saveEmployee({ name: 'A' })
  const b = store.saveEmployee({ name: 'B', reportsTo: a.id })
  const c = store.saveEmployee({ name: 'C', reportsTo: b.id })
  const before = store.snapshot()

  expectOrgError(() => store.saveEmployee({ id: a.id, reportsTo: a.id }), 400)
  expectOrgError(() => store.saveEmployee({ id: a.id, reportsTo: c.id }), 400)
  expectOrgError(() => store.saveEmployee({ id: b.id, reportsTo: c.id }), 400)
  assert.deepEqual(store.snapshot(), before)

  const movedToRoot = store.saveEmployee({ id: c.id, reportsTo: '' })
  assert.equal(movedToRoot.reportsTo, null)
  const movedUnderManager = store.saveEmployee({ id: a.id, reportsTo: 'emp-project-manager' })
  assert.equal(movedUnderManager.reportsTo, 'emp-project-manager')
  assert.equal(store.getEmployee(b.id).reportsTo, a.id)
})

test('deleting an employee reattaches children, repairs the router, and cleans chats', () => {
  const { store } = setup()
  const temp = store.saveEmployee({ name: '临时经理', reportsTo: 'emp-frontend' })
  const child = store.saveEmployee({ name: '下属', reportsTo: temp.id })
  const group = store.saveGroup({ name: '专项组', memberIds: [temp.id, child.id, 'emp-frontend'] })

  const snapshotAfterDelete = store.deleteEmployee(temp.id)
  assert.equal(store.getEmployee(temp.id), null)
  assert.equal(store.getEmployee(child.id).reportsTo, 'emp-frontend')
  assert.equal(store.getChat(`dm-${temp.id}`), null)
  const groupNow = store.getChat(group.id)
  assert.deepEqual(groupNow.memberIds, [child.id, 'emp-frontend'])
  assert.ok(!store.getChat('group-main').memberIds.includes(temp.id))
  assert.ok(!snapshotAfterDelete.employees.some((employee) => employee.id === temp.id))
  assert.ok(!snapshotAfterDelete.chats.some((chat) => chat.id === `dm-${temp.id}`))
  expectOrgError(() => store.deleteEmployee('emp-missing'), 404)
  expectOrgError(() => store.deleteEmployee(''), 404)

  store.deleteEmployee('emp-project-manager')
  assert.equal(store.getRawState().team.routerEmployeeId, 'emp-product-manager')
  assert.equal(store.getEmployee('emp-product-manager').reportsTo, null)
  assert.equal(store.getEmployee('emp-operations').reportsTo, null)
  assert.equal(store.getChat('dm-emp-project-manager'), null)
})

test('deleting the last employee leaves the router null and the team API enforces it', () => {
  const { store } = setup()
  for (const employee of store.snapshot().employees) store.deleteEmployee(employee.id)

  const state = store.snapshot()
  assert.equal(state.employees.length, 0)
  assert.equal(state.team.routerEmployeeId, null)
  assert.equal(state.chats.filter((chat) => chat.kind === 'dm').length, 0)
  assert.ok(state.chats.every((chat) => chat.kind === 'group'))

  expectOrgError(() => store.saveTeam({ name: '空团队', description: '', routerEmployeeId: 'emp-project-manager' }), 400)
  const emptied = store.saveTeam({ name: '空团队', description: '无人', routerEmployeeId: null })
  assert.equal(emptied.team.routerEmployeeId, null)
  assert.equal(emptied.team.name, '空团队')

  const created = store.saveEmployee({ name: '新人' })
  assert.equal(store.getRawState().team.routerEmployeeId, created.id)
  expectOrgError(() => store.saveTeam({ name: 'x', routerEmployeeId: null }), 400)
})

test('creates, updates and deletes groups with validation and preserved history', () => {
  const { store } = setup()

  expectOrgError(() => store.saveGroup({ name: '' }), 400)
  expectOrgError(() => store.saveGroup({ name: '   ' }), 400)
  expectOrgError(() => store.saveGroup({ name: 'x'.repeat(LIMITS.groupName + 1) }), 400)
  expectOrgError(
    () => store.saveGroup({ name: '好', description: 'd'.repeat(LIMITS.groupDescription + 1) }),
    400,
  )
  expectOrgError(() => store.saveGroup({ name: '好', memberIds: ['emp-nope'] }), 400)
  expectOrgError(() => store.saveGroup({ name: '好', memberIds: 'emp-frontend' }), 400)
  expectOrgError(() => store.saveGroup({ name: '好', memberIds: [42] }), 400)
  expectOrgError(() => store.saveGroup(null), 400)

  const beforeCreate = JSON.stringify(store.snapshot())
  // Failed creation attempts above must not have added any chats.
  assert.equal(JSON.parse(beforeCreate).chats.length, 7)

  const group = store.saveGroup({
    name: ' 发布群 ',
    description: '  一起发布  ',
    memberIds: ['emp-frontend', 'emp-backend', 'emp-frontend'],
  })
  assert.match(group.id, /^group-[0-9a-f]{8}$/)
  assert.equal(group.kind, 'group')
  assert.equal(group.name, '发布群')
  assert.equal(group.description, '一起发布')
  assert.deepEqual(group.memberIds, ['emp-frontend', 'emp-backend'])
  assert.deepEqual(group.messages, [])
  assert.equal(typeof group.createdAt, 'number')
  assert.equal(typeof group.updatedAt, 'number')
  assert.ok(group.updatedAt >= group.createdAt)

  const indexBefore = store.snapshot().chats.findIndex((chat) => chat.id === group.id)
  assert.equal(indexBefore, 7)

  store.appendMessage(group.id, { role: 'user', text: '开始发布' })
  const createdAt = store.getChat(group.id).createdAt
  const updated = store.saveGroup({
    id: group.id,
    name: '发布群 2',
    description: '更新',
    memberIds: ['emp-frontend', 'emp-operations'],
  })
  assert.equal(updated.id, group.id)
  assert.equal(updated.kind, 'group')
  assert.equal(updated.name, '发布群 2')
  assert.equal(updated.description, '更新')
  assert.deepEqual(updated.memberIds, ['emp-frontend', 'emp-operations'])
  assert.equal(updated.createdAt, createdAt)
  assert.equal(updated.messages.length, 1)
  assert.equal(updated.messages[0].text, '开始发布')
  assert.equal(store.snapshot().chats.findIndex((chat) => chat.id === group.id), indexBefore)

  // Partial update preserves omitted name/description/memberIds.
  const renamed = store.saveGroup({ id: group.id, name: '发布群 3' })
  assert.equal(renamed.name, '发布群 3')
  assert.equal(renamed.description, '更新')
  assert.deepEqual(renamed.memberIds, ['emp-frontend', 'emp-operations'])

  // A public group returned by saveGroup is detached from the store.
  renamed.name = '被外部修改'
  renamed.memberIds.push('emp-backend')
  assert.equal(store.getChat(group.id).name, '发布群 3')
  assert.deepEqual(store.getChat(group.id).memberIds, ['emp-frontend', 'emp-operations'])

  // DMs cannot be edited or deleted through the group APIs.
  expectOrgError(() => store.saveGroup({ id: 'dm-emp-frontend', name: '改名' }), 400)
  expectOrgError(() => store.deleteGroup('dm-emp-frontend'), 400)
  expectOrgError(() => store.deleteGroup('group-missing'), 404)
  expectOrgError(() => store.saveGroup({ id: 'group-missing', name: 'x' }), 404)

  store.deleteGroup(group.id)
  assert.equal(store.getChat(group.id), null)
  assert.ok(store.getChat('group-main'))
})

test('saveTeam validates names, lengths and router existence', () => {
  const { store } = setup()
  const before = store.snapshot().team

  expectOrgError(() => store.saveTeam({ name: '' }), 400)
  expectOrgError(() => store.saveTeam({ name: '   ' }), 400)
  expectOrgError(() => store.saveTeam({ name: 'x'.repeat(LIMITS.name + 1) }), 400)
  expectOrgError(
    () => store.saveTeam({ name: 'ok', description: 'd'.repeat(LIMITS.teamDescription + 1) }),
    400,
  )
  expectOrgError(() => store.saveTeam({ name: 'ok', routerEmployeeId: 'emp-nope' }), 400)
  expectOrgError(() => store.saveTeam({ name: 'ok', routerEmployeeId: null }), 400)
  expectOrgError(() => store.saveTeam({ name: 'ok', routerEmployeeId: '' }), 400)
  expectOrgError(() => store.saveTeam(null), 400)
  assert.deepEqual(store.snapshot().team, before)

  const saved = store.saveTeam({
    name: '  新团队  ',
    description: '  团队描述  ',
    routerEmployeeId: 'emp-product-manager',
  })
  assert.equal(saved.team.name, '新团队')
  assert.equal(saved.team.description, '团队描述')
  assert.equal(saved.team.routerEmployeeId, 'emp-product-manager')
  assert.equal(saved.team.createdAt, before.createdAt)
  assert.ok(saved.team.updatedAt > before.updatedAt)

  const partiallyUpdated = store.saveTeam({ name: '只改名称' })
  assert.equal(partiallyUpdated.team.name, '只改名称')
  assert.equal(partiallyUpdated.team.description, '团队描述')
  assert.equal(partiallyUpdated.team.routerEmployeeId, 'emp-product-manager')
})

test('appendMessage validates, stamps id/at, keeps metadata, and ignores extra fields', () => {
  const { store } = setup()
  const chatId = 'group-main'
  const chatBefore = store.getChat(chatId)
  const updatedBefore = chatBefore.updatedAt

  expectOrgError(() => store.appendMessage('no-such-chat', { role: 'user', text: 'x' }), 404)
  expectOrgError(() => store.appendMessage(chatId, { role: 'bot', text: 'x' }), 400)
  expectOrgError(() => store.appendMessage(chatId, { role: 'user', text: 42 }), 400)
  expectOrgError(() => store.appendMessage(chatId, { role: 'user', text: '   ' }), 400)
  expectOrgError(
    () => store.appendMessage(chatId, { role: 'user', text: 'x'.repeat(LIMITS.message + 1) }),
    400,
  )
  expectOrgError(() => store.appendMessage(chatId, { role: 'user', text: 'x', senderId: 1 }), 400)
  expectOrgError(() => store.appendMessage(chatId, null), 400)

  assert.equal(store.getChat(chatId).messages.length, 0)
  assert.equal(store.getChat(chatId).updatedAt, updatedBefore)

  const created = store.appendMessage(chatId, {
    role: 'employee',
    text: '  你好 @运营  ',
    senderId: 'emp-operations',
    senderName: '运营',
    kind: 'reply',
    jobId: 'job-1',
    extra: 'ignored',
    at: 1,
  })
  assert.match(created.id, /^msg-/)
  assert.equal(created.role, 'employee')
  assert.equal(created.text, '你好 @运营')
  assert.equal(typeof created.at, 'number')
  assert.notEqual(created.at, 1)
  assert.equal(created.senderId, 'emp-operations')
  assert.equal(created.senderName, '运营')
  assert.equal(created.kind, 'reply')
  assert.equal(created.jobId, 'job-1')
  assert.equal('extra' in created, false)

  const chat = store.getChat(chatId)
  assert.equal(chat.messages.length, 1)
  assert.equal(chat.messages[0].id, created.id)
  assert.ok(chat.updatedAt > updatedBefore)

  const systemMessage = store.appendMessage(chatId, { role: 'system', text: '系统通知', kind: 'notice' })
  assert.equal(systemMessage.role, 'system')
  assert.equal(systemMessage.kind, 'notice')
  assert.equal(store.getChat(chatId).messages.at(-1).id, systemMessage.id)

  const userMessage = store.appendMessage(chatId, { role: 'user', text: '收到' })
  assert.equal(userMessage.role, 'user')
  assert.equal(store.getChat(chatId).messages.at(-1).id, userMessage.id)

  // The returned message is a detached copy.
  created.text = '被外部修改'
  assert.equal(store.getChat(chatId).messages[0].text, '你好 @运营')
})

test('trims each chat to the last LIMITS.chatHistory messages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-store-trim-'))
  const filePath = path.join(dir, 'organization', 'data.json')
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const state = createDefaultState(1_000)
  const group = state.chats.find((chat) => chat.id === 'group-main')
  for (let i = 0; i < LIMITS.chatHistory - 1; i += 1) {
    group.messages.push({ id: `old-${i}`, role: 'user', text: `m${i}`, at: 1_000 + i })
  }
  fs.writeFileSync(filePath, JSON.stringify(state), 'utf8')

  let clock = 2_000
  const store = createOrganizationStore({
    filePath,
    now: () => clock++,
    idFactory: makeIds(),
  })

  const filling = store.appendMessage('group-main', { role: 'user', text: 'fill' })
  let messages = store.getChat('group-main').messages
  assert.equal(messages.length, LIMITS.chatHistory)
  assert.equal(messages[0].id, 'old-0')
  assert.equal(messages.at(-1).id, filling.id)

  const overflow = store.appendMessage('group-main', { role: 'user', text: 'overflow' })
  messages = store.getChat('group-main').messages
  assert.equal(messages.length, LIMITS.chatHistory)
  assert.equal(messages[0].id, 'old-1')
  assert.equal(messages.at(-2).id, filling.id)
  assert.equal(messages.at(-1).id, overflow.id)

  // Other chats are untouched.
  assert.equal(store.getChat('dm-emp-frontend').messages.length, 0)
})

test('setSessionId persists, sanitizes, and supports clearing', () => {
  const { store, filePath } = setup()
  expectOrgError(() => store.setSessionId('emp-missing', 's'), 404)
  expectOrgError(() => store.setSessionId('emp-frontend', 123), 400)

  const publicEmployee = store.setSessionId('emp-frontend', '  session-1  ')
  assert.equal(publicEmployee.sessionId, 'session-1')
  assert.equal('apiKey' in publicEmployee, false)
  assert.equal(publicEmployee.hasApiKey, false)
  assert.equal(store.getEmployee('emp-frontend').sessionId, 'session-1')
  const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  assert.equal(onDisk.employees.find((employee) => employee.id === 'emp-frontend').sessionId, 'session-1')

  const cleared = store.setSessionId('emp-frontend', null)
  assert.equal(cleared.sessionId, null)
  assert.equal(store.getEmployee('emp-frontend').sessionId, null)
})

test('findEmployeeByName and findEmployeesMentioned match trimmed names, longest first, deduped', () => {
  const { store } = setup()

  const projectManager = store.findEmployeeByName('  项目经理  ')
  assert.equal(projectManager.id, 'emp-project-manager')
  assert.equal(typeof projectManager.apiKey, 'string')
  assert.equal(store.findEmployeeByName('不存在'), null)
  assert.equal(store.findEmployeeByName(''), null)
  assert.equal(store.findEmployeeByName(null), null)

  const long = store.saveEmployee({ name: '前端开发工程师' })

  const uiAndManager = store.findEmployeesMentioned('请 @UI 设计师 和 @项目经理 看一下，@项目经理 @不存在')
  assert.deepEqual(uiAndManager.map((employee) => employee.id), ['emp-ui-designer', 'emp-project-manager'])

  const nested = store.findEmployeesMentioned('@前端开发工程师 接手，@前端开发 协助，@前端开发工程师 复核')
  assert.equal(nested.length, 2)
  assert.equal(nested[0].id, long.id)
  assert.equal(nested[0].name, '前端开发工程师')
  assert.equal(nested[1].id, 'emp-frontend')

  assert.deepEqual(store.findEmployeesMentioned('没有提及任何人'), [])
  assert.deepEqual(store.findEmployeesMentioned('前端开发'), [])
  assert.deepEqual(store.findEmployeesMentioned(''), [])
  assert.deepEqual(store.findEmployeesMentioned(null), [])

  // Chinese text without spaces works.
  assert.deepEqual(
    store.findEmployeesMentioned('请@运营处理一下').map((employee) => employee.id),
    ['emp-operations'],
  )
})

test('reloads saved state on startup and recovers from corrupt or malformed files', () => {
  const { store, filePath } = setup()
  const created = store.saveEmployee({ name: '持久化', apiKey: 'sk-persist', reportsTo: 'emp-project-manager' })
  const group = store.saveGroup({ name: '持久组', memberIds: [created.id] })
  store.appendMessage(group.id, { role: 'user', text: '保存' })
  store.saveTeam({ name: '持久团队', routerEmployeeId: created.id })
  const expected = store.snapshot()

  const reloaded = createOrganizationStore({ filePath, now: () => 1, idFactory: makeIds(50) })
  assert.deepEqual(reloaded.snapshot(), expected)
  assert.equal(reloaded.getEmployee(created.id).apiKey, 'sk-persist')
  // Existing valid file is not overwritten on startup.
  assert.equal(JSON.parse(fs.readFileSync(filePath, 'utf8')).employees.find((e) => e.id === created.id).apiKey, 'sk-persist')

  // Corrupt JSON is backed up and replaced with a fresh seed.
  const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-store-corrupt-'))
  const corruptFile = path.join(corruptDir, 'organization', 'data.json')
  fs.mkdirSync(path.dirname(corruptFile), { recursive: true })
  const badText = '{ not json'
  fs.writeFileSync(corruptFile, badText, 'utf8')
  let t = 9_000
  const recovered = createOrganizationStore({ filePath: corruptFile, now: () => t++, idFactory: makeIds() })
  assert.equal(recovered.snapshot().employees.length, 6)
  assert.equal(recovered.snapshot().team.routerEmployeeId, 'emp-project-manager')
  const backup = `${corruptFile}.corrupt-9000.json`
  assert.ok(fs.existsSync(backup))
  assert.equal(fs.readFileSync(backup, 'utf8'), badText)
  assert.equal(JSON.parse(fs.readFileSync(corruptFile, 'utf8')).employees.length, 6)

  // Valid JSON without the required arrays is treated the same way.
  const badShapeFile = path.join(corruptDir, 'organization', 'shape.json')
  fs.writeFileSync(badShapeFile, JSON.stringify({ version: 1, team: {}, employees: {} }), 'utf8')
  let t2 = 10_000
  const recovered2 = createOrganizationStore({ filePath: badShapeFile, now: () => t2++, idFactory: makeIds() })
  assert.equal(recovered2.snapshot().employees.length, 6)
  assert.ok(fs.existsSync(`${badShapeFile}.corrupt-10000.json`))
  assert.equal(JSON.parse(fs.readFileSync(badShapeFile, 'utf8')).employees.length, 6)
})

test('snapshot is a deep clone while getRawState/getEmployee/getChat expose live data', () => {
  const { store } = setup()
  const raw = store.getRawState()
  assert.equal(store.getRawState(), raw)

  const liveEmployee = store.getEmployee('emp-project-manager')
  assert.equal(liveEmployee.apiKey, '')
  liveEmployee.apiKey = 'sk-live'
  assert.equal(store.getEmployee('emp-project-manager').apiKey, 'sk-live')

  const liveChat = store.getChat('group-main')
  liveChat.memberIds.push('emp-x')
  assert.ok(store.getChat('group-main').memberIds.includes('emp-x'))

  const snap = store.snapshot()
  const snapEmployee = snap.employees.find((employee) => employee.id === 'emp-project-manager')
  assert.equal(snapEmployee.hasApiKey, true)
  assert.equal('apiKey' in snapEmployee, false)

  snapEmployee.name = '被改'
  snap.chats.find((chat) => chat.id === 'group-main').messages.push({ id: 'x', role: 'user', text: 'x', at: 1 })
  snap.team.name = '被改'
  snap.employees.push({ id: 'x' })

  const after = store.snapshot()
  assert.equal(after.employees.find((employee) => employee.id === 'emp-project-manager').name, '项目经理')
  assert.equal(after.team.name, 'AI 产品团队')
  assert.equal(after.chats.find((chat) => chat.id === 'group-main').messages.length, 0)
  assert.equal(after.employees.length, 6)
  assert.equal(store.getEmployee('emp-x'), null)
  assert.equal(store.getChat('chat-missing'), null)
})

test('snapshot returns chat messages in chronological order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-store-order-'))
  const filePath = path.join(dir, 'organization', 'data.json')
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const state = createDefaultState(1_000)
  const group = state.chats.find((chat) => chat.id === 'group-main')
  group.messages = [
    { id: 'late', role: 'user', text: 'late', at: 300 },
    { id: 'early', role: 'user', text: 'early', at: 100 },
    { id: 'mid', role: 'user', text: 'mid', at: 200 },
    { id: 'mid-2', role: 'user', text: 'mid-2', at: 200 },
  ]
  fs.writeFileSync(filePath, JSON.stringify(state), 'utf8')

  const store = createOrganizationStore({ filePath, now: () => 5_000, idFactory: makeIds() })
  const messages = store.snapshot().chats.find((chat) => chat.id === 'group-main').messages
  assert.deepEqual(messages.map((message) => message.id), ['early', 'mid', 'mid-2', 'late'])
  // The raw state is not reordered by snapshot().
  assert.deepEqual(
    store.getChat('group-main').messages.map((message) => message.id),
    ['late', 'early', 'mid', 'mid-2'],
  )
})

test('appendMessage stores validated image attachments and rejects malformed ones', () => {
  const { store } = setup()
  const chatId = 'group-main'
  const ref = {
    attachmentId: 'att-1',
    mediaType: 'image/png',
    bytes: 3,
    width: 1,
    height: 1,
    name: 'shot.png',
  }
  const created = store.appendMessage(chatId, { role: 'user', text: '[图片]', attachments: [ref] })
  assert.deepEqual(created.attachments, [ref])
  const stored = store.snapshot().chats.find((chat) => chat.id === chatId).messages.at(-1)
  assert.deepEqual(stored.attachments, [ref])
  expectOrgError(() => store.appendMessage(chatId, {
    role: 'user',
    text: 'x',
    attachments: 'not-an-array',
  }), 400)
  expectOrgError(() => store.appendMessage(chatId, {
    role: 'user',
    text: 'x',
    attachments: [{ ...ref, mediaType: 'image/svg+xml' }],
  }), 400)
  expectOrgError(() => store.appendMessage(chatId, {
    role: 'user',
    text: 'x',
    attachments: [{ ...ref, bytes: 0 }],
  }), 400)
})
