/**
 * DSH Organization plugin host entry.
 *
 * The plugin is project-scoped: every DSH workspace owns its own organization
 * store, employees, chats, permission defaults and orchestrator runtime. All
 * routes are addressed by the DSH session the Organization sidebar was opened
 * from, and the host resolves that session to its workspace before touching
 * any project data.
 */

import path from 'node:path'

import { API, LIMITS, OrgError } from './src/contracts.js'
import { mcpServersFingerprint, normalizeMcpServers } from './src/mcp-config.js'
import { createOrganizationOrchestrator } from './src/orchestrator.js'
import { createProjectManager } from './src/projects.js'

export const inject = [
  'connection',
  'agents',
  'agentPresets',
  'attachments',
  'llm',
  'sessionTitle',
  'workspaceRegistry',
  'permissionPresets',
]

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: JSON_HEADERS })
}

function failure(error) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599
    ? error.status
    : 500
  const message = error instanceof Error ? error.message : String(error ?? '未知错误')
  return json({ ok: false, error: message }, status)
}

async function requestJson(request) {
  let body
  try {
    body = await request.json()
  } catch {
    throw new OrgError('请求体不是有效的 JSON', 400, 'ORG_BAD_JSON')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new OrgError('请求体必须是 JSON 对象', 400, 'ORG_BAD_JSON')
  }
  return body
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/**
 * Create the host object without registering routes. Tests can drive the
 * returned route handlers directly with a fake DSH context.
 *
 * @param {object} options
 * @param {any} options.ctx
 * @param {ReturnType<typeof createProjectManager>} [options.manager]
 * @param {{ info?: Function, warn?: Function, error?: Function }} [options.logger]
 */
export function createOrganizationHost({ ctx, manager, logger = console, mcpRuntime = null } = {}) {
  const initialWorkspace = (() => {
    try {
      const list = ctx.workspaceRegistry?.list?.()
      return Array.isArray(list) && list.length > 0 ? list[0] : null
    } catch {
      return null
    }
  })()
  const projects = manager || createProjectManager({ initialWorkspace, logger })
  /** @type {Map<string, { store: any, orchestrator: any }>} */
  const runtimes = new Map()
  let disposed = false

  function log(level, ...args) {
    const fn = logger && typeof logger[level] === 'function' ? logger[level] : undefined
    if (fn) fn.call(logger, '[dsh-organization]', ...args)
  }

  function requireString(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new OrgError(`${label}不能为空`, 400)
    }
    return value.trim()
  }

  async function agentPresetCatalog() {
    const service = ctx.agentPresets
    if (!service || typeof service.list !== 'function') return []
    try {
      const rows = await service.list()
      return (Array.isArray(rows) ? rows : [])
        .filter((row) => row && typeof row.id === 'string' && row.id.trim() !== '')
        .map((row) => ({
          id: row.id,
          ...(row.name ? { name: row.name } : {}),
          ...(row.description ? { description: row.description } : {}),
          ...(row.broken ? { broken: row.broken } : {}),
        }))
    } catch (error) {
      log('warn', `读取 DSH Agent 预设失败：${error?.message || error}`)
      return []
    }
  }

  async function validateAgentPreset(presetId) {
    const catalog = await agentPresetCatalog()
    if (catalog.length === 0) return
    const found = catalog.find((row) => row.id === presetId)
    if (!found) throw new OrgError(`Agent 预设不存在：${presetId}`, 400, 'ORG_UNKNOWN_AGENT_PRESET')
    if (found.broken) throw new OrgError(`Agent 预设不可用：${found.broken}`, 400, 'ORG_BROKEN_AGENT_PRESET')
  }

  function imageService() {
    const service = ctx.attachments
    return service
      && typeof service.admitPromptContent === 'function'
      && typeof service.readImage === 'function'
      ? service
      : null
  }

  async function admitImages(rawImages) {
    if (rawImages === undefined || rawImages === null) return []
    if (!Array.isArray(rawImages)) throw new OrgError('图片列表格式无效', 400, 'ORG_BAD_IMAGE')
    if (rawImages.length === 0) return []
    const service = imageService()
    if (!service) throw new OrgError('当前环境未启用图片附件服务。', 503, 'ORG_IMAGES_UNAVAILABLE')
    const parts = rawImages.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new OrgError(`第 ${index + 1} 张图片格式无效`, 400, 'ORG_BAD_IMAGE')
      }
      let mediaType = typeof raw.mediaType === 'string' ? raw.mediaType.trim() : ''
      let data = typeof raw.data === 'string' ? raw.data.trim() : ''
      if (data.startsWith('data:')) {
        const comma = data.indexOf(',')
        if (comma > 5) {
          if (!mediaType) mediaType = data.slice(5, comma).split(';')[0].trim()
          data = data.slice(comma + 1)
        }
      }
      if (!mediaType || !data) throw new OrgError(`第 ${index + 1} 张图片内容无效`, 400, 'ORG_BAD_IMAGE')
      const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 255) : undefined
      return { type: 'image', mediaType, data, ...(name ? { name } : {}) }
    })
    try {
      const admitted = await service.admitPromptContent(parts)
      return admitted
        .filter((part) => part && part.type === 'image' && part.attachment)
        .map((part) => part.attachment)
    } catch (error) {
      throw new OrgError(
        `图片校验失败：${error instanceof Error ? error.message : String(error)}`,
        400,
        'ORG_BAD_IMAGE',
      )
    }
  }

  function findMessageImage(state, attachmentId) {
    for (const chat of Array.isArray(state?.chats) ? state.chats : []) {
      for (const message of Array.isArray(chat?.messages) ? chat.messages : []) {
        for (const attachment of Array.isArray(message?.attachments) ? message.attachments : []) {
          if (attachment && attachment.attachmentId === attachmentId) return attachment
        }
      }
    }
    return null
  }

  function permissionService() {
    const service = ctx.permissionPresets
    return service && typeof service.catalog === 'function' ? service : null
  }

  function catalogSnapshot() {
    const service = permissionService()
    if (!service) return { options: [], defaultOptions: [], defaultPreset: '' }
    try {
      const catalog = service.catalog()
      const normalize = (options) => (Array.isArray(options) ? options : [])
        .filter((option) => option && typeof option.value === 'string')
        .map((option) => ({
          value: option.value,
          name: typeof option.name === 'string' && option.name ? option.name : option.value,
          ...(typeof option.description === 'string' ? { description: option.description } : {}),
        }))
      return {
        options: normalize(catalog.options),
        defaultOptions: normalize(catalog.defaultOptions),
        defaultPreset: typeof catalog.defaultPreset === 'string' ? catalog.defaultPreset : '',
      }
    } catch (error) {
      log('warn', `读取 DSH 权限预设失败：${error?.message || error}`)
      return { options: [], defaultOptions: [], defaultPreset: '' }
    }
  }

  function currentPresetForSession(sessionId) {
    const service = permissionService()
    if (!service) return null
    try {
      const agent = ctx.agents.get(sessionId)
      const session = agent?.session ?? agent?.agent?.session
      if (!session) return null
      return service.current(session)
    } catch (error) {
      log('warn', `读取当前会话 DSH 权限失败：${error?.message || error}`)
      return null
    }
  }

  function isAvailablePreset(catalog, value) {
    return typeof value === 'string' && value !== ''
      && catalog.options.some((option) => option.value === value)
  }

  function initialPresetForSession(sessionId) {
    const catalog = catalogSnapshot()
    if (catalog.options.length === 0) return null
    const current = currentPresetForSession(sessionId)
    if (isAvailablePreset(catalog, current)) return current
    if (isAvailablePreset(catalog, catalog.defaultPreset)) return catalog.defaultPreset
    return catalog.options[0].value
  }

  function validatePresetName(value, label, { allowEmpty = false } = {}) {
    if (value === null || value === undefined) {
      if (allowEmpty) return ''
      throw new OrgError(`${label}不能为空`, 400)
    }
    if (typeof value !== 'string') throw new OrgError(`${label}必须是字符串`, 400)
    const normalized = value.trim()
    if (normalized === '') {
      if (allowEmpty) return ''
      throw new OrgError(`${label}不能为空`, 400)
    }
    const catalog = catalogSnapshot()
    if (catalog.options.length > 0 && !isAvailablePreset(catalog, normalized)) {
      throw new OrgError(`DSH 权限预设无效：${normalized}`, 400, 'ORG_BAD_PERMISSION_PRESET')
    }
    return normalized
  }

  function workspaceDirectory(workspace) {
    if (!workspace || typeof workspace !== 'object') return ''
    if (typeof workspace.path === 'string' && workspace.path.trim() !== '') {
      return workspace.path.trim()
    }
    const environmentId = workspace.defaultEnvironmentId
    if (environmentId === undefined || environmentId === null) return ''
    try {
      const resolved = ctx.workspaceRegistry?.environments?.mainDirectory?.(environmentId)
      return typeof resolved === 'string' ? resolved.trim() : ''
    } catch (error) {
      log('warn', `读取工作区目录失败：${error?.message || error}`)
      return ''
    }
  }

  function workspaceLabel(workspace) {
    return workspace.title || path.basename(workspaceDirectory(workspace)) || workspace.id
  }

  async function resolveWorkspace(sessionId) {
    let list = []
    try {
      list = ctx.workspaceRegistry?.list?.() || []
    } catch (error) {
      log('warn', `读取 DSH 工作区失败：${error?.message || error}`)
    }
    for (const workspace of Array.isArray(list) ? list : []) {
      if (Array.isArray(workspace?.sessionIds) && workspace.sessionIds.includes(sessionId)) {
        return workspace
      }
    }

    // A brand-new session may not have been attached to a workspace yet. Its
    // live header cwd is still authoritative, so resolve it defensively.
    try {
      const agent = ctx.agents.get(sessionId)
      const cwd = agent?.session?.header?.cwd
      if (typeof cwd === 'string' && cwd.trim() !== '') {
        const workspace = await ctx.workspaceRegistry?.resolveByPath?.(cwd)
        if (workspace) {
          try {
            await workspace.attachSession(sessionId)
          } catch (error) {
            log('warn', `将会话加入工作区失败：${error?.message || error}`)
          }
          return workspace
        }
      }
    } catch (error) {
      log('warn', `解析会话所属工作区失败：${error?.message || error}`)
    }
    throw new OrgError('当前会话不属于任何 DSH 工作区，无法绑定项目组织。请先在具体工作区中打开会话。', 409, 'ORG_SESSION_UNBOUND')
  }

  function ensureRuntime(workspace, project) {
    const existing = runtimes.get(workspace.id)
    if (existing) return existing
    const store = projects.getStore(workspace.id)
    if (!store) throw new OrgError('项目组织尚未创建。', 409, 'ORG_PROJECT_REQUIRED')
    const orchestrator = createOrganizationOrchestrator({
      ctx,
      store,
      projectId: workspace.id,
      workspacePath: workspaceDirectory(workspace),
      getProject: () => projects.getProject(workspace.id),
      logger,
      mcpRuntime,
    })
    const runtime = { store, orchestrator }
    runtimes.set(workspace.id, runtime)
    return runtime
  }

  function syncWorkspaceMetadata(workspace) {
    const title = workspaceLabel(workspace)
    const directory = workspaceDirectory(workspace)
    const project = projects.getProject(workspace.id)
    if (project && (project.workspacePath !== directory || project.workspaceTitle !== title)) {
      return projects.updateProject(workspace.id, { workspacePath: directory, workspaceTitle: title })
    }
    return project
  }

  function ensureProjectDefaultPreset(project, sessionId) {
    if (!project) return project
    const catalog = catalogSnapshot()
    if (catalog.options.length === 0) {
      return project
    }
    if (isAvailablePreset(catalog, project.defaultPermissionPreset)) return project
    const preset = initialPresetForSession(sessionId)
    if (!preset) return project
    return projects.updateProject(project.workspaceId, { defaultPermissionPreset: preset })
  }

  async function respondForSession(sessionId) {
    const workspace = await resolveWorkspace(sessionId)
    const agentPresets = await agentPresetCatalog()
    if (projects.listProjects().length === 0) {
      projects.adoptLegacyWorkspace({
        id: workspace.id,
        path: workspaceDirectory(workspace),
        title: workspaceLabel(workspace),
      })
    }
    let project = syncWorkspaceMetadata(workspace)
    if (project) {
      project = ensureProjectDefaultPreset(project, sessionId)
      const runtime = ensureRuntime(workspace, project)
      return json({
        ok: true,
        state: runtime.store.snapshot(),
        jobs: runtime.orchestrator.listJobs(),
        project,
        workspace: { id: workspace.id, title: workspaceLabel(workspace), path: workspaceDirectory(workspace) },
        permissionCatalog: catalogSnapshot(),
        agentPresets,
        context: {
          sessionId,
          currentPermissionPreset: currentPresetForSession(sessionId),
          projectBound: true,
        },
      })
    }
    return json({
      ok: true,
      state: null,
      jobs: [],
      project: null,
      workspace: { id: workspace.id, title: workspaceLabel(workspace), path: workspaceDirectory(workspace) },
      permissionCatalog: catalogSnapshot(),
      agentPresets,
      context: {
        sessionId,
        currentPermissionPreset: currentPresetForSession(sessionId),
        projectBound: false,
      },
    })
  }

  async function projectContext(sessionId) {
    const workspace = await resolveWorkspace(sessionId)
    if (projects.listProjects().length === 0) {
      projects.adoptLegacyWorkspace({
        id: workspace.id,
        path: workspaceDirectory(workspace),
        title: workspaceLabel(workspace),
      })
    }
    let project = syncWorkspaceMetadata(workspace)
    if (!project) {
      throw new OrgError('当前工作区还没有组织项目。请先创建项目组织。', 409, 'ORG_PROJECT_REQUIRED')
    }
    project = ensureProjectDefaultPreset(project, sessionId)
    return { workspace, project, runtime: ensureRuntime(workspace, project) }
  }

  const handlers = {
    async state(request) {
      const url = new URL(request.url, 'http://localhost')
      const sessionId = requireString(url.searchParams.get('sessionId'), '会话 ID')
      return respondForSession(sessionId)
    },

    async projectCreate(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const workspace = await resolveWorkspace(sessionId)
      const teamName = hasOwn(body, 'teamName')
        ? requireString(body.teamName, '团队名称')
        : undefined
      if (teamName !== undefined && teamName.length > LIMITS.name) {
        throw new OrgError(`团队名称不能超过 ${LIMITS.name} 个字符`, 400)
      }
      if (projects.listProjects().length === 0) {
        projects.adoptLegacyWorkspace({
          id: workspace.id,
          path: workspaceDirectory(workspace),
          title: workspaceLabel(workspace),
        })
      }
      let project = syncWorkspaceMetadata(workspace)
      if (!project) {
        project = projects.createProject({
          workspaceId: workspace.id,
          workspacePath: workspaceDirectory(workspace),
          workspaceTitle: workspaceLabel(workspace),
          name: teamName,
          defaultPermissionPreset: initialPresetForSession(sessionId),
        })
      }
      const runtime = ensureRuntime(workspace, project)
      if (teamName !== undefined && projects.listProjects().some((item) => item.workspaceId === workspace.id)) {
        const state = runtime.store.getRawState()
        if (state.team.name !== teamName) runtime.store.saveTeam({ name: teamName })
      }
      return respondForSession(sessionId)
    },

    async employeeSave(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { runtime } = await projectContext(sessionId)
      if (!body.employee || typeof body.employee !== 'object' || Array.isArray(body.employee)) {
        throw new OrgError('缺少员工信息', 400, 'ORG_BAD_EMPLOYEE')
      }
      const rawId = typeof body.employee.id === 'string' || typeof body.employee.id === 'number'
        ? String(body.employee.id).trim()
        : ''
      const previous = rawId ? runtime.store.getEmployee(rawId) : null
      if (hasOwn(body.employee, 'permissionPreset')) {
        const permissionPreset = validatePresetName(body.employee.permissionPreset, '员工 DSH 权限预设', { allowEmpty: true })
        body.employee = { ...body.employee, permissionPreset }
      }
      if (hasOwn(body.employee, 'agentPreset')) {
        const rawAgentPreset = body.employee.agentPreset
        if (typeof rawAgentPreset !== 'string') {
          throw new OrgError('Agent 预设必须是字符串', 400, 'ORG_BAD_AGENT_PRESET')
        }
        const agentPreset = rawAgentPreset.trim()
        if (!agentPreset) throw new OrgError('Agent 预设不能为空', 400, 'ORG_BAD_AGENT_PRESET')
        await validateAgentPreset(agentPreset)
        body.employee = { ...body.employee, agentPreset }
        if (previous
          && previous.agentPreset !== agentPreset
          && (runtime.orchestrator.isEmployeeBusy(previous.id)
            || runtime.orchestrator.employeeInActiveJob(previous.id))) {
          throw new OrgError('该员工正在执行任务，请等待任务结束后再切换 Agent 预设。', 409, 'ORG_EMPLOYEE_BUSY')
        }
      }
      if (hasOwn(body.employee, 'mcpServers')) {
        const mcpServers = normalizeMcpServers(body.employee.mcpServers)
        await runtime.orchestrator.validateMcpServers(mcpServers)
        body.employee = { ...body.employee, mcpServers }
        if (previous
          && mcpServersFingerprint(previous.mcpServers) !== mcpServersFingerprint(mcpServers)
          && (runtime.orchestrator.isEmployeeBusy(previous.id)
            || runtime.orchestrator.employeeInActiveJob(previous.id))) {
          throw new OrgError('该员工正在执行任务，请等待任务结束后再修改 MCP 配置。', 409, 'ORG_EMPLOYEE_BUSY')
        }
      }
      const saved = runtime.store.saveEmployee(body.employee)
      const presetChanged = Boolean(previous && previous.agentPreset !== saved.agentPreset)
      const mcpChanged = Boolean(
        previous && mcpServersFingerprint(previous.mcpServers) !== mcpServersFingerprint(saved.mcpServers),
      )
      if (presetChanged) {
        try {
          await runtime.orchestrator.resetEmployeeSession(saved.id)
        } catch (error) {
          runtime.store.saveEmployee({
            id: saved.id,
            ...(previous.agentPreset ? { agentPreset: previous.agentPreset } : {}),
            mcpServers: previous.mcpServers ?? [],
          })
          runtime.orchestrator.employeeSaved(saved.id)
          throw error
        }
      } else if (mcpChanged) {
        try {
          await runtime.orchestrator.reloadEmployeeSession(saved.id)
        } catch (error) {
          runtime.store.saveEmployee({ id: saved.id, mcpServers: previous.mcpServers ?? [] })
          runtime.orchestrator.employeeSaved(saved.id)
          throw error
        }
      }
      runtime.orchestrator.employeeSaved(saved.id)
      return respondForSession(sessionId)
    },

    async employeeDelete(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { runtime } = await projectContext(sessionId)
      const id = requireString(body.id, '员工 ID')
      const existing = runtime.store.getEmployee(id)
      if (!existing) throw new OrgError('员工不存在', 404, 'ORG_NOT_FOUND')
      if (runtime.orchestrator.isEmployeeBusy(id) || runtime.orchestrator.employeeInActiveJob(id)) {
        throw new OrgError('该员工正在执行任务，请等待任务结束后再删除。', 409, 'ORG_EMPLOYEE_BUSY')
      }
      runtime.store.deleteEmployee(id)
      await runtime.orchestrator.employeeDeleted(id, existing.sessionId)
      return respondForSession(sessionId)
    },

    async employeeOpen(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { runtime } = await projectContext(sessionId)
      const id = requireString(body.id, '员工 ID')
      const opened = await runtime.orchestrator.openEmployee(id)
      return json({ ok: true, sessionId: opened.sessionId })
    },

    async teamSave(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { workspace, runtime } = await projectContext(sessionId)
      if (hasOwn(body, 'defaultPermissionPreset')) {
        const preset = validatePresetName(body.defaultPermissionPreset, '项目默认 DSH 权限')
        projects.updateProject(workspace.id, { defaultPermissionPreset: preset })
      }
      runtime.store.saveTeam({
        ...(hasOwn(body, 'name') ? { name: body.name } : {}),
        ...(hasOwn(body, 'description') ? { description: body.description } : {}),
        ...(hasOwn(body, 'routerEmployeeId') ? { routerEmployeeId: body.routerEmployeeId } : {}),
      })
      return respondForSession(sessionId)
    },

    async groupSave(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { runtime } = await projectContext(sessionId)
      if (!body.group || typeof body.group !== 'object' || Array.isArray(body.group)) {
        throw new OrgError('缺少群聊信息', 400, 'ORG_BAD_GROUP')
      }
      runtime.store.saveGroup(body.group)
      return respondForSession(sessionId)
    },

    async groupDelete(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { runtime } = await projectContext(sessionId)
      const id = requireString(body.id, '群聊 ID')
      runtime.store.deleteGroup(id)
      return respondForSession(sessionId)
    },

    async dispatch(request) {
      const body = await requestJson(request)
      const sessionId = requireString(body.sessionId, '会话 ID')
      const { runtime } = await projectContext(sessionId)
      const chatId = requireString(body.chatId, '会话 ID')
      if (body.text !== undefined && typeof body.text !== 'string') {
        throw new OrgError('消息内容必须是字符串', 400)
      }
      const images = await admitImages(body.images)
      const job = runtime.orchestrator.dispatch(chatId, typeof body.text === 'string' ? body.text : '', images)
      return json({ ok: true, job })
    },

    async attachment(request) {
      const url = new URL(request.url, 'http://localhost')
      const sessionId = requireString(url.searchParams.get('sessionId'), '会话 ID')
      const attachmentId = requireString(url.searchParams.get('attachmentId'), '附件 ID')
      const { runtime } = await projectContext(sessionId)
      const ref = findMessageImage(runtime.store.getRawState(), attachmentId)
      if (!ref) throw new OrgError('图片不存在', 404, 'ORG_NOT_FOUND')
      const service = imageService()
      if (!service) throw new OrgError('当前环境未启用图片附件服务。', 503, 'ORG_IMAGES_UNAVAILABLE')
      let stored
      try {
        stored = await service.readImage(ref, request.signal)
      } catch (error) {
        throw new OrgError(`图片读取失败：${error instanceof Error ? error.message : String(error)}`, 404, 'ORG_NOT_FOUND')
      }
      return new Response(Buffer.from(stored.data), {
        status: 200,
        headers: {
          'content-type': ref.mediaType,
          'content-length': String(ref.bytes),
          'cache-control': 'private, max-age=31536000, immutable',
        },
      })
    },
  }

  const routes = [
    { path: API.state, methods: ['GET'], handler: handlers.state },
    { path: API.projectCreate, methods: ['POST'], handler: handlers.projectCreate },
    { path: API.employeeSave, methods: ['POST'], handler: handlers.employeeSave },
    { path: API.employeeDelete, methods: ['POST'], handler: handlers.employeeDelete },
    { path: API.employeeOpen, methods: ['POST'], handler: handlers.employeeOpen },
    { path: API.teamSave, methods: ['POST'], handler: handlers.teamSave },
    { path: API.groupSave, methods: ['POST'], handler: handlers.groupSave },
    { path: API.groupDelete, methods: ['POST'], handler: handlers.groupDelete },
    { path: API.dispatch, methods: ['POST'], handler: handlers.dispatch },
    { path: API.attachment, methods: ['GET'], handler: handlers.attachment },
  ]

  function registerRoutes() {
    return routes.map(({ path: routePath, methods, handler }) => ctx.connection.fetch.register({
      path: routePath,
      methods,
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (disposed) throw new OrgError('组织插件正在卸载。', 503)
          return await handler(request)
        } catch (error) {
          if (!(error instanceof OrgError)) {
            logger.error?.('[dsh-organization]', error)
          }
          return failure(error)
        }
      },
    }))
  }

  async function dispose() {
    if (disposed) return
    disposed = true
    for (const runtime of runtimes.values()) {
      try {
        await runtime.orchestrator.dispose()
      } catch (error) {
        log('warn', `释放项目运行时失败：${error?.message || error}`)
      }
    }
    runtimes.clear()
  }

  return { projects, runtimes, handlers, routes, registerRoutes, dispose }
}

export function apply(ctx) {
  const host = createOrganizationHost({ ctx })
  ctx.effect(() => {
    const disposers = host.registerRoutes()
    return async () => {
      for (const dispose of disposers) {
        try {
          dispose?.()
        } catch {
          // The host is unloading; a route that is already gone is fine.
        }
      }
      await host.dispose()
    }
  }, 'organization: routes and host lifetime')
}
