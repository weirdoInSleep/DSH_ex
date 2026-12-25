import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createOrganizationHost } from '../index.js'
import { OrgError } from '../src/contracts.js'
import { createProjectManager } from '../src/projects.js'

const silent = { info() {}, warn() {}, error() {} }

function requestJson(body) {
  return new Request('http://localhost/api/organization', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makeContext(sessionPresets, extraCtx = {}) {
  const workspaces = [
    { id: 'workspace-alpha', path: 'F:/projects/alpha', title: 'Alpha', sessionIds: ['session-alpha'] },
    { id: 'workspace-beta', path: 'F:/projects/beta', title: 'Beta', sessionIds: ['session-beta'] },
  ]
  return {
    workspaces,
    ctx: {
      agents: {
        get(sessionId) {
          if (!sessionPresets.has(sessionId)) return undefined
          return {
            session: { id: sessionId, header: { cwd: sessionPresets.get(sessionId).cwd } },
          }
        },
      },
      llm: {
        registerAdapter() {
          return Object.assign(() => {}, { replace() {} })
        },
      },
      sessionTitle: { rename() {} },
      permissionPresets: {
        current(session) {
          return sessionPresets.get(session.id).preset
        },
        set() {},
        catalog() {
          return {
            options: [
              { value: 'workspace-write', name: '工作区写入' },
              { value: 'danger-full-access', name: '完全权限' },
              { value: 'auto', name: '自动' },
            ],
            defaultOptions: [
              { value: 'workspace-write', name: '工作区写入' },
              { value: 'danger-full-access', name: '完全权限' },
            ],
            defaultPreset: 'workspace-write',
          }
        },
      },
      workspaceRegistry: {
        list: () => workspaces,
        resolveByPath: async (value) => workspaces.find((workspace) => workspace.path === value),
        create: async () => undefined,
      },
      ...extraCtx,
    },
  }
}

function makeHostFixture(t, { extraCtx = {}, mcpRuntime = null } = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-host-'))
  const manager = createProjectManager({ rootDir, logger: silent })
  const { ctx } = makeContext(
    new Map([['session-alpha', { cwd: 'F:/projects/alpha', preset: 'auto' }]]),
    extraCtx,
  )
  const host = createOrganizationHost({ ctx, manager, logger: silent, mcpRuntime })
  t.after(async () => {
    await host.dispose()
    fs.rmSync(rootDir, { recursive: true, force: true })
  })
  return { host, ctx, manager }
}

/** Minimal in-memory DSH agent service for host-level preset/session tests. */
function makeFakeAgents({ respond } = {}) {
  const live = new Map()
  const created = []
  const createdMeta = []
  const disposed = []
  const resumed = []
  let turn = 0

  function createAgent(sessionId) {
    let pending = Promise.resolve()
    let currentModel = null
    const agent = {
      session: {
        id: sessionId,
        header: {},
        events: [],
        snapshotEvents() {
          return this.events
        },
      },
      status: 'idle',
      model: {
        current: () => currentModel,
        select(selection) {
          currentModel = { ...selection }
        },
      },
      followup(message) {
        agent.status = 'running'
        const turnId = ++turn
        const run = (async () => {
          agent.session.events.push({ type: 'turn/start', data: { turn: turnId } })
          agent.session.events.push({ type: 'user/message', data: message })
          const reply = respond ? await respond({ sessionId, message }) : '已完成'
          agent.session.events.push({
            type: 'assistant/message',
            data: {
              turn: turnId,
              step: 1,
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: String(reply ?? '') }],
                source: { provider: 'fake', model: 'fake' },
              },
            },
          })
          agent.session.events.push({ type: 'turn/end', data: { turn: turnId } })
        })().finally(() => {
          agent.status = 'idle'
        })
        pending = run
        run.catch(() => {})
      },
      whenIdle() {
        return pending
      },
    }
    return agent
  }

  async function insertAgent(sessionId, options) {
    const agent = createAgent(sessionId)
    const setupCtx = {
      tools: { register: () => () => {} },
      systemPrompt: { section() {} },
    }
    await options.setup?.(setupCtx, agent)
    const handle = {
      agent,
      async dispose() {
        live.delete(sessionId)
        disposed.push(sessionId)
      },
    }
    live.set(sessionId, handle)
    return handle
  }

  const agents = {
    get: (sessionId) => live.get(sessionId)?.agent,
    async create(options) {
      created.push(options.sessionId)
      createdMeta.push({ ...(options.meta || {}) })
      return insertAgent(options.sessionId, options)
    },
    async resume(options) {
      resumed.push(options.resumeSessionId)
      return insertAgent(options.resumeSessionId, options)
    },
  }
  return { agents, live, created, createdMeta, disposed, resumed }
}

async function waitForJob(host, workspaceId, jobId, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const job = host.runtimes.get(workspaceId)?.orchestrator.listJobs()
      .find((item) => item.id === jobId)
    if (job && (job.status === 'done' || job.status === 'failed')) return job
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`job ${jobId} did not finish`)
}

