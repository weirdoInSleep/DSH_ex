/**
 * Shared constants and data shapes for the DSH Organization plugin.
 * This module is plain ESM and has no DSH runtime imports so that the host
 * modules and the Node test suite can both use it.
 */

import { createHash } from 'node:crypto'

export const PLUGIN_ID = '@local/dsh-organization'
export const TAB_ID = PLUGIN_ID
export const TAB_KIND = 'organization'
export const LOCALE_NS = 'organization'

export const API = Object.freeze({
  state: '/api/organization.state',
  projectCreate: '/api/organization.project.create',
  employeeSave: '/api/organization.employee.save',
  employeeDelete: '/api/organization.employee.delete',
  employeeOpen: '/api/organization.employee.open',
  teamSave: '/api/organization.team.save',
  groupSave: '/api/organization.group.save',
  groupDelete: '/api/organization.group.delete',
  dispatch: '/api/organization.chat.dispatch',
  attachment: '/api/organization.attachment',
})

export const PROVIDER_PREFIX = 'org-'
export const ALL_MENTION = '@所有人'

/**
 * Provider ids are scoped to one project (DSH workspace), because employee ids
 * are only unique inside a project and every project has its own adapter.
 */
export function customProviderId(projectId, employeeId) {
  const scope = createHash('sha256').update(String(projectId)).digest('hex').slice(0, 10)
  return `${PROVIDER_PREFIX}${scope}-${employeeId}`
}

export const DELEGATION_MODES = Object.freeze(['none', 'reports', 'subtree', 'custom'])
export const CHAT_VISIBILITIES = Object.freeze(['all', 'groups', 'own'])
export const MAX_PERMISSION_PRESET_LENGTH = 120

/**
 * Effective defaults for a new employee. Known seed roles keep their intended
 * default powers; every other employee starts without delegation or group
 * access and can be granted both in the organization UI.
 */
export function defaultOrgPermissionsFor(employeeId) {
  const seed = DEFAULT_EMPLOYEES.find((employee) => employee.id === employeeId)
  if (seed?.orgPermissions) {
    return {
      ...seed.orgPermissions,
      delegateTo: [...seed.orgPermissions.delegateTo],
    }
  }
  return { delegation: 'none', delegateTo: [], chatVisibility: 'all' }
}

export const DEFAULT_MODEL = Object.freeze({
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  reasoningEffort: 'high',
})

export const DEFAULT_BASE_URL = 'https://api.deepseek.com'

/** Maximum depth of recruiter/worker levels and workers below one employee. */
export const LIMITS = Object.freeze({
  depth: 5,
  count: 12,
  name: 60,
  role: 40,
  text: 4000,
  message: 4000,
  groupName: 60,
  groupDescription: 300,
  teamDescription: 500,
  chatHistory: 400,
  jobs: 24,
  routerTasks: 8,
  nestedMentions: 2,
})

/**
 * @typedef {Object} Employee
 * @property {string} id
 * @property {string} name
 * @property {string} role
 * @property {string} avatar
 * @property {string} color
 * @property {string} duties
 * @property {string} scope
 * @property {string|null} reportsTo
 * @property {string} provider
 * @property {string} model
 * @property {string} reasoningEffort
 * @property {string} apiKey
 * @property {string} baseUrl
 * @property {string} permissionPreset - empty means inherit the project default
 * @property {{ delegation: 'none'|'reports'|'subtree'|'custom', delegateTo: string[], chatVisibility: 'all'|'groups'|'own' }} orgPermissions
 * @property {number} subagentDepth
 * @property {number} subagentCount
 * @property {string|null} sessionId
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * @typedef {Object} ChatMessage
 * @property {string} id
 * @property {'user'|'employee'|'system'} role
 * @property {string} [senderId]
 * @property {string} [senderName]
 * @property {string} text
 * @property {number} at
 * @property {string} [kind] - notice | plan | reply | error | ack
 * @property {string} [jobId]
 * @property {Array<{attachmentId:string, mediaType:string, bytes:number, width:number, height:number, name?:string}>} [attachments]
 */

/**
 * @typedef {Object} Chat
 * @property {string} id
 * @property {'group'|'dm'} kind
 * @property {string} name
 * @property {string} [description]
 * @property {string[]} memberIds
 * @property {ChatMessage[]} messages
 * @property {string} [employeeId] - only for a DM
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * Public employee shape returned to the browser: no raw apiKey.
 * @typedef {Omit<Employee,'apiKey'> & { hasApiKey: boolean }} PublicEmployee
 */

/**
 * @typedef {Object} Job
 * @property {string} id
 * @property {string} chatId
 * @property {'queued'|'running'|'done'|'failed'} status
 * @property {string[]} assigned
 * @property {string[]} taskTitles
 * @property {number} startedAt
 * @property {number} [completedAt]
 * @property {string} [error]
 */

