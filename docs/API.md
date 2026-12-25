# Organization plugin — implementation contract

This file is the contract between the host routes, the browser bundle, and the
orchestrator. Everything listed here is implemented by the plugin itself; it
does not depend on private DSH packages.

The organization is **project-scoped**: one project is bound to one DSH
workspace, and team, employees, chats and API keys live in that project's
independent store. Requests are attributed to a project through `sessionId`.

## HTTP conventions

All routes are registered with `ctx.connection.fetch.register(...)`, accept and
return JSON, and answer `{ "ok": true, ... }` on success. Errors are
`{ "ok": false, "error": "message" }` with a 4xx/5xx status. Responses use
`cache-control: no-store`.

- Every `POST` route requires a non-empty `sessionId` in the JSON body.
- `GET /api/organization.state` requires `sessionId` as a query parameter.
- Unknown request fields are ignored. Malformed or invalid fields return `400`.

### Session → workspace → project resolution

For each request:

1. Find the workspace in `ctx.workspaceRegistry.list()` whose `sessionIds`
   contains the session.
2. If not listed yet, read the live agent session's `cwd` and match it with
   `ctx.workspaceRegistry.resolveByPath(cwd)`; a match is attached with
   `workspace.attachSession(sessionId)`.
3. If neither succeeds, the route returns `409 ORG_SESSION_UNBOUND`
   (`当前会话不属于任何 DSH 工作区，无法绑定项目组织。请先在具体工作区中打开会话。`).

State resolution and `project.create` may work when no project exists for the
workspace (`state` is `null`). All other routes require a project and return
`409 ORG_PROJECT_REQUIRED` otherwise
(`当前工作区还没有组织项目。请先创建项目组织。`).

### State envelope

Except for `employee.open` and `chat.dispatch`, all routes return the full
state envelope:

```json
{
  "ok": true,
  "state": {
    "version": 1,
    "team": { "name": "AI 产品团队", "description": "", "routerEmployeeId": "emp-project-manager", "createdAt": 0, "updatedAt": 0 },
    "employees": [],
    "chats": []
  },
  "jobs": [],
  "project": {
    "id": "ws-…",
    "workspaceId": "ws-…",
    "workspacePath": "F:/…",
    "workspaceTitle": "…",
    "name": "…",
    "description": "",
    "defaultPermissionPreset": "…",
    "createdAt": 0,
    "updatedAt": 0
  },
  "workspace": { "id": "ws-…", "title": "…", "path": "F:/…" },
  "permissionCatalog": {
    "options": [{ "value": "…", "name": "…", "description": "…" }],
    "defaultOptions": [{ "value": "…", "name": "…", "description": "…" }],
    "defaultPreset": "…"
  },
  "context": {
    "sessionId": "…",
    "currentPermissionPreset": "…",
    "projectBound": true
  }
}
```

- `state` is `null` and `project` is `null` when the workspace has no project;
  `jobs` is then `[]`, `context.projectBound` is `false`, and `workspace`,
  `permissionCatalog` and `context.currentPermissionPreset` are still present.
- `state` is the sanitized store snapshot: every employee has `hasApiKey` and
  never `apiKey`; every chat has `messages` in chronological order.
- `jobs` is the project's recent orchestrator job list in insertion order
  (oldest first; finished jobs are trimmed to keep at most 24).
- `project` is the project metadata from `projects.json` (see below).
- `workspace` is the resolved workspace (`id`, `title`, `path`).
- `permissionCatalog` comes from `ctx.permissionPresets.catalog()`. Missing or
  failing DSH services degrade to empty `options`/`defaultOptions` and `null`
  `defaultPreset`.
- `context` carries the resolved session id, the current DSH preset of that
  session, and whether the workspace already has a project.

## Routes

### `GET /api/organization.state?sessionId=…`

Returns the state envelope. When no project exists, still returns `200` with
`state: null`. If the session cannot be resolved: `400` when `sessionId` is
missing, `409 ORG_SESSION_UNBOUND` otherwise.