function createFakeMcpRuntime({ validate, mount, warnings = [] } = {}) {
  const calls = { validate: [], mount: [], disposed: [] }
  const runtime = {
    calls,
    validateImpl: validate,
    mountImpl: mount,
    warnings: structuredClone(warnings),
    async validate(configs) {
      calls.validate.push(structuredClone(configs))
      if (runtime.validateImpl) await runtime.validateImpl(configs)
    },
    async mount(args) {
      const record = {
        ctx: args.ctx,
        agent: args.agent,
        servers: structuredClone(args.servers),
        disposeCount: 0,
      }
      calls.mount.push(record)
      if (runtime.mountImpl) return runtime.mountImpl(record)
      return {
        warnings: structuredClone(runtime.warnings),
        async dispose() {
          record.disposeCount += 1
          calls.disposed.push(record)
        },
      }
    },
  }
  return runtime
}

function mcpStdio(serverName = 'fs') {
  return {
    serverName,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/root'],
    env: { ROOT: '/tmp/root' },
    cwd: '/tmp/work',
    toolLoading: 'eager',
  }
}

function mcpHttp(serverName = 'api') {
  return {
    serverName,
    transport: 'streamable-http',
    url: 'https://mcp.example.test/mcp',
    headers: { Authorization: 'Bearer token' },
    startupTimeoutMs: 15_000,
  }
}

test('organization host resolves session workspaces and isolates projects', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-host-'))
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))
  const manager = createProjectManager({ rootDir, logger: silent })
  const { ctx, workspaces } = makeContext(new Map([
    ['session-alpha', { cwd: 'F:/projects/alpha', preset: 'auto' }],
    ['session-beta', { cwd: 'F:/projects/beta', preset: 'workspace-write' }],
  ]))
  const host = createOrganizationHost({ ctx, manager, logger: silent })
  t.after(() => host.dispose())

  const alphaBefore = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()
  assert.equal(alphaBefore.ok, true)
  assert.equal(alphaBefore.state, null)
  assert.equal(alphaBefore.project, null)
  assert.equal(alphaBefore.workspace.id, 'workspace-alpha')
  assert.equal(alphaBefore.context.currentPermissionPreset, 'auto')
  assert.ok(alphaBefore.permissionCatalog.defaultOptions.length > 0)
  assert.ok(alphaBefore.permissionCatalog.options.some((option) => option.value === 'auto'))
  assert.deepEqual(alphaBefore.agentPresets, [], 'no agent preset service means an empty catalog')

  const alphaCreated = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Alpha Team',
  }))).json()
  assert.equal(alphaCreated.ok, true)
  assert.equal(alphaCreated.project.workspaceId, 'workspace-alpha')
  assert.equal(alphaCreated.project.defaultPermissionPreset, 'auto')
  assert.equal(alphaCreated.state.team.name, 'Alpha Team')
  assert.equal(alphaCreated.state.employees.length, 6)
  assert.equal(alphaCreated.state.employees.find((employee) => employee.id === 'emp-frontend').permissionPreset, '')
  assert.deepEqual(alphaCreated.agentPresets, [])
  for (const employee of alphaCreated.state.employees) {
    assert.equal(employee.agentPreset, 'standard')
    assert.deepEqual(employee.orgPermissions, { chatVisibility: 'all' })
    assert.deepEqual(employee.mcpServers, [])
    assert.equal('subagentDepth' in employee, false)
    assert.equal('subagentCount' in employee, false)
  }

  const betaBefore = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-beta',
  ))).json()
  assert.equal(betaBefore.state, null, 'a new workspace must not see Alpha data')
  assert.equal(betaBefore.workspace.id, 'workspace-beta')

  const betaCreated = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-beta',
    teamName: 'Beta Team',
  }))).json()
  assert.equal(betaCreated.project.workspaceId, 'workspace-beta')
  assert.equal(betaCreated.project.defaultPermissionPreset, 'workspace-write')
  assert.equal(betaCreated.state.team.name, 'Beta Team')
  assert.equal(betaCreated.state.employees.find((employee) => employee.id === 'emp-frontend').sessionId, null)

  const alphaSaved = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: {
      id: 'emp-frontend',
      name: 'Alpha 前端',
      permissionPreset: 'workspace-write',
      agentPreset: 'organization-employee',
      orgPermissions: { chatVisibility: 'groups' },
    },
  }))).json()
  assert.equal(alphaSaved.ok, true)
  const alphaFrontend = alphaSaved.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(alphaFrontend.name, 'Alpha 前端')
  assert.equal(alphaFrontend.permissionPreset, 'workspace-write')
  assert.equal(alphaFrontend.agentPreset, 'organization-employee')
  assert.deepEqual(alphaFrontend.orgPermissions, { chatVisibility: 'groups' })
  assert.equal('delegation' in alphaFrontend.orgPermissions, false)
  assert.equal('delegateTo' in alphaFrontend.orgPermissions, false)
  assert.equal(alphaFrontend.sessionId, null, 'saving without a session does not reset anything')

  const betaState = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-beta',
  ))).json()
  assert.equal(betaState.state.employees.find((employee) => employee.id === 'emp-frontend').name, '前端开发')
  assert.equal(betaState.state.employees.find((employee) => employee.id === 'emp-frontend').permissionPreset, '')

  const teamSaved = await (await host.handlers.teamSave(requestJson({
    sessionId: 'session-alpha',
    name: 'Alpha Renamed',
    defaultPermissionPreset: 'workspace-write',
  }))).json()
  assert.equal(teamSaved.ok, true)
  assert.equal(teamSaved.project.defaultPermissionPreset, 'workspace-write')
  assert.equal(teamSaved.state.team.name, 'Alpha Renamed')

  await assert.rejects(
    host.handlers.teamSave(requestJson({
      sessionId: 'session-alpha',
      defaultPermissionPreset: 'custom',
    })),
    (error) => error.status === 400 && /DSH 权限预设无效/.test(error.message),
  )

  await assert.rejects(
    host.handlers.state(new Request(
      'http://localhost/api/organization.state?sessionId=session-unknown',
    )),
    (error) => error.status === 409 && /不属于任何 DSH 工作区/.test(error.message),
  )
  assert.equal(workspaces.find((workspace) => workspace.id === 'workspace-alpha').title, 'Alpha')
})

