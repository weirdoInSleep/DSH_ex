/**
 * File-backed organization state store for the DSH Organization plugin.
 *
 * Plain ESM for Node 22: only node: builtins are imported, no DSH runtime and
 * no external dependencies. All mutations validate (on a clone), commit the
 * clone, persist synchronously (temp file + rename), then swap in memory.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import {
  CHAT_VISIBILITIES,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  DELEGATION_MODES,
  LIMITS,
  MAX_PERMISSION_PRESET_LENGTH,
  OrgError,
  createDefaultState,
  defaultOrgPermissionsFor,
} from './contracts.js'

const DEFAULT_AVATAR = '🙂'
const DEFAULT_SUBAGENT_DEPTH = 2
const DEFAULT_SUBAGENT_COUNT = 4
const DEFAULT_COLORS = Object.freeze([
  '#7c6cf2',
  '#f2a15f',
  '#e873a4',
  '#4ca9e8',
  '#52b788',
  '#d9b44a',
  '#9b8cff',
  '#ef6b6b',
])

const MAX_AVATAR_LENGTH = 16
const MAX_COLOR_LENGTH = 32
const MAX_PROVIDER_LENGTH = 120
const MAX_MODEL_LENGTH = 200
const MAX_EFFORT_LENGTH = 60
const MAX_BASE_URL_LENGTH = 2000
const MAX_API_KEY_LENGTH = 4096
const MAX_METADATA_LENGTH = 200
const MAX_KIND_LENGTH = 64
const MESSAGE_ROLES = new Set(['user', 'employee', 'system'])
const MESSAGE_METADATA_FIELDS = ['senderId', 'senderName', 'kind', 'jobId']
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_MESSAGE_ATTACHMENTS = 20

function normalizeMessageAttachments(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new OrgError('消息图片附件格式无效', 400, 'ORG_BAD_ATTACHMENT')
  if (value.length > MAX_MESSAGE_ATTACHMENTS) {
    throw new OrgError(`单条消息最多 ${MAX_MESSAGE_ATTACHMENTS} 张图片`, 400, 'ORG_BAD_ATTACHMENT')
  }
  return value.map((item) => {
    if (!isPlainObject(item)) throw new OrgError('消息图片附件格式无效', 400, 'ORG_BAD_ATTACHMENT')
    const attachmentId = typeof item.attachmentId === 'string' ? item.attachmentId.trim() : ''
    const mediaType = typeof item.mediaType === 'string' ? item.mediaType.trim() : ''
    const bytes = Number(item.bytes)
    const width = Number(item.width)
    const height = Number(item.height)
    if (!attachmentId
      || !IMAGE_MEDIA_TYPES.has(mediaType)
      || !Number.isInteger(bytes) || bytes <= 0
      || !Number.isInteger(width) || width <= 0
      || !Number.isInteger(height) || height <= 0) {
      throw new OrgError('消息图片附件格式无效', 400, 'ORG_BAD_ATTACHMENT')
    }
    const normalized = { attachmentId, mediaType, bytes, width, height }
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (name) normalized.name = name.slice(0, 255)
    const original = item.originalDimensions
    if (isPlainObject(original)
      && Number.isInteger(Number(original.width)) && Number(original.width) > 0
      && Number.isInteger(Number(original.height)) && Number(original.height) > 0) {
      normalized.originalDimensions = { width: Number(original.width), height: Number(original.height) }
    }
    return normalized
  })
}

/**
 * Resolve the organization data file under the active DSH profile directory.
 * Prefers DSH_PROFILE_DIR, then DSH_HOME/profiles/DSH_PROFILE, then
 * ~/.dsh/profiles/(DSH_PROFILE || 'web').
 */
