# 组织 · DSH Organization

一个 DeepSeek Harness（DSH）Web 插件：把 AI 员工组织成项目团队，在 DSH 右侧栏
中管理工作群聊、汇报架构、员工职责、模型与权限，并让每个 AI 员工拥有自己的
真实 DSH 会话。

组织以**项目**为单位隔离：一个项目绑定一个 DSH 工作区，团队、员工、群聊和
API Key 都保存在该项目的独立数据中。

## 界面

![组织 · 聊天](docs/screenshots/org-chat.png)

![组织 · 团队](docs/screenshots/org-team.png)

## 功能

- **组织入口**：工作区会话页头右侧出现「组织」按钮，点击后在右侧栏打开组织面板。
- **项目绑定**：首次在某个工作区打开组织面板时，会引导为该工作区创建一个组织
  项目。项目记录名称、描述、绑定工作区（ID、标题、路径）和项目默认 DSH 执行
  权限。
- **AI 员工**：创建项目时自动生成 6 名默认角色员工（项目经理、产品经理、
  UI 设计师、前端开发、后端开发、运营），可继续新增、编辑或删除。
- **职责与范围**：每名员工可配置姓名、角色、头像、颜色、职责、工作范围、汇报
  对象、模型、推理强度、Base URL 和独立 API Key。
- **汇报架构**：用 `reportsTo` 形成树形汇报关系，界面阻止选择自己或下属，
  保存时校验循环和无效引用。
- **工作群聊**：默认「项目协作群」和每位员工的私信；支持新建/编辑/删除群聊、
  选择成员、@ 提及。「@所有人」可提及群内全部具备访问权限的 AI 员工。
- **Router–Worker 编排**：无 @ 提及时由路由员工（默认项目经理）拆解任务，
  Worker 并行执行并回帖，最后路由员工汇总。显式 `@角色` 会直接分派给被提及
  的员工。
- **员工即会话**：每名员工映射到一个普通 DSH 会话，自动加入当前工作区并重命名；
  可在团队页点击「打开会话」进入该会话继续对话。
- **DSH 权限预设**：项目可设默认执行权限，员工可单独设置；仅用于初始化该员工
  新建的 DSH 会话，不会追溯修改已有会话。
- **组织权限**：每名员工可配置 AI 之间的派活范围（`delegation`）和群聊可见
  范围（`chatVisibility`），由 `team_delegate` 工具和群聊准入强制校验。
- **子代理控制**：每名员工可设 `subagentDepth`（0–5）和 `subagentCount`
  （1–12）；员工通过内置 `team_delegate` 工具逐级委派，限制深度、直接子代理
  数量、循环委派和忙碌目标，并有单任务 watchdog（默认 10 分钟）。
- **独立模型与 API Key**：留空 API Key 时使用 DSH 默认模型路由；填写后自动注册
  该员工独立的 OpenAI 兼容 Provider（按项目隔离，ID 为
  `org-<项目哈希>-<员工ID>`），密钥不回显到浏览器。
- **持久化**：项目注册表在 `<profile>/organization/projects.json`，各项目数据在
  `<profile>/organization/projects/<项目哈希>.json`；写入使用临时文件 + 原子
  替换，文件权限设为仅当前用户可读写。

## 安装（DSH Web）

插件已在本机 profile 中注册。若要在新 profile 安装：

1. 把本目录放到任意位置，例如
   `F:\weixin_app\plugins\dsh-organization`。
2. 在 profile 的 `package.json` 中建立链接依赖，并把包名加入
   `dsh.profile.bundles`：

   ```json
   {
     "dependencies": {
       "@local/dsh-organization": "link:F:/weixin_app/plugins/dsh-organization"
     },
     "dsh": {
       "profile": {
         "bundles": ["@local/dsh-organization"]
       }
     }
   }
   ```

3. 在 profile 目录安装依赖（例如 `pnpm install`），然后重启/重载 DSH Web。
   在 DSH GUI 的插件管理中也可以直接安装本地目录 bundle。
4. 刷新网页，进入具体工作区中的会话，点击页头右侧的「组织」。

无需修改 DSH 源码，也不依赖私有 DSH 包。

## 使用

### 1. 打开面板与创建项目

- 组织面板是**会话级**入口：先在某个 DSH 工作区中打开会话，再点击页头「组织」。
- 如果当前工作区还没有组织项目，面板会显示「为这个工作区创建 AI 组织」：
  确认绑定工作区，填写团队名称（默认「AI 产品团队」），点击「创建项目组织」。
- 创建时会把**当前会话的 DSH 权限预设**记录为项目默认执行权限（从 DSH 权限
  目录的 `options` 中取值；当前值不在目录中时回退到 `defaultPreset`，再回退
  到首个选项；目录不可用时留空）。随后生成
  6 名默认角色员工、默认群聊和私信。