test('organization host reads the workspace directory from its default environment', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-host-env-'))
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))
  const manager = createProjectManager({ rootDir, logger: silent })
  const workspaces = [{
    id: 'workspace-env',
    title: 'Env Workspace',
    defaultEnvironmentId: 'env-one',
    sessionIds: ['session-env'],
    async attachSession() {},
  }]
  const ctx = {
    agents: { get() { return undefined } },
    llm: {
      registerAdapter() {
        return Object.assign(() => {}, { replace() {} })
      },
    },
    sessionTitle: { rename() {} },
    permissionPresets: {
      current() { return 'workspace-write' },
      set() {},
      catalog() {
        return {
          options: [{ value: 'workspace-write', name: '工作区写入' }],
          defaultOptions: [{ value: 'workspace-write', name: '工作区写入' }],
          defaultPreset: 'workspace-write',
        }
      },
    },
    workspaceRegistry: {
      list: () => workspaces,
      environments: {
        mainDirectory(id) {
          if (id !== 'env-one') throw new Error('unknown environment')
          return 'F:/projects/env'
        },
      },
      resolveByPath: async () => undefined,
      create: async () => undefined,
    },
  }
  const host = createOrganizationHost({ ctx, manager, logger: silent })
  t.after(() => host.dispose())

  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-env',
    teamName: 'Env Team',
  }))).json()
  assert.equal(created.ok, true)
  assert.equal(created.project.workspacePath, 'F:/projects/env')
  assert.equal(created.workspace.path, 'F:/projects/env')
})

test('organization host stores uploaded images, exposes refs in state, and serves bytes', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-host-image-'))
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))
  const manager = createProjectManager({ rootDir, logger: silent })
  const bytes = Buffer.from([1, 2, 3, 4])
  const stored = []
  const attachments = {
    async admitPromptContent(parts) {
      return parts.map((part, index) => {
        const ref = {
          attachmentId: `att-${stored.length + index + 1}`,
          mediaType: part.mediaType,
          bytes: bytes.length,
          width: 1,
          height: 1,
          ...(part.name ? { name: part.name } : {}),
        }
        stored.push({ ref, data: Buffer.from(part.data, 'base64') })
        return { type: 'image', attachment: ref }
      })
    },
    async readImage(ref) {
      const entry = stored.find((item) => item.ref.attachmentId === ref.attachmentId)
      if (!entry) throw new Error('attachment missing')
      return { ref: entry.ref, data: new Uint8Array(entry.data) }
    },
  }
  const { ctx } = makeContext(
    new Map([['session-alpha', { cwd: 'F:/projects/alpha', preset: 'auto' }]]),
    { attachments },
  )
  const host = createOrganizationHost({ ctx, manager, logger: silent })
  t.after(() => host.dispose())

  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Alpha Team',
  }))).json()
  assert.equal(created.ok, true)

  const dispatched = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-product-manager',
    text: '',
    images: [{ mediaType: 'image/png', data: bytes.toString('base64'), name: 'shot.png' }],
  }))).json()
  assert.equal(dispatched.ok, true)
  assert.ok(['queued', 'running'].includes(dispatched.job.status))

  const state = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()
  const message = state.state.chats
    .find((chat) => chat.id === 'dm-emp-product-manager')
    .messages[0]
  assert.equal(message.text, '[图片]')
  assert.equal(message.attachments.length, 1)
  assert.equal(message.attachments[0].name, 'shot.png')

  const response = await host.handlers.attachment(new Request(
    `http://localhost/api/organization.attachment?sessionId=session-alpha&attachmentId=${message.attachments[0].attachmentId}`,
  ))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
})

test('organization state falls back to an empty agent preset catalog when listing fails', async (t) => {
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agentPresets: {
        async list() {
          throw new Error('preset service offline')
        },
      },
    },
  })

  const state = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()
  assert.equal(state.ok, true)
  assert.deepEqual(state.agentPresets, [])

  // Without a catalog the host skips existence checks, but the store still
  // enforces the preset id format.
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Offline Preset Team',
  }))).json()
  assert.equal(created.ok, true)
  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', agentPreset: 'Bad Preset' },
    })),
    (error) => error.status === 400 && error.code === 'ORG_BAD_AGENT_PRESET',
  )
  const saved = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', agentPreset: 'organization-employee' },
  }))).json()
  assert.equal(saved.ok, true)
  assert.equal(
    saved.state.employees.find((employee) => employee.id === 'emp-frontend').agentPreset,
    'organization-employee',
  )
})