### `POST /api/organization.project.create`

Body: `{ "sessionId": "…", "teamName": "…" }` (`teamName` optional).

- If the workspace has no project: creates it. `project.name` is `teamName`
  when supplied, otherwise the workspace title (or workspace id as last
  resort). Seeds the store with the six default roles, default chats, and team
  router. Captures `project.defaultPermissionPreset` from the current session's
  DSH preset (see [DSH permission presets](#dsh-permission-presets)). If
  `teamName` is present it must be a non-empty trimmed string of at most 60
  characters.
- If the workspace already has a project: the call is idempotent and does not
  create anything. A supplied `teamName` updates `state.team.name` only;
  `project.name` and `project.defaultPermissionPreset` stay as they were.
- Returns the state envelope.

### `POST /api/organization.employee.save`

Body: `{ "sessionId": "…", "employee": { … } }`.

- `employee.id` absent or empty creates a new employee; otherwise the existing
  employee is updated. `id`, `sessionId` and `createdAt` are never taken from
  the request for updates; omitted fields keep their stored values.
- On update, an omitted `apiKey` preserves the stored key, `apiKey: ""` clears
  it, and a non-empty value replaces it. `hasApiKey` reflects this.
- `permissionPreset` is validated: empty string is allowed and means "inherit
  the project default"; a non-empty value must be in
  `permissionCatalog.options` when that list is non-empty (max 120
  characters). Invalid value: `400 ORG_BAD_PERMISSION_PRESET`
  (`DSH 权限预设无效：X`).
- `orgPermissions` is validated and normalized (see
  [Organization permissions](#organization-permissions)). Invalid values return
  `400` with `ORG_BAD_DELEGATION`, `ORG_BAD_CHAT_VISIBILITY`,
  `ORG_SELF_DELEGATE` or `ORG_DELEGATE_NOT_FOUND`.
- Other validations include reporting-tree cycle/self-report rejection, known
  `reportsTo`, valid provider/model/base URL/subagent bounds.
- Returns the state envelope. The orchestrator is notified so the employee's
  next run uses the updated model and permissions.

### `POST /api/organization.employee.delete`

Body: `{ "sessionId": "…", "id": "…" }`.

- `404 ORG_NOT_FOUND` if the employee does not exist.
- `409 ORG_EMPLOYEE_BUSY` if that employee is executing a task.
- Reparents direct reports to the deleted employee's manager, strips the
  employee from `orgPermissions.delegateTo`, group members and the team router,
  and removes the employee's DM chat.
- Does not delete the employee's DSH session.
- Returns the state envelope.

### `POST /api/organization.employee.open`

Body: `{ "sessionId": "…", "id": "…" }` → `{ "ok": true, "sessionId": "…" }`.

Creates or resumes the employee's real DSH session and returns its session id.
The browser then opens it with `ctx.uiWorkspace.openSession(sessionId)`.

### `POST /api/organization.team.save`

Body: `{ "sessionId": "…", "name"?, "description"?, "routerEmployeeId"?, "defaultPermissionPreset"? }`.

- Each field is optional; omitted fields keep their current value.
- `defaultPermissionPreset` must be a non-empty preset in
  `permissionCatalog.options` (when non-empty), otherwise
  `400 ORG_BAD_PERMISSION_PRESET` (`DSH 权限预设无效：X`). It updates
  `project.defaultPermissionPreset`; existing employee sessions are not
  touched.
- `name` ≤ 60, `description` ≤ 500. If the team has employees,
  `routerEmployeeId` must point to one; `null` is accepted only when the team
  has no employees.
- Returns the state envelope (with the updated `project`).

### `POST /api/organization.group.save`

Body: `{ "sessionId": "…", "group": { "id"?, "name", "description"?, "memberIds"? } }`.

- `id` absent/empty creates a group; otherwise updates it.
- `memberIds` must reference existing employees; duplicates are removed. An
  empty member list is allowed.
- DM chats (`kind: "dm"`) cannot be edited: `400 ORG_DM_PROTECTED`.
- Returns the state envelope.

### `POST /api/organization.group.delete`

Body: `{ "sessionId": "…", "id": "…" }`. DMs cannot be deleted
(`400 ORG_DM_PROTECTED`). Returns the state envelope.

### `POST /api/organization.chat.dispatch`

Body: `{ "sessionId": "…", "chatId": "…", "text": "…", "images"?: [{ "mediaType": "image/png", "data": "<base64>", "name"?: "…" }] }` → `{ "ok": true, "job": { … } }`.

- The user message is appended and a job is queued before returning; the
  orchestrator runs asynchronously and appends acknowledgement, employee and
  system messages. Jobs start when their required employee sessions are free.
  The browser polls `state` while jobs are active.
- Every dispatched message first gets an immediate acknowledgement: the DM
  employee, each explicitly mentioned eligible employee, or the group router
  once for router-mode messages and `@所有人`. The acknowledgement is an
  employee message with `kind: "ack"` and the job's `jobId`, saying whether the
  request is clear and what the employee will do. It is generated outside the
  employee's serial task queue and appended before the job's own work starts;
  acknowledgements are ordered per chat, so queued messages are acknowledged
  immediately even while an earlier job is still running.
- Acknowledgement generation uses a lightweight `ctx.llm.stream` call with the
  employee's model route (including a custom provider route), a 10-second
  timeout and an 800-character cap. On the `deepseek-official` route, `high` or
  `max` reasoning effort is lowered to `low` for latency; an explicit `off` or
  `low` is kept. When the user message carries images they are included in the
  acknowledgement request as image blocks. A failed or timed-out call falls back to a deterministic
  acknowledgement and never blocks the job.
- A job's prompt transcript includes the conversation before its user message
  and the messages between that user message and the next user message, so
  later queued messages do not leak into earlier jobs. In a DM, the transcript
  only includes the user, the DM employee, and system notices; legacy messages
  authored by other employees are excluded.
- `text` must be a trimmed string of at most 4000 characters; it may be empty
  only when `images` is non-empty, in which case the stored message text is
  `[图片]`.
- `images` entries are validated and stored through
  `ctx.attachments.admitPromptContent`; the resulting `ImageAttachmentRef`s are
  written to the user message's `attachments` and passed as image blocks to the
  acknowledgement, the DM/mentioned/router employees, and delegated child
  tasks. Invalid images return `400 ORG_BAD_IMAGE`; a profile without the
  attachment service returns `503 ORG_IMAGES_UNAVAILABLE`.
- Group chat pre-checks: when the group has no employee eligible under
  `chatVisibility`, `400 ORG_EMPTY_GROUP` (`该群聊没有具备访问权限的 AI 员工，请检查群成员或群聊可见范围。`);
  when the message has no `@所有人` and explicitly `@name`s an employee who is
  not eligible for that group, `403 ORG_CHAT_FORBIDDEN`
  (`以下员工没有该群聊的访问权限：…`). `@所有人` mentions every eligible
  employee in the group and takes precedence: a message containing `@所有人`
  along with an inaccessible explicit mention is not rejected and dispatches to
  all eligible employees.
- DM chat: the DM's employee runs the task directly with delegation disabled.
  Mentions inside a DM message are not routed and no other employee is added to
  `assigned`; calling `team_delegate` returns `403 ORG_DM_NO_DELEGATION`. No
  extra synthesis turn is run for DMs.
- `job = { id, chatId, status, assigned, taskTitles, startedAt, completedAt?, error? }`
  with status `queued | running | done | failed`.
- Chat missing: `404 ORG_NOT_FOUND`; DM's employee missing:
  `404 ORG_EMPLOYEE_GONE`; their chat gone: `404 ORG_CHAT_GONE`.

### `GET /api/organization.attachment?sessionId=…&attachmentId=…`

Returns the image bytes for an image referenced by a message in the session's
project (`content-type` from the stored reference). Only attachment ids present
in that project's chat messages are served; unknown ids return
`404 ORG_NOT_FOUND`. The plugin requires `ctx.attachments.readImage`.

## Project model and persistence

A project is keyed by `workspaceId`; there is at most one project per
workspace. Metadata fields: `id`, `workspaceId`, `workspacePath`,
`workspaceTitle`, `name`, `description`, `defaultPermissionPreset`,
`createdAt`, `updatedAt`. `workspacePath` and `workspaceTitle` are refreshed
from the workspace registry on each request.

- Base directory resolution: `DSH_PROFILE_DIR`; else
  `DSH_HOME/profiles/<DSH_PROFILE or web>`; else
  `~/.dsh/profiles/<DSH_PROFILE or web>`.
- Registry: `<profile>/organization/projects.json`, shape
  `{ "version": 1, "projects": { "<workspaceId>": { …metadata } } }`.
- Per-project store:
  `<profile>/organization/projects/<sha256(workspaceId) first 32 hex>.json`,
  holding `{ version, team, employees, chats }` (including API keys).
- Writes use a temporary file plus atomic rename; files are created with mode
  `0o600`. A corrupt registry is backed up as
  `projects.json.corrupt-<stamp>.json` and rebuilt; a corrupt project store is
  backed up as `data.json.corrupt-<stamp>.json` and reseeded.
- Legacy migration: when `projects.json` does not exist and no project is
  registered, a valid legacy `<profile>/organization/data.json`
  (`{ version, team, employees, chats }`) is copied into the first resolved
  workspace's project file, then the registry is written. The migration runs
  at initialization when workspace data is available, or lazily on the first
  request that resolves a workspace. It is skipped if the target project file
  already exists. The original `data.json` is left untouched.
- No route deletes, renames or moves a project. `project.name` is fixed at
  creation; `team.name` is separate.

## State model

`state = { version, team, employees, chats }`. Authoritative defaults live in
`src/contracts.js`.

- **Team**: `{ name, description, routerEmployeeId, createdAt, updatedAt }`.
- **Employee** (public snapshot): `id`, `name`, `role`, `avatar`, `color`,
  `duties`, `scope`, `reportsTo`, `provider`, `model`, `reasoningEffort`,
  `hasApiKey`, `baseUrl`, `permissionPreset`, `orgPermissions`,
  `subagentDepth`, `subagentCount`, `sessionId`, `createdAt`, `updatedAt`.
  The stored record additionally holds `apiKey`, which is never returned.
  Defaults: provider `deepseek-official`, model `deepseek-flash`, reasoning
  effort `high`, `baseUrl` `https://api.deepseek.com`, `permissionPreset` `""`,
  subagent depth 2, subagent count 4.
- **Chat**: `{ id, kind: "group" | "dm", name, description?, memberIds,
  messages, employeeId? (dm), createdAt, updatedAt }`.
- **Message**: `{ id, role: "user" | "employee" | "system", senderId?,
  senderName?, text, at, kind?: "notice" | "plan" | "reply" | "error" | "ack",
  jobId?, attachments?: [{ attachmentId, mediaType, bytes, width, height,
  name?, originalDimensions? }] }`. A chat keeps its most recent 400 messages.
- **Seeded organization**: six employees — 项目经理
  (`emp-project-manager`, root router), 产品经理 (`emp-product-manager`),
  UI 设计师 (`emp-ui-designer`), 前端开发 (`emp-frontend`), 后端开发
  (`emp-backend`), 运营 (`emp-operations`); team name `AI 产品团队`; one group
  `group-main` (`项目协作群`) with all six members; one DM per employee named
  `dm-<employeeId>`. Default tree:

  - 项目经理 (root, router)
    - 产品经理
      - UI 设计师
      - 前端开发
      - 后端开发
    - 运营

The reporting tree is defined by each employee's `reportsTo` (employee id or
`null` for the root). It must stay a forest and never point at self or a
missing employee.

## DSH permission presets

Project and employee permissions refer to DSH permission preset names from
`ctx.permissionPresets.catalog()`.

- **Capture at creation**: `project.defaultPermissionPreset` is captured from
  the current session's DSH preset if that preset is in `options`. Otherwise
  it falls back to `catalog.defaultPreset` if that is in `options`, then to the
  first `options` entry. If the catalog is unavailable, it is left empty. The
  captured value is never recaptured on later `project.create` calls.
- **Validation**: when `options` is non-empty, any non-empty project default or
  employee preset must be in `options`. All presets DSH exposes (including
  `auto` and `custom` when listed) are accepted. When the catalog has no
  `options`, validation is skipped.
- **Self-heal**: when a project's stored `defaultPermissionPreset` is no longer
  in `options` (catalog changed), state and project-scoped routes replace it
  with the current session's initial preset using the same fallbacks; if the
  catalog is unavailable, the stored value is left unchanged.
- **Application**: for an employee DSH session, the preset used at creation is
  `employee.permissionPreset` when non-empty, otherwise the project default.
  It is applied via `ctx.permissionPresets.set` only when the employee's DSH
  session is **newly created** (first session, or a resume attempt that falls
  back to creation). A live or successfully resumed session keeps its own DSH
  permission; changing the project default or employee preset never
  retroactively modifies existing sessions. If no preset resolves, the new
  session keeps the DSH session default.

## Organization permissions

`employee.orgPermissions = { delegation, delegateTo, chatVisibility }`,
independent of DSH execution permissions.

| Field | Values | Meaning |
| --- | --- | --- |
| `delegation` | `none` | Caller may not delegate. |
| | `reports` | Caller may delegate to direct reports only. |
| | `subtree` | Caller may delegate to every subordinate in the reporting tree (not self). |
| | `custom` | Caller may delegate only to employee ids in `delegateTo`. |
| `delegateTo` | employee id array | Deduplicated; may not contain self, must reference existing employees. Cleared when `delegation !== "custom"`. |
| `chatVisibility` | `all` | Eligible in every project group chat. |
| | `groups` | Eligible only in groups where the employee is a member. |
| | `own` | Not eligible in any group chat; only its own DM. |

- Seeded defaults: 项目经理 `delegation=subtree`; 产品经理 `delegation=reports`;
  UI 设计师、前端开发、后端开发、运营 `delegation=none`; all seeded employees
  `chatVisibility=all`, `delegateTo=[]`. New employees default to
  `none`/`[]`/`all`.
- Legacy records missing `orgPermissions` are filled on load: the six seeded
  employee ids receive their seeded defaults, other employees get
  `{ delegation: "none", delegateTo: [], chatVisibility: "all" }`.
- These permissions constrain AI-to-AI collaboration only. Human users may
  address any employee and see all chats.
- Group eligibility for an employee is computed by
  `chatVisibility` (see table); DMs are accessible only by their own
  employee. `@所有人` expands to the group's eligible employees. Explicit
  mentions of ineligible employees are rejected with `403 ORG_CHAT_FORBIDDEN`.
- `team_delegate` enforces `delegation` on the caller: a forbidden target
  returns a tool error (`403 ORG_DELEGATION_FORBIDDEN`), and further checks
  apply (depth `ORG_DEPTH_LIMIT`, per-caller `ORG_COUNT_LIMIT`, per-job
  `ORG_JOB_LIMIT` = 24 total delegations, cycle `ORG_DELEGATION_CYCLE`, busy
  target `ORG_EMPLOYEE_BUSY`). Delegation is available only inside an
  organization task context (`ORG_DELEGATION_DISABLED` otherwise); DM tasks
  reject it with `403 ORG_DM_NO_DELEGATION`.
- Employee subagent bounds: `subagentDepth` 0–5, `subagentCount` 1–12.

## Orchestration summary (host)

- Each employee maps to a real DSH session (lazily created through
  `ctx.agents.create` with `agentOptions` from the employee's model; `setup`
  registers an employee-scoped `team_delegate` tool whose depth/count limits
  come from that employee). Resume cold sessions with `ctx.agents.resume`.
  Sessions are created with the applying preset described above.
- A top-level chat message with explicit `@name` mentions dispatches directly
  to the eligible mentioned employees. A message containing `@所有人` mentions
  all eligible group employees (this branch takes precedence). Otherwise the
  team router plans a JSON task list for eligible employees only (at most 8
  tasks, one per employee) and the workers run in parallel. Each worker reply
  is appended to the chat, then the router posts one synthesis. Only the
  top-level user message selects direct `@mention` dispatch; mentions inside
  an AI reply do not fan out on their own.
- Before any work starts, every dispatched message gets an immediate
  acknowledgement from its responsible employee: the DM employee, each
  explicitly mentioned eligible employee, or the group router once as
  coordinator for router-mode messages and `@所有人`. Acknowledgements are
  generated with a separate lightweight LLM call (same employee model route),
  ordered per chat, and appended with `kind: "ack"`; a generated job waits for
  its acknowledgement, then runs. Acknowledgements are generated in per-chat
  submission order, so queued messages are acknowledged immediately even while
  an earlier job or background delegation is still running.
- The router is the team's `routerEmployeeId` when that employee is eligible;
  otherwise the first eligible root, otherwise the first eligible employee.
  Groups without eligible employees cannot be dispatched into.
- Group workers collaborate through the `team_delegate` tool, which enforces the
  caller's `orgPermissions`, depth and per-employee child count, blocks cycles
  and busy targets, and enforces the per-job delegation budget. Delegation is
  asynchronous: the tool immediately returns
  `{ ok: true, dispatched: true, employeeId, employeeName, title }`; the target
  employee runs in the background and its reply is posted to the chat when it
  finishes. The job waits for all delegated tasks (including nested ones) to
  settle before completing. A delegated failure is posted as a system error
  and recorded in the job's results without rejecting the parent turn. A task
  watchdog aborts a stuck employee turn after ten minutes by default (the
  timeout is configurable through `createOrganizationOrchestrator`; `0`
  disables it).
- DM jobs are strictly 1:1: the DM employee is the only target, delegation is
  rejected, and no synthesis turn follows. Router-mode synthesis appends
  delegated results to the worker results it receives. Mention jobs wait for
  delegated results but do not add a separate synthesis turn. The
  `team_delegate` receipt is not a result; prompts tell employees not to wait
  for or invent child results.
- Employees configured with a non-empty `apiKey` use a dynamically registered
  OpenAI-compatible LLM adapter. The provider id is
  `org-<sha256(projectId) first 10 hex>-<employeeId>`, so providers are isolated
  per project; the model comes from the employee. An empty key uses the
  profile's default DSH route. The adapter streams the normal DSH
  `StreamChunk` protocol (tool calls included) so the employee's own DSH
  session can use tools, including `team_delegate`.
- Jobs are held per project runtime in insertion order. A job starts when the
  employees it targets are free. DM and mention jobs claim their target
  employees, and router-mode jobs claim the router, only until that employee's
  first turn finishes; a delegating employee therefore releases its session
  while background delegations keep running, and a follow-up message in the
  same or another chat can start. Follow-up jobs in a chat can run while an
  earlier job waits for background delegations. Employee turns still serialize
  per employee; busy delegation targets are rejected with
  `409 ORG_EMPLOYEE_BUSY`. Completed jobs are trimmed to keep at most 24.
- `job.assigned` starts with the DM, mentioned, or planned employees. When a
  running employee in a group task delegates through `team_delegate`, the
  target employee is added to that job's `assigned` list, so the job strip
  reflects working subagents. In a DM, `assigned` contains only the DM employee.
- User image attachments become `ImageBlock`s in the acknowledgement request
  and in the DM, mention, router planning/worker, and delegated-child prompts;
  synthesis turns do not resend them because the employee's session already
  holds the images. The custom OpenAI-compatible adapter resolves refs through
  `ctx.attachments.readImage` and sends `image_url` content parts.
- The plugin bundle declares the `organization-employee` agent preset, which
  enables DSH's `compaction-basic` automatic condensation and
  `tool-result-pruner` trimming without adding other tools. Every employee
  session is bound during setup to its recorded preset, or to
  `organization-employee` when none is recorded. Employee sessions therefore
  compact as context pressure builds and recover from context-window overflow
  instead of failing the task. Existing sessions with no recorded preset mount
  `organization-employee` on their next resume; the plugin requires the
  `agentPresets` service.

## Limits

`src/contracts.js` defines the enforced limits: team/project name 60,
employee name 60, role 40, duties/scope 4000, group name 60, group description
300, team description 500, message 4000, chat history 400, jobs 24, router
tasks 8, permission preset name 120, subagent depth 5, subagent count 12,
delegation total per job 24, watchdog 10 minutes, acknowledgement timeout
10 seconds and acknowledgement length 800 characters. The browser limits one
message to 8 images of at most 10 MB each and 20 MB in total; the store accepts
at most 20 image references and the DSH attachment service enforces its own
image limits.

## Browser contract

- A page tab is registered through `ctx.sidebarRightTabs.register({ id:
  '@local/dsh-organization', kind: 'organization', priority: 'builtin', title }`
  with `title` `组织`; its body is registered in the `sidebar.right.pane.tab`
  slot under key `'@local/dsh-organization'`, and it is opened with
  `ctx.sidebarRight.openTab(...)` from a `组织` button in
  `conversation.session.header.utilities`. The panel is bound to the opening
  session; the header's workspace and project are resolved from that session.
- The panel has two views: **聊天** (default) and **团队**.
  - **聊天**: chat selector for `项目协作群` groups and DMs, chronological
    timeline (human right, AI left with avatar/name/role, system centered), and
    a composer with text, group-only mention chips, image selection/paste (PNG,
    JPEG, WebP, GIF), and pending-image previews. In a DM the mention strip is
    hidden and legacy employee messages from other roles are not rendered. User
    messages with attachments render thumbnails through
    `/api/organization.attachment`. `@` shows a
    clickable employee name strip; `@所有人` adds a chip. Group create/edit/delete
    and member selection are available; DM
    chats cannot be edited or deleted. AI messages offer an `打开会话` action
    that calls `employee.open` and then `ctx.uiWorkspace.openSession`. A
    progress pill is shown while a job is active. The browser polls `state`
    every 2000 ms while jobs are active.
  - **团队**: team card showing the bound workspace title/path and project
    name, team name, router employee, project default DSH permission select,
    and description; organization tree with employee cards (permission
    summary, open session, edit/delete) and `添加员工`; the employee form
    covers identity, duties, scope, reports-to (`<select>` excluding self and
    descendants), provider/model/reasoning/base URL/API key (blank keeps the
    existing key, `已配置` state), the initial DSH permission select (blank
    inherits the project default), `派活范围`, `群聊可见范围`, the
    `custom` target checklist, and subagent depth/count.
- When the workspace has no project, the panel shows an onboarding card
  asking for the team name (default `AI 产品团队`) and calling
  `project.create` with `{ sessionId, teamName }`; it lists the six seeded
  roles. When there is no session, it asks the user to open a workspace
  session.
- The client is a single plain JS bundle (`window.__ModuleLoader__.load`)
  using `React.createElement` (no JSX), with its own CSS namespace
  (`.dsh-org-*`) and an injected `<style>`. It uses the absolute
  `/api/organization.*` paths above and sends `sessionId` with every POST.
