import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createOrganizationStore } from '../src/store.js'
import { createOrganizationOrchestrator } from '../src/orchestrator.js'
import { customProviderId } from '../src/contracts.js'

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

function defaultAckRespond() {
  return '需求明确。我准备先确认任务要点并开始处理。'
}

function createHarness({
  respond = baseRespond,
  ackRespond = defaultAckRespond,
  employees = {},
  taskTimeoutMs = 0,
  defaultPermissionPreset = null,
  agentPresets = null,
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
  const ackRequests = []
  const modelSelections = []
  const titles = []
  const attached = []
  const appliedPresets = []
  let turnSequence = 0

  const workspace = {
    path: 'F:/weixin_app',
    async attachSession(sessionId) {
      attached.push(sessionId)
    },
  }

  function createFakeAgent(options, isResume) {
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

  async function insertAgent(options, isResume) {
    if (live.has(options.sessionId)) {
      throw new Error(`agent "${options.sessionId}" is already registered`)
    }
    const { agent, setupCtx } = createFakeAgent(options, isResume)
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
        return insertAgent(options, false)
      },
      async resume(options) {
        resumed.push(options.resumeSessionId)
        return insertAgent({
          ...options,
          sessionId: options.resumeSessionId,
        }, true)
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
        ackRequests.push(options)
        const text = await ackRespond(options)
        yield { type: 'text-delta', index: 0, text: String(text ?? '') }
        yield { type: 'finish', reason: { kind: 'stop' } }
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
    logger: { warn() {}, info() {}, error() {} },
    taskTimeoutMs,
  })
  turnSequence += 0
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
    ackRequests,
    modelSelections,
    titles,
    attached,
    appliedPresets,
    turnSequence,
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
  const h = createHarness()
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '请团队完成登录功能')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned.sort(), ['emp-backend', 'emp-frontend'])
  assert.deepEqual(finished.taskTitles, ['实现登录页面', '实现登录接口'])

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
    assert.ok(agent._tools.get('team_delegate'), 'team_delegate tool is registered')
    const section = agent._sections.get('organization:employee')
    assert.equal(typeof section.text, 'function')
    const prompt = section.text()
    assert.match(prompt, /工作职责：/)
    assert.match(prompt, /汇报上级：/)
  }

  assert.ok(h.titles.some((entry) => entry.sessionId === frontend.sessionId && entry.title.includes('前端开发')))
  assert.ok(h.attached.includes(frontend.sessionId))
  assert.ok(h.attached.includes(backend.sessionId))

  const messages = chatMessages(h, 'group-main')
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[0].text, '请团队完成登录功能')
  const ack = messages.find((message) => message.kind === 'ack')
  assert.ok(ack, 'router acknowledges the message before planning')
  assert.equal(ack.senderId, 'emp-project-manager')
  assert.match(ack.text, /需求明确/)
  const plan = messages.find((message) => message.kind === 'plan')
  assert.ok(plan, 'a formatted plan notice is posted')
  assert.ok(messages.indexOf(ack) < messages.indexOf(plan), 'ack precedes the plan')
  assert.match(plan.text, /任务分工（项目经理）/)
  assert.match(plan.text, /前端开发 — 实现登录页面/)
  assert.match(plan.text, /后端开发 — 实现登录接口/)
  for (const message of messages) {
    assert.ok(!message.text.includes('"tasks"'), 'router planning JSON must not leak into the chat')
  }
  const employeeTexts = messages.filter((message) => message.role === 'employee').map((message) => message.text)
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
  assert.equal(messages.length, 3)
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[1].kind, 'ack')
  assert.equal(messages[1].senderId, 'emp-frontend')
  assert.equal(messages[2].role, 'employee')
  assert.equal(messages[2].kind, 'reply')
  assert.ok(messages[2].text.includes('前端开发 已处理：@前端开发 请检查按钮样式'))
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
  assert.equal(messages.length, 3)
  assert.equal(messages[1].kind, 'ack')
  assert.equal(messages[1].senderId, 'emp-product-manager')
  assert.equal(messages[2].role, 'employee')
  assert.equal(messages[2].kind, 'reply')
  assert.ok(messages[2].text.includes('产品经理 已处理：请写一份需求提纲'))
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
  assert.equal(messages.length, 3)
  assert.equal(messages[1].kind, 'ack')
  assert.equal(messages[2].role, 'employee')
  assert.equal(messages[2].kind, 'reply')
  assert.ok(messages[2].text.includes('项目经理 已处理：你好，介绍一下团队'))
  assert.ok(!messages.some((message) => message.kind === 'plan'))
})