export function resolveDataFile() {
  const env = process.env
  const profile = typeof env.DSH_PROFILE === 'string' && env.DSH_PROFILE.trim()
    ? env.DSH_PROFILE.trim()
    : 'web'
  let profileDir
  if (typeof env.DSH_PROFILE_DIR === 'string' && env.DSH_PROFILE_DIR.trim()) {
    profileDir = env.DSH_PROFILE_DIR.trim()
  } else if (typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()) {
    profileDir = path.join(env.DSH_HOME.trim(), 'profiles', profile)
  } else {
    profileDir = path.join(os.homedir(), '.dsh', 'profiles', profile)
  }
  return path.join(profileDir, 'organization', 'data.json')
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function shortToken(idFactory) {
  const raw = String(idFactory() ?? '')
  const compact = raw.replace(/-/g, '').replace(/[^a-zA-Z0-9]/g, '')
  if (compact) return compact.slice(0, 8)
  return randomUUID().replace(/-/g, '').slice(0, 8)
}

/** Clone an employee and remove the raw apiKey, exposing hasApiKey instead. */
function toPublicEmployee(employee) {
  const { apiKey, ...rest } = employee
  return { ...rest, hasApiKey: Boolean(apiKey) }
}

function parseBoundedInteger(value, min, max, label) {
  let parsed
  if (typeof value === 'number') parsed = value
  else if (typeof value === 'string' && value.trim() !== '') parsed = Number(value)
  else throw new OrgError(`${label}必须是整数`, 400)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new OrgError(`${label}必须是 ${min} 到 ${max} 之间的整数`, 400)
  }
  return parsed
}

function isValidLoadedState(value) {
  return isPlainObject(value)
    && Array.isArray(value.employees)
    && Array.isArray(value.chats)
    && isPlainObject(value.team)
}

/**
 * Upgrade data written by an earlier plugin version in place. Missing
 * organizational permissions inherit the seed defaults for the six known
 * roles; custom employees start with no delegation and all-group visibility.
 */
function normalizeLoadedState(value) {
  const employees = Array.isArray(value.employees) ? value.employees : []
  const knownIds = new Set(employees.map((employee) => employee?.id).filter((id) => typeof id === 'string'))
  for (const employee of employees) {
    if (!isPlainObject(employee)) continue
    if (typeof employee.permissionPreset !== 'string') employee.permissionPreset = ''
    const fallback = defaultOrgPermissionsFor(employee.id)
    const raw = isPlainObject(employee.orgPermissions) ? employee.orgPermissions : {}
    const delegation = DELEGATION_MODES.includes(raw.delegation) ? raw.delegation : fallback.delegation
    const chatVisibility = CHAT_VISIBILITIES.includes(raw.chatVisibility)
      ? raw.chatVisibility
      : fallback.chatVisibility
    const delegateTo = []
    if (delegation === 'custom' && Array.isArray(raw.delegateTo)) {
      const seen = new Set()
      for (const rawId of raw.delegateTo) {
        if (typeof rawId !== 'string') continue
        const id = rawId.trim()
        if (!id || id === employee.id || !knownIds.has(id) || seen.has(id)) continue
        seen.add(id)
        delegateTo.push(id)
      }
    }
    employee.orgPermissions = { delegation, delegateTo, chatVisibility }
  }
  return value
}