test('organization host validates agent presets and resets a switched employee session', async (t) => {
  const mounts = []
  const presetRows = [
    { id: 'standard', name: '标准', description: '默认工具集' },
    { id: 'organization-employee', name: '组织员工' },
    { id: 'broken-preset', name: '损坏预设', broken: 'plugin load failed' },
  ]
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agents: fake.agents,
      agentPresets: {
        async list() {
          return presetRows
        },
        presetForSession: () => null,
        async mount(_agentCtx, presetId) {
          mounts.push(presetId)
        },
      },
    },
  })

  const stateUrl = 'http://localhost/api/organization.state?sessionId=session-alpha'
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Preset Team',
  }))).json()
  assert.equal(created.ok, true)
  assert.deepEqual(created.agentPresets, presetRows)
  const initial = created.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(initial.agentPreset, 'standard')
  assert.deepEqual(initial.orgPermissions, { chatVisibility: 'all' })

  for (const [agentPreset, code] of [
    ['missing-preset', 'ORG_UNKNOWN_AGENT_PRESET'],
    ['broken-preset', 'ORG_BROKEN_AGENT_PRESET'],
    // With a catalog available the host checks existence before the store's
    // format rule, so even a malformed unknown id reports UNKNOWN.
    ['Bad Preset', 'ORG_UNKNOWN_AGENT_PRESET'],
    ['', 'ORG_BAD_AGENT_PRESET'],
    [42, 'ORG_BAD_AGENT_PRESET'],
    [null, 'ORG_BAD_AGENT_PRESET'],
  ]) {
    await assert.rejects(
      host.handlers.employeeSave(requestJson({
        sessionId: 'session-alpha',
        employee: { id: 'emp-frontend', agentPreset },
      })),
      (error) => error.status === 400 && error.code === code,
      `agentPreset ${JSON.stringify(agentPreset)}`,
    )
  }
  const afterRejected = (await (await host.handlers.state(new Request(stateUrl))).json())
    .state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(afterRejected.agentPreset, 'standard')
  assert.equal(afterRejected.sessionId, null)

  // Without a session the switch is a plain update: nothing is created or disposed.
  const beforeSession = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', agentPreset: 'organization-employee' },
  }))).json()
  const updated = beforeSession.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(updated.agentPreset, 'organization-employee')
  assert.equal(updated.sessionId, null)
  assert.deepEqual(fake.created, [])
  assert.deepEqual(mounts, [])

  // Opening the employee creates its session under the configured preset.
  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  assert.equal(opened.ok, true)
  assert.deepEqual(fake.created, [opened.sessionId])
  assert.equal(fake.createdMeta[0].agentPreset, 'organization-employee')
  assert.deepEqual(mounts, ['organization-employee'])

  // Saving the same preset keeps the live session and handle.
  const samePreset = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', agentPreset: 'organization-employee', name: '前端改名' },
  }))).json()
  const kept = samePreset.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(kept.name, '前端改名')
  assert.equal(kept.agentPreset, 'organization-employee')
  assert.equal(kept.sessionId, opened.sessionId)
  assert.deepEqual(fake.disposed, [])

  // Switching the preset disposes the old handle and clears the persisted session.
  const switched = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', agentPreset: 'standard' },
  }))).json()
  const switchedEmployee = switched.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(switchedEmployee.agentPreset, 'standard')
  assert.equal(switchedEmployee.sessionId, null)
  assert.deepEqual(fake.disposed, [opened.sessionId])
  assert.equal(fake.live.has(opened.sessionId), false)

  // The next open builds a fresh session with the new preset.
  const reopened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  assert.notEqual(reopened.sessionId, opened.sessionId)
  assert.deepEqual(fake.created, [opened.sessionId, reopened.sessionId])
  assert.equal(fake.createdMeta.at(-1).agentPreset, 'standard')
  assert.deepEqual(mounts, ['organization-employee', 'standard'])

  // If releasing the old session fails, the saved preset is rolled back.
  const runtime = host.runtimes.get('workspace-alpha')
  const originalReset = runtime.orchestrator.resetEmployeeSession
  runtime.orchestrator.resetEmployeeSession = async () => {
    throw new OrgError('释放员工会话失败', 500, 'ORG_RESET_FAILED')
  }
  try {
    await assert.rejects(
      host.handlers.employeeSave(requestJson({
        sessionId: 'session-alpha',
        employee: { id: 'emp-frontend', agentPreset: 'organization-employee' },
      })),
      (error) => error.status === 500 && error.code === 'ORG_RESET_FAILED',
    )
  } finally {
    runtime.orchestrator.resetEmployeeSession = originalReset
  }
  const rolledBack = (await (await host.handlers.state(new Request(stateUrl))).json())
    .state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(rolledBack.agentPreset, 'standard')
  assert.equal(rolledBack.sessionId, reopened.sessionId)
})