test('team_delegate runs a nested worker in a group chat even when the caller has a custom API key', async (t) => {
  const h = createHarness({
    employees: {
      'emp-frontend': {
        apiKey: 'sk-test-frontend',
        model: 'frontend-model',
        orgPermissions: { delegation: 'custom', delegateTo: ['emp-backend'], chatVisibility: 'all' },
      },
    },
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-frontend') {
        const tool = agent._tools.get('team_delegate')
        assert.ok(tool, 'team_delegate is available to the employee')
        const result = tool.execute(
          {
            employeeId: 'emp-backend',
            title: '提供接口字段',
            task: '请给出登录接口的字段定义。',
          },
          { agent },
        )
        return result.then((value) => (value.ok
          ? `前端已派单：${value.employeeName}（${value.title}），dispatched=${value.dispatched}`
          : `委派失败：${value.error}`))
      }
      if (employee?.id === 'emp-backend' && text.includes('请直接完成你负责的部分')) {
        return '后端接口字段：username, password'
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))
  h.orchestrator.employeeSaved('emp-frontend')

  const job = h.orchestrator.dispatch('group-main', '@前端开发 请完成登录页并确认接口字段')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.deepEqual(finished.assigned, ['emp-frontend', 'emp-backend'])
  assert.ok(h.store.getEmployee('emp-backend').sessionId, 'nested backend session is created')

  assert.equal(h.adapters.length, 1)
  const frontendProvider = customProviderId('ws-test', 'emp-frontend')
  assert.deepEqual(h.adapters[0].providers, [frontendProvider])
  assert.equal(h.ackRequests.length, 1)
  assert.equal(h.ackRequests[0].provider, frontendProvider)
  assert.equal(h.ackRequests[0].model, 'frontend-model')
  assert.equal('reasoningEffort' in h.ackRequests[0], false)
  const frontendSession = h.store.getEmployee('emp-frontend').sessionId
  const frontendSelection = h.modelSelections.find((entry) => entry.sessionId === frontendSession)
  assert.deepEqual(frontendSelection.selection, {
    provider: frontendProvider,
    model: 'frontend-model',
  })
  assert.equal('reasoningEffort' in frontendSelection.selection, false)

  const messages = chatMessages(h, 'group-main')
  const texts = messages.map((message) => message.text)
  assert.ok(texts.some((text) => text.includes('后端接口字段：username, password')))
  assert.ok(texts.some((text) => text.includes('前端已派单：后端开发（提供接口字段），dispatched=true')))
  const frontendReply = messages.find((message) => (
    message.role === 'employee' && message.senderId === 'emp-frontend' && message.kind === 'reply'
  ))
  assert.ok(frontendReply)
  const backendReply = messages.find((message) => (
    message.role === 'employee' && message.senderId === 'emp-backend' && message.kind === 'reply'
  ))
  assert.ok(backendReply)
})

