import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createOrganizationStore } from '../src/store.js'
import { createOrganizationOrchestrator } from '../src/orchestrator.js'
import { OrgError, customProviderId } from '../src/contracts.js'

function baseRespond({ text, employee }) {
  const name = employee?.name || '员工'
  if (text.includes('输出格式：')) {
    return JSON.stringify({
      tasks: [
        { employeeId: 'emp-frontend', title: '实现登录页面', task: '实现登录页面与表单校验。' },
        { employeeId: 'emp-backend', title: '实现登录接口', task: '实现登录接口与参数校验。' },
      ],
    })
  }
  if (text.includes('团队成员结果：')) {
    return '团队已完成登录功能：前端页面与后端接口均完成，接口联调通过。'
  }
  if (text.includes('工单说明：')) return `${name} 已完成工单。`
  const userLine = text.split('\n').find((line) => line.startsWith('用户消息：'))
  return `${name} 已处理${userLine ? `：${userLine.slice('用户消息：'.length)}` : '任务'}`
}

function createHarness({
  respond = baseRespond,
  employees = {},
  taskTimeoutMs = 0,
  defaultPermissionPreset = null,
  agentPresets = null,
  mcpRuntime = null,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-orch-'))
  const store = createOrganizationStore({ filePath: path.join(dir, 'data.json') })
  for (const [id, patch] of Object.entries(employees)) {
    store.saveEmployee({ id, ...patch })
  }

  const live = new Map()
  const created = []
  const createdMeta = []
  const resumed = []
  const disposedSessions = []
  const adapters = []
  const llmStreamCalls = []
  const modelSelections = []
  const titles = []
  const attached = []
  const appliedPresets = []
  const logs = []
  const logger = {
    info(...args) { logs.push({ level: 'info', args }) },
    warn(...args) { logs.push({ level: 'warn', args }) },
    error(...args) { logs.push({ level: 'error', args }) },
  }

  const workspace = {
    path: 'F:/weixin_app',
    async attachSession(sessionId) {
      attached.push(sessionId)
    },
  }

  function createFakeAgent(options) {
    const toolMap = new Map()
    const sectionMap = new Map()
    let currentModel = null
    const turns = new Map()
    let pending = Promise.resolve()
    const agent = {
      session: {
        id: options.sessionId,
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
          modelSelections.push({ sessionId: options.sessionId, selection: { ...selection } })
        },
      },
      _tools: toolMap,
      _sections: sectionMap,
      followup(message) {
        if (agent.status === 'running') throw new Error('fake agent is already running')
        agent.status = 'running'
        const turn = (turns.get(agent) || 0) + 1
        turns.set(agent, turn)
        const employee = store.getRawState().employees.find((item) => item.sessionId === options.sessionId)
        const text = message.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n')
        const run = (async () => {
          agent.session.events.push({ type: 'turn/start', data: { turn } })
          agent.session.events.push({ type: 'user/message', data: message })
          try {
            const reply = await respond({ agent, employee, text, message })
            agent.session.events.push({
              type: 'assistant/message',
              data: {
                turn,
                step: 1,
                message: {
                  role: 'assistant',
                  content: [{ type: 'text', text: String(reply ?? '') }],
                  source: { provider: 'fake', model: 'fake' },
                },
              },
            })
          } finally {
            agent.session.events.push({ type: 'turn/end', data: { turn } })
          }
        })().finally(() => {
          agent.status = 'idle'
        })
        pending = run
        // Simulate an agent loop that records its failure; the orchestrator
        // observes the rejection through whenIdle().
        run.catch(() => {})
      },
      whenIdle() {
        return pending
      },
      cancel() {
        agent.cancelled = (agent.cancelled || 0) + 1
      },
    }
    const setupCtx = {
      tools: {
        register(definition) {
          toolMap.set(definition.name, definition)
          return () => toolMap.delete(definition.name)
        },
      },
      systemPrompt: {
        section(definition) {
          sectionMap.set(definition.name, definition)
        },
      },
    }
    return { agent, setupCtx }
  }

  async function insertAgent(options) {
    if (live.has(options.sessionId)) {
      throw new Error(`agent "${options.sessionId}" is already registered`)
    }
    const { agent, setupCtx } = createFakeAgent(options)
    await options.setup?.(setupCtx, agent)
    const handle = {
      agent,
      async dispose() {
        live.delete(options.sessionId)
        disposedSessions.push(options.sessionId)
      },
    }
    live.set(options.sessionId, handle)
    return handle
  }

  const ctx = {
    agents: {
      get: (id) => live.get(id)?.agent,
      async create(options) {
        created.push(options.sessionId)
        createdMeta.push({ ...(options.meta || {}) })
        return insertAgent(options)
      },
      async resume(options) {
        resumed.push(options.resumeSessionId)
        return insertAgent({
          ...options,
          sessionId: options.resumeSessionId,
        })
      },
    },
    ...(agentPresets ? { agentPresets } : {}),
    llm: {
      registerAdapter(providers, adapter) {
        const entry = { providers: [...providers], adapter, disposed: false }
        adapters.push(entry)
        const handle = () => {
          entry.disposed = true
        }
        handle.replace = (next) => {
          entry.providers = [...next]
        }
        return handle
      },
      async *stream(options) {
        // Organization employees run through their DSH agents; a direct LLM
        // call here would mean an independent confirmation/ack flow came back.
        llmStreamCalls.push(options)
        throw new Error('the orchestrator must not call the LLM stream directly')
      },
    },
    sessionTitle: {
      rename(session, title) {
        titles.push({ sessionId: session.id, title })
      },
    },
    permissionPresets: {
      current: () => 'workspace-write',
      set(session, preset) {
        appliedPresets.push({ sessionId: session.id, preset })
      },
      catalog: () => ({
        options: [
          { value: 'workspace-write', name: '工作区写入' },
          { value: 'danger-full-access', name: '完全权限' },
        ],
        defaultOptions: [
          { value: 'workspace-write', name: '工作区写入' },
          { value: 'danger-full-access', name: '完全权限' },
        ],
        defaultPreset: 'workspace-write',
      }),
    },
    workspaceRegistry: {
      list: () => [workspace],
      resolveByPath: async () => workspace,
      create: async () => workspace,
    },
  }

  const orchestrator = createOrganizationOrchestrator({
    ctx,
    store,
    projectId: 'ws-test',
    workspacePath: workspace.path,
    getProject: () => ({ defaultPermissionPreset }),
    logger,
    taskTimeoutMs,
    mcpRuntime,
  })
  return {
    dir,
    store,
    ctx,
    orchestrator,
    live,
    created,
    createdMeta,
    resumed,
    disposedSessions,
    adapters,
    llmStreamCalls,
    modelSelections,
    titles,
    attached,
    appliedPresets,
    logs,
  }
}

function createMcpRuntime({ validate, mount, warnings = [] } = {}) {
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

async function waitJob(harness, jobId, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const job = harness.orchestrator.listJobs().find((candidate) => candidate.id === jobId)
    if (job && (job.status === 'done' || job.status === 'failed')) return job
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`job ${jobId} did not finish; jobs=${JSON.stringify(harness.orchestrator.listJobs())}`)
}