test('organization host rejects an agent preset switch while the employee is busy', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const fake = makeFakeAgents({
    respond({ message }) {
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      if (text.includes('用户消息：占住前端')) {
        entered()
        return gate.then(() => '前端已完成')
      }
      return '已完成'
    },
  })
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agents: fake.agents,
      agentPresets: {
        async list() {
          return [{ id: 'standard' }, { id: 'organization-employee' }]
        },
        presetForSession: () => null,
        async mount() {},
      },
    },
  })
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Busy Team',
  }))).json()
  assert.equal(created.ok, true)

  const dispatched = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-frontend',
    text: '占住前端',
  }))).json()
  assert.equal(dispatched.ok, true)
  await arrived

  const busyState = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()
  const busyEmployee = busyState.state.employees.find((employee) => employee.id === 'emp-frontend')
  const sessionId = busyEmployee.sessionId
  assert.ok(sessionId)
  assert.equal(busyEmployee.agentPreset, 'standard')
  assert.equal(host.runtimes.get('workspace-alpha').orchestrator.isEmployeeBusy('emp-frontend'), true)

  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', agentPreset: 'organization-employee' },
    })),
    (error) => error.status === 409 && error.code === 'ORG_EMPLOYEE_BUSY',
  )
  const unchanged = (await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()).state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(unchanged.agentPreset, 'standard')
  assert.equal(unchanged.sessionId, sessionId)

  // A save that does not switch the preset still works while busy and keeps the session.
  const updated = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: {
      id: 'emp-frontend',
      name: '忙碌中的前端',
      orgPermissions: { chatVisibility: 'groups' },
    },
  }))).json()
  const afterUpdate = updated.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(afterUpdate.agentPreset, 'standard')
  assert.equal(afterUpdate.sessionId, sessionId)
  assert.equal(afterUpdate.name, '忙碌中的前端')
  assert.deepEqual(afterUpdate.orgPermissions, { chatVisibility: 'groups' })
  assert.deepEqual(fake.disposed, [])

  release()
  const finished = await waitForJob(host, 'workspace-alpha', dispatched.job.id)
  assert.equal(finished.status, 'done')
  assert.equal(host.runtimes.get('workspace-alpha').orchestrator.isEmployeeBusy('emp-frontend'), false)
})

test('organization host rolls back a preset switch when releasing the live handle fails', async (t) => {
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agents: fake.agents,
      agentPresets: {
        async list() {
          return [{ id: 'standard' }, { id: 'organization-employee' }]
        },
        presetForSession: () => null,
        async mount() {},
      },
    },
  })
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Dispose Failure Team',
  }))).json()
  assert.equal(created.ok, true)
  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  assert.equal(opened.ok, true)
  const handle = fake.live.get(opened.sessionId)
  handle.dispose = async () => {
    throw new Error('dispose boom')
  }

  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', agentPreset: 'organization-employee' },
    })),
    /dispose boom/,
  )
  const state = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()
  const employee = state.state.employees.find((item) => item.id === 'emp-frontend')
  assert.equal(employee.agentPreset, 'standard')
  assert.deepEqual(employee.mcpServers, [])
  assert.equal(employee.sessionId, opened.sessionId)
  assert.equal(fake.live.has(opened.sessionId), true)

  // Restore disposal so the host fixture can clean up normally.
  handle.dispose = async () => {
    fake.live.delete(opened.sessionId)
    fake.disposed.push(opened.sessionId)
  }
})

test('organization host rejects a preset switch while the first employee session is being created', async (t) => {
  let releaseMount
  const mountGate = new Promise((resolve) => {
    releaseMount = resolve
  })
  let enteredMount
  const mountEntered = new Promise((resolve) => {
    enteredMount = resolve
  })
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agents: fake.agents,
      agentPresets: {
        async list() {
          return [{ id: 'standard' }, { id: 'organization-employee' }]
        },
        presetForSession: () => null,
        async mount() {
          enteredMount()
          await mountGate
        },
      },
    },
  })
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'Mount Race Team',
  }))).json()
  assert.equal(created.ok, true)

  const opening = host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))
  await mountEntered

  // No sessionId is persisted until setup (including preset mount) finishes;
  // the switch must still be rejected while that creation is in flight.
  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', agentPreset: 'organization-employee' },
    })),
    (error) => error.status === 409 && error.code === 'ORG_EMPLOYEE_BUSY',
  )
  const during = (await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()).state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(during.agentPreset, 'standard')
  assert.equal(during.sessionId, null)

  releaseMount()
  const opened = await (await opening).json()
  assert.equal(opened.ok, true)
  const after = (await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()).state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(after.agentPreset, 'standard')
  assert.equal(after.sessionId, opened.sessionId)
  assert.deepEqual(fake.createdMeta[0].agentPreset, 'standard')
})

