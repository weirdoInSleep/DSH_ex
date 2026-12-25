# Organization plugin — implementation contract

This file is the contract between the host routes, the browser bundle, and the
orchestrator. Everything listed here is implemented by the plugin itself; MCP
tool connections reuse DSH's native `@deepseek-ai/dsh-mcp-client` and
`@deepseek-ai/dsh-scope` packages (peer dependencies) rather than implementing
MCP inside the plugin.

The organization is **project-scoped**: one project is bound to one DSH
workspace, and team, employees, chats, MCP server configs and API keys live in
that project's independent store. Requests are attributed to a project through
`sessionId`.

The plugin keeps the organization layer (projects, employees, the reporting
tree, group and DM chats, group routing, images, chat visibility and DSH
execution permission presets). Employee tools, skills, native subagents and
context compaction come from **DSH Agent presets** (`agentPreset`); each
employee can also have DSH-native MCP servers (`mcpServers`) mounted in its own
Agent scope (see [Employee MCP servers](#employee-mcp-servers)). The plugin no
longer emits immediate acknowledgements and does not provide a cross-employee
delegation tool; group routing is the only organization-level dispatch layer it
provides. Native DSH Agent Teams are not used to replace the persistent
employee organization.

## HTTP conventions

All routes are registered with `ctx.connection.fetch.register(...)`, accept and
return JSON, and answer `{ "ok": true, ... }` on success. Errors are
`{ "ok": false, "error": "message" }` with a 4xx/5xx status. Responses use
`cache-control: no-store`.

- Every `POST` route requires a non-empty `sessionId` in the JSON body.
- `GET /api/organization.state` and `GET /api/organization.attachment` require
  `sessionId` as a query parameter.
- Unknown request fields are ignored. Malformed or invalid fields return `400`.
- The `ORG_*` labels in this document identify error semantics (the `OrgError`
  code used by the host and tests). They are **not** wire fields: the HTTP error
  body always contains only `ok` and `error`. The message is the user-facing
  string.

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

Except for `employee.open`, `chat.dispatch` and `attachment`, all routes return
the full state envelope:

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
    "workspacePath": "E:/…",
    "workspaceTitle": "…",
    "name": "…",
    "description": "",
    "defaultPermissionPreset": "…",
    "createdAt": 0,
    "updatedAt": 0
  },
  "workspace": { "id": "ws-…", "title": "…", "path": "E:/…" },
  "permissionCatalog": {
    "options": [{ "value": "…", "name": "…", "description": "…" }],
    "defaultOptions": [{ "value": "…", "name": "…", "description": "…" }],
    "defaultPreset": "…"
  },
  "agentPresets": [
    { "id": "standard", "name": "Standard", "description": "…" }
  ],
  "context": {
    "sessionId": "…",
    "currentPermissionPreset": "…",
    "projectBound": true
  }
}
```

- `state` and `project` are `null` when the workspace has no project; `jobs` is
  then `[]`, `context.projectBound` is `false`, and `workspace`,
  `permissionCatalog`, `agentPresets` and `context.currentPermissionPreset` are
  still present.
- `state` is the sanitized store snapshot: every employee has `hasApiKey` and
  never `apiKey`; every chat has `messages` in chronological order. Historical
  acknowledgement messages (`kind: "ack"`) are **not** stripped from the
  snapshot; the browser hides them and the orchestrator excludes them from
  prompt transcripts (see [State model](#state-model)). Employee `mcpServers`
  are included in full, including plaintext `env`/`headers`, and are not masked
  (the browser renders these values only in the employee edit form; employee
  cards show only counts and server names). No MCP connection/startup status or
  warning list is included in state.
- `jobs` is the project's recent orchestrator job list in insertion order
  (oldest first; finished jobs are trimmed to keep at most 24).
- `project` is the project metadata from `projects.json` (see below).
- `workspace` is the resolved workspace (`id`, `title`, `path`).
- `permissionCatalog` comes from `ctx.permissionPresets.catalog()`. Missing or
  failing DSH services degrade to empty `options`/`defaultOptions` and `""`
  `defaultPreset`.
- `agentPresets` comes from `ctx.agentPresets.list()` and is read fresh for
  each response. Each element is `{ id, name?, description?, broken? }`:
  `name`, `description` and `broken` are omitted when absent. `broken` is
  DSH's diagnostic string (not a boolean). The array may be empty. A missing
  service or a failing `list()` logs a warning and degrades to `[]`.
- `context` carries the resolved session id, the current DSH permission preset
  of that session (`null` when the service or live session is unavailable), and
  whether the workspace already has a project.
- `agentPresets` is included in every state-envelope response, including when
  `state` is `null`.

## Routes

### `GET /api/organization.state?sessionId=…`

Returns the state envelope, including the current DSH Agent preset roster
(`agentPresets`) and each employee's MCP configuration. When no project exists,
still returns `200` with `state: null`. If the session cannot be resolved:
`400` when `sessionId` is missing, `409 ORG_SESSION_UNBOUND` otherwise.

### `POST /api/organization.project.create`

Body: `{ "sessionId": "…", "teamName": "…" }` (`teamName` optional).

- If the workspace has no project: creates it. `project.name` is `teamName`
  when supplied, otherwise the workspace title (or workspace id as last
  resort). Seeds the store with the six default roles, default chats, and team
  router; seeded employees use `agentPreset: "standard"` and
  `orgPermissions: { "chatVisibility": "all" }`, with `mcpServers: []`. Captures
  `project.defaultPermissionPreset` from the current session's DSH preset (see
  [DSH permission presets](#dsh-permission-presets)). If `teamName` is present
  it must be a non-empty trimmed string of at most 60 characters.
- If the workspace already has a project: the call is idempotent and does not
  create anything. A supplied `teamName` updates `state.team.name` only;
  `project.name` and `project.defaultPermissionPreset` stay as they were.
- Returns the state envelope.

### `POST /api/organization.employee.save`

Body: `{ "sessionId": "…", "employee": { … } }`.

- `employee.id` absent or empty creates a new employee; otherwise the existing
  employee is updated. A provided id that does not match an existing employee
  returns `404 ORG_NOT_FOUND`. `id`, `sessionId` and `createdAt` are never
  taken from the request for updates; omitted fields keep their stored values.
- On update, an omitted `apiKey` preserves the stored key, `apiKey: ""` clears
  it, and a non-empty value replaces it. `hasApiKey` reflects this.
- `permissionPreset` is validated: empty string is allowed and means "inherit
  the project default"; a non-empty value must be in
  `permissionCatalog.options` when that list is non-empty (max 120
  characters). Invalid value: `400 ORG_BAD_PERMISSION_PRESET`
  (`DSH 权限预设无效：X`).
- `agentPreset` (new):
  - When present, it must be a string whose trimmed value is non-empty;
    otherwise `400 ORG_BAD_AGENT_PRESET`. The host then reads the DSH Agent
    preset roster. If the roster is non-empty, the id must exist
    (`400 ORG_UNKNOWN_AGENT_PRESET`) and must not be marked `broken`
    (`400 ORG_BROKEN_AGENT_PRESET`; the message includes DSH's diagnostic text
    from `broken`). If the roster is empty or unavailable, the existence and
    broken checks are skipped.
  - The store validates the id format and length: at most 120 characters and
    matching `[a-z0-9][a-z0-9-]*`; violations return `400 ORG_BAD_AGENT_PRESET`.
    Because the roster lookup runs before the store format check, a malformed
    or over-long id that is not in an available roster is reported as
    `ORG_UNKNOWN_AGENT_PRESET`.
  - Omitted on update: the stored value is kept. New employees default to
    `standard`. No roster validation runs when the field is omitted.
- `mcpServers`:
  - When present: `null` or `[]` normalizes to an empty list; otherwise the
    value must be an array of at most 8 objects. Structural normalization
    (`src/mcp-config.js`) runs first, followed by DSH's
    `McpClientHost.validate` through the orchestrator (`src/mcp-dsh.js`). Any
    structural or DSH validation failure returns `400 ORG_BAD_MCP` (DSH
    validation failures use the message prefix `MCP 配置无效：`; unsupported
    fields, templates and policy violations are rejected there). If a
    non-empty list is validated while the DSH MCP runtime cannot be loaded,
    the route returns `503 ORG_MCP_UNAVAILABLE`. Empty lists skip runtime
    validation. Omitted on update: the stored list is kept. New employees
    default to `[]`.
  - Structural rules: each entry needs `serverName`
    (`[A-Za-z0-9_-]{1,32}`, unique within the employee) and `transport`
    (`stdio` or `streamable-http`). `stdio` requires `command` and accepts
    `args` (string array, default `[]`), `env` (string map, default `{}`) and
    `cwd`; `streamable-http` requires an http(s) `url` and accepts `headers`
    (string map, default `{}`). Reserved keys for the other transport are
    dropped. Every other top-level key is passed through as a DSH mcp-client
    advanced field (for example `toolLoading`, `startupTimeoutMs`,
    `toolCallTimeoutMs`, `closeTimeoutMs`, `failOnStartupError`,
    `expandTemplates`, `maxInstructionBytes`, `catalogDescriptionMaxLength`,
    `reconnect`); DSH validates them. `__proto__`, `prototype` and
    `constructor` are rejected; `oauth` is not supported and is rejected with
    `400 ORG_BAD_MCP`. Advanced fields must be JSON-serializable and at most
    32768 UTF-8 bytes per server. See [Limits](#limits) for per-field limits.
  - Validation does not probe server connectivity. Saving MCP configuration
    only validates and stores it; it does not create a DSH session or mount
    MCP servers. Mounting happens when an employee Agent is created or resumed
    through the organization plugin (see [Employee MCP servers](#employee-mcp-servers)).
    `env` and `headers` are stored and returned in plaintext (see
    [State envelope](#state-envelope)); prefer `${credential:REF}` templates
    with `expandTemplates: true` or non-sensitive values over raw secrets.
  - If the normalized list differs from the stored one (stable comparison
    ignoring object key order; list order and values count) and the employee
    is busy or still participating in a queued/running job (`isEmployeeBusy`
    or `employeeInActiveJob`), the save returns `409 ORG_EMPLOYEE_BUSY` before
    writing, with an MCP-specific message. Re-saving an equivalent list
    (including key-order-only differences) is allowed while busy. Provided
    lists are still validated.
- Switching the Agent preset for an existing employee:
  - When an update supplies an `agentPreset` different from the stored one, the
    host checks both the busy state (`isEmployeeBusy`) and active-job
    participation (`employeeInActiveJob`). A rejected switch returns
    `409 ORG_EMPLOYEE_BUSY` before the change is saved. Busy covers active job
    turns/claims, a running live session, and a session creation or resume in
    flight (a persisted `sessionId` is not required yet). Participation covers
    queued job targets, employees assigned to a queued/running job (workers stay
    counted through the router's synthesis), and the job's router (including
    while workers run).
  - Otherwise, after saving, the host invokes the orchestrator session reset.
    If the employee has a session, the handle is released and `sessionId` is
    cleared; the next message creates a new DSH session under the new preset.
    If the employee has no session, the reset is a no-op and only the field is
    saved. The reset re-checks the same busy/participation conditions and
    rejects a busy or participating employee with `409 ORG_EMPLOYEE_BUSY`.
  - The old DSH session remains in DSH; the organization's chat history is
    unchanged. The new DSH session starts with an empty DSH context, while
    prompt transcripts still include the organization chat history.
  - If the reset fails (for example, the employee became busy or started
    participating in a job in the meantime, or disposing the live handle
    failed), `agentPreset` is rolled back to its previous value and
    `mcpServers` is restored to its previous value as well; the orchestrator's
    model/adapter sync is refreshed. Other fields saved by the same request
    (`name`, `model`, `apiKey`, …) remain saved. On a failed reset, `sessionId`
    is unchanged; when disposal fails, the live handle remains registered. The
    error is returned to the caller. If the failure happened after the old MCP
    scope was released, the next message re-mounts the rolled-back MCP
    configuration.
- MCP-only changes (the Agent preset is unchanged): after saving, the host
  calls `reloadEmployeeSession`. The orchestrator releases the employee's MCP
  scope and live Agent handle while keeping `sessionId`; the next message or
  `employee.open` resumes the same DSH session and mounts the new MCP
  configuration. If the employee has no session, only the MCP scope is
  released and the next message creates the session normally. If the reload
  fails, `mcpServers` is rolled back to its previous value; other fields saved
  by the same request remain saved, `sessionId` is unchanged, the
  model/adapter sync is refreshed, and the error is returned. If the old MCP
  scope had already been released, the next message re-mounts the rolled-back
  configuration.
- If both `agentPreset` and `mcpServers` change, the Agent-preset reset above
  takes precedence: `sessionId` is cleared and the next message creates a new
  DSH session that mounts the new MCP configuration.
- Updates that do not supply a different `agentPreset` or a changed
  `mcpServers` list are allowed while the employee is busy or still
  participating in a job, and keep the existing session.
- `orgPermissions` is validated and normalized to `{ chatVisibility }` (see
  [Organization permissions](#organization-permissions)). An invalid
  `chatVisibility` returns `400 ORG_BAD_CHAT_VISIBILITY`; a non-object value
  returns `400`. Legacy `delegation` and `delegateTo` keys are ignored and
  dropped; no delegation validation remains.
- Other validations include reporting-tree cycle/self-report rejection, known
  `reportsTo`, valid provider/model/base URL, and identity/length fields.
- Returns the state envelope. The orchestrator is notified so the employee's
  next run uses the updated model and permissions, and so the custom-provider
  adapter is re-synced.

### `POST /api/organization.employee.delete`

Body: `{ "sessionId": "…", "id": "…" }`.

- `404 ORG_NOT_FOUND` if the employee does not exist.
- `409 ORG_EMPLOYEE_BUSY` if the employee is busy or still participating in an
  active job (`isEmployeeBusy` or `employeeInActiveJob`; see `employee.save` for
  the full definitions).
- Reparents direct reports to the deleted employee's manager, strips the
  employee from group members and the team router, and removes the employee's
  DM chat.
- Releases the employee's MCP scope and DSH session handle. The DSH session
  itself and the external MCP servers are not deleted.
- Returns the state envelope.

### `POST /api/organization.employee.open`

Body: `{ "sessionId": "…", "id": "…" }` → `{ "ok": true, "sessionId": "…" }`.

Creates or resumes the employee's real DSH session and returns its session id.
A newly created session uses the employee's current `agentPreset` and the
applying DSH permission preset. If resuming the recorded session fails, a fresh
session id is created and stored on the employee; the old DSH session log is
left untouched (see [Orchestration summary](#orchestration-summary-host)). The
browser then opens it with `ctx.uiWorkspace.openSession(sessionId)`. If the
employee has MCP servers, they are mounted in the Agent scope before this route
returns; mount failures are logged and do not fail the route (see
[Employee MCP servers](#employee-mcp-servers)).

### `POST /api/organization.team.save`

Body: `{ "sessionId": "…", "name"?, "description"?, "routerEmployeeId"?, "defaultPermissionPreset"? }`.

- Each field is optional; omitted fields keep their current value.
- `defaultPermissionPreset` must be a non-empty preset in
  `permissionCatalog.options` (when that list is non-empty), otherwise
  `400 ORG_BAD_PERMISSION_PRESET` (`DSH 权限预设无效：X`). It updates
  `project.defaultPermissionPreset`; existing employee sessions are not
  touched.
- `name` ≤ 60, `description` ≤ 500. If the team has employees,
  `routerEmployeeId` must point to one; `null` is accepted only when the team
  has no employees (`400 ORG_ROUTER_INVALID`).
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
(`400 ORG_DM_PROTECTED`); a missing group returns `404 ORG_NOT_FOUND`. Returns
the state envelope.

### `POST /api/organization.chat.dispatch`

Body: `{ "sessionId": "…", "chatId": "…", "text": "…", "images"?: [{ "mediaType": "image/png", "data": "<base64>", "name"?: "…" }] }` → `{ "ok": true, "job": { … } }`.

- The user message is appended and a job is queued before returning; the
  orchestrator runs asynchronously and appends employee and system messages.
  Jobs start when their required employee sessions are free. The browser
  refreshes `state` periodically (every 2000 ms) and after actions.
- **No acknowledgements.** The current code never generates confirmation
  messages and makes no second confirmation LLM call. `kind: "ack"` is not
  emitted; legacy ack messages already stored in a chat remain in `state` but
  are hidden by the browser and excluded from prompt transcripts.
- Routing modes:
  - **DM**: the DM's employee is the only target. Mentions inside a DM
    message are not routed and no other employee is added to `assigned`. There
    is no synthesis turn. Delegation is not available (no such tool exists).
  - **Group — `@所有人`**: takes precedence; every eligible employee in the
    group is a target (`mode: "mentions"`).
  - **Group — explicit `@name` mentions**: the eligible mentioned employees
    are targets (`mode: "mentions"`). Mention jobs run each target directly
    and do not add a synthesis turn.
  - **Group — router mode**: the router plans a JSON task list for eligible
    employees only (at most 8 tasks, at most one per employee; duplicate
    employee tasks are merged), workers run in parallel, each worker reply is
    appended to the chat, and then the router posts one synthesis of the
    worker results. Only top-level user messages select direct `@mention`
    dispatch; mentions inside an AI reply do not fan out.
  - A router-mode job whose planning reply is not valid JSON or yields no
    usable tasks falls back to the router answering directly; `assigned`
    becomes `[router]` and `taskTitles` becomes a compact title of the user
    message.
- The router is the team's `routerEmployeeId` when that employee is eligible;
  otherwise the first eligible employee with no manager or with an ineligible
  manager; otherwise the first eligible employee. Groups without eligible
  employees cannot be dispatched into (`400 ORG_EMPTY_GROUP`).
- A job's prompt transcript includes the conversation before its user message
  and the messages between that user message and the next user message, so
  later queued messages do not leak into earlier jobs. It excludes messages
  with `kind: "ack"`. In a DM it only includes the user, the DM employee and
  system notices; legacy messages authored by other employees are excluded.
  The transcript keeps at most the last 14 messages and 5000 characters, with
  each line truncated to 500 characters.
- `text` must be a trimmed string of at most 4000 characters; it may be empty
  only when `images` is non-empty, in which case the stored message text is
  `[图片]`.
- `images` entries are validated and stored through
  `ctx.attachments.admitPromptContent`; the resulting `ImageAttachmentRef`s are
  written to the user message's `attachments` and passed as image blocks to
  the DM/mentioned employees, the router planning prompt and the worker
  prompts. The router synthesis does not resend them because the router's
  session already received the images during planning. Invalid images return
  `400 ORG_BAD_IMAGE`; a profile without the attachment service returns
  `503 ORG_IMAGES_UNAVAILABLE`; more than 20 admitted image references are
  rejected by the store with `400 ORG_BAD_ATTACHMENT`.
- Group chat pre-checks: when the group has no employee eligible under
  `chatVisibility`, `400 ORG_EMPTY_GROUP` (`该群聊没有具备访问权限的 AI 员工，请检查群成员或群聊可见范围。`);
  when the message has no `@所有人` and explicitly `@name`s an employee who is
  not eligible for that group, `403 ORG_CHAT_FORBIDDEN`
  (`以下员工没有该群聊的访问权限：…`). `@所有人` mentions every eligible
  employee in the group and takes precedence: a message containing `@所有人`
  along with an inaccessible explicit mention is not rejected and dispatches to
  all eligible employees.
- Failure handling: a failed worker turn is posted as a system error
  (`kind: "error"`) and its failure text is included in the router synthesis;
  the job can still complete. A failed mention target is likewise posted as a
  system error and does not fail the job. A failed router planning turn, a
  failed router synthesis turn, or a failed DM turn marks the job `failed` and
  posts a system error. An employee turn with no text reply fails with
  `502 ORG_EMPTY_REPLY`; a watchdog timeout fails with `504 ORG_TASK_TIMEOUT`.
- `job = { id, chatId, status, assigned, taskTitles, startedAt, completedAt?, error? }`
  with status `queued | running | done | failed`. `assigned` starts with the
  DM or mentioned employees for those modes; router-mode jobs start with `[]`
  and populate it after planning (falling back to `[router]` when planning
  yields no usable tasks). `taskTitles` contains the planned task titles, or a
  compact title of the user message for DM/mention/fallback jobs. The employee
  session is the execution unit; the plugin does not register a `team_delegate`
  tool and does not spawn organization employees as subagents. Native DSH
  subagents, when
  the selected Agent preset provides them, run inside the employee's DSH
  session and are not organization employees.
- Chat missing: `404 ORG_NOT_FOUND`. DM's employee missing at dispatch:
  `404 ORG_EMPLOYEE_GONE`. If the chat or the DM employee disappears after the
  job is queued, the running job fails with `404 ORG_CHAT_GONE` or
  `ORG_EMPLOYEE_GONE` and posts a system error.

### `GET /api/organization.attachment?sessionId=…&attachmentId=…`

Returns the image bytes for an image referenced by a message in the session's
project (`content-type` from the stored reference). Only attachment ids present
in that project's chat messages are served; unknown ids return
`404 ORG_NOT_FOUND`. The plugin requires `ctx.attachments.readImage`; without a
usable attachment service it returns `503 ORG_IMAGES_UNAVAILABLE`.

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
  backed up next to its project file as
  `<project-file>.corrupt-<stamp>.json` and reseeded.
- Legacy migration: when `projects.json` does not exist and no project is
  registered, a valid legacy `<profile>/organization/data.json`
  (`{ version, team, employees, chats }`) is copied into the first resolved
  workspace's project file, then the registry is written. The migration runs
  at initialization when workspace data is available, or lazily on the first
  request that resolves a workspace. It is skipped if the target project file
  already exists. The original `data.json` is left untouched.
- Employee MCP server configs (including plaintext `env`/`headers`) are stored
  with the employee records in the project store and returned by state; they
  are not encrypted. Runtime MCP scopes are not persisted.
- No route deletes, renames or moves a project. `project.name` is fixed at
  creation; `team.name` is separate.
- Loaded employee records are normalized in memory (see [State model](#state-model)).
  Legacy messages are not rewritten, so historical `kind: "ack"` messages can
  remain in a project file.

## State model

`state = { version, team, employees, chats }`. Authoritative defaults live in
`src/contracts.js`.

- **Team**: `{ name, description, routerEmployeeId, createdAt, updatedAt }`.
- **Employee** (public snapshot): `id`, `name`, `role`, `avatar`, `color`,
  `duties`, `scope`, `reportsTo`, `provider`, `model`, `reasoningEffort`,
  `hasApiKey`, `baseUrl`, `permissionPreset`, `agentPreset`, `orgPermissions`,
  `mcpServers`, `sessionId`, `createdAt`, `updatedAt`. The stored record
  additionally holds `apiKey`, which is never returned. Defaults: provider
  `deepseek-official`, model `deepseek-flash`, reasoning effort `high`,
  `baseUrl` `https://api.deepseek.com`, `permissionPreset` `""`, `agentPreset`
  `standard`, `orgPermissions: { chatVisibility: "all" }`, `mcpServers: []`,
  `sessionId: null`. `mcpServers` entries are normalized DSH mcp-client configs;
  their `env`/`headers` are returned in plaintext (unlike `apiKey`, which is
  never returned). There are no `subagentDepth` or `subagentCount` fields.