function normalizeDelegateIds(value, employees, selfId) {
  if (!Array.isArray(value)) throw new OrgError('指定派活对象必须是数组', 400)
  const known = new Set(employees.map((employee) => employee.id))
  const seen = new Set()
  const result = []
  for (const raw of value) {
    if (typeof raw !== 'string') throw new OrgError('指定派活对象 ID 无效', 400)
    const id = raw.trim()
    if (!id) continue
    if (id === selfId) throw new OrgError('不能指定自己为派活对象', 400, 'ORG_SELF_DELEGATE')
    if (!known.has(id)) throw new OrgError(`指定派活对象不存在：${id}`, 400, 'ORG_DELEGATE_NOT_FOUND')
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

/** Validate that reportsTo forms a forest over the given employees. */
function validateHierarchy(employees) {
  const byId = new Map()
  for (const employee of employees) {
    if (byId.has(employee.id)) throw new OrgError(`员工 ID 重复：${employee.id}`, 400, 'ORG_DUPLICATE_ID')
    byId.set(employee.id, employee)
  }
  for (const employee of employees) {
    const managerId = employee.reportsTo
    if (managerId === null || managerId === undefined || managerId === '') continue
    if (managerId === employee.id) throw new OrgError('员工不能汇报给自己', 400, 'ORG_SELF_REPORT')
    if (!byId.has(managerId)) throw new OrgError(`上级员工不存在：${managerId}`, 400, 'ORG_MANAGER_NOT_FOUND')
  }
  for (const employee of employees) {
    const seen = new Set()
    let current = employee
    while (current && current.reportsTo !== null && current.reportsTo !== undefined && current.reportsTo !== '') {
      if (seen.has(current.id)) throw new OrgError('汇报关系存在循环', 400, 'ORG_CYCLE')
      seen.add(current.id)
      current = byId.get(current.reportsTo)
      if (!current) throw new OrgError('上级员工不存在', 400, 'ORG_MANAGER_NOT_FOUND')
    }
    if (current && seen.has(current.id)) throw new OrgError('汇报关系存在循环', 400, 'ORG_CYCLE')
  }
}

function normalizeMemberIds(value, employees) {
  if (!Array.isArray(value)) throw new OrgError('群聊成员必须是数组', 400)
  const known = new Set(employees.map((employee) => employee.id))
  const seen = new Set()
  const result = []
  for (const raw of value) {
    if (typeof raw !== 'string') throw new OrgError('群聊成员 ID 无效', 400)
    const id = raw.trim()
    if (!id) throw new OrgError('群聊成员 ID 无效', 400)
    if (!known.has(id)) throw new OrgError(`群聊成员不存在：${id}`, 400, 'ORG_MEMBER_NOT_FOUND')
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

/**
 * Create the organization store.
 *
 * @param {object} [options]
 * @param {string} [options.filePath]
 * @param {() => number} [options.now]
 * @param {() => string} [options.idFactory]
 */
export function createOrganizationStore({
  filePath = resolveDataFile(),
  now = () => Date.now(),
  idFactory = () => randomUUID(),
} = {}) {
  let state
  let tempCounter = 0

  function persist(nextState) {
    const dir = path.dirname(filePath)
    fs.mkdirSync(dir, { recursive: true })
    const tempFile = `${filePath}.${process.pid}.${++tempCounter}.tmp`
    const json = `${JSON.stringify(nextState, null, 2)}\n`
    try {
      // Employee API keys live in this file; keep it private to the current user.
      fs.writeFileSync(tempFile, json, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tempFile, filePath)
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
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    let backupFile = `${filePath}.corrupt-${stamp}.json`
    let suffix = 1
    while (fs.existsSync(backupFile)) {
      backupFile = `${filePath}.corrupt-${stamp}-${suffix}.json`
      suffix += 1
    }
    fs.writeFileSync(backupFile, rawText, { encoding: 'utf8', mode: 0o600 })
    return backupFile
  }

  function seedFresh() {
    const seed = createDefaultState(now())
    persist(seed)
    return seed
  }

  function loadInitialState() {
    let rawText
    try {
      rawText = fs.readFileSync(filePath, 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') return seedFresh()
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(rawText)
    } catch {
      backupCorrupt(rawText)
      return seedFresh()
    }
    if (!isValidLoadedState(parsed)) {
      backupCorrupt(rawText)
      return seedFresh()
    }
    if (!Number.isInteger(parsed.version)) parsed.version = 1
    return normalizeLoadedState(parsed)
  }

  function commit(draft) {
    persist(draft)
    state = draft
    return draft
  }

  function repairRouter(draft, ts) {
    const { employees } = draft
    const ids = new Set(employees.map((employee) => employee.id))
    if (employees.length === 0) {
      if (draft.team.routerEmployeeId !== null) {
        draft.team.routerEmployeeId = null
        draft.team.updatedAt = ts
      }
      return
    }
    const current = draft.team.routerEmployeeId
    if (current && ids.has(current)) return
    const fallback = employees.find(
      (employee) => employee.reportsTo === null || employee.reportsTo === undefined || employee.reportsTo === '',
    ) || employees[0]
    draft.team.routerEmployeeId = fallback.id
    draft.team.updatedAt = ts
  }

  function nextEmployeeId(draft) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const id = `emp-${shortToken(idFactory)}`
      if (!draft.employees.some((employee) => employee.id === id)) return id
    }
    throw new OrgError('无法生成员工 ID', 500, 'ORG_ID_FAILED')
  }

  function nextGroupId(draft) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const id = `group-${shortToken(idFactory)}`
      if (!draft.chats.some((chat) => chat.id === id)) return id
    }
    throw new OrgError('无法生成群聊 ID', 500, 'ORG_ID_FAILED')
  }

  function snapshot() {
    const clone = structuredClone(state)
    return {
      version: clone.version,
      team: clone.team,
      employees: clone.employees.map((employee) => toPublicEmployee(employee)),
      chats: clone.chats.map((chat) => {
        if (Array.isArray(chat.messages)) {
          // Stable chronological order; equal timestamps keep insertion order.
          chat.messages = chat.messages
            .map((message, index) => ({ message, index }))
            .sort((a, b) => {
              const left = Number(a.message?.at)
              const right = Number(b.message?.at)
              const safeLeft = Number.isFinite(left) ? left : 0
              const safeRight = Number.isFinite(right) ? right : 0
              return safeLeft - safeRight || a.index - b.index
            })
            .map((entry) => entry.message)
        }
        return chat
      }),
    }
  }

  function getRawState() {
    return state
  }

  function getEmployee(id) {
    if (id === undefined || id === null) return null
    const key = typeof id === 'string' ? id.trim() : String(id)
    return state.employees.find((employee) => employee.id === key) || null
  }

  function getChat(id) {
    if (id === undefined || id === null) return null
    const key = typeof id === 'string' ? id.trim() : String(id)
    return state.chats.find((chat) => chat.id === key) || null
  }

  function saveEmployee(input) {
    if (!isPlainObject(input)) throw new OrgError('员工信息格式无效', 400)
    const draft = structuredClone(state)
    const ts = now()

    const rawId = input.id
    let isCreate
    if (rawId === undefined || rawId === null) isCreate = true
    else if (typeof rawId === 'string') isCreate = rawId.trim() === ''
    else if (typeof rawId === 'number') isCreate = false
    else throw new OrgError('员工 ID 无效', 400)

    const defaultColor = DEFAULT_COLORS[draft.employees.length % DEFAULT_COLORS.length]
    let employee
    let previousName = ''

    if (isCreate) {
      const id = nextEmployeeId(draft)
      employee = {
        id,
        name: '',
        role: '',
        avatar: DEFAULT_AVATAR,
        color: defaultColor,
        duties: '',
        scope: '',
        reportsTo: null,
        provider: DEFAULT_MODEL.provider,
        model: DEFAULT_MODEL.model,
        reasoningEffort: DEFAULT_MODEL.reasoningEffort,
        apiKey: '',
        baseUrl: DEFAULT_BASE_URL,
        permissionPreset: '',
        orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'all' },
        subagentDepth: DEFAULT_SUBAGENT_DEPTH,
        subagentCount: DEFAULT_SUBAGENT_COUNT,
        sessionId: null,
        createdAt: ts,
        updatedAt: ts,
      }
      draft.employees.push(employee)
    } else {
      const id = typeof rawId === 'string' ? rawId.trim() : String(rawId)
      employee = draft.employees.find((entry) => entry.id === id)
      if (!employee) throw new OrgError('员工不存在', 404, 'ORG_NOT_FOUND')
      previousName = employee.name
      // sessionId, createdAt and id are never taken from the request.
    }

    const provided = (key) => Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined

    if (provided('name')) {
      if (typeof input.name !== 'string') throw new OrgError('员工姓名必须是字符串', 400)
      const value = input.name.trim()
      if (!value) throw new OrgError('员工姓名不能为空', 400)
      if (value.length > LIMITS.name) throw new OrgError(`员工姓名不能超过 ${LIMITS.name} 个字符`, 400)
      employee.name = value
    } else if (isCreate) {
      throw new OrgError('员工姓名不能为空', 400)
    }

    if (provided('role')) {
      if (typeof input.role !== 'string') throw new OrgError('员工角色必须是字符串', 400)
      const value = input.role.trim()
      if (value.length > LIMITS.role) throw new OrgError(`员工角色不能超过 ${LIMITS.role} 个字符`, 400)
      employee.role = value
    }

    const applyOptionalText = (key, label, max) => {
      if (!provided(key)) return
      const rawValue = input[key]
      if (rawValue !== null && typeof rawValue !== 'string') throw new OrgError(`${label}必须是字符串`, 400)
      const value = rawValue === null ? '' : rawValue.trim()
      if (value.length > max) throw new OrgError(`${label}不能超过 ${max} 个字符`, 400)
      employee[key] = value
    }
    applyOptionalText('duties', '职责', LIMITS.text)
    applyOptionalText('scope', '工作范围', LIMITS.text)

    if (provided('avatar')) {
      const rawValue = input.avatar
      if (rawValue !== null && typeof rawValue !== 'string') throw new OrgError('头像必须是字符串', 400)
      const value = rawValue === null ? '' : rawValue.trim()
      if (value.length > MAX_AVATAR_LENGTH) throw new OrgError(`头像不能超过 ${MAX_AVATAR_LENGTH} 个字符`, 400)
      if (value) employee.avatar = value
      else if (isCreate) employee.avatar = DEFAULT_AVATAR
    }
    if (provided('color')) {
      const rawValue = input.color
      if (rawValue !== null && typeof rawValue !== 'string') throw new OrgError('颜色必须是字符串', 400)
      const value = rawValue === null ? '' : rawValue.trim()
      if (value.length > MAX_COLOR_LENGTH) throw new OrgError(`颜色不能超过 ${MAX_COLOR_LENGTH} 个字符`, 400)
      if (value) employee.color = value
      else if (isCreate) employee.color = defaultColor
    }

    if (provided('reportsTo')) {
      const rawValue = input.reportsTo
      if (rawValue === null) {
        employee.reportsTo = null
      } else if (typeof rawValue !== 'string') {
        throw new OrgError('上级员工无效', 400)
      } else {
        const value = rawValue.trim()
        if (!value) {
          employee.reportsTo = null
        } else if (value === employee.id) {
          throw new OrgError('员工不能汇报给自己', 400, 'ORG_SELF_REPORT')
        } else if (!draft.employees.some((entry) => entry.id === value)) {
          throw new OrgError('上级员工不存在', 400, 'ORG_MANAGER_NOT_FOUND')
        } else {
          employee.reportsTo = value
        }
      }
    }

    const applyRequiredText = (key, label, max) => {
      if (!provided(key)) return
      if (typeof input[key] !== 'string') throw new OrgError(`${label}必须是字符串`, 400)
      const value = input[key].trim()
      if (!value) throw new OrgError(`${label}不能为空`, 400)
      if (value.length > max) throw new OrgError(`${label}不能超过 ${max} 个字符`, 400)
      employee[key] = value
    }
    applyRequiredText('provider', 'Provider', MAX_PROVIDER_LENGTH)
    applyRequiredText('model', '模型', MAX_MODEL_LENGTH)
    applyRequiredText('reasoningEffort', '推理强度', MAX_EFFORT_LENGTH)

    // Omitted apiKey preserves the stored key; an explicit value replaces it
    // (an empty string clears it).
    if (Object.prototype.hasOwnProperty.call(input, 'apiKey') && input.apiKey !== undefined) {
      const value = input.apiKey === null ? '' : String(input.apiKey).trim()
      if (value.length > MAX_API_KEY_LENGTH) throw new OrgError('API Key 过长', 400)
      employee.apiKey = value
    }

    if (provided('baseUrl')) {
      const rawValue = input.baseUrl
      if (rawValue !== null && typeof rawValue !== 'string') throw new OrgError('Base URL 必须是字符串', 400)
      let value = rawValue === null ? '' : rawValue.trim()
      if (!value) value = DEFAULT_BASE_URL
      if (value.length > MAX_BASE_URL_LENGTH) throw new OrgError(`Base URL 不能超过 ${MAX_BASE_URL_LENGTH} 个字符`, 400)
      let parsed
      try {
        parsed = new URL(value)
      } catch {
        throw new OrgError('Base URL 无效', 400, 'ORG_BAD_BASE_URL')
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new OrgError('Base URL 必须使用 http 或 https', 400, 'ORG_BAD_BASE_URL')
      }
      employee.baseUrl = value
    }

    if (provided('subagentDepth')) {
      employee.subagentDepth = parseBoundedInteger(input.subagentDepth, 0, LIMITS.depth, '子智能体深度')
    }
    if (provided('subagentCount')) {
      employee.subagentCount = parseBoundedInteger(input.subagentCount, 1, LIMITS.count, '子智能体数量')
    }

    if (provided('permissionPreset')) {
      const rawValue = input.permissionPreset
      if (rawValue !== null && typeof rawValue !== 'string') {
        throw new OrgError('DSH 权限预设必须是字符串', 400)
      }
      const value = rawValue === null ? '' : rawValue.trim()
      if (value.length > MAX_PERMISSION_PRESET_LENGTH) {
        throw new OrgError(`DSH 权限预设不能超过 ${MAX_PERMISSION_PRESET_LENGTH} 个字符`, 400)
      }
      employee.permissionPreset = value
    }

    if (provided('orgPermissions')) {
      if (!isPlainObject(input.orgPermissions)) throw new OrgError('组织权限格式无效', 400)
      const raw = input.orgPermissions
      const current = isPlainObject(employee.orgPermissions)
        ? employee.orgPermissions
        : defaultOrgPermissionsFor(employee.id)
      const providedPermission = (key) => Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined

      let delegation = current.delegation
      if (providedPermission('delegation')) {
        if (!DELEGATION_MODES.includes(raw.delegation)) {
          throw new OrgError('派活权限无效', 400, 'ORG_BAD_DELEGATION')
        }
        delegation = raw.delegation
      }

      let chatVisibility = current.chatVisibility
      if (providedPermission('chatVisibility')) {
        if (!CHAT_VISIBILITIES.includes(raw.chatVisibility)) {
          throw new OrgError('群聊可见范围无效', 400, 'ORG_BAD_CHAT_VISIBILITY')
        }
        chatVisibility = raw.chatVisibility
      }

      let delegateTo = Array.isArray(current.delegateTo) ? [...current.delegateTo] : []
      if (providedPermission('delegateTo')) {
        delegateTo = normalizeDelegateIds(raw.delegateTo, draft.employees, employee.id)
      }
      if (delegation !== 'custom') {
        delegateTo = []
      } else {
        delegateTo = normalizeDelegateIds(delegateTo, draft.employees, employee.id)
      }
      employee.orgPermissions = { delegation, delegateTo, chatVisibility }
    }

    employee.updatedAt = ts

    if (isCreate) {
      draft.chats.push({
        id: `dm-${employee.id}`,
        kind: 'dm',
        name: employee.name,
        employeeId: employee.id,
        memberIds: [employee.id],
        messages: [],
        createdAt: ts,
        updatedAt: ts,
      })
    } else if (employee.name !== previousName) {
      const dm = draft.chats.find(
        (chat) => chat.kind === 'dm' && (chat.employeeId === employee.id || chat.id === `dm-${employee.id}`),
      )
      if (dm) {
        dm.name = employee.name
        dm.updatedAt = ts
      }
    }

    validateHierarchy(draft.employees)
    repairRouter(draft, ts)

    commit(draft)
    return toPublicEmployee(structuredClone(employee))
  }

  function deleteEmployee(id) {
    const employeeId = typeof id === 'string' ? id.trim() : ''
    const index = employeeId ? state.employees.findIndex((employee) => employee.id === employeeId) : -1
    if (index === -1) throw new OrgError('员工不存在', 404, 'ORG_NOT_FOUND')

    const draft = structuredClone(state)
    const ts = now()
    const target = draft.employees[index]
    const previousManagerId = target.reportsTo === undefined || target.reportsTo === '' ? null : target.reportsTo
    draft.employees.splice(index, 1)
    const managerId = previousManagerId && draft.employees.some((employee) => employee.id === previousManagerId)
      ? previousManagerId
      : null

    for (const employee of draft.employees) {
      if (employee.reportsTo === target.id) {
        employee.reportsTo = managerId
        employee.updatedAt = ts
      }
      if (employee.orgPermissions && Array.isArray(employee.orgPermissions.delegateTo)
        && employee.orgPermissions.delegateTo.includes(target.id)) {
        employee.orgPermissions.delegateTo = employee.orgPermissions.delegateTo.filter((id) => id !== target.id)
        employee.updatedAt = ts
      }
    }

    draft.chats = draft.chats.filter(
      (chat) => !(chat.kind === 'dm' && (chat.employeeId === target.id || chat.id === `dm-${target.id}`)),
    )
    for (const chat of draft.chats) {
      if (!Array.isArray(chat.memberIds)) continue
      if (chat.memberIds.includes(target.id)) {
        chat.memberIds = chat.memberIds.filter((memberId) => memberId !== target.id)
        chat.updatedAt = ts
      }
    }

    validateHierarchy(draft.employees)
    repairRouter(draft, ts)
    commit(draft)
    return snapshot()
  }

  function saveTeam(input) {
    if (!isPlainObject(input)) throw new OrgError('团队信息格式无效', 400)
    const draft = structuredClone(state)
    const ts = now()
    const provided = (key) => Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined

    let name = draft.team.name
    if (provided('name')) {
      if (typeof input.name !== 'string') throw new OrgError('团队名称必须是字符串', 400)
      const value = input.name.trim()
      if (!value) throw new OrgError('团队名称不能为空', 400)
      if (value.length > LIMITS.name) throw new OrgError(`团队名称不能超过 ${LIMITS.name} 个字符`, 400)
      name = value
    }

    let description = typeof draft.team.description === 'string' ? draft.team.description : ''
    if (provided('description')) {
      const rawValue = input.description
      if (rawValue !== null && typeof rawValue !== 'string') throw new OrgError('团队描述必须是字符串', 400)
      const value = rawValue === null ? '' : rawValue.trim()
      if (value.length > LIMITS.teamDescription) {
        throw new OrgError(`团队描述不能超过 ${LIMITS.teamDescription} 个字符`, 400)
      }
      description = value
    }

    let routerEmployeeId = draft.team.routerEmployeeId
    if (Object.prototype.hasOwnProperty.call(input, 'routerEmployeeId') && input.routerEmployeeId !== undefined) {
      const rawValue = input.routerEmployeeId
      if (rawValue === null) routerEmployeeId = null
      else if (typeof rawValue === 'string') routerEmployeeId = rawValue.trim() || null
      else throw new OrgError('团队路由员工 ID 无效', 400)
    }

    const ids = new Set(draft.employees.map((employee) => employee.id))
    if (draft.employees.length === 0) {
      if (routerEmployeeId !== null && routerEmployeeId !== undefined) {
        throw new OrgError('没有员工时不能设置团队路由员工', 400, 'ORG_ROUTER_INVALID')
      }
      routerEmployeeId = null
    } else {
      if (!routerEmployeeId) throw new OrgError('请选择团队路由员工', 400, 'ORG_ROUTER_INVALID')
      if (!ids.has(routerEmployeeId)) throw new OrgError('团队路由员工不存在', 400, 'ORG_ROUTER_INVALID')
    }

    draft.team.name = name
    draft.team.description = description
    draft.team.routerEmployeeId = routerEmployeeId
    draft.team.updatedAt = ts

    commit(draft)
    return snapshot()
  }

  function saveGroup(input) {
    if (!isPlainObject(input)) throw new OrgError('群聊信息格式无效', 400)
    const draft = structuredClone(state)
    const ts = now()
    const provided = (key) => Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined

    const rawId = input.id
    let isCreate
    if (rawId === undefined || rawId === null) isCreate = true
    else if (typeof rawId === 'string') isCreate = rawId.trim() === ''
    else if (typeof rawId === 'number') isCreate = false
    else throw new OrgError('群聊 ID 无效', 400)

    let chat
    if (isCreate) {
      chat = {
        id: nextGroupId(draft),
        kind: 'group',
        name: '',
        description: '',
        memberIds: [],
        messages: [],
        createdAt: ts,
        updatedAt: ts,
      }
      draft.chats.push(chat)
    } else {
      const id = typeof rawId === 'string' ? rawId.trim() : String(rawId)
      chat = draft.chats.find((entry) => entry.id === id)
      if (!chat) throw new OrgError('群聊不存在', 404, 'ORG_NOT_FOUND')
      if (chat.kind === 'dm') throw new OrgError('私聊不能作为群聊编辑', 400, 'ORG_DM_PROTECTED')
    }

    if (provided('name')) {
      if (typeof input.name !== 'string') throw new OrgError('群聊名称必须是字符串', 400)
      const value = input.name.trim()
      if (!value) throw new OrgError('群聊名称不能为空', 400)
      if (value.length > LIMITS.groupName) throw new OrgError(`群聊名称不能超过 ${LIMITS.groupName} 个字符`, 400)
      chat.name = value
    } else if (isCreate) {
      throw new OrgError('群聊名称不能为空', 400)
    }

    if (provided('description')) {
      const rawValue = input.description
      if (rawValue !== null && typeof rawValue !== 'string') throw new OrgError('群聊描述必须是字符串', 400)
      const value = rawValue === null ? '' : rawValue.trim()
      if (value.length > LIMITS.groupDescription) {
        throw new OrgError(`群聊描述不能超过 ${LIMITS.groupDescription} 个字符`, 400)
      }
      chat.description = value
    }

    if (provided('memberIds')) {
      chat.memberIds = normalizeMemberIds(input.memberIds, draft.employees)
    }

    chat.updatedAt = ts
    commit(draft)
    return structuredClone(chat)
  }

  function deleteGroup(id) {
    const chatId = typeof id === 'string' ? id.trim() : ''
    const chat = chatId ? state.chats.find((entry) => entry.id === chatId) : null
    if (!chat) throw new OrgError('群聊不存在', 404, 'ORG_NOT_FOUND')
    if (chat.kind === 'dm') throw new OrgError('不能删除私聊', 400, 'ORG_DM_PROTECTED')

    const draft = structuredClone(state)
    draft.chats = draft.chats.filter((entry) => entry.id !== chatId)
    commit(draft)
    return snapshot()
  }

  function appendMessage(chatId, message) {
    if (!isPlainObject(message)) throw new OrgError('消息格式无效', 400)
    const key = typeof chatId === 'string' ? chatId.trim() : ''
    const index = key ? state.chats.findIndex((chat) => chat.id === key) : -1
    if (index === -1) throw new OrgError('会话不存在', 404, 'ORG_NOT_FOUND')

    if (!MESSAGE_ROLES.has(message.role)) {
      throw new OrgError('消息角色无效', 400, 'ORG_BAD_MESSAGE_ROLE')
    }
    if (typeof message.text !== 'string') throw new OrgError('消息内容必须是字符串', 400)
    const text = message.text.trim()
    if (!text) throw new OrgError('消息内容不能为空', 400)
    if (text.length > LIMITS.message) throw new OrgError(`消息内容不能超过 ${LIMITS.message} 个字符`, 400)
    const attachments = normalizeMessageAttachments(message.attachments)

    const metadata = {}
    for (const field of MESSAGE_METADATA_FIELDS) {
      const rawValue = message[field]
      if (rawValue === undefined || rawValue === null) continue
      if (typeof rawValue !== 'string') throw new OrgError(`消息字段 ${field} 必须是字符串`, 400)
      const value = rawValue.trim()
      if (!value) continue
      const max = field === 'kind' ? MAX_KIND_LENGTH : MAX_METADATA_LENGTH
      if (value.length > max) throw new OrgError(`消息字段 ${field} 不能超过 ${max} 个字符`, 400)
      metadata[field] = value
    }

    const draft = structuredClone(state)
    const ts = now()
    const chat = draft.chats[index]
    const created = {
      id: `msg-${String(idFactory())}`,
      role: message.role,
      ...metadata,
      text,
      at: ts,
      ...(attachments.length > 0 ? { attachments } : {}),
    }
    chat.messages.push(created)
    if (chat.messages.length > LIMITS.chatHistory) {
      chat.messages = chat.messages.slice(-LIMITS.chatHistory)
    }
    chat.updatedAt = ts
    commit(draft)
    return structuredClone(created)
  }

  function setSessionId(employeeId, sessionId) {
    const key = typeof employeeId === 'string' ? employeeId.trim() : ''
    const index = key ? state.employees.findIndex((employee) => employee.id === key) : -1
    if (index === -1) throw new OrgError('员工不存在', 404, 'ORG_NOT_FOUND')
    if (sessionId !== null && sessionId !== undefined && typeof sessionId !== 'string') {
      throw new OrgError('会话 ID 必须是字符串', 400)
    }

    const draft = structuredClone(state)
    const employee = draft.employees[index]
    const value = sessionId === null || sessionId === undefined ? '' : sessionId.trim()
    employee.sessionId = value || null
    commit(draft)
    return toPublicEmployee(structuredClone(employee))
  }

  function findEmployeeByName(name) {
    const target = typeof name === 'string' ? name.trim() : ''
    if (!target) return null
    return state.employees.find((employee) => employee.name === target) || null
  }

  function findEmployeesMentioned(text) {
    if (typeof text !== 'string' || !text) return []
    const matches = []
    state.employees.forEach((employee, index) => {
      const name = typeof employee.name === 'string' ? employee.name.trim() : ''
      if (!name) return
      if (text.includes(`@${name}`)) matches.push({ employee, index, length: name.length })
    })
    const seen = new Set()
    return matches
      .filter(({ employee }) => {
        if (seen.has(employee.id)) return false
        seen.add(employee.id)
        return true
      })
      .sort((a, b) => b.length - a.length || a.index - b.index)
      .map(({ employee }) => employee)
  }

  state = loadInitialState()

  return {
    filePath,
    snapshot,
    getRawState,
    getEmployee,
    getChat,
    saveEmployee,
    deleteEmployee,
    saveTeam,
    saveGroup,
    deleteGroup,
    appendMessage,
    setSessionId,
    findEmployeeByName,
    findEmployeesMentioned,
  }
}