- 同一工作区的其他会话打开面板会读取同一个项目；不同工作区互不影响。
- 创建接口是幂等的：工作区已有项目时不会重复创建，只会按需更新团队名称。

### 2. 聊天

- 右侧栏「聊天」页默认选中项目协作群。直接输入需求，路由员工会拆解任务并让
  成员并行回复；输入 `@运营 文案...` 可直达某个员工。
- 群聊输入框中 `@` 会弹出员工候选；输入 `@所有人` 可提及群内所有具备访问
  权限的 AI 员工。
- 向不具备该群聊访问权限的员工显式 @，该请求会以 403 拒绝，不会创建任务。
  若消息同时包含 `@所有人`，则按 `@所有人` 处理，分派给所有可见员工。
- 群标题栏的编辑/新建入口可管理群名称、描述、成员和删除；私信不可编辑或删除。
- 任务进行时面板显示「处理中」；失败信息会显示在聊天时间线中。

### 3. 团队

- 「团队」页可配置团队名称、描述、路由员工和**项目默认 DSH 执行权限**。
- 组织树展示汇报关系、员工卡片与权限摘要；可添加员工、编辑员工、删除员工，
  或点击「打开会话」跳转到该员工的 DSH 会话。
- 员工编辑表单包含模型、API Key、组织权限（派活范围、群聊可见范围、指定可派活
  员工）和子代理参数。

## 权限模型

### DSH 工具/执行权限

- **项目默认**：创建项目时从当前会话捕获，写入项目的
  `defaultPermissionPreset`；之后可在「团队」页修改并通过 `team.save` 保存。
- **员工覆盖**：每名员工可设 `permissionPreset`；留空表示继承项目默认。
  项目和员工的取值都必须是当前 DSH 权限目录 `options` 中的预设。
- **生效时机**：仅在该员工的 DSH 会话**新建**时应用。如果会话已存在并成功恢复
  （包括用户已手动调整过权限的会话），保持其自身 DSH 权限不动；修改项目默认或
  员工预设不会追溯修改已有会话。
- 员工预设留空且项目默认也为空时，新会话不做额外设置，沿用 DSH 会话自身默认。

### 组织权限（AI 之间）

每名员工有 `orgPermissions = { delegation, delegateTo, chatVisibility }`：

| 字段 | 取值 | 语义 |
| --- | --- | --- |
| `delegation` | `none` | 不能向任何员工派活。 |
| | `reports` | 只能向自己的直接下属派活。 |
| | `subtree` | 可以向汇报树中自己的所有下级派活（不含自己）。 |
| | `custom` | 只能向 `delegateTo` 中指定的员工派活。 |
| `delegateTo` | 员工 ID 数组 | 仅 `custom` 时生效；其他模式保存时清空。不能包含自己。 |
| `chatVisibility` | `all` | 可参与项目内任意群聊。 |
| | `groups` | 只能参与自己为成员的群聊。 |
| | `own` | 不参与任何群聊，仅保留自己的私信。 |

- 这些权限**只约束 AI 之间的协作**：人类用户始终可以指挥任意员工、查看全部聊天。
- `team_delegate` 工具按 `delegation` 校验目标，并继续受子代理深度、数量、循环
  和忙碌状态限制；被拒绝时返回错误信息，不创建子任务。
- 群聊的 AI 准入按 `chatVisibility` 计算：`all` 为项目内全部群聊，`groups` 仅
  作为成员的群聊，`own` 不进入群聊；私信只允许该员工本人。
- `@所有人` 只包含该群内**具备访问权限**的员工。
- 默认角色的初始组织权限：

  | 角色（种子 ID） | `delegation` | `chatVisibility` |
  | --- | --- | --- |
  | 项目经理（`emp-project-manager`） | `subtree` | `all` |
  | 产品经理（`emp-product-manager`） | `reports` | `all` |
  | UI 设计师、前端开发、后端开发、运营 | `none` | `all` |

- 新增员工默认 `delegation=none`、`chatVisibility=all`。

## 项目隔离与持久化

- 一个项目绑定一个 DSH 工作区；工作区已有项目时不会为同一工作区再建第二个。
- 请求中的 `sessionId` 用于解析会话 → 工作区 → 项目：
  1. 通过 DSH 工作区注册表查找包含该会话的工作区；
  2. 未登记时用会话当前 `cwd` 按路径匹配工作区；
  3. 仍无法解析则返回 409（会话不属于任何工作区），需要先在工作区内打开会话。
- 每个项目的团队、员工、群聊（含消息）和 API Key 独立存放，互不可见。状态接口
  只返回 `hasApiKey`，密钥不会回显。
- 目录位置（按优先级）：`DSH_PROFILE_DIR`；否则
  `DSH_HOME/profiles/<DSH_PROFILE 或 web>`；否则
  `~/.dsh/profiles/<DSH_PROFILE 或 web>`。本机 Web profile 为
  `C:\Users\Administrator\.dsh\profiles\web`。
