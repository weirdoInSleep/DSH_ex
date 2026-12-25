import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createOrganizationHost } from '../index.js'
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
      orgPermissions: {
        delegation: 'custom',
        delegateTo: ['emp-backend'],
        chatVisibility: 'groups',
      },
    },
  }))).json()
  assert.equal(alphaSaved.ok, true)
  const alphaFrontend = alphaSaved.state.employees.find((employee) => employee.id === 'emp-frontend')
  assert.equal(alphaFrontend.name, 'Alpha 前端')
  assert.equal(alphaFrontend.permissionPreset, 'workspace-write')
  assert.equal(alphaFrontend.orgPermissions.delegation, 'custom')
  assert.deepEqual(alphaFrontend.orgPermissions.delegateTo, ['emp-backend'])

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