test('organization host validates, stores and echoes employee MCP server configs', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: { agents: fake.agents },
    mcpRuntime: runtime,
  })
  const stateUrl = 'http://localhost/api/organization.state?sessionId=session-alpha'
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Team',
  }))).json()
  assert.equal(created.ok, true)
  assert.deepEqual(created.agentPresets, [], 'MCP saving is independent of the DSH preset roster')
  assert.deepEqual(
    created.state.employees.find((employee) => employee.id === 'emp-frontend').mcpServers,
    [],
  )

  const minimal = { serverName: 'minimal', transport: 'stdio', command: 'run' }
  const normalizedMinimal = {
    serverName: 'minimal',
    transport: 'stdio',
    command: 'run',
    args: [],
    env: {},
  }
  const saved = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [minimal, mcpHttp('api')] },
  }))).json()
  assert.equal(saved.ok, true)
  const savedEmployee = saved.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.deepEqual(savedEmployee.mcpServers, [normalizedMinimal, mcpHttp('api')])
  assert.equal(runtime.calls.validate.length, 1)
  assert.deepEqual(runtime.calls.validate[0], [normalizedMinimal, mcpHttp('api')])
  assert.equal(fake.created.length, 0, 'saving configs alone does not create a session')
  assert.equal(runtime.calls.mount.length, 0)

  // The state envelope echoes the stored MCP configs.
  const state = await (await host.handlers.state(new Request(stateUrl))).json()
  assert.deepEqual(
    state.state.employees.find((employee) => employee.id === 'emp-frontend').mcpServers,
    [normalizedMinimal, mcpHttp('api')],
  )

  // Malformed configs fail with ORG_BAD_MCP before runtime.validate runs.
  const validateCallsBefore = runtime.calls.validate.length
  for (const mcpServers of [
    'not-an-array',
    [{ serverName: 'bad name', transport: 'stdio', command: 'x' }],
    Array.from({ length: 9 }, (_, index) => ({
      serverName: `srv-${index}`,
      transport: 'stdio',
      command: 'x',
    })),
  ]) {
    await assert.rejects(
      host.handlers.employeeSave(requestJson({
        sessionId: 'session-alpha',
        employee: { id: 'emp-frontend', mcpServers },
      })),
      (error) => error.status === 400 && error.code === 'ORG_BAD_MCP',
    )
  }
  assert.equal(runtime.calls.validate.length, validateCallsBefore)

  // Runtime validation failures are wrapped as ORG_BAD_MCP and do not mutate state.
  runtime.validateImpl = () => {
    throw new Error('schema rejected')
  }
  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
    })),
    (error) => error.status === 400
      && error.code === 'ORG_BAD_MCP'
      && /MCP 配置无效：schema rejected/.test(error.message),
  )
  const afterRejected = (await (await host.handlers.state(new Request(stateUrl))).json())
    .state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.deepEqual(afterRejected.mcpServers, [normalizedMinimal, mcpHttp('api')])
  runtime.validateImpl = undefined

  // An omitted list keeps the stored config; an empty list clears it without validating.
  const renamed = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', name: 'MCP 前端' },
  }))).json()
  assert.deepEqual(
    renamed.state.employees.find((employee) => employee.id === 'emp-frontend').mcpServers,
    [normalizedMinimal, mcpHttp('api')],
  )
  const validateCallsBeforeClear = runtime.calls.validate.length
  const cleared = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [] },
  }))).json()
  assert.deepEqual(
    cleared.state.employees.find((employee) => employee.id === 'emp-frontend').mcpServers,
    [],
  )
  assert.equal(runtime.calls.validate.length, validateCallsBeforeClear)

  // A new employee can be created with MCP configs directly.
  const createdWithMcp = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { name: '新 MCP 员工', mcpServers: [mcpStdio('new')] },
  }))).json()
  const newEmployee = createdWithMcp.state.employees
    .find((employee) => employee.name === '新 MCP 员工')
  assert.ok(newEmployee)
  assert.deepEqual(newEmployee.mcpServers, [mcpStdio('new')])
  assert.equal(newEmployee.sessionId, null)
  assert.equal(fake.created.length, 0)
  assert.equal(runtime.calls.validate.length, validateCallsBeforeClear + 1)
})

test('organization host reloads the live session when only MCP servers change', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: { agents: fake.agents },
    mcpRuntime: runtime,
  })
  const stateUrl = 'http://localhost/api/organization.state?sessionId=session-alpha'
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Reload Team',
  }))).json()
  assert.equal(created.ok, true)

  const saved = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
  }))).json()
  assert.equal(saved.ok, true)

  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  assert.equal(opened.ok, true)
  const sessionId = opened.sessionId
  const firstAgent = fake.live.get(sessionId).agent
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.mount[0].agent, firstAgent)
  assert.deepEqual(runtime.calls.mount[0].servers, [mcpStdio('fs')])

  // Only MCP changes: the live agent is released, the DSH session id is kept.
  const switched = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpHttp('api')] },
  }))).json()
  assert.equal(switched.ok, true)
  const afterSwitch = switched.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(afterSwitch.agentPreset, 'standard')
  assert.equal(afterSwitch.sessionId, sessionId)
  assert.deepEqual(afterSwitch.mcpServers, [mcpHttp('api')])
  assert.equal(fake.live.has(sessionId), false)
  assert.deepEqual(fake.disposed, [sessionId])
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(runtime.calls.disposed.length, 1)
  assert.equal(runtime.calls.validate.length, 2)

  // The next message resumes the same DSH session and mounts the new servers.
  const dispatched = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-frontend',
    text: '使用新的 MCP 配置',
  }))).json()
  assert.equal(dispatched.ok, true)
  const finished = await waitForJob(host, 'workspace-alpha', dispatched.job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(fake.resumed, [sessionId])
  assert.equal(fake.created.length, 1, 'the same session is resumed, not recreated')
  assert.equal(fake.live.has(sessionId), true)
  const secondAgent = fake.live.get(sessionId).agent
  assert.notEqual(secondAgent, firstAgent)
  assert.equal(runtime.calls.mount.length, 2)
  assert.equal(runtime.calls.mount[1].agent, secondAgent)
  assert.deepEqual(runtime.calls.mount[1].servers, [mcpHttp('api')])

  const finalState = await (await host.handlers.state(new Request(stateUrl))).json()
  const finalEmployee = finalState.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(finalEmployee.sessionId, sessionId)
  assert.deepEqual(finalEmployee.mcpServers, [mcpHttp('api')])
  assert.match(
    finalState.state.chats.find((chat) => chat.id === 'dm-emp-frontend').messages.at(-1).text,
    /已完成/,
  )

  // Clearing the list reloads again: the next message resumes without mounting anything.
  const cleared = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [] },
  }))).json()
  const clearedEmployee = cleared.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.deepEqual(clearedEmployee.mcpServers, [])
  assert.equal(clearedEmployee.sessionId, sessionId)
  assert.equal(runtime.calls.mount[1].disposeCount, 1)
  assert.equal(fake.live.has(sessionId), false)
  assert.equal(runtime.calls.validate.length, 2, 'an empty list skips runtime validation')

  const clearedDispatch = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-frontend',
    text: '清空 MCP 后继续',
  }))).json()
  assert.equal(clearedDispatch.ok, true)
  assert.equal((await waitForJob(host, 'workspace-alpha', clearedDispatch.job.id)).status, 'done')
  assert.deepEqual(fake.resumed, [sessionId, sessionId])
  assert.equal(fake.created.length, 1)
  assert.equal(runtime.calls.mount.length, 2, 'no MCP runtime mount after clearing')
  assert.equal(runtime.calls.validate.length, 2)
})