test('employee depth=0 blocks nested delegation and reports the limit as a tool error', async (t) => {
  const h = createHarness({
    employees: {
      'emp-frontend': {
        subagentDepth: 0,
        orgPermissions: { delegation: 'custom', delegateTo: ['emp-backend'], chatVisibility: 'all' },
      },
    },
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-frontend') {
        const tool = agent._tools.get('team_delegate')
        return tool.execute(
          { employeeId: 'emp-backend', title: '接口', task: '给出接口定义。' },
          { agent },
        ).then((value) => (value.ok ? '意外成功' : `委派失败：${value.error}`))
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@前端开发 请自己完成')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  assert.equal(h.store.getEmployee('emp-backend').sessionId, null)
  const reply = chatMessages(h, 'group-main')
    .find((message) => (
      message.role === 'employee' && message.senderId === 'emp-frontend' && message.kind === 'reply'
    ))
  assert.ok(reply)
  assert.match(reply.text, /委派失败：已达到 前端开发 的子任务深度上限。/)
})

test('employee subagentCount limits how many direct children one turn can delegate to', async (t) => {
  const h = createHarness({
    employees: {
      'emp-frontend': {
        subagentDepth: 2,
        subagentCount: 1,
        orgPermissions: {
          delegation: 'custom',
          delegateTo: ['emp-backend', 'emp-ui-designer'],
          chatVisibility: 'all',
        },
      },
    },
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-frontend') {
        const tool = agent._tools.get('team_delegate')
        return tool.execute(
          { employeeId: 'emp-backend', title: '接口', task: '给出接口定义。' },
          { agent },
        ).then((first) => tool.execute(
          { employeeId: 'emp-ui-designer', title: '样式', task: '给出按钮样式。' },
          { agent },
        ).then((second) => JSON.stringify({ first, second })))
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@前端开发 请自己完成')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const reply = chatMessages(h, 'group-main')
    .find((message) => (
      message.role === 'employee' && message.senderId === 'emp-frontend' && message.kind === 'reply'
    ))
  assert.ok(reply)
  const delegated = JSON.parse(reply.text)
  assert.equal(delegated.first.ok, true)
  assert.equal(delegated.second.ok, false)
  assert.match(delegated.second.error, /已达到 前端开发 的子任务数量上限（1）。/)
  assert.ok(h.store.getEmployee('emp-backend').sessionId)
  assert.equal(h.store.getEmployee('emp-ui-designer').sessionId, null)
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

test('reports delegation allows direct reports but rejects indirect reports', async (t) => {
  const h = createHarness({
    employees: {
      'emp-project-manager': {
        orgPermissions: { delegation: 'reports', delegateTo: [], chatVisibility: 'all' },
      },
    },
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-project-manager') {
        const tool = agent._tools.get('team_delegate')
        return tool.execute(
          { employeeId: 'emp-product-manager', title: '需求拆解', task: '请拆解这个需求。' },
          { agent },
        ).then((first) => tool.execute(
          { employeeId: 'emp-frontend', title: '直接实现', task: '请直接实现。' },
          { agent },
        ).then((second) => JSON.stringify({ first, second })))
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('group-main', '@项目经理 请安排工作')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const reply = chatMessages(h, 'group-main')
    .find((message) => (
      message.role === 'employee' && message.senderId === 'emp-project-manager' && message.kind === 'reply'
    ))
  assert.ok(reply)
  const delegated = JSON.parse(reply.text)
  assert.equal(delegated.first.ok, true)
  assert.equal(delegated.second.ok, false)
  assert.match(delegated.second.error, /不允许向 前端开发 派活/)
  assert.equal(h.store.getEmployee('emp-frontend').sessionId, null)
})

test('@所有人 only targets employees allowed to access the group chat', async (t) => {
  const h = createHarness({
    employees: {
      'emp-project-manager': {
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'own' },
      },
      'emp-product-manager': {
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'own' },
      },
      'emp-ui-designer': {
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'own' },
      },
      'emp-operations': {
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'own' },
      },
      'emp-frontend': {
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'own' },
      },
      'emp-backend': {
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'groups' },
      },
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
  const ack = messages.find((message) => message.kind === 'ack')
  assert.ok(ack, 'the only eligible employee acknowledges the @all message')
  assert.equal(ack.senderId, 'emp-backend')
  assert.ok(messages.indexOf(ack) < messages.findIndex((message) => message.kind === 'reply'))

  assert.throws(
    () => h.orchestrator.dispatch(group.id, '@前端开发 你好'),
    (error) => error.status === 403 && /没有该群聊的访问权限/.test(error.message),
  )
})

test('sends an immediate acknowledgement before the employee starts the work', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const h = createHarness({
    respond({ text }) {
      if (text.includes('用户消息：测试即时确认')) {
        entered()
        return gate.then(() => '任务已完成')
      }
      return '无关回复'
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-project-manager', '测试即时确认')
  await arrived
  const during = chatMessages(h, 'dm-emp-project-manager')
  assert.equal(during.length, 2)
  assert.equal(during[0].role, 'user')
  assert.equal(during[1].kind, 'ack')
  assert.equal(during[1].senderId, 'emp-project-manager')
  assert.equal(during[1].jobId, job.id)
  assert.equal(h.orchestrator.listJobs().find((item) => item.id === job.id).status, 'running')

  assert.equal(h.ackRequests.length, 1)
  const ackOptions = h.ackRequests[0]
  assert.equal(ackOptions.provider, 'deepseek-official')
  assert.equal(ackOptions.model, 'deepseek-flash')
  assert.equal(ackOptions.reasoningEffort, 'low')
  const ackInput = ackOptions.messages[0].content[0].text
  assert.match(ackInput, /需求明确/)
  assert.match(ackInput, /需求需确认/)
  assert.match(ackInput, /准备做什么/)
  assert.match(ackInput, /测试即时确认/)

  release()
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const after = chatMessages(h, 'dm-emp-project-manager')
  assert.equal(after.length, 3)
  assert.equal(after[1].kind, 'ack')
  assert.equal(after[2].kind, 'reply')
  assert.equal(after[2].text, '任务已完成')
})

test('queues messages and acknowledges each one while the previous work is still running', async (t) => {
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
  await waitFor(
    () => chatMessages(h, 'dm-emp-project-manager').filter((message) => message.kind === 'ack').length >= 2,
    'both acknowledgements',
  )
  const acks = chatMessages(h, 'dm-emp-project-manager').filter((message) => message.kind === 'ack')
  assert.deepEqual(acks.map((message) => message.jobId).sort(), [first.id, second.id].sort())
  const queued = h.orchestrator.listJobs().find((item) => item.id === second.id)
  assert.equal(queued.status, 'queued')
  assert.equal(queued.taskTitles[0], '第二条消息')

  release()
  assert.equal((await waitJob(h, first.id)).status, 'done')
  assert.equal((await waitJob(h, second.id)).status, 'done')
  const messages = chatMessages(h, 'dm-emp-project-manager')
  assert.deepEqual(
    messages.filter((message) => message.kind === 'reply').map((message) => message.text),
    ['第一条完成', '第二条完成'],
  )
  assert.equal(workPrompts.length, 2)
  assert.ok(!workPrompts[0].includes('第二条消息'), 'queued follow-up must not leak into the running job')
  assert.ok(workPrompts[1].includes('第二条消息'))
})

test('falls back to a deterministic acknowledgement when the acknowledgement call fails', async (t) => {
  const h = createHarness({
    ackRespond() {
      throw new Error('确认模型暂时不可用')
    },
  })
  t.after(cleanup(h))

  const job = h.orchestrator.dispatch('dm-emp-project-manager', '请处理一下')
  const finished = await waitJob(h, job.id)
  assert.equal(finished.status, 'done')
  const messages = chatMessages(h, 'dm-emp-project-manager')
  const ack = messages.find((message) => message.kind === 'ack')
  assert.ok(ack)
  assert.equal(ack.senderId, 'emp-project-manager')
  assert.match(ack.text, /收到/)
  assert.equal(messages.at(-1).kind, 'reply')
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
  await waitFor(
    () => chatMessages(h, 'group-main').some((message) => message.kind === 'ack'),
    'group acknowledgement while queued',
  )
  assert.equal(h.orchestrator.listJobs().find((item) => item.id === queued.id).status, 'queued')
  assert.equal(h.orchestrator.isEmployeeBusy('emp-project-manager'), true)

  release()
  assert.equal((await waitJob(h, busy.id)).status, 'done')
  assert.equal((await waitJob(h, queued.id)).status, 'done')
})

test('rejects a delegation to an employee who is busy in another job', async (t) => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let entered
  const arrived = new Promise((resolve) => {
    entered = resolve
  })
  const h = createHarness({
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-backend' && text.includes('用户消息：占住后端')) {
        entered()
        return gate.then(() => '后端任务完成')
      }
      if (employee?.id === 'emp-project-manager' && text.includes('用户消息：@项目经理 请委派后端')) {
        const tool = agent._tools.get('team_delegate')
        return tool.execute(
          { employeeId: 'emp-backend', title: '并行委派', task: '请同时处理。' },
          { agent },
        ).then((value) => JSON.stringify(value))
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const backendJob = h.orchestrator.dispatch('dm-emp-backend', '占住后端')
  await arrived
  const pmJob = h.orchestrator.dispatch('group-main', '@项目经理 请委派后端')
  const pmFinished = await waitJob(h, pmJob.id)
  assert.equal(pmFinished.status, 'done')
  const reply = chatMessages(h, 'group-main')
    .find((message) => message.kind === 'reply' && message.senderId === 'emp-project-manager')
  assert.ok(reply)
  const result = JSON.parse(reply.text)
  assert.equal(result.ok, false)
  assert.match(result.error, /正在处理其他工单/)

  release()
  assert.equal((await waitJob(h, backendJob.id)).status, 'done')
})

test('releases the delegating employee so a follow-up can run while delegated work continues', async (t) => {
  let releaseBackend
  const backendGate = new Promise((resolve) => {
    releaseBackend = resolve
  })
  let enteredBackend
  const backendArrived = new Promise((resolve) => {
    enteredBackend = resolve
  })
  const h = createHarness({
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-project-manager' && text.includes('用户消息：@项目经理 先派单')) {
        const tool = agent._tools.get('team_delegate')
        return tool.execute(
          { employeeId: 'emp-backend', title: '后台任务', task: '请处理后台任务。' },
          { agent },
        ).then((value) => (value.ok ? '已安排后端处理' : `派单失败：${value.error}`))
      }
      if (employee?.id === 'emp-backend' && text.includes('请直接完成你负责的部分')) {
        enteredBackend()
        return backendGate.then(() => '后端后台结果')
      }
      if (employee?.id === 'emp-project-manager' && text.includes('用户消息：@项目经理 后续问题')) {
        return '后续问题已答复'
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))

  const first = h.orchestrator.dispatch('group-main', '@项目经理 先派单')
  await backendArrived
  await waitFor(
    () => chatMessages(h, 'group-main')
      .some((message) => message.kind === 'reply' && message.text === '已安排后端处理'),
    'delegating reply',
  )
  await waitFor(
    () => !h.orchestrator.isEmployeeBusy('emp-project-manager'),
    'project manager session release',
  )
  assert.equal(h.orchestrator.listJobs().find((item) => item.id === first.id).status, 'running')

  const second = h.orchestrator.dispatch('group-main', '@项目经理 后续问题')
  const secondFinished = await waitJob(h, second.id)
  assert.equal(secondFinished.status, 'done')
  assert.ok(chatMessages(h, 'group-main')
    .some((message) => message.kind === 'reply' && message.text === '后续问题已答复'))
  assert.equal(h.orchestrator.listJobs().find((item) => item.id === first.id).status, 'running')

  releaseBackend()
  const firstFinished = await waitJob(h, first.id)
  assert.equal(firstFinished.status, 'done')
  assert.ok(chatMessages(h, 'group-main')
    .some((message) => message.kind === 'reply' && message.text === '后端后台结果'))
  assert.ok(firstFinished.assigned.includes('emp-backend'))
})

test('private chats stay 1:1: mentions and delegation cannot pull in other employees', async (t) => {
  let seenPrompt = ''
  const h = createHarness({
    employees: {
      'emp-project-manager': {
        orgPermissions: { delegation: 'subtree', delegateTo: [], chatVisibility: 'all' },
      },
    },
    respond({ agent, employee, text }) {
      if (employee?.id === 'emp-project-manager') {
        seenPrompt = text
        const tool = agent._tools.get('team_delegate')
        assert.ok(tool, 'team_delegate is still mounted on the employee session')
        return tool.execute(
          { employeeId: 'emp-backend', title: '越权委派', task: '请处理。' },
          { agent },
        ).then((value) => (value.ok ? '意外委派成功' : `委派失败：${value.error}`))
      }
      return baseRespond({ text, employee })
    },
  })
  t.after(cleanup(h))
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

  assert.match(seenPrompt, /私聊（1:1）/)
  assert.doesNotMatch(seenPrompt, /旧的后端消息/)
  const latest = chatMessages(h, 'dm-emp-project-manager').slice(-3)
  assert.deepEqual(
    latest.map((message) => (message.role === 'user' ? 'user' : message.kind)),
    ['user', 'ack', 'reply'],
  )
  assert.ok(latest.every((message) => (
    message.role === 'user' || message.senderId === 'emp-project-manager'
  )))
  assert.match(latest[2].text, /私聊.*不支持委派/)
  assert.equal(h.ackRequests.length, 1)
})

test('mounts the employee agent preset so DSH context compaction applies', async (t) => {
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

  const job = h.orchestrator.dispatch('dm-emp-product-manager', '测试预设挂载')
  assert.equal((await waitJob(h, job.id)).status, 'done')
  assert.deepEqual(mounts, ['organization-employee'])
  assert.equal(h.createdMeta[0].agentPreset, 'organization-employee')
})

test('passes image attachments to the acknowledgement and employee prompt', async (t) => {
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
  assert.equal(messages[0].text, '[图片]')
  assert.deepEqual(messages[0].attachments, [ref])
  assert.equal(messages.at(-1).text, '已看到图片')

  assert.equal(h.ackRequests.length, 1)
  const ackContent = h.ackRequests[0].messages[0].content
  assert.equal(ackContent[0].type, 'image')
  assert.equal(ackContent[0].attachment.attachmentId, 'att-image-1')
  assert.match(ackContent.at(-1).text, /图片/)

  assert.equal(agentContents.length, 1)
  assert.equal(agentContents[0][0].type, 'image')
  assert.equal(agentContents[0][0].attachment.attachmentId, 'att-image-1')
  assert.equal(agentContents[0][1].type, 'text')
  assert.match(agentContents[0][1].text, /用户消息：\[图片\]/)
})