export const DEFAULT_EMPLOYEES = Object.freeze([
  Object.freeze({
    id: 'emp-project-manager', name: '项目经理', role: '项目经理', avatar: '🧭', color: '#7c6cf2',
    duties: '统筹项目目标、范围、节奏与交付：接收目标并按团队能力拆解任务，识别依赖与风险，分配负责人，跟踪进度并在群聊中汇总结论。',
    scope: '项目计划、任务分派、跨角色协调、风险与阻塞升级、里程碑与验收汇总。不直接替成员完成专业产出。',
    reportsTo: null,
    permissionPreset: '',
    orgPermissions: { delegation: 'subtree', delegateTo: [], chatVisibility: 'all' },
    subagentDepth: 2, subagentCount: 6,
  }),
  Object.freeze({
    id: 'emp-product-manager', name: '产品经理', role: '产品经理', avatar: '🧩', color: '#f2a15f',
    duties: '澄清用户问题与业务目标，梳理需求与用户流程，编写清晰的 PRD、验收标准和优先级，并把需求翻译成设计与研发可以执行的任务。',
    scope: '需求调研、竞品与场景分析、PRD、用户故事与验收标准、需求变更管理。不直接实现界面或服务端代码。',
    reportsTo: 'emp-project-manager',
    permissionPreset: '',
    orgPermissions: { delegation: 'reports', delegateTo: [], chatVisibility: 'all' },
    subagentDepth: 2, subagentCount: 4,
  }),
  Object.freeze({
    id: 'emp-ui-designer', name: 'UI 设计师', role: 'UI 设计师', avatar: '🎨', color: '#e873a4',
    duties: '根据产品需求产出信息架构、交互流程与视觉方案，维护设计规范和组件一致性，为前端提供可实现的布局、状态与标注说明。',
    scope: '交互设计、视觉设计、设计系统、图标与文案层级、可用性走查。不直接编写生产前端代码。',
    reportsTo: 'emp-product-manager',
    permissionPreset: '',
    orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'all' },
    subagentDepth: 2, subagentCount: 4,
  }),
  Object.freeze({
    id: 'emp-frontend', name: '前端开发', role: '前端开发', avatar: '⚡', color: '#4ca9e8',
    duties: '将产品与设计需求实现为可用的前端界面，处理组件、状态、接口对接、交互细节、可访问性与性能，并编写必要的自测说明。',
    scope: '前端架构、UI 实现、客户端状态管理、API 集成、浏览器兼容与前端测试。不修改后端数据模型。',
    reportsTo: 'emp-product-manager',
    permissionPreset: '',
    orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'all' },
    subagentDepth: 3, subagentCount: 6,
  }),
  Object.freeze({
    id: 'emp-backend', name: '后端开发', role: '后端开发', avatar: '🛠️', color: '#52b788',
    duties: '设计并实现服务端接口、数据模型与持久化、鉴权与边界校验、异步任务和集成逻辑，保证接口契约清晰、稳定、可测试。',
    scope: '服务端架构、数据库、API、后台任务、集成、日志与安全边界。不承担产品优先级决策。',
    reportsTo: 'emp-product-manager',
    permissionPreset: '',
    orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'all' },
    subagentDepth: 3, subagentCount: 6,
  }),
  Object.freeze({
    id: 'emp-operations', name: '运营', role: '运营', avatar: '📣', color: '#d9b44a',
    duties: '围绕产品目标规划运营策略、内容与用户触达，设计活动、增长与反馈闭环，沉淀可复用的运营方案和指标。',
    scope: '增长策略、内容与活动策划、用户沟通、数据指标与复盘。不直接变更产品实现范围。',
    reportsTo: 'emp-project-manager',
    permissionPreset: '',
    orgPermissions: { delegation: 'none', delegateTo: [], chatVisibility: 'all' },
    subagentDepth: 2, subagentCount: 3,
  }),
])

export function createDefaultState(now = Date.now()) {
  const employees = DEFAULT_EMPLOYEES.map((seed, index) => ({
    ...seed,
    orgPermissions: defaultOrgPermissionsFor(seed.id),
    provider: DEFAULT_MODEL.provider,
    model: DEFAULT_MODEL.model,
    reasoningEffort: DEFAULT_MODEL.reasoningEffort,
    apiKey: '',
    baseUrl: DEFAULT_BASE_URL,
    permissionPreset: '',
    sessionId: null,
    createdAt: now + index,
    updatedAt: now + index,
  }))
  const chats = [
    {
      id: 'group-main',
      kind: 'group',
      name: '项目协作群',
      description: '团队共同讨论、同步进展与协作交付的工作群。',
      memberIds: employees.map((employee) => employee.id),
      messages: [],
      createdAt: now,
      updatedAt: now,
    },
    ...employees.map((employee, index) => ({
      id: `dm-${employee.id}`,
      kind: 'dm',
      name: employee.name,
      employeeId: employee.id,
      memberIds: [employee.id],
      messages: [],
      createdAt: now + index,
      updatedAt: now + index,
    })),
  ]
  return {
    version: 1,
    team: {
      name: 'AI 产品团队',
      description: '一个由项目经理统筹、产品与设计定义方向、前后端实现交付、运营放大价值的 AI 员工团队。',
      routerEmployeeId: 'emp-project-manager',
      createdAt: now,
      updatedAt: now,
    },
    employees,
    chats,
  }
}

/** A user-facing error whose status is honored by the HTTP layer. */
export class OrgError extends Error {
  constructor(message, status = 400, code = 'ORG_BAD_REQUEST') {
    super(message)
    this.name = 'OrgError'
    this.status = status
    this.code = code
  }
}