test('organization host resets the session when both agent preset and MCP servers change', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agents: fake.agents,
      agentPresets: {
        async list() {
          return [{ id: 'standard' }, { id: 'organization-employee' }]
        },
        presetForSession: () => null,
        async mount() {},
      },
    },
    mcpRuntime: runtime,
  })
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Preset Team',
  }))).json()
  assert.equal(created.ok, true)

  await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
  }))).json()
  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  const firstSession = opened.sessionId
  assert.equal(runtime.calls.mount.length, 1)

  // Both fields change: the preset change wins and the DSH session is reset.
  const switched = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: {
      id: 'emp-frontend',
      agentPreset: 'organization-employee',
      mcpServers: [mcpHttp('api')],
    },
  }))).json()
  assert.equal(switched.ok, true)
  const afterReset = switched.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(afterReset.agentPreset, 'organization-employee')
  assert.equal(afterReset.sessionId, null)
  assert.deepEqual(afterReset.mcpServers, [mcpHttp('api')])
  assert.deepEqual(fake.disposed, [firstSession])
  assert.equal(runtime.calls.mount[0].disposeCount, 1)

  const reopened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  assert.equal(reopened.ok, true)
  assert.notEqual(reopened.sessionId, firstSession)
  assert.deepEqual(fake.created, [firstSession, reopened.sessionId])
  assert.equal(fake.createdMeta[1].agentPreset, 'organization-employee')
  assert.equal(runtime.calls.mount.length, 2)
  assert.equal(runtime.calls.mount[1].agent, fake.live.get(reopened.sessionId).agent)
  assert.deepEqual(runtime.calls.mount[1].servers, [mcpHttp('api')])
})

test('organization host rejects MCP changes while the employee is busy', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents({
    respond({ message }) {
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      if (text.includes('用户消息：占住前端')) {
        entered()
        return gate.then(() => '前端已完成')
      }
      return '已完成'
    },
  })
  const { host } = makeHostFixture(t, {
    extraCtx: { agents: fake.agents },
    mcpRuntime: runtime,
  })
  const created = await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Busy Team',
  }))).json()
  assert.equal(created.ok, true)
  await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
  }))).json()
  const dispatched = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-frontend',
    text: '占住前端',
  }))).json()
  assert.equal(dispatched.ok, true)
  await arrived
  const sessionId = host.runtimes.get('workspace-alpha').store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)
  assert.equal(runtime.calls.mount.length, 1)

  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', mcpServers: [mcpHttp('api')] },
    })),
    (error) => error.status === 409 && error.code === 'ORG_EMPLOYEE_BUSY',
  )
  const busyState = await (await host.handlers.state(new Request(
    'http://localhost/api/organization.state?sessionId=session-alpha',
  ))).json()
  const busyEmployee = busyState.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.deepEqual(busyEmployee.mcpServers, [mcpStdio('fs')])
  assert.equal(busyEmployee.sessionId, sessionId)
  assert.equal(fake.live.has(sessionId), true)
  assert.equal(runtime.calls.mount[0].disposeCount, 0)

  // Re-saving the same MCP list still works while busy and keeps the session.
  const same = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', name: '忙碌中的 MCP 前端', mcpServers: [mcpStdio('fs')] },
  }))).json()
  const sameEmployee = same.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(sameEmployee.name, '忙碌中的 MCP 前端')
  assert.equal(sameEmployee.sessionId, sessionId)
  assert.deepEqual(sameEmployee.mcpServers, [mcpStdio('fs')])

  release()
  assert.equal((await waitForJob(host, 'workspace-alpha', dispatched.job.id)).status, 'done')

  // Once idle, the MCP change reloads the live agent while keeping the session.
  const changed = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpHttp('api')] },
  }))).json()
  const changedEmployee = changed.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(changedEmployee.sessionId, sessionId)
  assert.deepEqual(changedEmployee.mcpServers, [mcpHttp('api')])
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(fake.live.has(sessionId), false)
})