- 旧版单组织数据 `<profile>/organization/data.json` 会在项目注册表尚不存在时
  迁移到第一个工作区的项目存储（已有项目文件则跳过）；旧文件保留不动。
- 编辑员工时，API Key 留空表示保持原 Key，输入新值覆盖，`""` 清除；员工
  `sessionId` 指向真实的 DSH 会话，删除员工不会自动删除对应 DSH 会话。
- 所有写接口都要求 `sessionId`；客户端在请求中始终携带。

## HTTP API 摘要

全部为同源 JSON 接口，错误返回 `{ ok: false, error }` 并带对应 HTTP 状态码；
完整字段、错误码和编排语义见 [`docs/API.md`](docs/API.md)。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/organization.state?sessionId=...` | 解析会话所属工作区/项目，返回状态、任务、项目元数据、工作区、DSH 权限目录和会话上下文 |
| `POST /api/organization.project.create` | `{sessionId, teamName?}`：为当前工作区创建项目（幂等） |
| `POST /api/organization.employee.save` | 新增或更新员工（含权限预设与组织权限） |
| `POST /api/organization.employee.delete` | 删除员工并修复汇报/群聊/派活引用 |
| `POST /api/organization.employee.open` | 打开或创建员工的 DSH 会话 |
| `POST /api/organization.team.save` | 保存团队名称、描述、路由员工、项目默认 DSH 权限 |
| `POST /api/organization.group.save` | 新建或编辑群聊、成员 |
| `POST /api/organization.group.delete` | 删除群聊 |
| `POST /api/organization.chat.dispatch` | 向群聊或私信派发用户消息，返回任务信息 |

## 数据上限

| 项 | 上限 |
| --- | --- |
| 团队名 / 项目名 | 60 字符 |
| 员工姓名 / 角色 | 60 / 40 字符 |
| 职责 / 范围 | 各 4000 字符 |
| 群名称 / 群描述 | 60 / 300 字符 |
| 团队描述 | 500 字符 |
| 单条消息 | 4000 字符 |
| 每个聊天保留消息 | 最近 400 条 |
| 每个项目保留任务 | 24 条 |
| 路由任务数 | 最多 8 个 |
| 子代理深度 / 每员工直接子任务数 | 0–5（默认 2）/ 1–12（默认 4） |
| 单任务委派总数 | 24 |
| 权限预设名长度 | 120 字符 |
| 单任务 watchdog | 默认 10 分钟 |

## 目录结构

```text
index.js                 DSH 插件入口与 HTTP 路由
client.js                浏览器 bundle（React.createElement，无 JSX）
src/contracts.js         API 常量、默认值、错误类型
src/projects.js          项目注册表、项目存储路径、旧数据迁移
src/store.js             校验、树结构、持久化
src/orchestrator.js      员工会话、Router–Worker、委派工具、watchdog
src/adapter.js           每员工 OpenAI 兼容流式 LLM 适配器
tests/                   node:test 单元测试
docs/API.md              宿主/客户端契约
```

## 开发与测试

```powershell
node --test F:\weixin_app\plugins\dsh-organization\tests\*.test.mjs
node --check F:\weixin_app\plugins\dsh-organization\client.js
```

测试覆盖存储校验与树结构、OpenAI 兼容适配器、Router–Worker 编排、权限预设继承、
`@所有人`、派活范围、watchdog、项目隔离、项目注册表与旧数据迁移，以及宿主路由。
修改 `client.js` 后需在 DSH Web 中重新加载插件（或刷新页面让 bundle 重新加载）
才能看到界面变化。

## 已知限制

- 组织面板是会话级入口，绑定打开它的 DSH 会话；面板按该会话解析工作区和项目。
- 首次创建项目固定生成 6 名默认角色，不能在引导页选择角色组合；创建后可自由
  编辑或删除。
- 项目默认和员工初始 DSH 权限取自 DSH 权限目录 `options` 中的预设（包括
  DSH 暴露的 `auto`、`custom` 等模式）；目录不可用时跳过校验。
- 旧版 `data.json` 只迁移到第一个工作区，不会拆分或合并到其他项目；迁移后原
  文件仍保留。
- 目前没有项目重命名、删除或转移接口；`project.name` 在创建时确定，团队名称
  是独立的 `team.name`。
- 删除员工/群聊不会回滚历史消息或删除对应的 DSH 会话。
- 群聊消息不逐条自动唤醒所有员工，只由 `@提及`、`@所有人` 或路由员工拆解触发。
- 每个员工使用一个 DSH 会话；同一员工的任务串行执行，多个员工并行执行。
- 自定义 API Key 走 OpenAI 兼容 Chat Completions 接口；使用非兼容协议的
  Provider 请留空 Key 并使用 DSH 自身配置的模型路由。
