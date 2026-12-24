/**
 * Project registry for the DSH Organization plugin.
 *
 * One project is bound to exactly one DSH workspace, and every project owns a
 * separate organization store file. The registry itself only keeps metadata
 * (workspace binding, project name and the project default DSH permission
 * preset); team data, employees, chats and API keys never cross project files.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

import { LIMITS, MAX_PERMISSION_PRESET_LENGTH, OrgError } from './contracts.js'
import { createOrganizationStore, resolveDataFile } from './store.js'

/** Directory holding project metadata and per-project store files. */
export function resolveOrganizationDir() {
  return path.dirname(resolveDataFile())
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function projectFileSlug(workspaceId) {
  return createHash('sha256').update(String(workspaceId)).digest('hex').slice(0, 32)
}

function clone(value) {
  return structuredClone(value)
}

function shortText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function validRegistryEntry(workspaceId, value) {
  return isPlainObject(value)
    && typeof value.workspaceId === 'string'
    && typeof value.workspacePath === 'string'
    && typeof value.workspaceTitle === 'string'
    && typeof value.name === 'string'
}

function normalizeWorkspace(workspace) {
  if (!isPlainObject(workspace)) return null
  const workspaceId = typeof workspace.id === 'string'
    ? workspace.id.trim()
    : typeof workspace.workspaceId === 'string'
      ? workspace.workspaceId.trim()
      : ''
  const workspacePath = typeof workspace.path === 'string'
    ? workspace.path.trim()
    : typeof workspace.workspacePath === 'string'
      ? workspace.workspacePath.trim()
      : ''
  const workspaceTitle = typeof workspace.title === 'string'
    ? workspace.title.trim()
    : typeof workspace.workspaceTitle === 'string'
      ? workspace.workspaceTitle.trim()
      : ''
  if (!workspaceId || !workspacePath) return null
  return { workspaceId, workspacePath, workspaceTitle: workspaceTitle || workspaceId }
}

function legacyState(rawText) {
  try {
    const parsed = JSON.parse(rawText)
    if (!isPlainObject(parsed)) return false
    return Array.isArray(parsed.employees) && Array.isArray(parsed.chats) && isPlainObject(parsed.team)
  } catch {
    return false
  }
}

/**
 * @param {object} [options]
 * @param {string} [options.rootDir] - defaults to `<profile>/organization`
 * @param {{ id?: string, path?: string, title?: string }} [options.initialWorkspace]
 *   workspace that receives a legacy single-organization `data.json`
 * @param {() => number} [options.now]
 * @param {() => string} [options.idFactory]
 * @param {{ info?: Function, warn?: Function, error?: Function }} [options.logger]
 */
export function createProjectManager({
  rootDir = resolveOrganizationDir(),
  initialWorkspace = null,
  now = () => Date.now(),
  idFactory,
  logger = console,
} = {}) {
  const registryFile = path.join(rootDir, 'projects.json')
  const legacyFile = path.join(rootDir, 'data.json')
  const projects = new Map()
  const stores = new Map()
  let tempCounter = 0

  function persistRegistry() {
    fs.mkdirSync(rootDir, { recursive: true })
    const tempFile = `${registryFile}.${process.pid}.${++tempCounter}.tmp`
    const payload = {
      version: 1,
      projects: Object.fromEntries([...projects.entries()].map(([id, project]) => [id, clone(project)])),
    }
    try {
      fs.writeFileSync(tempFile, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tempFile, registryFile)
    } catch (error) {
      try {
        fs.rmSync(tempFile, { force: true })
      } catch {
        // Best-effort temp cleanup; surface the original error.
      }
      throw error
    }
  }

  function backupCorrupt(rawText) {
    const stamp = now()
    fs.mkdirSync(rootDir, { recursive: true })
    let backupFile = `${registryFile}.corrupt-${stamp}.json`
    let suffix = 1
    while (fs.existsSync(backupFile)) {
      backupFile = `${registryFile}.corrupt-${stamp}-${suffix}.json`
      suffix += 1
    }
    fs.writeFileSync(backupFile, rawText, { encoding: 'utf8', mode: 0o600 })
    return backupFile
  }

  function fileFor(workspaceId) {
    return path.join(rootDir, 'projects', `${projectFileSlug(workspaceId)}.json`)
  }

  function newProjectRecord(workspace, defaultPermissionPreset = null) {
    const ts = now()
    return {
      id: workspace.workspaceId,
      workspaceId: workspace.workspaceId,
      workspacePath: workspace.workspacePath,
      workspaceTitle: workspace.workspaceTitle,
      name: workspace.workspaceTitle,
      description: '',
      defaultPermissionPreset: typeof defaultPermissionPreset === 'string' && defaultPermissionPreset.trim()
        ? defaultPermissionPreset.trim()
        : null,
      createdAt: ts,
      updatedAt: ts,
    }
  }

  function adoptLegacyData(workspace) {
    if (!workspace || fs.existsSync(registryFile)) return false
    let rawText
    try {
      rawText = fs.readFileSync(legacyFile, 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') return false
      throw error
    }
    if (!legacyState(rawText)) {
      logger.warn?.('[dsh-organization] legacy organization/data.json is not a valid organization state; left untouched.')
      return false
    }
    const projectFile = fileFor(workspace.workspaceId)
    if (fs.existsSync(projectFile)) {
      logger.warn?.('[dsh-organization] cannot migrate legacy data because the target project file already exists.')
      return false
    }
    fs.mkdirSync(path.dirname(projectFile), { recursive: true })
    fs.writeFileSync(projectFile, rawText, { encoding: 'utf8', mode: 0o600 })
    const project = newProjectRecord(workspace, null)
    projects.set(project.id, project)
    persistRegistry()
    logger.info?.('[dsh-organization] migrated legacy organization data to project workspace ' + workspace.workspaceId)
    return true
  }

  function loadRegistry() {
    if (!fs.existsSync(registryFile)) {
      const workspace = normalizeWorkspace(initialWorkspace)
      if (workspace) adoptLegacyData(workspace)
      return
    }
    let rawText
    try {
      rawText = fs.readFileSync(registryFile, 'utf8')
    } catch (error) {
      logger.warn?.(`[dsh-organization] cannot read project registry: ${error?.message || error}`)
      return
    }
    let parsed
    try {
      parsed = JSON.parse(rawText)
    } catch {
      backupCorrupt(rawText)
      logger.warn?.('[dsh-organization] project registry was corrupt; a backup was written and a fresh registry was started.')
      return
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.projects)) {
      backupCorrupt(rawText)
      logger.warn?.('[dsh-organization] project registry had an invalid shape; a backup was written and a fresh registry was started.')
      return
    }
    for (const [workspaceId, value] of Object.entries(parsed.projects)) {
      if (!validRegistryEntry(workspaceId, value) || value.workspaceId !== workspaceId) continue
      const project = {
        id: workspaceId,
        workspaceId,
        workspacePath: value.workspacePath,
        workspaceTitle: value.workspaceTitle || workspaceId,
        name: value.name || value.workspaceTitle || workspaceId,
        description: typeof value.description === 'string' ? value.description : '',
        defaultPermissionPreset: typeof value.defaultPermissionPreset === 'string' && value.defaultPermissionPreset.trim()
          ? value.defaultPermissionPreset.trim()
          : null,
        createdAt: Number.isFinite(value.createdAt) ? value.createdAt : now(),
        updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : now(),
      }
      projects.set(workspaceId, project)
    }
  }

  function getProject(workspaceId) {
    const project = projects.get(String(workspaceId ?? ''))
    return project ? clone(project) : null
  }

  function listProjects() {
    return [...projects.values()].map(clone)
  }

  function createProject({ workspaceId, workspacePath, workspaceTitle, name, defaultPermissionPreset } = {}) {
    const workspace = normalizeWorkspace({ id: workspaceId, path: workspacePath, title: workspaceTitle || name })
    if (!workspace) {
      throw new OrgError('绑定项目需要有效的 DSH 工作区 ID 和路径', 400, 'ORG_BAD_WORKSPACE')
    }
    const existing = projects.get(workspace.workspaceId)
    if (existing) return clone(existing)

    let project = newProjectRecord(workspace, defaultPermissionPreset)
    if (typeof name === 'string' && name.trim()) {
      const value = name.trim()
      if (value.length > LIMITS.name) throw new OrgError(`项目名称不能超过 ${LIMITS.name} 个字符`, 400)
      project.name = value
    }
    if (typeof defaultPermissionPreset === 'string' && defaultPermissionPreset.length > MAX_PERMISSION_PRESET_LENGTH) {
      throw new OrgError(`DSH 权限预设不能超过 ${MAX_PERMISSION_PRESET_LENGTH} 个字符`, 400)
    }
    const store = createOrganizationStore({ filePath: fileFor(workspace.workspaceId), now, idFactory })
    projects.set(workspace.workspaceId, project)
    stores.set(workspace.workspaceId, store)
    persistRegistry()
    return clone(project)
  }

  function updateProject(workspaceId, patch = {}) {
    const project = projects.get(String(workspaceId ?? ''))
    if (!project) throw new OrgError('项目组织不存在', 404, 'ORG_PROJECT_NOT_FOUND')
    const next = clone(project)
    let changed = false
    if (Object.prototype.hasOwnProperty.call(patch, 'defaultPermissionPreset')) {
      const rawValue = patch.defaultPermissionPreset
      if (rawValue !== null && rawValue !== undefined && typeof rawValue !== 'string') {
        throw new OrgError('DSH 权限预设必须是字符串', 400)
      }
      const value = rawValue === null || rawValue === undefined ? '' : rawValue.trim()
      if (value.length > MAX_PERMISSION_PRESET_LENGTH) {
        throw new OrgError(`DSH 权限预设不能超过 ${MAX_PERMISSION_PRESET_LENGTH} 个字符`, 400)
      }
      next.defaultPermissionPreset = value || null
      changed = true
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
      if (typeof patch.name !== 'string' || !patch.name.trim()) {
        throw new OrgError('项目名称不能为空', 400)
      }
      const value = patch.name.trim()
      if (value.length > LIMITS.name) throw new OrgError(`项目名称不能超过 ${LIMITS.name} 个字符`, 400)
      next.name = value
      changed = true
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'description')) {
      if (patch.description !== null && typeof patch.description !== 'string') {
        throw new OrgError('项目描述必须是字符串', 400)
      }
      const value = patch.description === null ? '' : patch.description.trim()
      if (value.length > LIMITS.teamDescription) {
        throw new OrgError(`项目描述不能超过 ${LIMITS.teamDescription} 个字符`, 400)
      }
      next.description = value
      changed = true
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'workspacePath')) {
      if (typeof patch.workspacePath !== 'string' || !patch.workspacePath.trim()) {
        throw new OrgError('工作区路径不能为空', 400)
      }
      next.workspacePath = patch.workspacePath.trim()
      changed = true
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'workspaceTitle')) {
      if (typeof patch.workspaceTitle !== 'string' || !patch.workspaceTitle.trim()) {
        throw new OrgError('工作区名称不能为空', 400)
      }
      next.workspaceTitle = patch.workspaceTitle.trim()
      changed = true
    }
    if (!changed) return clone(project)
    next.updatedAt = now()
    projects.set(project.workspaceId, next)
    persistRegistry()
    return clone(next)
  }

  function getStore(workspaceId) {
    const key = String(workspaceId ?? '')
    if (!projects.has(key)) return null
    let store = stores.get(key)
    if (!store) {
      store = createOrganizationStore({ filePath: fileFor(key), now, idFactory })
      stores.set(key, store)
    }
    return store
  }

  loadRegistry()

  return {
    rootDir,
    registryFile,
    legacyFile,
    adoptLegacyWorkspace(workspace) {
      const normalized = normalizeWorkspace(workspace)
      if (!normalized || projects.size > 0 || fs.existsSync(registryFile)) return false
      return adoptLegacyData(normalized)
    },
    getProject,
    listProjects,
    createProject,
    updateProject,
    getStore,
    fileFor,
  }
}