test('organization host rolls back MCP changes when reloading the live handle fails', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: { agents: fake.agents },
    mcpRuntime: runtime,
  })
  const stateUrl = 'http://localhost/api/organization.state?sessionId=session-alpha'
  await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Rollback Team',
  }))).json()
  await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
  }))).json()
  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  const sessionId = opened.sessionId
  assert.equal(runtime.calls.mount.length, 1)

  const handle = fake.live.get(sessionId)
  handle.dispose = async () => {
    throw new Error('dispose boom')
  }
  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: { id: 'emp-frontend', mcpServers: [mcpHttp('api')] },
    })),
    /dispose boom/,
  )
  const rolledBack = (await (await host.handlers.state(new Request(stateUrl))).json())
    .state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.deepEqual(rolledBack.mcpServers, [mcpStdio('fs')])
  assert.equal(rolledBack.sessionId, sessionId)
  assert.equal(rolledBack.agentPreset, 'standard')
  assert.equal(fake.live.has(sessionId), true)
  // The old MCP attachment was already released before the handle disposal failed.
  assert.equal(runtime.calls.mount[0].disposeCount, 1)

  // Restoring disposal lets the next message re-mount the rolled-back config.
  handle.dispose = async () => {
    fake.live.delete(sessionId)
    fake.disposed.push(sessionId)
  }
  const dispatched = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-frontend',
    text: '回滚后继续',
  }))).json()
  assert.equal((await waitForJob(host, 'workspace-alpha', dispatched.job.id)).status, 'done')
  assert.equal(runtime.calls.mount.length, 2)
  assert.equal(runtime.calls.mount[1].agent, fake.live.get(sessionId).agent)
  assert.deepEqual(runtime.calls.mount[1].servers, [mcpStdio('fs')])
})

test('organization host rolls back preset and MCP changes when resetting the session fails', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: {
      agents: fake.agents,
      agentPresets: {
        async list() {
          return [{ id: 'standard' }, { id: 'organization-employee' }]
        },
        presetForSession: () => null,
        async mount() {},
      },
    },
    mcpRuntime: runtime,
  })
  const stateUrl = 'http://localhost/api/organization.state?sessionId=session-alpha'
  await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Preset Rollback Team',
  }))).json()
  await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
  }))).json()
  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  const sessionId = opened.sessionId
  assert.equal(runtime.calls.mount.length, 1)

  const handle = fake.live.get(sessionId)
  handle.dispose = async () => {
    throw new Error('reset dispose boom')
  }
  await assert.rejects(
    host.handlers.employeeSave(requestJson({
      sessionId: 'session-alpha',
      employee: {
        id: 'emp-frontend',
        agentPreset: 'organization-employee',
        mcpServers: [mcpHttp('api')],
      },
    })),
    /reset dispose boom/,
  )
  const rolledBack = (await (await host.handlers.state(new Request(stateUrl))).json())
    .state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(rolledBack.agentPreset, 'standard')
  assert.deepEqual(rolledBack.mcpServers, [mcpStdio('fs')])
  assert.equal(rolledBack.sessionId, sessionId)
  assert.equal(fake.live.has(sessionId), true)
  assert.equal(runtime.calls.mount[0].disposeCount, 1)

  handle.dispose = async () => {
    fake.live.delete(sessionId)
    fake.disposed.push(sessionId)
  }
})

test('organization host releases MCP when deleting an employee', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: { agents: fake.agents },
    mcpRuntime: runtime,
  })
  await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Delete Team',
  }))).json()
  await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: { id: 'emp-frontend', mcpServers: [mcpStdio('fs')] },
  }))).json()
  const dispatched = await (await host.handlers.dispatch(requestJson({
    sessionId: 'session-alpha',
    chatId: 'dm-emp-frontend',
    text: '创建会话',
  }))).json()
  assert.equal((await waitForJob(host, 'workspace-alpha', dispatched.job.id)).status, 'done')
  const sessionId = host.runtimes.get('workspace-alpha').store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)
  assert.equal(runtime.calls.mount.length, 1)

  const deleted = await (await host.handlers.employeeDelete(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  assert.equal(deleted.ok, true)
  assert.equal(deleted.state.employees.some((employee) => employee.id === 'emp-frontend'), false)
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(runtime.calls.disposed.length, 1)
  assert.equal(fake.live.has(sessionId), false)
  assert.deepEqual(fake.disposed, [sessionId])
})

test('organization host treats key-order-only MCP changes as unchanged', async (t) => {
  const runtime = createFakeMcpRuntime()
  const fake = makeFakeAgents()
  const { host } = makeHostFixture(t, {
    extraCtx: { agents: fake.agents },
    mcpRuntime: runtime,
  })
  await (await host.handlers.projectCreate(requestJson({
    sessionId: 'session-alpha',
    teamName: 'MCP Fingerprint Team',
  }))).json()

  const withReconnect = (reconnect) => [{ ...mcpStdio('fs'), reconnect }]
  await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: {
      id: 'emp-frontend',
      mcpServers: withReconnect({ attempts: 3, backoff: [100, 200] }),
    },
  }))).json()
  const opened = await (await host.handlers.employeeOpen(requestJson({
    sessionId: 'session-alpha',
    id: 'emp-frontend',
  }))).json()
  const sessionId = opened.sessionId
  assert.equal(runtime.calls.mount.length, 1)

  // Same servers with reordered nested object keys must not trigger a reload.
  const reordered = await (await host.handlers.employeeSave(requestJson({
    sessionId: 'session-alpha',
    employee: {
      id: 'emp-frontend',
      mcpServers: withReconnect({ backoff: [100, 200], attempts: 3 }),
    },
  }))).json()
  const employee = reordered.state.employees.find((item) => item.id === 'emp-frontend')
  assert.equal(employee.sessionId, sessionId)
  assert.equal(employee.agentPreset, 'standard')
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.mount[0].disposeCount, 0)
  assert.equal(fake.live.has(sessionId), true)
  assert.deepEqual(fake.disposed, [])
  assert.equal(runtime.calls.validate.length, 2, 'the save still validates provided configs')
})