async function waitFor(predicate, message, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${message}`)
}

function chatMessages(harness, chatId) {
  return harness.store.snapshot().chats.find((chat) => chat.id === chatId)?.messages || []
}

function cleanup(harness) {
  return async () => {
    await harness.orchestrator.dispose()
    fs.rmSync(harness.dir, { recursive: true, force: true })
  }
}

test('router plans, runs workers in parallel and posts only the formatted plan', async (t) => {
  let workerStarts = 0
  let releaseWorkers
  const workersReady = new Promise((resolve) => {
    releaseWorkers = resolve
  })
  const prompts = []
  const h = createHarness({
    respond({ employee, text }) {
      prompts.push(text)
      if (text.includes('工单说明：')) {
        workerStarts += 1
        // Both workers must reach this point before either may answer, so a
        // sequential implementation would never satisfy the barrier.
        if (workerStarts === 2) releaseWorkers()
        return workersReady.then(() => baseRespond({ text, employee }))
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))
  h.store.appendMessage('group-main', {
    role: 'employee',
    senderId: 'emp-project-manager',
    senderName: '项目经理',
    text: '历史确认：需求明确',
    kind: 'ack',
  })

  const job = h.orchestrator.dispatch('group-main', '请团队完成登录功能')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned.sort(), ['emp-backend', 'emp-frontend'])
  assert.deepEqual(finished.taskTitles, ['实现登录页面', '实现登录接口'])
  assert.equal(workerStarts, 2, 'both workers started before either replied (parallel)')

  const frontend = h.store.getEmployee('emp-frontend')
  const backend = h.store.getEmployee('emp-backend')
  const router = h.store.getEmployee('emp-project-manager')
  const ui = h.store.getEmployee('emp-ui-designer')
  assert.ok(frontend.sessionId)
  assert.ok(backend.sessionId)
  assert.ok(router.sessionId)
  assert.equal(ui.sessionId, null)
  assert.equal(h.live.size, 3)

  for (const sessionId of [frontend.sessionId, backend.sessionId]) {
    const agent = h.live.get(sessionId).agent
    assert.ok(agent._sections.get('organization:employee'), 'employee prompt section is registered')
    assert.equal(agent._tools.has('team_delegate'), false, 'no organization team tool is registered')
    const section = agent._sections.get('organization:employee')
    assert.equal(typeof section.text, 'function')
    const prompt = section.text()
    assert.match(prompt, /工作职责：/)
    assert.match(prompt, /汇报上级：/)
    assert.match(prompt, /群聊可见范围：/)
    assert.match(prompt, /当前 Agent 预设/)
    assert.match(prompt, /DSH 原生子代理/)
    assert.doesNotMatch(prompt, /team_delegate|派活|委派/)
  }

  assert.ok(h.titles.some((entry) => entry.sessionId === frontend.sessionId && entry.title.includes('前端开发')))
  assert.ok(h.attached.includes(frontend.sessionId))
  assert.ok(h.attached.includes(backend.sessionId))

  // Legacy ack entries stay in history for the browser to hide, but they are
  // filtered out of every prompt transcript.
  assert.equal(prompts.length, 4, 'planner + two workers + synthesis')
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /历史确认|需求明确/)
    assert.doesNotMatch(prompt, /team_delegate/)
  }

  const messages = chatMessages(h, 'group-main')
  assert.equal(messages[0].kind, 'ack', 'legacy history is preserved as stored')
  const current = messages.slice(1)
  assert.equal(current[0].role, 'user')
  assert.equal(current[0].text, '请团队完成登录功能')
  const plan = current.find((message) => message.kind === 'plan')
  assert.ok(plan, 'a formatted plan notice is posted')
  assert.equal(current[1], plan, 'the plan follows the user message without an acknowledgement')
  assert.equal(current.some((message) => message.kind === 'ack'), false, 'no new acknowledgement is generated')
  assert.match(plan.text, /任务分工（项目经理）/)
  assert.match(plan.text, /前端开发 — 实现登录页面/)
  assert.match(plan.text, /后端开发 — 实现登录接口/)
  for (const message of messages) {
    assert.ok(!message.text.includes('"tasks"'), 'router planning JSON must not leak into the chat')
  }
  const employeeTexts = current.filter((message) => message.role === 'employee').map((message) => message.text)
  assert.ok(employeeTexts.some((text) => text.includes('前端开发 已完成工单')))
  assert.ok(employeeTexts.some((text) => text.includes('后端开发 已完成工单')))
  assert.ok(employeeTexts.some((text) => text.includes('团队已完成登录功能')), 'router synthesis is posted')
  assert.ok(!employeeTexts.includes(''), 'no empty employee replies')
})

test('explicit @mention targets only the mentioned employee', async (t) => {
  const h = createHarness()
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@前端开发 请检查按钮样式')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-frontend'])
  assert.deepEqual(finished.taskTitles, ['@前端开发 请检查按钮样式'])
  assert.ok(h.store.getEmployee('emp-frontend').sessionId)
  assert.equal(h.store.getEmployee('emp-project-manager').sessionId, null)
  assert.equal(h.live.size, 1)

  const messages = chatMessages(h, 'group-main')
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
    'no acknowledgement is inserted before the employee reply',
  )
  assert.equal(messages[0].text, '@前端开发 请检查按钮样式')
  assert.equal(messages[1].senderId, 'emp-frontend')
  assert.ok(messages[1].text.includes('前端开发 已处理：@前端开发 请检查按钮样式'))
})

test('@mentions run the mentioned employees in parallel', async (t) => {
  let mentionedStarts = 0
  let releaseMentioned
  const mentionedReady = new Promise((resolve) => {
    releaseMentioned = resolve
  })
  const h = createHarness({
    respond({ employee, text }) {
      if (employee && text.includes('用户消息：@前端开发 @后端开发')) {
        mentionedStarts += 1
        // Both mentioned employees must start before either replies.
        if (mentionedStarts === 2) releaseMentioned()
        return mentionedReady.then(() => `${employee.name} 并行完成`)
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@前端开发 @后端开发 请分别检查页面与接口')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual([...finished.assigned].sort(), ['emp-backend', 'emp-frontend'])
  assert.equal(mentionedStarts, 2, 'both mentioned employees started before either replied (parallel)')

  const messages = chatMessages(h, 'group-main')
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply', 'reply'],
    'two replies without an acknowledgement',
  )
  assert.deepEqual(
    messages.slice(1).map((message) => message.senderId).sort(),
    ['emp-backend', 'emp-frontend'],
  )
  assert.ok(!messages.some((message) => message.kind === 'ack'))
})

test('direct message runs only the employee behind the DM', async (t) => {
  const h = createHarness()
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-product-manager', '请写一份需求提纲')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-product-manager'])
  assert.ok(h.store.getEmployee('emp-product-manager').sessionId)
  assert.equal(h.live.size, 1)

  const messages = chatMessages(h, 'dm-emp-product-manager')
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
  )
  assert.equal(messages[1].senderId, 'emp-product-manager')
  assert.ok(messages[1].text.includes('产品经理 已处理：请写一份需求提纲'))
})

test('dispatch never generates an acknowledgement or calls the LLM directly', async (t) => {
  const h = createHarness()
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-product-manager', '请写一份需求提纲')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const messages = chatMessages(h, 'dm-emp-product-manager')
  assert.equal(messages.some((message) => message.kind === 'ack'), false)
  assert.equal(messages.length, 2)
  assert.equal(h.llmStreamCalls.length, 0, 'no independent confirmation call is made')
})

test('invalid router JSON falls back to a direct reply without leaking the plan attempt', async (t) => {
  const h = createHarness({
    respond({ text, employee }) {
      if (employee?.id === 'emp-project-manager' && text.includes('输出格式：')) {
        return '我暂时无法拆解任务，直接回答用户。'
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '你好，介绍一下团队')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-project-manager'])
  assert.deepEqual(finished.taskTitles, ['你好，介绍一下团队'])
  const messages = chatMessages(h, 'group-main')
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
  )
  assert.equal(messages[1].senderId, 'emp-project-manager')
  assert.ok(messages[1].text.includes('项目经理 已处理：你好，介绍一下团队'))
  assert.ok(!messages.some((message) => message.kind === 'plan'))
})

test('uses an employee custom model route without registering a team tool', async (t) => {
  const prompts = []
  const h = createHarness({
    employees: {
      'emp-frontend': {
        apiKey: 'sk-test-frontend',
        model: 'frontend-model',
      },
    },
    respond({ agent, employee, text }) {
      prompts.push(text)
      if (employee?.id === 'emp-frontend') {
        assert.equal(agent._tools.has('team_delegate'), false)
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@前端开发 请完成登录页')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-frontend'])

  // A custom key registers a project-scoped provider; the session selects that
  // provider/model and no reasoning effort, because the adapter has no such knob.
  assert.equal(h.adapters.length, 1)
  const frontendProvider = customProviderId('ws-test', 'emp-frontend')
  assert.deepEqual(h.adapters[0].providers, [frontendProvider])
  const frontendSession = h.store.getEmployee('emp-frontend').sessionId
  const frontendSelection = h.modelSelections.find((entry) => entry.sessionId === frontendSession)
  assert.deepEqual(frontendSelection.selection, {
    provider: frontendProvider,
    model: 'frontend-model',
  })
  assert.equal('reasoningEffort' in frontendSelection.selection, false)

  const messages = chatMessages(h, 'group-main')
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
  )
  assert.ok(messages[1].text.includes('前端开发 已处理'))
  assert.ok(prompts.every((prompt) => !prompt.includes('team_delegate')))
  assert.equal(h.store.getEmployee('emp-backend').sessionId, null)
})

test('a worker failure is posted as a system error and the mention job still completes', async (t) => {
  const h = createHarness({
    respond({ employee, text }) {
      if (employee?.id === 'emp-frontend') throw new Error('模型调用失败')
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@前端开发 请检查按钮样式')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const messages = chatMessages(h, 'group-main')
  const error = messages.find((message) => message.kind === 'error')
  assert.ok(error)
  assert.match(error.text, /前端开发 回复失败：模型调用失败/)
  assert.equal(messages.at(-1).role, 'system')
})

test('openEmployee resumes a cold session and isEmployeeBusy reflects activity', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const h = createHarness({
    respond({ employee, text }) {
      if (employee?.id === 'emp-backend' && text.includes('用户消息：等待')) {
        entered()
        return gate.then(() => '等待完成')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const opened = await h.orchestrator.openEmployee('emp-backend')
  assert.ok(opened.sessionId)
  assert.deepEqual(h.created, [opened.sessionId])
  assert.equal(h.orchestrator.isEmployeeBusy('emp-backend'), false)

  // Simulate a plugin reload: a fresh orchestrator must resume the persisted
  // session id instead of creating a new DSH session.
  await h.orchestrator.dispose()
  const reloaded = createOrganizationOrchestrator({
    ctx: h.ctx,
    store: h.store,
    projectId: 'ws-test',
    workspacePath: 'F:/weixin_app',
    getProject: () => ({ defaultPermissionPreset: null }),
    logger: { warn() {}, info() {}, error() {} },
    taskTimeoutMs: 0,
  })
  try {
    const job = reloaded.dispatch('dm-emp-backend', '等待')
    await arrived
    assert.equal(reloaded.isEmployeeBusy('emp-backend'), true)
    release()
    const finished = await waitJob({ orchestrator: reloaded }, job.id)
    assert.equal(finished.status, 'done')
    assert.deepEqual(h.resumed, [opened.sessionId])
    assert.equal(reloaded.isEmployeeBusy('emp-backend'), false)
    assert.equal(h.store.getEmployee('emp-backend').sessionId, opened.sessionId)
  } finally {
    await reloaded.dispose()
  }
})

test('new employee sessions inherit the project DSH preset and resumed sessions keep theirs', async (t) => {
  const h = createHarness({
    defaultPermissionPreset: 'danger-full-access',
    employees: {
      'emp-frontend': { permissionPreset: 'workspace-write' },
    },
  })
  t.after(cleanup(h))

  const first = h.orchestrator.dispatch('dm-emp-product-manager', '测试权限初始化')
  const firstDone = await waitJob(h, first.id)
  assert.equal(firstDone.status, 'done')
  const productSession = h.store.getEmployee('emp-product-manager').sessionId
  assert.deepEqual(h.appliedPresets, [{ sessionId: productSession, preset: 'danger-full-access' }])

  const second = h.orchestrator.dispatch('dm-emp-frontend', '测试员工权限覆盖')
  const secondDone = await waitJob(h, second.id)
  assert.equal(secondDone.status, 'done')
  const frontendSession = h.store.getEmployee('emp-frontend').sessionId
  assert.deepEqual(h.appliedPresets.at(-1), { sessionId: frontendSession, preset: 'workspace-write' })
  assert.equal(h.appliedPresets.length, 2)

  const appliedBeforeResume = h.appliedPresets.length
  await h.orchestrator.dispose()
  const reloaded = createOrganizationOrchestrator({
    ctx: h.ctx,
    store: h.store,
    projectId: 'ws-test',
    workspacePath: 'F:/weixin_app',
    getProject: () => ({ defaultPermissionPreset: 'danger-full-access' }),
    logger: { warn() {}, info() {}, error() {} },
    taskTimeoutMs: 0,
  })
  try {
    const reopened = await reloaded.openEmployee('emp-product-manager')
    assert.equal(reopened.sessionId, productSession)
    assert.equal(h.appliedPresets.length, appliedBeforeResume, 'resume must not reset a session permission')
  } finally {
    await reloaded.dispose()
  }
})

test('@所有人 only targets employees allowed to access the group chat', async (t) => {
  const h = createHarness({
    employees: {
      'emp-project-manager': { orgPermissions: { chatVisibility: 'own' } },
      'emp-product-manager': { orgPermissions: { chatVisibility: 'own' } },
      'emp-ui-designer': { orgPermissions: { chatVisibility: 'own' } },
      'emp-operations': { orgPermissions: { chatVisibility: 'own' } },
      'emp-frontend': { orgPermissions: { chatVisibility: 'own' } },
      'emp-backend': { orgPermissions: { chatVisibility: 'groups' } },
    },
  })
  t.after(cleanup(h))
  const group = h.store.saveGroup({
    name: '受限小组',
    memberIds: ['emp-frontend', 'emp-backend'],
  })

  const job = h.orchestrator.dispatch(group.id, '@所有人 请报一下状态')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-backend'])
  assert.equal(h.store.getEmployee('emp-backend').sessionId !== null, true)
  assert.equal(h.store.getEmployee('emp-frontend').sessionId, null)
  assert.equal(h.store.getEmployee('emp-project-manager').sessionId, null)
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, null)
  const messages = chatMessages(h, group.id)
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
    'only the eligible employee replies, without an acknowledgement',
  )
  assert.equal(messages[1].senderId, 'emp-backend')

  assert.throws(
    () => h.orchestrator.dispatch(group.id, '@前端开发 你好'),
    (error) => error.status === 403 && /没有该群聊的访问权限/.test(error.message),
  )
})

test('queues messages for the same employee while the previous work is still running', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const workPrompts = []
  const h = createHarness({
    respond({ text }) {
      workPrompts.push(text)
      if (text.includes('用户消息：第一条消息')) {
        entered()
        return gate.then(() => '第一条完成')
      }
      return '第二条完成'
    },
  })
  t.after(cleanup(h))

  const first = h.orchestrator.dispatch('dm-emp-project-manager', '第一条消息')
  const second = h.orchestrator.dispatch('dm-emp-project-manager', '第二条消息')
  await arrived
  const queued = h.orchestrator.listJobs().find((item) => item.id === second.id)
  assert.equal(queued.status, 'queued')
  assert.equal(queued.taskTitles[0], '第二条消息')
  const waiting = chatMessages(h, 'dm-emp-project-manager')
  assert.deepEqual(
    waiting.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'user'],
    'the queued message is stored immediately without an acknowledgement or reply',
  )

  release()
  assert.equal((await waitJob(h, first.id)).status, 'done')
  assert.equal((await waitJob(h, second.id)).status, 'done')
  const messages = chatMessages(h, 'dm-emp-project-manager')
  assert.deepEqual(
    messages.filter((message) => message.kind === 'reply').map((message) => message.text),
    ['第一条完成', '第二条完成'],
  )
  assert.equal(messages.some((message) => message.kind === 'ack'), false)
  assert.equal(workPrompts.length, 2)
  assert.ok(!workPrompts[0].includes('第二条消息'), 'queued follow-up must not leak into the running job')
  assert.ok(workPrompts[1].includes('第二条消息'))
})

test('runs jobs in different chats in parallel when their employees do not conflict', async (t) => {
  let releaseFirst
  let releaseSecond
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve
  })
  const secondGate = new Promise((resolve) => {
    releaseSecond = resolve
  })
  let enteredFirst
  let enteredSecond
  const firstArrived = new Promise((resolve) => {
    enteredFirst = resolve
  })
  const secondArrived = new Promise((resolve) => {
    enteredSecond = resolve
  })
  const h = createHarness({
    respond({ employee, text }) {
      if (employee?.id === 'emp-product-manager' && text.includes('用户消息：并行任务一')) {
        enteredFirst()
        return firstGate.then(() => '并行任务一完成')
      }
      if (employee?.id === 'emp-frontend' && text.includes('用户消息：并行任务二')) {
        enteredSecond()
        return secondGate.then(() => '并行任务二完成')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const first = h.orchestrator.dispatch('dm-emp-product-manager', '并行任务一')
  const second = h.orchestrator.dispatch('dm-emp-frontend', '并行任务二')
  await waitFor(() => {
    const list = h.orchestrator.listJobs()
    return list.find((item) => item.id === first.id)?.status === 'running'
      && list.find((item) => item.id === second.id)?.status === 'running'
  }, 'both non-conflicting jobs running')
  await Promise.all([firstArrived, secondArrived])
  assert.equal(h.live.size, 2)

  releaseFirst()
  releaseSecond()
  assert.equal((await waitJob(h, first.id)).status, 'done')
  assert.equal((await waitJob(h, second.id)).status, 'done')
  assert.equal(chatMessages(h, 'dm-emp-product-manager').at(-1).text, '并行任务一完成')
  assert.equal(chatMessages(h, 'dm-emp-frontend').at(-1).text, '并行任务二完成')
})

test('keeps a job queued while the same employee is busy in another chat', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const h = createHarness({
    respond({ employee, text }) {
      if (employee?.id === 'emp-project-manager' && text.includes('用户消息：占住项目经理')) {
        entered()
        return gate.then(() => '项目经理已处理占住任务')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const busy = h.orchestrator.dispatch('dm-emp-project-manager', '占住项目经理')
  await arrived
  const queued = h.orchestrator.dispatch('group-main', '群里的新任务')
  assert.equal(h.orchestrator.listJobs().find((item) => item.id === queued.id).status, 'queued')
  assert.equal(h.orchestrator.isEmployeeBusy('emp-project-manager'), true)
  const waiting = chatMessages(h, 'group-main')
  assert.deepEqual(
    waiting.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user'],
    'the queued group message waits without an acknowledgement or reply',
  )
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(h.orchestrator.listJobs().find((item) => item.id === queued.id).status, 'queued')
  assert.equal(chatMessages(h, 'group-main').some((message) => message.role === 'employee'), false)

  release()
  assert.equal((await waitJob(h, busy.id)).status, 'done')
  assert.equal((await waitJob(h, queued.id)).status, 'done')
  const groupMessages = chatMessages(h, 'group-main')
  assert.equal(groupMessages.some((message) => message.kind === 'ack'), false)
  assert.equal(groupMessages.at(-1).role, 'employee')
})

test('tracks router and worker participation until a router job finishes', async (t) => {
  let releaseBackend
  const backendGate = new Promise((resolve) => {
    releaseBackend = resolve
  })
  let enteredBackend
  const backendEntered = new Promise((resolve) => {
    enteredBackend = resolve
  })
  const h = createHarness({
    respond({ employee, text }) {
      if (employee?.id === 'emp-backend' && text.includes('工单说明：')) {
        enteredBackend()
        return backendGate.then(() => '后端已完成工单。')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '请团队完成登录功能')
  await backendEntered
  assert.equal(h.orchestrator.employeeInActiveJob('emp-project-manager'), true)
  assert.equal(h.orchestrator.employeeInActiveJob('emp-backend'), true)
  assert.equal(h.orchestrator.employeeInActiveJob('emp-frontend'), true)
  assert.equal(h.orchestrator.employeeInActiveJob('emp-operations'), false)

  releaseBackend()
  assert.equal((await waitJob(h, job.id)).status, 'done')
  assert.equal(h.orchestrator.employeeInActiveJob('emp-project-manager'), false)
  assert.equal(h.orchestrator.employeeInActiveJob('emp-backend'), false)
  assert.equal(h.orchestrator.employeeInActiveJob('emp-frontend'), false)
})

test('private chats stay 1:1 and filter foreign employee messages and legacy acks from prompts', async (t) => {
  let seenPrompt = ''
  const h = createHarness({
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-project-manager') {
        seenPrompt = text
        assert.equal(agent._tools.has('team_delegate'), false, 'no organization team tool is mounted')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))
  h.store.appendMessage('dm-emp-project-manager', {
    role: 'employee',
    senderId: 'emp-project-manager',
    senderName: '项目经理',
    text: '上一次的正常回复',
    kind: 'reply',
  })
  h.store.appendMessage('dm-emp-project-manager', {
    role: 'employee',
    senderId: 'emp-project-manager',
    senderName: '项目经理',
    text: '旧的历史确认',
    kind: 'ack',
  })
  h.store.appendMessage('dm-emp-project-manager', {
    role: 'employee',
    senderId: 'emp-backend',
    senderName: '后端开发',
    text: '旧的后端消息',
    kind: 'reply',
  })

  const job = h.orchestrator.dispatch('dm-emp-project-manager', '@后端开发 请处理')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-project-manager'])
  assert.equal(h.store.getEmployee('emp-backend').sessionId, null)
  assert.equal(h.live.size, 1)

  // The prompt keeps the employee's own history but drops legacy acks and
  // messages authored by other employees in a 1:1 chat.
  assert.match(seenPrompt, /私聊（1:1）/)
  assert.match(seenPrompt, /上一次的正常回复/)
  assert.doesNotMatch(seenPrompt, /旧的历史确认/)
  assert.doesNotMatch(seenPrompt, /旧的后端消息/)
  assert.doesNotMatch(seenPrompt, /team_delegate|委派/)

  // Legacy ack records remain stored for the browser to hide; dispatch appends
  // neither a new acknowledgement nor another employee's reply.
  const messages = chatMessages(h, 'dm-emp-project-manager')
  assert.equal(messages.filter((message) => message.kind === 'ack').length, 1)
  const created = messages.slice(3)
  assert.deepEqual(
    created.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
  )
  assert.ok(created.every((message) => (
    message.role === 'user' || message.senderId === 'emp-project-manager'
  )))
  assert.equal(h.llmStreamCalls.length, 0)
})

test('mounts each employee agent preset and records it on created sessions', async (t) => {
  const mounts = []
  const h = createHarness({
    employees: {
      'emp-frontend': { agentPreset: 'organization-employee' },
    },
    agentPresets: {
      presetForSession: () => null,
      async mount(_agentCtx, presetId) {
        mounts.push(presetId)
      },
    },
  })
  t.after(cleanup(h))

  const frontendJob = h.orchestrator.dispatch('dm-emp-frontend', '测试员工预设')
  assert.equal((await waitJob(h, frontendJob.id)).status, 'done')
  const productJob = h.orchestrator.dispatch('dm-emp-product-manager', '测试默认预设')
  assert.equal((await waitJob(h, productJob.id)).status, 'done')

  assert.deepEqual(mounts, ['organization-employee', 'standard'])
  assert.deepEqual(h.createdMeta.map((meta) => meta.agentPreset), ['organization-employee', 'standard'])
})

test('prefers the preset recorded on an existing session, then the employee preset, then standard', async (t) => {
  const mounts = []
  const h = createHarness({
    employees: {
      'emp-frontend': { agentPreset: 'organization-employee' },
      'emp-ui-designer': { agentPreset: 'organization-employee' },
    },
    agentPresets: {
      presetForSession: (session) => (session?.id === 'session-legacy' ? 'recorded-preset' : null),
      async mount(_agentCtx, presetId) {
        mounts.push(presetId)
      },
    },
  })
  t.after(cleanup(h))
  h.store.setSessionId('emp-frontend', 'session-legacy')
  h.store.setSessionId('emp-ui-designer', 'session-no-record')
  // Simulate a record without a usable preset so the standard fallback runs.
  h.store.getEmployee('emp-operations').agentPreset = ''

  const resumedJob = h.orchestrator.dispatch('dm-emp-frontend', '测试旧会话预设')
  assert.equal((await waitJob(h, resumedJob.id)).status, 'done')
  assert.deepEqual(h.resumed, ['session-legacy'])
  assert.equal(h.createdMeta.length, 0, 'an existing session is resumed, not recreated')
  assert.deepEqual(mounts, ['recorded-preset'])
  assert.equal(
    h.store.getEmployee('emp-frontend').agentPreset,
    'organization-employee',
    'the recorded session preset wins without rewriting employee config',
  )

  // A resumed session with no recorded preset uses the employee configuration.
  const resumedWithoutRecord = h.orchestrator.dispatch('dm-emp-ui-designer', '测试恢复缺省预设')
  assert.equal((await waitJob(h, resumedWithoutRecord.id)).status, 'done')
  assert.deepEqual(h.resumed, ['session-legacy', 'session-no-record'])
  assert.equal(h.createdMeta.length, 0)
  assert.deepEqual(mounts, ['recorded-preset', 'organization-employee'])

  const fallbackJob = h.orchestrator.dispatch('dm-emp-operations', '测试默认回退')
  assert.equal((await waitJob(h, fallbackJob.id)).status, 'done')
  assert.deepEqual(mounts, ['recorded-preset', 'organization-employee', 'standard'])
  assert.equal(h.createdMeta.length, 1)
  assert.equal(h.createdMeta[0].agentPreset, 'standard')
})

test('a failed resume starts a fresh session id and keeps the old session untouched', async (t) => {
  const h = createHarness()
  t.after(cleanup(h))
  h.store.setSessionId('emp-product-manager', 'corrupt-old-session')
  h.ctx.agents.resume = async (options) => {
    h.resumed.push(options.resumeSessionId)
    throw new Error('corrupt session log')
  }

  const job = h.orchestrator.dispatch('dm-emp-product-manager', '恢复失败后继续')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(h.resumed, ['corrupt-old-session'])
  assert.equal(h.created.length, 1)
  assert.notEqual(h.created[0], 'corrupt-old-session')
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, h.created[0])
  assert.equal(h.live.has(h.created[0]), true)
  assert.equal(h.live.has('corrupt-old-session'), false)
  assert.match(h.store.snapshot().chats.find((chat) => chat.id === 'dm-emp-product-manager')
    .messages.at(-1).text, /产品经理 已处理/)
})

test('resetEmployeeSession disposes the handle and starts a new session with the new preset', async (t) => {
  const mounts = []
  const h = createHarness({
    agentPresets: {
      presetForSession: () => null,
      async mount(_agentCtx, presetId) {
        mounts.push(presetId)
      },
    },
  })
  t.after(cleanup(h))

  const firstJob = h.orchestrator.dispatch('dm-emp-product-manager', '第一次会话')
  assert.equal((await waitJob(h, firstJob.id)).status, 'done')
  const firstSession = h.store.getEmployee('emp-product-manager').sessionId
  assert.ok(firstSession)
  assert.equal(h.live.has(firstSession), true)

  h.store.saveEmployee({ id: 'emp-product-manager', agentPreset: 'organization-employee' })
  await h.orchestrator.resetEmployeeSession('emp-product-manager')
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, null)
  assert.deepEqual(h.disposedSessions, [firstSession])
  assert.equal(h.live.has(firstSession), false)

  const secondJob = h.orchestrator.dispatch('dm-emp-product-manager', '第二次会话')
  assert.equal((await waitJob(h, secondJob.id)).status, 'done')
  const secondSession = h.store.getEmployee('emp-product-manager').sessionId
  assert.ok(secondSession)
  assert.notEqual(secondSession, firstSession)
  assert.deepEqual(h.createdMeta.map((meta) => meta.agentPreset), ['standard', 'organization-employee'])
  assert.deepEqual(mounts, ['standard', 'organization-employee'])
})

test('resetEmployeeSession keeps the session when disposing the live handle fails', async (t) => {
  const h = createHarness()
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-product-manager', '创建待重置会话')
  assert.equal((await waitJob(h, job.id)).status, 'done')
  const sessionId = h.store.getEmployee('emp-product-manager').sessionId
  assert.ok(sessionId)

  const liveHandle = h.live.get(sessionId)
  liveHandle.dispose = async () => {
    throw new Error('dispose failed')
  }
  await assert.rejects(
    h.orchestrator.resetEmployeeSession('emp-product-manager'),
    /dispose failed/,
  )
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, sessionId)
  assert.equal(h.live.has(sessionId), true)

  liveHandle.dispose = async () => {
    h.live.delete(sessionId)
    h.disposedSessions.push(sessionId)
  }
  await h.orchestrator.resetEmployeeSession('emp-product-manager')
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, null)
  assert.deepEqual(h.disposedSessions, [sessionId])
})

test('resetEmployeeSession is a no-op without a session and rejects a busy employee', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const h = createHarness({
    respond({ employee, text }) {
      if (employee?.id === 'emp-backend' && text.includes('用户消息：占住后端')) {
        entered()
        return gate.then(() => '后端任务完成')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  // No session yet: nothing to dispose or clear.
  await h.orchestrator.resetEmployeeSession('emp-product-manager')
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, null)
  assert.deepEqual(h.disposedSessions, [])
  await assert.rejects(
    h.orchestrator.resetEmployeeSession('emp-missing'),
    (error) => error.status === 404 && error.code === 'ORG_NOT_FOUND',
  )

  const job = h.orchestrator.dispatch('dm-emp-backend', '占住后端')
  await arrived
  const sessionId = h.store.getEmployee('emp-backend').sessionId
  assert.ok(sessionId)
  await assert.rejects(
    h.orchestrator.resetEmployeeSession('emp-backend'),
    (error) => error.status === 409 && error.code === 'ORG_EMPLOYEE_BUSY',
  )
  assert.equal(h.store.getEmployee('emp-backend').sessionId, sessionId)
  assert.equal(h.live.has(sessionId), true)

  release()
  assert.equal((await waitJob(h, job.id)).status, 'done')
})

test('passes image attachments to the employee prompt', async (t) => {
  const agentContents = []
  const h = createHarness({
    respond({ message }) {
      agentContents.push(message.content)
      return '已看到图片'
    },
  })
  t.after(cleanup(h))

  const ref = {
    attachmentId: 'att-image-1',
    mediaType: 'image/png',
    bytes: 3,
    width: 1,
    height: 1,
    name: 'shot.png',
  }
  const job = h.orchestrator.dispatch('dm-emp-project-manager', '', [ref])
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')

  const messages = chatMessages(h, 'dm-emp-project-manager')
  assert.deepEqual(
    messages.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'reply'],
  )
  assert.equal(messages[0].text, '[图片]')
  assert.deepEqual(messages[0].attachments, [ref])
  assert.equal(messages[1].text, '已看到图片')

  assert.equal(agentContents.length, 1)
  assert.equal(agentContents[0][0].type, 'image')
  assert.equal(agentContents[0][0].attachment.attachmentId, 'att-image-1')
  assert.equal(agentContents[0][1].type, 'text')
  assert.match(agentContents[0][1].text, /用户消息：\[图片\]/)
  assert.equal(h.llmStreamCalls.length, 0)
})

test('passes image attachments to router planning and worker prompts', async (t) => {
  const agentContents = []
  const h = createHarness({
    respond({ message, ...rest }) {
      agentContents.push(message.content)
      return baseRespond(rest)
    },
  })
  t.after(cleanup(h))

  const ref = {
    attachmentId: 'att-image-1',
    mediaType: 'image/png',
    bytes: 3,
    width: 1,
    height: 1,
    name: 'shot.png',
  }
  const job = h.orchestrator.dispatch('group-main', '请团队完成登录功能', [ref])
  assert.equal((await waitJob(h, job.id)).status, 'done')

  assert.equal(agentContents.length, 4, 'planner + two workers + synthesis')
  for (const content of agentContents.slice(0, 3)) {
    assert.equal(content[0].type, 'image')
    assert.equal(content[0].attachment.attachmentId, 'att-image-1')
    assert.equal(content[1].type, 'text')
  }
  const prompts = agentContents.slice(0, 3).map((content) => content[1].text)
  assert.ok(prompts.some((text) => text.includes('输出格式：')), 'router planning prompt carries the image')
  assert.equal(prompts.filter((text) => text.includes('工单说明：')).length, 2)

  // The router synthesis turn only summarizes worker text; it carries no image blocks.
  const synthesis = agentContents[3]
  assert.equal(synthesis[0].type, 'text')
  assert.match(synthesis[0].text, /团队成员结果：/)
})

test('mounts employee MCP servers on new sessions and skips the runtime without configs', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: {
      'emp-frontend': { mcpServers: [mcpStdio('fs'), mcpHttp('api')] },
    },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-frontend', '测试 MCP 挂载')
  assert.equal((await waitJob(h, job.id)).status, 'done')
  const sessionId = h.store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)

  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.mount[0].ctx, h.ctx)
  assert.equal(runtime.calls.mount[0].agent, h.live.get(sessionId).agent)
  assert.deepEqual(runtime.calls.mount[0].servers, [mcpStdio('fs'), mcpHttp('api')])
  assert.equal(runtime.calls.validate.length, 0, 'dispatch does not run save-time validation')
  assert.equal(runtime.calls.disposed.length, 0)

  // Reusing the live agent does not mount the same servers twice.
  const repeat = h.orchestrator.dispatch('dm-emp-frontend', '再次使用会话')
  assert.equal((await waitJob(h, repeat.id)).status, 'done')
  assert.equal(runtime.calls.mount.length, 1)

  // An employee without MCP config never touches the runtime.
  const plain = h.orchestrator.dispatch('dm-emp-product-manager', '无 MCP 员工')
  assert.equal((await waitJob(h, plain.id)).status, 'done')
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.validate.length, 0)
})

test('mounts MCP servers when resuming an existing employee session', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))
  h.store.setSessionId('emp-frontend', 'session-existing')

  const job = h.orchestrator.dispatch('dm-emp-frontend', '恢复会话并挂载')
  assert.equal((await waitJob(h, job.id)).status, 'done')
  assert.deepEqual(h.resumed, ['session-existing'])
  assert.equal(h.created.length, 0)
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.mount[0].agent, h.live.get('session-existing').agent)
  assert.deepEqual(runtime.calls.mount[0].servers, [mcpStdio('fs')])
  assert.equal(h.store.getEmployee('emp-frontend').sessionId, 'session-existing')
})

test('mounts MCP once while the employee agent creation is in flight', async (t) => {
  let releaseCreate
  const createGate = new Promise((resolve) => {
    releaseCreate = resolve
  })
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))
  const originalCreate = h.ctx.agents.create
  h.ctx.agents.create = async (options) => {
    await createGate
    return originalCreate(options)
  }

  const first = h.orchestrator.openEmployee('emp-frontend')
  const second = h.orchestrator.openEmployee('emp-frontend')
  releaseCreate()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.sessionId, b.sessionId)
  assert.equal(h.created.length, 1)
  assert.equal(h.live.size, 1)
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.mount[0].agent, h.live.get(a.sessionId).agent)
  assert.deepEqual(runtime.calls.mount[0].servers, [mcpStdio('fs')])
})

test('a failing MCP mount does not reject concurrent ensure callers', async (t) => {
  let rejectMount
  const mountGate = new Promise((_, reject) => {
    rejectMount = () => reject(new Error('mount boom'))
  })
  let mountEntered
  const entered = new Promise((resolve) => {
    mountEntered = resolve
  })
  const runtime = createMcpRuntime({
    mount: () => {
      mountEntered()
      return mountGate
    },
  })
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const first = h.orchestrator.openEmployee('emp-frontend')
  await entered
  // The session exists and the first MCP mount is still in flight.
  const second = h.orchestrator.openEmployee('emp-frontend')
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(h.live.size, 1)

  rejectMount()
  const [a, b] = await Promise.all([first, second])
  assert.ok(a.sessionId)
  assert.equal(a.sessionId, b.sessionId)
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(h.live.has(a.sessionId), true)
  const warning = h.logs.find((entry) => entry.level === 'warn'
    && entry.args.join(' ').includes('初始化员工 前端开发 的 MCP 失败'))
  assert.ok(warning, `expected a mount failure warning, got ${JSON.stringify(h.logs)}`)
  assert.match(warning.args.join(' '), /mount boom/)
})

test('a MCP mount failure is logged without blocking the employee turn', async (t) => {
  const runtime = createMcpRuntime({
    mount: () => {
      throw new Error('mcp mount boom')
    },
  })
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-frontend', '挂载失败也要回复')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const sessionId = h.store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)
  assert.equal(h.live.has(sessionId), true)
  assert.match(chatMessages(h, 'dm-emp-frontend').at(-1).text, /前端开发 已处理/)
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.disposed.length, 0)
  const warning = h.logs.find((entry) => entry.level === 'warn'
    && entry.args.join(' ').includes('初始化员工 前端开发 的 MCP 失败'))
  assert.ok(warning, `expected a mount failure warning, got ${JSON.stringify(h.logs)}`)
  assert.match(warning.args.join(' '), /mcp mount boom/)
})

test('logs per-server MCP warnings returned by the runtime', async (t) => {
  const runtime = createMcpRuntime({
    warnings: [{ serverName: 'fs', error: 'connection refused' }],
  })
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-frontend', '测试 MCP 告警')
  assert.equal((await waitJob(h, job.id)).status, 'done')
  assert.equal(runtime.calls.mount.length, 1)
  const warning = h.logs.find((entry) => entry.level === 'warn'
    && entry.args.join(' ').includes('MCP 服务器「fs」初始化失败'))
  assert.ok(warning, `expected a per-server warning, got ${JSON.stringify(h.logs)}`)
  assert.match(warning.args.join(' '), /前端开发/)
  assert.match(warning.args.join(' '), /connection refused/)
})

test('validateMcpServers skips empty lists and wraps runtime validation errors', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({ mcpRuntime: runtime })
  t.after(cleanup(h))

  await h.orchestrator.validateMcpServers([])
  await h.orchestrator.validateMcpServers(undefined)
  assert.equal(runtime.calls.validate.length, 0, 'empty lists never reach runtime.validate')

  const configs = [mcpStdio('fs')]
  await h.orchestrator.validateMcpServers(configs)
  assert.deepEqual(runtime.calls.validate, [configs])

  runtime.validateImpl = () => {
    throw new Error('bad schema')
  }
  await assert.rejects(
    h.orchestrator.validateMcpServers(configs),
    (error) => error.status === 400
      && error.code === 'ORG_BAD_MCP'
      && /MCP 配置无效：bad schema/.test(error.message),
  )
  assert.equal(runtime.calls.validate.length, 2)

  // An OrgError raised by the runtime (for example MCP unavailable) passes through.
  runtime.validateImpl = () => {
    throw new OrgError('MCP 不可用', 503, 'ORG_MCP_UNAVAILABLE')
  }
  await assert.rejects(
    h.orchestrator.validateMcpServers(configs),
    (error) => error.status === 503 && error.code === 'ORG_MCP_UNAVAILABLE',
  )
})

test('reloadEmployeeSession keeps the session id, releases MCP and re-mounts new servers on resume', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const first = h.orchestrator.dispatch('dm-emp-frontend', '第一次 MCP 会话')
  assert.equal((await waitJob(h, first.id)).status, 'done')
  const sessionId = h.store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)
  const firstAgent = h.live.get(sessionId).agent
  assert.equal(runtime.calls.mount.length, 1)
  assert.equal(runtime.calls.mount[0].agent, firstAgent)

  h.store.saveEmployee({ id: 'emp-frontend', mcpServers: [mcpHttp('api')] })
  await h.orchestrator.reloadEmployeeSession('emp-frontend')
  assert.equal(h.store.getEmployee('emp-frontend').sessionId, sessionId, 'reload keeps the DSH session id')
  assert.equal(h.live.has(sessionId), false)
  assert.deepEqual(h.disposedSessions, [sessionId])
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(runtime.calls.disposed.length, 1)

  const second = h.orchestrator.dispatch('dm-emp-frontend', '第二次 MCP 会话')
  assert.equal((await waitJob(h, second.id)).status, 'done')
  assert.deepEqual(h.resumed, [sessionId])
  assert.equal(h.created.length, 1)
  assert.equal(h.store.getEmployee('emp-frontend').sessionId, sessionId)
  const secondAgent = h.live.get(sessionId).agent
  assert.notEqual(secondAgent, firstAgent)
  assert.equal(runtime.calls.mount.length, 2)
  assert.equal(runtime.calls.mount[1].agent, secondAgent)
  assert.deepEqual(runtime.calls.mount[1].servers, [mcpHttp('api')])
  assert.equal(runtime.calls.mount[1].disposeCount, 0)
  assert.match(chatMessages(h, 'dm-emp-frontend').at(-1).text, /前端开发 已处理/)
})

test('reloadEmployeeSession rejects a busy employee and keeps MCP attached', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: { 'emp-backend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
    respond({ employee, text }) {
      if (employee?.id === 'emp-backend' && text.includes('用户消息：占住后端')) {
        entered()
        return gate.then(() => '后端任务完成')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-backend', '占住后端')
  await arrived
  const sessionId = h.store.getEmployee('emp-backend').sessionId
  assert.ok(sessionId)
  assert.equal(runtime.calls.mount.length, 1)

  await assert.rejects(
    h.orchestrator.reloadEmployeeSession('emp-backend'),
    (error) => error.status === 409 && error.code === 'ORG_EMPLOYEE_BUSY',
  )
  assert.equal(h.store.getEmployee('emp-backend').sessionId, sessionId)
  assert.equal(h.live.has(sessionId), true)
  assert.equal(runtime.calls.mount[0].disposeCount, 0)
  assert.equal(runtime.calls.disposed.length, 0)

  release()
  assert.equal((await waitJob(h, job.id)).status, 'done')
  await h.orchestrator.reloadEmployeeSession('emp-backend')
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(h.store.getEmployee('emp-backend').sessionId, sessionId)
})

test('reloadEmployeeSession rejects a worker still participating in a router job', async (t) => {
  let releaseBackend
  const backendGate = new Promise((resolve) => {
    releaseBackend = resolve
  })
  let enteredBackend
  const backendEntered = new Promise((resolve) => {
    enteredBackend = resolve
  })
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: {
      'emp-frontend': { mcpServers: [mcpStdio('fs')] },
      'emp-backend': { mcpServers: [mcpStdio('be')] },
    },
    mcpRuntime: runtime,
    respond({ employee, text }) {
      if (employee?.id === 'emp-backend' && text.includes('工单说明：')) {
        enteredBackend()
        return backendGate.then(() => '后端已完成工单。')
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '请团队完成登录功能')
  await backendEntered
  // The frontend worker has finished its own turn, but the router job still owns it.
  await waitFor(
    () => !h.orchestrator.isEmployeeBusy('emp-frontend')
      && h.orchestrator.employeeInActiveJob('emp-frontend'),
    'frontend worker turn to finish inside the router job',
  )
  const frontendSession = h.store.getEmployee('emp-frontend').sessionId
  assert.ok(frontendSession)
  const frontendMount = runtime.calls.mount.find(
    (entry) => entry.agent === h.live.get(frontendSession).agent,
  )
  assert.ok(frontendMount)

  await assert.rejects(
    h.orchestrator.reloadEmployeeSession('emp-frontend'),
    (error) => error.status === 409 && error.code === 'ORG_EMPLOYEE_BUSY',
  )
  assert.equal(frontendMount.disposeCount, 0)
  assert.equal(h.store.getEmployee('emp-frontend').sessionId, frontendSession)

  releaseBackend()
  assert.equal((await waitJob(h, job.id)).status, 'done')
  assert.equal(h.orchestrator.employeeInActiveJob('emp-frontend'), false)
  await h.orchestrator.reloadEmployeeSession('emp-frontend')
  assert.equal(frontendMount.disposeCount, 1)
})

test('resetEmployeeSession releases MCP attachments and remounts them on the next session', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: { 'emp-product-manager': { mcpServers: [mcpHttp('api')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const first = h.orchestrator.dispatch('dm-emp-product-manager', '第一次会话')
  assert.equal((await waitJob(h, first.id)).status, 'done')
  const firstSession = h.store.getEmployee('emp-product-manager').sessionId
  assert.ok(firstSession)
  assert.equal(runtime.calls.mount.length, 1)

  h.store.saveEmployee({ id: 'emp-product-manager', agentPreset: 'organization-employee' })
  await h.orchestrator.resetEmployeeSession('emp-product-manager')
  assert.equal(h.store.getEmployee('emp-product-manager').sessionId, null)
  assert.equal(h.live.has(firstSession), false)
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(runtime.calls.disposed.length, 1)

  const second = h.orchestrator.dispatch('dm-emp-product-manager', '第二次会话')
  assert.equal((await waitJob(h, second.id)).status, 'done')
  const secondSession = h.store.getEmployee('emp-product-manager').sessionId
  assert.ok(secondSession)
  assert.notEqual(secondSession, firstSession)
  assert.equal(runtime.calls.mount.length, 2)
  assert.deepEqual(runtime.calls.mount[1].servers, [mcpHttp('api')])
  assert.match(chatMessages(h, 'dm-emp-product-manager').at(-1).text, /产品经理 已处理/)
})

test('employeeDeleted waits for an in-flight MCP mount before disposing its handle', async (t) => {
  let releaseMount
  const mountGate = new Promise((resolve) => {
    releaseMount = resolve
  })
  let mountEntered
  const entered = new Promise((resolve) => {
    mountEntered = resolve
  })
  const runtime = createMcpRuntime({
    mount: (record) => {
      mountEntered()
      return mountGate.then(() => ({
        warnings: [],
        async dispose() {
          record.disposeCount += 1
        },
      }))
    },
  })
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const opening = h.orchestrator.openEmployee('emp-frontend')
  await entered
  const sessionId = h.store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)
  assert.equal(runtime.calls.mount.length, 1)

  // The deletion starts while the mount is still in flight; it must wait for
  // the mount to settle and then dispose the handle it produces.
  const deleting = h.orchestrator.employeeDeleted('emp-frontend', sessionId)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(runtime.calls.mount[0].disposeCount, 0)
  assert.equal(h.live.has(sessionId), true)

  releaseMount()
  const [opened] = await Promise.all([opening, deleting])
  assert.equal(opened.sessionId, sessionId)
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(h.live.has(sessionId), false)
  assert.deepEqual(h.disposedSessions, [sessionId])
})

test('employeeDeleted releases MCP attachments and the session handle', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: { 'emp-frontend': { mcpServers: [mcpStdio('fs')] } },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-frontend', '创建待删除员工会话')
  assert.equal((await waitJob(h, job.id)).status, 'done')
  const sessionId = h.store.getEmployee('emp-frontend').sessionId
  assert.ok(sessionId)
  assert.equal(runtime.calls.mount.length, 1)

  await h.orchestrator.employeeDeleted('emp-frontend', sessionId)
  assert.equal(runtime.calls.mount[0].disposeCount, 1)
  assert.equal(runtime.calls.disposed.length, 1)
  assert.equal(h.live.has(sessionId), false)
  assert.deepEqual(h.disposedSessions, [sessionId])
})

test('dispose releases every MCP attachment before agent handles', async (t) => {
  const runtime = createMcpRuntime()
  const h = createHarness({
    employees: {
      'emp-frontend': { mcpServers: [mcpStdio('fs')] },
      'emp-backend': { mcpServers: [mcpHttp('api')] },
    },
    mcpRuntime: runtime,
  })
  t.after(cleanup(h))

  const frontend = h.orchestrator.dispatch('dm-emp-frontend', '前端')
  const backend = h.orchestrator.dispatch('dm-emp-backend', '后端')
  assert.equal((await waitJob(h, frontend.id)).status, 'done')
  assert.equal((await waitJob(h, backend.id)).status, 'done')
  assert.equal(runtime.calls.mount.length, 2)
  assert.equal(runtime.calls.disposed.length, 0)

  await h.orchestrator.dispose()
  assert.equal(runtime.calls.disposed.length, 2)
  assert.ok(runtime.calls.mount.every((entry) => entry.disposeCount === 1))
  assert.equal(h.live.size, 0)
})