- **Chat**: `{ id, kind: "group" | "dm", name, description?, memberIds,
  messages, employeeId? (dm), createdAt, updatedAt }`.
- **Message**: `{ id, role: "user" | "employee" | "system", senderId?,
  senderName?, text, at, kind?: "notice" | "plan" | "reply" | "error",
  jobId?, attachments?: [{ attachmentId, mediaType, bytes, width, height,
  name?, originalDimensions? }] }`. A chat keeps its most recent 400 messages.
  Legacy messages may still carry `kind: "ack"`; the current plugin never
  creates them. The browser hides ack messages from the timeline and chat-list
  previews, and the orchestrator excludes them from prompt transcripts. They
  are not deleted from storage and may be present in `state`.
- **Seeded organization**: six employees — 项目经理
  (`emp-project-manager`, root router), 产品经理 (`emp-product-manager`),
  UI 设计师 (`emp-ui-designer`), 前端开发 (`emp-frontend`), 后端开发
  (`emp-backend`), 运营 (`emp-operations`); team name `AI 产品团队`; one group
  `group-main` (`项目协作群`) with all six members; one DM per employee named
  `dm-<employeeId>`. All seeded employees use `agentPreset: "standard"`,
  `permissionPreset: ""`, `orgPermissions: { chatVisibility: "all" }` and
  `mcpServers: []`.
  Default tree:

  - 项目经理 (root, router)
    - 产品经理
      - UI 设计师
      - 前端开发
      - 后端开发
    - 运营

The reporting tree is defined by each employee's `reportsTo` (employee id or
`null` for the root). It must stay a forest and never point at self or a
missing employee. It is used for organization display, router fallback and the
employee prompt; it is not a delegation permission.

### Loaded-state normalization

When a project store is loaded, employees are normalized in memory:

- `orgPermissions` is reduced to `{ chatVisibility }`; an invalid or missing
  visibility becomes `all`. Legacy `delegation` and `delegateTo` keys are
  removed.
- `subagentDepth` and `subagentCount` are deleted.
- A missing or blank `agentPreset` becomes `organization-employee` when the
  employee already has a non-blank `sessionId` (after trimming), otherwise
  `standard`. An existing `agentPreset` is trimmed.
- Missing `permissionPreset` becomes `""`.
- `mcpServers`: a missing or `null` list becomes `[]`; a present list is
  normalized with `normalizeMcpServers`. If it cannot be normalized (wrong
  shape, invalid name, unsupported transport, invalid limits, etc.), it is
  replaced with `[]` so the project still loads; saving the employee validates
  it again. Valid entries are normalized (defaults, trimming, dropped/blocked
  keys) as described in [Employee MCP servers](#employee-mcp-servers).
- Chats and messages are not rewritten; historical `kind: "ack"` messages are
  kept.

## Agent presets

Employee capabilities — tools, skills, native subagents and context compaction
— come from a DSH Agent preset selected by `employee.agentPreset`. This is
independent of the DSH execution permission preset (`permissionPreset`). MCP
server configuration is separate per employee and is not part of the Agent
preset roster; see [Employee MCP servers](#employee-mcp-servers).

- **Default and legacy values**: new employees default to `standard` (DSH's
  native default preset, with the full native tool set: terminal, file/search,
  skills, Web, native subagents and compaction). On load, an employee without
  a recorded preset becomes `organization-employee` when it already has a
  non-blank `sessionId` (after trimming), otherwise `standard`.
- **Compatibility preset**: the plugin bundle (`cordis.patch.yml`) declares
  `organization-employee` (`组织员工`). It is a static mirror of the complete
  tool set of DSH's `standard.patch.yml` (including native subagents and
  compaction), and exists only to keep legacy employee sessions working. It is
  not the default for new employees. It must be kept in sync when DSH is
  upgraded or it can lag behind `standard`; it has been verified against the
  current DSH version.
- **Roster**: `GET /api/organization.state` returns `agentPresets`, read from
  `ctx.agentPresets.list()` on each response. Each element is
  `{ id, name?, description?, broken? }`; optional fields are omitted when
  absent. `broken` is a diagnostic string, not a boolean; when present, the
  preset is not usable. The roster may be empty. A missing service or a failing
  `list()` logs a warning and degrades to `[]`.
- **Save validation**: see `employee.save`. The id must be non-empty, at most
  120 characters and match `[a-z0-9][a-z0-9-]*`; when the roster is available,
  it must exist and must not be broken. Errors: `ORG_BAD_AGENT_PRESET`,
  `ORG_UNKNOWN_AGENT_PRESET`, `ORG_BROKEN_AGENT_PRESET`.
- **Session binding and switching**: when an employee DSH session is created,
  `meta.agentPreset` is the employee's preset (fallback `standard`). During
  setup the orchestrator mounts the preset recorded on the session when
  available, otherwise the employee's `agentPreset` (fallback `standard`),
  through `ctx.agentPresets.mount`. Resuming an existing session keeps its
  recorded preset. Changing `agentPreset` for an employee with a session does
  not mutate the old session: `employee.save` releases the handle and clears
  `sessionId`, so the next message creates a new session with the new preset.
  The old DSH session remains in DSH; organization chat history is unchanged.
  A busy employee or one still participating in an active job returns
  `409 ORG_EMPLOYEE_BUSY`, and the reset re-checks the same conditions. If the
  reset fails (busy/participation or releasing the session fails), the saved
  preset is rolled back while other fields from the same save remain,
  `sessionId` is unchanged, and the model/adapter sync is refreshed. Preset
  revisions are picked up on session creation or cold resume (or after a full
  DSH restart); a still-live Agent keeps its old revision until its session is
  released or DSH restarts.
- **Preset management**: preset definitions are owned by DSH, not this plugin.
  Users can create or customize presets in DSH (Creator mode) and select them
  per employee; the DSH Web preset configuration viewer is read-only. The
  plugin does not ship a preset YAML editor. `standard` comes from DSH; only
  the legacy `organization-employee` compatibility preset is declared by this
  bundle.
- **No cross-employee delegation**: the plugin registers no delegation tool in
  employee sessions and has no organization delegation permissions, depth,
  count or per-job delegation limits. Native subagents run inside the
  employee's DSH session and are not organization employees. Organization
  colleagues collaborate only through user `@` mentions, `@所有人`, or group
  routing. Native DSH Agent Teams are not used to replace this persistent
  employee organization.

## Employee MCP servers

Each employee can have multiple DSH-native MCP servers in `employee.mcpServers`
(default `[]`; at most 8). The plugin does not implement MCP itself: it validates
entries with DSH's `McpClientHost.validate` and mounts them with
`@deepseek-ai/dsh-mcp-client`, using an Agent-scoped Cordis scope created with
`@deepseek-ai/dsh-scope`'s `createScope(ctx, agent)`. Both packages are peer
dependencies (`>=0.4.0-alpha.1 <0.5.0`, aligned with DSH 0.4.x and verified
against 0.4.0-alpha.1). MCP configuration is independent of Agent presets and
DSH execution permission presets.

### Configuration

Each entry is one DSH mcp-client server config; `employee.save` documents the
validation, busy rules, reload behavior and error codes, and [Limits](#limits)
lists the numeric caps. `serverName` is unique within the employee; different
employees may use the same name. `transport` is `stdio` or `streamable-http`:
stdio uses `command`, `args`, `env` and optional `cwd`; HTTP uses `url` and
`headers`. Other top-level keys are pass-through DSH advanced fields (for
example `toolLoading`, `startupTimeoutMs`, `toolCallTimeoutMs`,
`closeTimeoutMs`, `failOnStartupError`, `expandTemplates`, `maxInstructionBytes`,
`catalogDescriptionMaxLength`, `reconnect`); DSH validates them. `oauth` is not
supported and is rejected with `400 ORG_BAD_MCP`.

Normalization is performed in `src/mcp-config.js`; the store trims `serverName`,
`command`, `url`, `cwd` and `env`/`headers` keys and applies the defaults
`args: []`, `env: {}` and `headers: {}`, omitting a blank `cwd`. Values are
preserved (the browser's line-based editor trims argument lines and header
values while preserving env values). Reserved keys belonging to the other
transport are dropped.

`env` and `headers` are stored and returned in plaintext (see
[State envelope](#state-envelope)); they are not encrypted or masked. Prefer
DSH credential templates (`${credential:REF}`) with `expandTemplates: true`
(requires DSH's credentials service) or non-sensitive values instead of raw
tokens.

### Scope, tools and isolation

- When the organization plugin creates or resumes an employee Agent (for
  example organization chat dispatch, `employee.open`, or an employee's next
  message), `ensureAgent` mounts that employee's MCP servers in the Agent's
  scope. A live Agent reuses its existing mount; the servers are not mounted
  twice.
- MCP tools are named `mcp__<serverName>__<tool>`. MCP instructions and the
  resource tools provided by DSH mcp-client also live in that Agent scope. Only
  the employee itself can use them: **native subagents do not inherit MCP
  tools, instructions or resources**, and other employees and non-employee DSH
  sessions (including the main DSH session) cannot see them. Different
  employees may reuse the same `serverName` without collision.
- Resuming an employee session directly in DSH without going through the
  organization plugin does not guarantee that MCP is mounted; use the
  organization panel to open the employee or send a message so the plugin
  (re)mounts the servers.

### Startup, failure and status

- Multiple servers start in parallel. When `startupTimeoutMs` is not set, the
  plugin adds a 30000ms per-server startup budget (matching DSH's mcp-manager
  default); an explicit value is passed through. Mounting is awaited while the
  Agent is ensured, so the first open/message may wait up to about that budget
  if a server is slow. Saving configuration does not probe connectivity.
- Mount failures and per-server activation warnings are logged with
  `[dsh-organization]` and do not fail the employee turn; tools from failed
  servers are unavailable and the employee continues with the remaining tools.
  `failOnStartupError: true` is also caught and logged as a warning. DSH
  mcp-client handles reconnects.
- No live MCP connection/startup status is exposed in `state` or the browser;
  warnings exist only in server logs.

### Lifecycle and release

- MCP is attached during `ensureAgent` after the Agent has been created or
  resumed. `employee.save` handles MCP-only reloads and preset resets as
  described in that route.
- MCP scopes are released on `resetEmployeeSession`, `reloadEmployeeSession`,
  employee deletion, and plugin disposal. Disposing the Agent handle alone does
  not release its MCP scope, so the plugin disposes it explicitly; an
  `agent.ctx.effect` callback is a backstop. External MCP server processes are
  managed by DSH mcp-client, not by the organization plugin.
- For tests, `createOrganizationHost` and `createOrganizationOrchestrator`
  accept an optional `mcpRuntime` (`{ validate, mount }`); production resolves
  `src/mcp-dsh.js` through a dynamic import.

## DSH permission presets

This section covers DSH execution/approval permission presets (`permissionPreset`),
not Agent presets (`agentPreset`). Project and employee permissions refer to DSH
permission preset names from `ctx.permissionPresets.catalog()`.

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
  session keeps the DSH session default. Switching an employee's Agent preset
  starts a new DSH session, so the permission preset is applied at that
  creation like any other new session.

## Organization permissions

`employee.orgPermissions = { chatVisibility }`, independent of DSH execution
permissions and Agent presets.

| Field | Values | Meaning |
| --- | --- | --- |
| `chatVisibility` | `all` | Eligible in every project group chat. |
| | `groups` | Eligible only in groups where the employee is a member. |
| | `own` | Not eligible in any group chat; only its own DM. |

- All seeded employees and new employees default to `chatVisibility: "all"`.
  Legacy records missing `orgPermissions` are filled with
  `{ chatVisibility: "all" }`; invalid values also fall back to `all`.
- These permissions constrain AI employees' group eligibility and
  collaboration scope only. Human users may address any employee and see all
  chats.
- Group eligibility for an employee is computed by `chatVisibility` (see
  table); DMs are accessible only by their own employee. `@所有人` expands to
  the group's eligible employees. Explicit mentions of ineligible employees are
  rejected with `403 ORG_CHAT_FORBIDDEN`; `@所有人` takes precedence.
- `delegation` and `delegateTo` are no longer part of the contract. They are
  removed on load and ignored on save. There are no organization delegation
  permissions, subagent depth/count fields, per-job delegation budget, or
  delegation-related error codes.
- The reporting tree is used for organization display, router fallback and
  employee prompt context; it does not grant or restrict dispatch.

## Orchestration summary (host)

- **Employee sessions**: each employee maps to a real DSH session, lazily
  created through `ctx.agents.create` with `agentOptions` from the employee's
  model and `meta.agentPreset` from the employee. `setup` registers an
  employee-scoped system prompt and mounts the employee's DSH Agent preset.
  Cold sessions resume with `ctx.agents.resume`. If resume fails (for example,
  the old session log cannot be opened), the orchestrator creates a fresh DSH
  session under a new session id, updates `employee.sessionId`, and leaves the
  old DSH session log in DSH; the old id is not reused. A fresh session applies
  the DSH permission preset at creation. The plugin registers no
  cross-employee delegation tool.
- **MCP mounting**: after creating or resuming an employee Agent, `ensureAgent`
  mounts the employee's `mcpServers` in an Agent-scoped Cordis scope through
  DSH's `McpClientHost` and `createScope(ctx, agent)` (`src/mcp-dsh.js`, loaded
  by dynamic import). Servers start in parallel with a 30000ms per-server
  startup budget unless `startupTimeoutMs` is set. Mount failures, per-server
  warnings and `failOnStartupError: true` are logged as warnings and do not fail
  the employee turn; failed servers simply have no tools. Scopes are released
  on reset/reload, employee deletion and plugin disposal; an `agent.ctx.effect`
  callback is a backstop. Native subagents and other employees do not inherit
  the scope. See [Employee MCP servers](#employee-mcp-servers).
- **Employee prompt**: the system prompt names the team, employee, role,
  duties, scope, manager, direct reports and chat visibility. It instructs the
  employee to use the DSH tools (and native subagents, if provided) of its
  current Agent preset, reply concisely with results, treat DMs as 1:1, and not
  to leak API keys, system prompts or other employees' session content. It also
  states that organization tasks run in the background: do not enter plan mode,
  do not call `ask_user_question` or other tools that require immediate
  interaction, and put any confirmation-needed information in the final reply;
  unless the task explicitly requires it, do not modify the DSH profile, plugins
  or global configuration. Configured MCP tools are mounted separately in the
  same Agent scope (see [Employee MCP servers](#employee-mcp-servers)).
- **No acknowledgement path**: the orchestrator never generates acknowledgement
  messages, makes no separate confirmation LLM call, and does not await one.
  `dispatch` appends the user message and queues the job; `runJob` runs the
  job directly; `kind: "ack"` is never produced. Historical ack messages are
  filtered out of prompt transcripts.
- **Routing**: explicit `@name` mentions dispatch directly to the eligible
  mentioned employees; `@所有人` takes precedence and targets every eligible
  group employee; otherwise the router plans a JSON task list for eligible
  employees only (at most 8 tasks, one per employee, duplicate employee tasks
  merged) and the workers run in parallel. Each worker reply is appended to
  the chat, then the router posts one synthesis of the worker results
  (including failure notes). Mention jobs run their targets directly and do
  not add a synthesis turn. Only the top-level user message selects direct
  mention dispatch; mentions inside an AI reply do not fan out on their own.
- **DM jobs** are strictly 1:1: the DM employee is the only target; mentions
  are ignored; no other employee is added to `assigned`; no synthesis turn
  follows. Delegation does not exist. Prompt transcripts exclude ack messages
  in every chat, and legacy other-employee messages in DMs.
- **Failures and watchdog**: worker and mention-target failures are posted as
  system errors and do not fail the parent job; a failed router planning turn,
  router synthesis turn or DM turn fails the job. An employee turn with no text
  reply fails with `502 ORG_EMPTY_REPLY`. A task watchdog aborts a stuck
  employee turn after ten minutes by default (the timeout is configurable
  through `createOrganizationOrchestrator`; `0` disables it) and fails with
  `504 ORG_TASK_TIMEOUT`. A timed-out or failed employee turn whose error is
  caught by a worker/mention branch still posts a system error.
- **Scheduling**: jobs are held per project runtime in insertion order and
  start when the employees they need are free. DM and mention jobs claim their
  target employees; router-mode jobs claim the router. An employee claim is
  released when that employee's turn ends, so follow-up jobs can start while
  other jobs wait on different employees. Employee turns still serialize per
  employee; jobs whose target employees do not conflict can run in parallel.
  Completed jobs are trimmed to keep at most 24. `job.assigned` contains the DM
  or mentioned employees for those modes; router jobs start with `[]` and
  populate it after planning (falling back to `[router]` if the plan is
  unusable). There is no background delegation that a job waits for. While a
  job is queued or running, its targets and participants count for the
  busy/participation checks: queued job targets, employees assigned to the job
  (workers remain counted through synthesis), and the job's router (including
  while workers run). Such employees cannot be deleted, switched to another
  Agent preset, reset, or have MCP servers changed/reloaded until the job
  finishes.
- **Images**: user image attachments become `ImageBlock`s in the DM, mention,
  router planning and worker prompts; the router synthesis does not resend
  them because the router's session already holds the images from planning.
  The custom OpenAI-compatible adapter resolves refs through
  `ctx.attachments.readImage` and sends `image_url` content parts. These are the
  only prompt paths that receive images.
- **Preset mounting and compaction**: the plugin bundle declares the
  `organization-employee` compatibility preset described in
  [Agent presets](#agent-presets); new employees use DSH's `standard`. Employee
  sessions are bound during setup to the preset recorded on the session,
  otherwise to the employee's `agentPreset` (fallback `standard`), so
  compaction comes from the selected preset. Legacy sessions recorded under
  `organization-employee` continue to mount that compatibility preset.
  Switching to a preset without compaction disables automatic compaction for
  new sessions. The host injects `agentPresets`; if the service is unavailable,
  preset mounting is skipped.
- **Custom models**: employees configured with a non-empty `apiKey` use a
  dynamically registered OpenAI-compatible LLM adapter. The provider id is
  `org-<sha256(projectId) first 10 hex>-<employeeId>`, so providers are
  isolated per project; the model comes from the employee. An empty key uses
  the profile's default DSH route. The adapter streams the normal DSH
  `StreamChunk` protocol (tool calls included), so the employee's own DSH
  session can use the tools and native subagents provided by its agent preset.
  The custom route selects provider and model only; `reasoningEffort` is not
  sent on that route.

## Thin-shell boundary

- **Kept**: the organization UI and domain data — project isolation,
  employees and the reporting tree, group and DM chats, group notices/task
  plans, image attachments, group routing, chat visibility, DSH execution
  permission presets, and the custom API Key adapters.
- **Removed**: immediate acknowledgement (`kind: "ack"`), the self-built
  `team_delegate` tool and asynchronous organization delegation, organization
  delegation permissions, subagent depth/count limits, and their error
  codes/fields.
- **Enabled**: DSH native tools, skills, native subagents and context
  compaction through the employee's selected Agent preset; per-employee
  DSH-native MCP servers through the native mcp-client; employees use DSH native
  subagents for internal parallel assistance.
- **Boundary**: group routing remains the only organization-level dispatch
  layer; native DSH Agent Teams are not used to replace the persistent employee
  organization.

## Known limitations

- **Compatibility preset maintenance**: `organization-employee` is a static
  mirror of the complete tool set of DSH's `standard.patch.yml`; it must be kept
  in sync when DSH is upgraded or it can lag behind `standard`. It has been
  verified against the current DSH version.
- **Preset revisions**: an existing DSH session picks up a new Agent preset
  revision only on a cold resume (reopening/resuming the session) or after a
  full DSH restart. If the old live Agent is still alive, it keeps using the old
  revision until the session is released or DSH is restarted.
- **Interactive tools in the background**: compatibility and native presets
  still include interactive tools such as plan mode and `ask_user_question`.
  Organization tasks run in the background with no user available to answer, so
  `ask_user_question` may fail or wait. The employee prompt therefore tells
  employees not to enter plan mode or call tools that need immediate
  interaction, and to put confirmation-needed information in the final reply.
- **Resume failure**: when resuming an employee session fails, the orchestrator
  creates a new DSH session under a new session id and updates
  `employee.sessionId`; the old DSH session log remains in DSH and is not
  reused. The new session starts with an empty DSH context, while prompt
  transcripts still include the organization chat history.
- **MCP scope and inheritance**: MCP tools, instructions and DSH mcp-client
  resource tools are mounted in the employee's own Agent scope. Native subagents
  do not inherit them; other employees and non-employee DSH sessions (including
  the main DSH session) cannot see them. Different employees may reuse the same
  `serverName`.
- **MCP mounting path**: MCP is mounted when the organization plugin creates or
  resumes an employee Agent (organization chat, `employee.open`, etc.). Resuming
  an employee session directly in DSH without the organization plugin does not
  guarantee that MCP is mounted.
- **MCP startup, failures and status**: saving validates configuration only and
  does not probe connectivity or create/mount anything. Servers start in
  parallel; without an explicit `startupTimeoutMs`, the plugin supplies a
  30000ms per-server startup budget, so the first open/message (including after
  an MCP reload) may wait up to about that. Per-server failures, startup
  failures under `failOnStartupError: true`, and overall mount failures
  (including runtime import failure) are logged as warnings; the employee
  continues and tools from failed servers are unavailable. DSH mcp-client
  handles reconnects. No live MCP connection/startup status is exposed in
  `state` or the browser; `toolLoading: "on-demand"` requires the model to load
  tools explicitly.
- **MCP credentials and OAuth**: `oauth` is unsupported; the browser rejects it
  in the advanced editor and the server rejects it with `400 ORG_BAD_MCP`.
  `env` and `headers` are stored in plaintext in the project store and returned
  in `state` (including to the authorized organization frontend); they are not
  encrypted or masked. Prefer `${credential:REF}` with `expandTemplates: true`
  (DSH credentials service) or non-sensitive values.
- **MCP dependencies and versions**: `@deepseek-ai/dsh-mcp-client` and
  `@deepseek-ai/dsh-scope` are peer dependencies (`>=0.4.0-alpha.1 <0.5.0`,
  aligned with DSH 0.4.x and verified against 0.4.0-alpha.1). If the runtime
  cannot be loaded, saving a non-empty MCP list returns
  `503 ORG_MCP_UNAVAILABLE`; mount-time unavailability is logged only.
- **MCP hot reload**: `src/mcp-dsh.js` is imported dynamically. If only that file
  changes, a plugin hot reload may keep using the old module; reload or restart
  DSH, or also change a statically imported file (for example `index.js` or
  `src/orchestrator.js`).

## Job statuses and error codes

Job statuses: `queued`, `running`, `done`, `failed`. `job.error` is set for
failed jobs and a system error notice is normally posted in the chat. Errors
raised while a queued/running job executes are not HTTP errors; they surface
through `job.status`/`job.error` and the system notice. Worker and
mention-target failures are caught and do not fail the parent job; planning,
synthesis and DM turn failures do.

The HTTP error body always contains `{ "ok": false, "error": "message" }`; the
`ORG_*` code is not a wire field. The current codes are:

| Code | HTTP | When |
| --- | --- | --- |
| `ORG_BAD_JSON` | 400 | Request body is not valid JSON or not a JSON object. |
| `ORG_BAD_REQUEST` | 400 | Generic validation error (missing field, wrong type, length/format violation); the default `OrgError` code. |
| `ORG_BAD_EMPLOYEE` / `ORG_BAD_GROUP` | 400 | Missing or invalid `employee` / `group` object. |
| `ORG_BAD_AGENT_PRESET` | 400 | `agentPreset` is not a string, empty after trimming, longer than 120 characters, or has a malformed ID. |
| `ORG_UNKNOWN_AGENT_PRESET` | 400 | The preset id is absent from an available, non-empty roster. |
| `ORG_BROKEN_AGENT_PRESET` | 400 | The roster entry is marked `broken`; the message includes DSH's diagnostic text. |
| `ORG_BAD_PERMISSION_PRESET` | 400 | A non-empty DSH permission preset is not in `permissionCatalog.options` (when that list is non-empty). |
| `ORG_BAD_CHAT_VISIBILITY` | 400 | Invalid `orgPermissions.chatVisibility`. |
| `ORG_BAD_MCP` | 400 | Malformed or invalid `mcpServers` (structure, limits, blocked fields, `oauth`, or DSH `mcp-client` schema/policy validation). |
| `ORG_BAD_IMAGE` | 400 | The image list/entry is invalid or `admitPromptContent` rejects an image. |
| `ORG_BAD_ATTACHMENT` | 400 | Stored attachment references are malformed or a message exceeds 20 image references. |
| `ORG_BAD_BASE_URL` | 400 | Base URL is unparsable or is not http/https. |
| `ORG_BAD_MESSAGE_ROLE` | 400 | An internal message role is not `user`, `employee` or `system`. |
| `ORG_DM_PROTECTED` | 400 | Attempt to edit or delete a DM chat. |
| `ORG_ROUTER_INVALID` | 400 | `team.save` router is missing, not an employee, or non-null while the team has no employees. |
| `ORG_DUPLICATE_ID`, `ORG_SELF_REPORT`, `ORG_MANAGER_NOT_FOUND`, `ORG_CYCLE`, `ORG_MEMBER_NOT_FOUND` | 400 | Reporting-tree and group-member validation in the store. |
| `ORG_BAD_WORKSPACE` | 400 | Project creation without a usable workspace id/path (project manager). |
| `ORG_EMPTY_GROUP` | 400 | Group dispatch when no employee is eligible for the group. |
| `ORG_EMPTY_TEAM` | 400 | A router-mode job found no usable router at execution (job failure). |
| `ORG_NO_TARGETS` | 400 | A mention job found none of its targets still eligible at execution (job failure). |
| `ORG_CHAT_FORBIDDEN` | 403 | A message explicitly mentions an employee who is not eligible for the group (without `@所有人`). |
| `ORG_NOT_FOUND` | 404 | Employee, chat, group or attachment does not exist. |
| `ORG_EMPLOYEE_GONE` | 404 | The DM's employee is missing (at dispatch, or when the job runs). |
| `ORG_CHAT_GONE` | 404 | A queued/running job's chat was deleted (job failure). |
| `ORG_PROJECT_NOT_FOUND` | 404 | Project-manager update on an unknown project (internal; routes normally return `ORG_PROJECT_REQUIRED`). |
| `ORG_SESSION_UNBOUND` | 409 | The session is not attached to any DSH workspace. |
| `ORG_PROJECT_REQUIRED` | 409 | The workspace has no organization project yet. |
| `ORG_EMPLOYEE_BUSY` | 409 | Deleting, resetting, switching the Agent preset, or changing MCP servers of a busy employee or one still participating in a queued/running job (definitions in `employee.save`); also raised when an employee is already active in the same job. |
| `ORG_ID_FAILED` | 500 | Employee/group id generation exhausted its retries (internal). |
| `ORG_EMPTY_REPLY` | 502 | An employee turn produced no text reply. |
| `ORG_IMAGES_UNAVAILABLE` | 503 | Image upload/read was requested without a usable DSH attachment service. |
| `ORG_MCP_UNAVAILABLE` | 503 | A non-empty MCP list was saved while the DSH MCP runtime could not be loaded; mount-time unavailability is logged and does not fail employee turns. |
| `ORG_TASK_TIMEOUT` | 504 | The watchdog aborted an employee turn after the configured timeout. |

Delegation-related error codes and limits were removed with the delegation
feature; no delegation-related `ORG_*` codes remain.

## Limits

`src/contracts.js` defines `LIMITS` (team/project name 60, employee name 60,
role 40, duties/scope 4000, group name 60, group description 300, team
description 500, message 4000, chat history 400, jobs 24, router tasks 8) plus
`MAX_PERMISSION_PRESET_LENGTH` and `MAX_AGENT_PRESET_LENGTH` (120 each). The
store additionally caps avatar 16, color 32, provider 120, model 200, reasoning
effort 60, Base URL 2000 and API key 4096 characters, and accepts at most 20
image references per stored message. The orchestrator caps prompt transcripts
at the last 14 messages / 5000 characters (each line truncated to 500
characters), worker results included in synthesis at 3000 characters, and
error text at 1000 characters. The browser limits one message to 8 images of
at most 10 MB each and 20 MB in total; the DSH attachment service enforces its
own image limits. The task watchdog defaults to 10 minutes.

MCP server limits live in `src/mcp-config.js` (`MCP_LIMITS`): at most 8 servers
per employee; `serverName` 1–32 characters matching `[A-Za-z0-9_-]` and unique
per employee; stdio `command` 2000, `args` up to 128 entries of 4000 characters
each, `cwd` 2000; `env` up to 128 entries with key 200 and value 8000
characters; HTTP `url` 2000 and `headers` up to 128 entries with key 200 and
value 8000 characters; advanced-field JSON up to 32768 UTF-8 bytes per server.
`oauth` is unsupported (rejected by the browser editor and by the server);
`__proto__`, `prototype` and `constructor` are rejected. When
`startupTimeoutMs` is not set, `src/mcp-dsh.js` supplies a 30000ms per-server
startup budget (servers start in parallel). The browser and server both enforce
the 32768-byte UTF-8 limit for advanced JSON. These caps are in addition to DSH
mcp-client schema/policy validation.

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
    a composer with text, group-only mention strip, image selection/paste (PNG,
    JPEG, WebP, GIF), and pending-image previews. The mention strip lists
    clickable employees plus a `@所有人` chip; clicking an employee inserts
    `@姓名`, the host matches mentions from the message text, and the strip is
    hidden in DMs. The timeline and chat-list previews use the same filtered
    message list: historical `kind: "ack"` messages and, in a DM, employee
    messages authored by other employees are not rendered. User messages with
    attachments render thumbnails through `/api/organization.attachment`.
    Group create/edit/delete and member selection are available (the group
    modal requires at least one member, although the API accepts an empty
    member list); DM chats cannot be edited or deleted. AI messages offer an
    `打开会话` action that calls `employee.open` and then
    `ctx.uiWorkspace.openSession`. The panel status pill shows `处理中` while
    jobs are active; the active chat header shows `团队正在处理…` and a job
    strip for queued or running jobs with task titles and assigned employee
    names. The browser refreshes state every 2000 ms (ticks are skipped while
    the document is hidden) and after mutations.
  - **团队**: team card showing the bound workspace title/path and project
    name, team name, router employee, project default DSH execution permission
    select, and description; organization tree with employee cards showing the
    Agent preset, DSH permission, MCP count chip, chat visibility, model,
    manager and API Key configured badge, plus open session, edit and delete;
    and `添加员工`. The
    employee form covers identity (name, role, avatar, color), duties, scope,
    reports-to (`<select>` excluding self and descendants), the Agent preset
    select, the MCP tool connection section (details below),
    provider/model/reasoning/base URL/API Key (blank keeps the existing key,
    `已配置` state, explicit clear), the initial DSH permission select
    (blank inherits the project default), and `群聊可见范围`. The Agent preset
    select is required, is populated from the top-level `agentPresets` array,
    and shows `name（id） — description` (descriptions in options are truncated
    at 72 characters); the selected preset's name, id and full description are
    shown below the select. Broken options are labeled `不可用` (with the
    diagnostic when available) and disabled unless they are the current value;
    a current value missing from a non-empty roster stays visible, marked
    `当前值不在名册中`, with a warning; when the roster is empty the client
    falls back to `standard`, `organization-employee` and the current value (if
    any) and notes that no roster was read. Client-side validation requires a
    non-empty preset and, when the roster is non-empty, an existing non-broken
    entry; the form always submits `employee.agentPreset` and
    `employee.mcpServers`. The form warns that
    changing the preset for an employee with an existing session starts a new
    employee session while the old DSH session and organization chat history
    remain. Delegation range, custom delegation target checklist and subagent
    depth/count controls are removed.
- **MCP tool connections (employee form and card)**:
  - The employee form contains an `MCP 工具连接` section between
    `Agent 预设（工具与能力定义）` and `组织权限`. Its note says no MCP server
    is connected by default, each item is one server (max 8), MCP tools,
    instructions and resources are mounted in the employee's Agent scope and
    only that employee can use them (native subagents do not inherit), tool
    names look like `mcp__<名称>__<工具>`, `env`/`headers` are stored and echoed
    in plaintext to authorized organization users, and secrets should use DSH
    credential templates `${credential:REF}` with `"expandTemplates": true` or
    non-sensitive values. The empty state reads
    `尚未配置 MCP 服务器；默认不连接任何 MCP 工具。`; the footer reads
    `已配置 X / 8 个` (adding `（已达上限）` at 8, where `添加 MCP 服务器` is
    disabled).
  - Each server is a compact card (title `MCP 服务器 N`, a
    `mcp__<名称>__<工具>` prefix preview when `serverName` is present, and a
    delete button). Fields: `serverName` (required; pattern and per-employee
    uniqueness; the hint notes different employees may reuse a name),
    `transport` (`stdio（本地进程）` / `streamable-http（远程 HTTP）`), stdio
    `command` (required), `cwd` (optional), `args` (one per line, trimmed,
    empty lines ignored) and `env` (one `KEY=VALUE` per line, split at the
    first `=`, key trimmed, value preserved); HTTP `URL` (required http/https)
    and `headers` (one `Name: Value` per line, split at the first `:`, key and
    value trimmed); and `高级配置（JSON，可选）`. Editing serializes
    non-reserved advanced fields into the JSON editor with two-space
    indentation and saving passes them through. The advanced editor rejects
    reserved fields (`serverName`, `transport`, `command`, `args`, `env`,
    `cwd`, `url`, `headers`), blocked keys (`__proto__`, `prototype`,
    `constructor`), an `oauth` field (directing users to headers/env or
    `${credential:REF}` with `expandTemplates`), invalid/non-object JSON and
    over-long input; its hint lists DSH fields (`toolLoading`,
    `startupTimeoutMs`, `failOnStartupError`, `toolCallTimeoutMs`, `reconnect`,
    `expandTemplates`, …) and defers to server-side DSH validation; OAuth is
    not advertised, and the server also rejects `oauth` with
    `400 ORG_BAD_MCP`. Client validation covers the server count, name
    format/uniqueness, required command/URL, URL scheme, argument and env/header
    line formats and limits, `cwd`/`URL`/`command` lengths, and the advanced
    JSON; errors aggregate under `请修正以下 MCP 配置：` and block submit, so an
    invalid list is neither submitted nor silently dropped. Both the client and
    the server enforce the advanced JSON limit as 32768 UTF-8 bytes per server.
  - The payload always includes `mcpServers`, converted to the wire shape:
    stdio sends `serverName`, `transport`, `command`, `args`, `env`, optional
    `cwd` and advanced fields; HTTP sends `serverName`, `transport`, `url`,
    `headers` and advanced fields. State without `mcpServers` edits as an empty
    list. Change detection compares the normalized configs ignoring object key
    order (matching the backend fingerprint), so reordering nested keys alone
    does not show the reload warning. When editing an employee with an existing
    `sessionId` and a valid changed MCP list, the form shows
    `保存后会重新加载该员工的 MCP 连接（保留 DSH 会话上下文；员工忙碌时需等待任务结束）`;
    if the Agent preset is also changed it adds
    `同时切换 Agent 预设时，将改为开启新的员工会话（旧 DSH 会话仍保留）。`.
    The client does not pre-check busy state; backend errors (`409
    ORG_EMPLOYEE_BUSY`, `400 ORG_BAD_MCP`, `503 ORG_MCP_UNAVAILABLE`) are shown
    in the modal's form error. Client validation is a convenience; the server
    revalidates.
  - Employee cards show an `MCP：N 个` chip, or `MCP：未配置` when empty; the
    chip title lists the `serverName`s (or `未配置 MCP 服务器`) and notes that
    only that employee can use them and native subagents do not inherit. The
    card shows only the count and server names — not `env`, `headers`, URL or
    advanced fields — and there is no real-time connection status in the UI.
- When the workspace has no project, the panel shows an onboarding card
  asking for the team name (default `AI 产品团队`) and calling
  `project.create` with `{ sessionId, teamName }`; it lists the six seeded
  roles. When there is no session, it asks the user to open a workspace
  session.
- The client is a single plain JS bundle (`window.__ModuleLoader__.load`)
  using `React.createElement` (no JSX), with its own CSS namespace
  (`.dsh-org-*`) and an injected `<style>`. It uses the absolute
  `/api/organization.*` paths above and sends `sessionId` with every POST. It
  reads the top-level `agentPresets` from state responses and does not provide
  a preset YAML editor.
