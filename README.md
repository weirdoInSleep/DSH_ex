# 组织 · DSH Organization

一个 DeepSeek Harness（DSH）Web 插件：把 AI 员工组织成项目团队，在 DSH 右侧栏
中管理工作群聊、汇报架构、员工职责、模型与权限，并让每个 AI 员工拥有自己的
真实 DSH 会话。

组织以**项目**为单位隔离：一个项目绑定一个 DSH 工作区，团队、员工、群聊、
MCP 配置和 API Key 都保存在该项目的独立数据中。

员工通过 **DSH Agent 预设**获得工具、技能、原生子代理与上下文压缩；MCP 工具
连接复用 DSH 原生 MCP 客户端并按员工 Agent 作用域挂载。插件保留组织层
（项目、员工、汇报关系、群聊/私信、群聊路由、图片、权限与自定义 API Key
适配器），不再内置即时确认、跨员工派活工具或组织委派权限。

## 界面

界面截图待更新：团队页与员工表单已随薄壳化改造调整，旧截图暂不展示，后续替换。

## 功能

- **组织入口**：工作区会话页头右侧出现「组织」按钮，点击后在右侧栏打开组织面板。
- **项目绑定**：首次在某个工作区打开组织面板时，会引导为该工作区创建一个组织
  项目。项目记录名称、描述、绑定工作区（ID、标题、路径）和项目默认 DSH 执行
  权限。
- **AI 员工**：创建项目时自动生成 6 名默认角色员工（项目经理、产品经理、
  UI 设计师、前端开发、后端开发、运营），可继续新增、编辑或删除。
- **员工配置**：每名员工可配置姓名、角色、头像、颜色、职责、工作范围、汇报
  对象、DSH Agent 预设、MCP 服务器、模型、推理强度、Base URL 和独立 API Key。
- **Agent 预设与原生能力**：每名员工通过 `agentPreset` 选择 DSH Agent 预设。
  新员工默认 `standard`，即 DSH 原生默认预设，提供完整原生工具集（终端、文件、
  搜索、技能、Web、原生子代理、上下文压缩等）。`GET /api/organization.state`
  在响应顶层返回 DSH Agent 预设名册（`agentPresets`），员工表单可从中选择。
  预设定义由 DSH 管理：可在 DSH 中用 Creator 模式创建或自定义预设，再回到
  员工表单选择；DSH Web 的预设配置查看器是只读的，插件不内置预设 YAML
  编辑器。
- **MCP 工具连接**：每名员工可配置最多 8 个 DSH 原生 MCP 服务器（默认空），
  支持 `stdio` 与 `streamable-http`，并可使用 DSH mcp-client 高级字段。MCP
  服务器按员工 Agent 作用域挂载，工具名形如
  `mcp__<serverName>__<tool>`，仅该员工本人可用（原生子代理不继承；其他员工
  和主 DSH 会话不可见）。保存时只做配置校验，首次打开按默认 30 秒启动预算
  并行启动；连接失败只记录 warning，不阻断员工。
- **汇报架构**：用 `reportsTo` 形成树形汇报关系，界面阻止选择自己或下属，
  保存时校验循环和无效引用。
- **工作群聊**：默认「项目协作群」和每位员工的私信；支持新建/编辑/删除群聊、
  选择成员、@ 提及。「@所有人」可提及群内全部具备访问权限的 AI 员工。
- **群聊路由（组织级派发）**：无 @ 提及时由路由员工（默认项目经理）把用户目标
  拆解成最多 8 个工单，分派给群内具备访问权限的员工；不冲突的员工并行执行并
  回帖，最后路由员工汇总。显式 `@角色` 会直接分派给被提及的员工，`@所有人`
  会提及群内全部具备访问权限的 AI 员工。群聊路由是插件保留的唯一组织级派发
  层；员工的内部执行与并行协助使用所选 DSH Agent 预设提供的原生工具和原生
  子代理，不是组织员工之间的 `team_delegate` 委派。
- **图片消息**：组织面板输入框支持选择或粘贴 PNG/JPEG/WebP/GIF 图片，可与
  文字一起发送；图片存入 DSH 附件库并在聊天中显示缩略图，私信、`@提及`、
  路由规划和工单执行提示都会收到图片块。使用独立 API Key 的员工通过 OpenAI
  兼容 `image_url` 发送图片，需要其模型支持视觉。
- **上下文压缩**：上下文压缩由所选 Agent 预设提供：`standard` 与兼容预设
  `organization-employee` 均包含 DSH 的 `compaction-basic` 自动摘要和
  `tool-result-pruner` 超大工具结果裁剪。接近上下文阈值时自动摘要旧历史，
  上下文溢出时自动压缩并重试；若所选预设不包含压缩能力，则不会自动压缩。
- **员工即会话**：每名员工映射到一个普通 DSH 会话，自动加入当前工作区并重命名；
  可在团队页点击「打开会话」进入该会话继续对话。已有会话的员工切换 Agent 预设
  时，会释放并清空 `sessionId`，下一条消息按新预设创建新的 DSH 会话；旧 DSH
  会话仍保留在 DSH 中，组织的聊天历史不受影响。
- **DSH 权限预设**：项目可设默认执行权限，员工可单独设置；仅用于初始化该员工
  新建的 DSH 会话，不会追溯修改已有会话。Agent 预设决定工具与能力，DSH 权限
  预设决定执行/审批权限，两者相互独立。
- **群聊可见范围**：每名员工可配置 `chatVisibility`（`all` / `groups` / `own`），
  由群聊准入、`@所有人` 展开和显式 `@` 校验共同遵守。
- **独立模型与 API Key**：留空 API Key 时使用 DSH 默认模型路由；填写后自动注册
  该员工独立的 OpenAI 兼容 Provider（按项目隔离，ID 为
  `org-<项目哈希>-<员工ID>`），密钥不回显到浏览器。
- **持久化**：项目注册表在 `<profile>/organization/projects.json`，各项目数据在
  `<profile>/organization/projects/<项目哈希>.json`；写入使用临时文件 + 原子
  替换，文件权限设为仅当前用户可读写。
- **旧数据兼容**：加载旧项目数据时，`orgPermissions` 仅保留 `chatVisibility`，
  `delegation`、`delegateTo`、`subagentDepth`、`subagentCount` 等废弃字段被清理；
  缺少 `agentPreset` 的员工按是否存在非空（去空白）的既有 `sessionId` 迁移为
  `organization-employee` 或 `standard`；缺失或无效的 `mcpServers` 归一化为
  `[]`。旧版本留下的 `kind: "ack"` 消息保留在数据中，但在聊天时间线、会话预览
  和后续提示词上下文中隐藏。

## 安装（DSH Web）

插件已在本机 profile 中注册。若要在新 profile 安装：

1. 把本目录放到任意位置，例如
   `E:\Model_Train_backend\dsh-organization`。
2. 在 profile 的 `package.json` 中建立链接依赖，并把包名加入
   `dsh.profile.bundles`：

   ```json
   {
     "dependencies": {
       "@local/dsh-organization": "link:E:/Model_Train_backend/dsh-organization"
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

无需修改 DSH 源码。MCP 能力复用 DSH 安装自带的原生包：插件在 `package.json`
中将 `@deepseek-ai/dsh-mcp-client` 与 `@deepseek-ai/dsh-scope` 声明为
peerDependencies（`>=0.4.0-alpha.1 <0.5.0`，与当前 DSH 0.4.0-alpha.1 对齐，已在
该版本验证）。在 profile 内安装时可直接从 DSH 安装解析这些包；若以 linked
checkout 方式安装，请保留/提供对应的 peer（或 dev）依赖。缺少它们时，保存非空
MCP 配置会返回 `503 ORG_MCP_UNAVAILABLE`，运行期 MCP 挂载失败只记录 warning。

bundle 的 `cordis.patch.yml` 会声明 `organization-employee` 兼容预设；它镜像
DSH `standard` 的完整原生工具集，只用于兼容旧员工会话。新员工默认使用 DSH
原生 `standard` 预设。

## 使用

### 1. 打开面板与创建项目

- 组织面板是**会话级**入口：先在某个 DSH 工作区中打开会话，再点击页头「组织」。
- 如果当前工作区还没有组织项目，面板会显示「为这个工作区创建 AI 组织」：
  确认绑定工作区，填写团队名称（默认「AI 产品团队」），点击「创建项目组织」。
- 创建时会把**当前会话的 DSH 权限预设**记录为项目默认执行权限（从 DSH 权限
  目录的 `options` 中取值；当前值不在目录中时回退到 `defaultPreset`，再回退
  到首个选项；目录不可用时留空）。随后生成
  6 名默认角色员工、默认群聊和私信；默认员工使用 `standard` Agent 预设，
  群聊可见范围为 `all`。
- 同一工作区的其他会话打开面板会读取同一个项目；不同工作区互不影响。
- 创建接口是幂等的：工作区已有项目时不会重复创建，只会按需更新团队名称。

### 2. 聊天

- 右侧栏「聊天」页默认选中项目协作群。直接输入需求，路由员工会拆解任务并让
  成员并行回复；输入 `@运营 文案...` 可直达某个员工。
- 发送消息后，用户消息会立即写入并返回任务，员工在后台开始执行；面板用
  「处理中」和任务条展示进度。
- 路由任务会先发布一条「任务分工」系统消息（若规划未产出可用工单，则由路由
  员工直接回复），再由不冲突的员工并行执行并回帖，最后由路由员工汇总工单结果
  （包括失败的工单）。显式 `@提及` 和被 `@所有人` 选中的员工直接回复，不额外
  发起路由汇总。
- 同一员工同一时间只执行一个任务轮次，消息按提交顺序等待该员工空闲；不冲突的
  员工/会话可以并行执行。排队期间后发消息不会混入前一条任务的上下文。
- 私信严格 1:1：只有该私聊对应的员工参与，输入框不显示提及候选，消息里的 `@`
  不会路由给其他员工。需要多人协作请到群聊发起。旧数据里私聊中其他员工的历史
  消息不再显示，也不会进入后续提示词上下文（数据仍保留在项目文件中）。
- 输入框左侧的图片按钮可选择多张图片，也可以直接粘贴剪贴板中的图片；可只发
  图片或与文字一起发送。图片会出现在用户消息中，点击缩略图可查看原图；私信、
  `@提及`、路由规划和工单执行提示都会收到该图片，路由汇总不重复发送图片。
- 群聊输入框上方显示提及栏：点击员工名插入 `@姓名`，点击 `@所有人` 插入全员
  提及；私信不显示提及栏。`@所有人` 会提及群内所有具备访问权限的 AI 员工。
- 向不具备该群聊访问权限的员工显式 @，该请求会以 403 拒绝，不会创建任务。
  若消息同时包含 `@所有人`，则按 `@所有人` 处理，分派给所有可见员工。
- 旧版本产生的确认消息（`kind: "ack"`）不会显示在聊天时间线或左侧会话列表的
  预览中，也不会进入后续提示词上下文；数据仍保留在项目文件中。
- 会话列表的「新建群聊」入口和群标题栏的「编辑」入口可管理群名称、描述、成员
  和删除；私信不可编辑或删除。
- 任务进行时面板显示「处理中」；失败信息会以系统消息显示在时间线中。路由工单
  失败不会中断其他工单，失败说明会进入路由汇总。
- 员工内部的原生子代理在员工的 DSH 会话中运行，其过程不会逐条进入组织聊天，
  也不会出现在员工列表或任务条中；只有员工本轮的最终文本回复会发到群聊。
- 组织任务在后台执行：员工提示词要求不要进入计划模式、不要调用
  `ask_user_question` 等需要即时交互的工具，需用户确认的信息写入最终回复；
  除非任务明确要求，不要修改 DSH profile、插件或全局配置。
- 员工配置了 MCP 服务器时，经组织面板打开会话或派发任务会为其挂载 MCP 工具；
  工具仅该员工本人可用（原生子代理不继承），首次挂载可能等待服务器启动，详见
  「MCP 工具连接」。

### 3. 团队

- 「团队」页可配置团队名称、描述、路由员工和**项目默认 DSH 执行权限**。
- 组织树展示汇报关系、员工卡片与权限摘要；员工卡片显示 Agent 预设、DSH 权限、
  **MCP 数量**、群聊可见范围、模型、汇报对象以及 API Key 是否已配置。可添加
  员工、编辑员工、删除员工，或点击「打开会话」跳转到该员工的 DSH 会话。
- 员工编辑表单包含姓名、角色、头像、颜色、职责、工作范围、汇报对象、
  **Agent 预设**、**MCP 工具连接**、模型、推理强度、Base URL、API Key、初始
  DSH 执行权限（新会话）和**群聊可见范围**。
- 已有 DSH 会话的员工切换 Agent 预设时，界面会提示保存后将开启新的员工会话；
  旧 DSH 会话仍保留，组织聊天记录不受影响。仅修改 MCP 配置时，界面提示保存后
  将重新加载 MCP 连接并保留 DSH 会话上下文。员工忙碌（执行任务、会话活跃、
  正在创建或恢复会话，或仍参与排队/运行中的任务）时切换预设或修改 MCP 配置
  会被拒绝。
- Agent 预设的定义由 DSH 管理：可在 DSH 中用 Creator 模式创建或自定义预设，
  再回到员工表单选择；DSH Web 的预设配置查看器是只读的，插件不提供预设
  YAML 编辑器。

### 4. Agent 预设与旧会话兼容

- 员工表单中的「Agent 预设」是必填下拉，选项来自状态接口顶层的 `agentPresets`
  （DSH Agent 预设名册）；选项显示预设名称、ID 和描述，选中后显示完整说明。
  被名册标记为 broken 的预设不可选（当前已选值除外）；当前值不在名册中时会
  保留并提示重新选择。名册为空或不可用时，表单回退到 `standard`、
  `organization-employee` 与当前值选项，并提示未读取到名册。
- 保存员工时后端校验 `agentPreset`：非空、长度不超过 120 字符、ID 只能包含
  小写字母、数字和连字符；DSH 预设名册可用时还校验预设存在且未 broken。对应
  错误码为 `ORG_BAD_AGENT_PRESET`、`ORG_UNKNOWN_AGENT_PRESET`、
  `ORG_BROKEN_AGENT_PRESET`；名册不可用或为空时跳过存在性与 broken 校验。
- 新员工默认 `standard`；没有会话的旧员工在迁移时使用 `standard`；已有旧会话
  的员工保持 `organization-employee`。`organization-employee` 是 bundle 声明的
  兼容预设，镜像 DSH `standard` 的完整原生工具集（原生子代理、终端、文件、
  搜索、技能、Web 与上下文压缩），只为兼容旧会话继续存在。
- 切换到不同 Agent 预设时，若员工忙碌——正在执行任务、会话活跃、正在创建或恢复
  会话，或仍参与排队/运行中的任务（包括路由员工在 worker 阶段、worker 在汇总
  阶段；排队任务的目标也计入）——返回 `409 ORG_EMPLOYEE_BUSY`。没有会话且不
  属于上述情形的员工切换预设只保存字段。
- 拥有 DSH 会话的员工切换成功后，后端会释放该会话并清空 `sessionId`；下一条
  消息按新预设创建新的 DSH 会话。旧 DSH 会话仍保留在 DSH 中，组织的聊天历史
  不受影响；新 DSH 会话从空白上下文开始，但提示词仍会带上组织聊天记录。
- 重置会话时如果释放 live handle 失败，错误会向上抛出，live handle 保留且
  `sessionId` 不会清空；本次保存的 `agentPreset` 会回滚到原值（同一请求保存的
  姓名、模型、API Key 等其他字段仍保留），并刷新适配器/模型同步。
- 员工的工具、技能与原生子代理由 Agent 预设决定；组织层不再提供跨员工派发工具。
  员工之间的协作只由用户 `@` 提及、`@所有人` 或群聊路由触发；员工内部的并行
  协助使用所选预设提供的 DSH 原生子代理。当前没有用 DSH 原生 Agent Teams
  替换持久员工组织。

### 5. MCP 工具连接

- 「团队」页的员工表单中，**MCP 工具连接**位于「Agent 预设（工具与能力定义）」
  之后、「组织权限」之前。每名员工默认不连接任何 MCP 服务器，可为该员工添加
  多个 DSH 原生 MCP 服务器，最多 8 个；每项对应一个 server，配置格式与 DSH 的
  `@deepseek-ai/dsh-mcp-client` 一致，与 Agent 预设、DSH 权限预设分开保存。
- 每个服务器可选择 `stdio`（本地进程）或 `streamable-http`（远程 HTTP）：
  - `serverName` 必填，只允许字母、数字、下划线和连字符（1–32 字符），同一员工
    内唯一；不同员工可以使用相同名称。
  - `stdio`：`command` 必填，可选 `args`（每行一个参数）、`env`（每行
    `KEY=VALUE`，按首个 `=` 拆分，key 去空白、value 原样保留）、`cwd`。
  - `streamable-http`：`url` 必填（http/https），可选 `headers`（每行
    `Name: Value`，按首个冒号拆分，名称和值去空白）。
  - 「高级配置（JSON，可选）」填写上述保留字段之外的 DSH mcp-client 字段（如
    `toolLoading`、`startupTimeoutMs`、`failOnStartupError`、`toolCallTimeoutMs`、
    `reconnect`、`expandTemplates` 等，具体以 DSH 校验为准）；不能包含保留
    字段，也不能包含 `__proto__`、`prototype`、`constructor`。
- 工具与作用域：MCP 服务器按**员工 Agent 作用域**挂载，工具名形如
  `mcp__<serverName>__<tool>`，MCP instructions 与 DSH mcp-client 的资源工具
  也在该作用域生效。**仅该员工本人可以使用；原生子代理不会继承 MCP 工具、
  instructions 与 resources；其他员工和主 DSH 会话看不到该作用域内的工具、
  instructions 与资源。**
- 保存与挂载：保存员工时只校验配置（先纯结构校验，再由真实 DSH mcp-client
  校验；不探测服务器连通性），不会创建会话或建立连接。MCP 在组织插件创建或
  恢复该员工 Agent 时挂载（组织面板聊天、`employee.open` 等）；若直接通过 DSH
  恢复员工会话、不经过组织插件，不保证 MCP 已挂载，请在组织面板打开或发送
  消息。多个 server 并行启动；未显式配置 `startupTimeoutMs` 时默认启动预算为
  30000ms，因此首次打开员工可能等待约 30 秒。
- 启动失败：单个 server 连接/激活失败时记录 `[dsh-organization]` warning，员工
  继续运行，失败 server 的工具不可用；`failOnStartupError: true` 也被捕获为
  warning，不会让员工会话失败；后续重连由 DSH mcp-client 处理。状态接口和界面
  不提供实时连接状态。
- 保存与重载：仅修改 MCP 配置（且已有会话）时，保存后后端释放该员工的 live
  agent 与 MCP scope，但**保留 `sessionId`**；下一条消息或打开会话恢复同一
  DSH 会话并挂载新 MCP，不新开会话。若同时修改 Agent 预设，则按预设切换逻辑
  清空 `sessionId`、开启新的员工会话（旧 DSH 会话仍保留）。MCP 变化或切换预设
  时员工忙碌/参与排队运行任务会返回 `409 ORG_EMPLOYEE_BUSY`。校验失败返回
  `400 ORG_BAD_MCP`，保存校验时 DSH MCP 运行时不可用返回
  `503 ORG_MCP_UNAVAILABLE`；
  重载失败回滚 `mcpServers`，预设重置失败同时回滚 preset 与 `mcpServers`（其他
  字段保留）。
- 密钥与认证：`oauth` 暂不支持；表单高级配置会拦截 `oauth` 并提示，服务端也会
  以 `400 ORG_BAD_MCP` 拒绝。需要认证时使用 headers/env，或使用 DSH credential
  模板 `${credential:REF}` 并在高级配置中设置 `"expandTemplates": true`
  （依赖 DSH credentials 服务）。
  **`env` 与 `headers` 会以明文保存在项目数据文件，并随 `state` 回显给已授权的
  组织前端（不加密、不做掩码；编辑表单可读回，员工卡片只显示数量和
  serverName）。** 如包含密钥，请优先使用 credential 模板或仅保存非敏感配置。

## 权限模型

### DSH 权限预设（执行/审批权限）

- **项目默认**：创建项目时从当前会话捕获，写入项目的
  `defaultPermissionPreset`；之后可在「团队」页修改并通过 `team.save` 保存。
- **员工覆盖**：每名员工可设 `permissionPreset`；留空表示继承项目默认。
  项目和员工的取值都必须是当前 DSH 权限目录 `options` 中的预设；目录不可用时
  跳过校验。
- **生效时机**：仅在该员工的 DSH 会话**新建**时应用。如果会话已存在并成功恢复
  （包括用户已手动调整过权限的会话），保持其自身 DSH 权限不动；修改项目默认或
  员工预设不会追溯修改已有会话。切换 Agent 预设会开启新的 DSH 会话，新会话按
  当时的项目默认/员工权限预设初始化。
- 员工预设留空且项目默认也为空时，新会话不做额外设置，沿用 DSH 会话自身默认。
- 本节的 DSH 权限预设控制执行/审批权限；员工的工具、技能、原生子代理与上下文
  压缩由 **Agent 预设**决定（MCP 工具另由员工 MCP 配置挂载），两者相互独立
  （见「Agent 预设与旧会话兼容」）。

### 群聊可见范围（组织权限）

每名员工的 `orgPermissions = { chatVisibility }`：

| 字段 | 取值 | 语义 |
| --- | --- | --- |
| `chatVisibility` | `all` | 可参与项目内任意群聊。 |
| | `groups` | 只能参与自己为成员的群聊。 |
| | `own` | 不参与任何群聊，仅保留自己的私信。 |

- 这些权限只约束 AI 员工的群聊准入与协作范围：人类用户始终可以指挥任意员工、
  查看全部聊天。
- 群聊的 AI 准入按 `chatVisibility` 计算：`all` 为项目内全部群聊，`groups` 仅
  作为成员的群聊，`own` 不进入群聊；私信只允许该员工本人。
- `@所有人` 只包含该群内**具备访问权限**的员工。显式 @ 不具备访问权限的员工
  会返回 403；若消息同时包含 `@所有人`，则按 `@所有人` 处理。
- 默认角色的初始 `chatVisibility` 均为 `all`；新增员工默认 `all`。
- 组织层已移除 `delegation`、`delegateTo` 以及 `subagentDepth`、`subagentCount`：
  旧数据加载时这些字段被清理，保存时提交的同名字段会被忽略；不再有派活范围、
  指定可派活员工或子代理深度/数量限制。
- 汇报关系用于组织树展示、路由员工回退与员工提示词上下文，不再作为 AI 之间的
  派发权限。
- MCP 工具连接独立于上述权限：MCP 服务器按员工配置，经 DSH 原生 mcp-client
  挂载到员工本人 Agent 作用域（原生子代理不继承），不改变群聊准入或 DSH 执行
  权限预设。

## 项目隔离与持久化

- 一个项目绑定一个 DSH 工作区；工作区已有项目时不会为同一工作区再建第二个。
- 请求中的 `sessionId` 用于解析会话 → 工作区 → 项目：
  1. 通过 DSH 工作区注册表查找包含该会话的工作区；
  2. 未登记时用会话当前 `cwd` 按路径匹配工作区；
  3. 仍无法解析则返回 409（会话不属于任何工作区），需要先在工作区内打开会话。
- 每个项目的团队、员工、群聊（含消息）、MCP 配置和 API Key 独立存放，互不可见。
  状态接口只返回 `hasApiKey`，API Key 不会回显；但 MCP 的 `env`/`headers` 会以
  明文随 `state` 回显给已授权的组织前端（见「MCP 工具连接」）。
- 员工 MCP 服务器配置随员工记录保存在项目数据文件中，`env`/`headers` 为明文
  （文件权限 600，但不加密）；MCP 连接作用域只存在于运行时，插件卸载、员工
  删除、会话重置或 MCP 配置重载时释放。
- 目录位置（按优先级）：`DSH_PROFILE_DIR`；否则
  `DSH_HOME/profiles/<DSH_PROFILE 或 web>`；否则
  `~/.dsh/profiles/<DSH_PROFILE 或 web>`。本机 Web profile 为
  `C:\Users\Administrator\.dsh\profiles\web`。
- 旧版单组织数据 `<profile>/organization/data.json` 会在项目注册表尚不存在时
  迁移到第一个工作区的项目存储（已有项目文件则跳过）；旧文件保留不动。
- 旧数据加载时会归一化：`orgPermissions` 仅保留 `chatVisibility`（无效值回退
  `all`），`delegation`、`delegateTo`、`subagentDepth`、`subagentCount` 被清理；
  缺少 `agentPreset` 的员工按是否存在非空（去空白）的既有 `sessionId` 迁移为
  `organization-employee` 或 `standard`；`mcpServers` 缺失或无法通过结构校验时
  归一化为 `[]`，有效配置会按 MCP 规则归一化。旧 `kind: "ack"` 消息不会删除，
  只在界面与提示词上下文中隐藏。
- 编辑员工时，API Key 留空表示保持原 Key，输入新值覆盖，`""` 清除；员工
  `sessionId` 指向真实的 DSH 会话；恢复失败时会创建新的 DSH 会话并更新
  `sessionId`（不复用旧 id），旧 DSH 会话日志保留在 DSH 中。仅 MCP 配置变化时
  保留 `sessionId`（下一条消息恢复同一会话并挂载新 MCP）；切换 Agent 预设会
  清空 `sessionId` 并开启新会话。删除员工、切换预设或 MCP 重载都不会自动删除
  DSH 会话；删除员工会释放其 MCP 连接作用域。
- 所有写接口都要求 `sessionId`；客户端在请求中始终携带。

## HTTP API 摘要

全部为同源 JSON 接口，错误返回 `{ ok: false, error }` 并带对应 HTTP 状态码；
文档中的 `ORG_*` 是错误语义标识，不会作为字段出现在响应体中。完整字段、错误码
和编排语义见 [`docs/API.md`](docs/API.md)。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/organization.state?sessionId=...` | 解析会话所属工作区/项目，返回状态（含员工 MCP 配置）、任务、项目元数据、工作区、DSH 权限目录、DSH Agent 预设名册和会话上下文 |
| `POST /api/organization.project.create` | `{sessionId, teamName?}`：为当前工作区创建项目（幂等） |
| `POST /api/organization.employee.save` | 新增或更新员工（含 Agent 预设、MCP 服务器、DSH 权限预设与群聊可见范围；切换预设重置会话，仅 MCP 变更重载连接并保留会话） |
| `POST /api/organization.employee.delete` | 删除员工、释放其 MCP 连接/会话句柄，并修复汇报、群聊与路由引用 |
| `POST /api/organization.employee.open` | 打开或创建员工的 DSH 会话，并按需挂载其 MCP 服务器 |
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
| 路由任务数 | 最多 8 个工单；同一员工的任务合并为一个 |
| 提示词上下文 | 最近 14 条消息、最多 5000 字符；每条消息截断到 500 字符 |
| 单次工单结果汇总 / 错误信息 | 3000 / 1000 字符 |
| 单员工轮次 watchdog | 默认 10 分钟（超时中止该员工本轮任务；可由编排器配置，0 关闭） |
| Agent 预设 ID | 120 字符；小写字母、数字和连字符，以字母或数字开头 |
| 权限预设名长度 | 120 字符 |
| 每员工 MCP 服务器 | 最多 8 个 |
| MCP serverName | 1–32 字符；仅字母、数字、下划线和连字符；同一员工内唯一（不同员工可同名） |
| MCP 其他字段 | command ≤2000 字符；args ≤128 项（单项 ≤4000 字符）；cwd / URL ≤2000 字符；env / headers 各 ≤128 项（key ≤200、value ≤8000 字符）；高级配置 JSON 每 server ≤32768 字节（UTF-8）；`oauth` 暂不支持 |
| MCP 启动预算 | 默认 30000ms（未设置 `startupTimeoutMs` 时；多 server 并行启动，可由高级字段覆盖） |
| 单条消息图片 | 前端最多 8 张、单张 10 MB、合计 20 MB；存储校验最多 20 张，其余按 DSH 附件服务限制 |

## 目录结构

```text
index.js                 DSH 插件入口与 HTTP 路由
client.js                浏览器 bundle（React.createElement，无 JSX）
cordis.patch.yml         bundle 补丁与 organization-employee 兼容预设
src/contracts.js         API 常量、默认值、错误类型
src/projects.js          项目注册表、项目存储路径、旧数据迁移
src/store.js             校验、树结构、持久化、旧数据归一化
src/mcp-config.js        MCP 服务器配置校验与归一化（纯结构）
src/mcp-dsh.js           DSH 原生 MCP 挂载（动态导入 mcp-client / scope）
src/orchestrator.js      员工会话、Agent 预设与 MCP 挂载、群聊路由、任务调度与 watchdog
src/adapter.js           每员工 OpenAI 兼容流式 LLM 适配器
tests/                   node:test 单元与集成测试（含 MCP 配置校验）
docs/API.md              宿主/客户端契约
```

## 开发与测试

```powershell
node --test tests\*.test.mjs
node --check client.js
```

测试覆盖存储校验与树结构、旧数据归一化、OpenAI 兼容适配器、群聊路由编排、
DSH 权限预设继承、群聊可见范围与 `@所有人`、任务调度与 watchdog、提示词上下文
过滤（历史 ack 与 DM 其他员工消息）、员工 Agent 预设挂载、切换与忙碌/参与任务
保护、MCP 配置校验、按员工挂载与作用域隔离、MCP 重载/释放与失败回滚、恢复/重置
失败处理、图片附件、私聊 1:1 隔离、项目隔离、项目注册表与旧数据迁移，以及宿主
路由（含 Agent 预设名册与校验）。测试数量会随改造调整，文档不固定具体数字。

修改 `client.js` 后需在 DSH Web 中重新加载插件（或刷新页面让 bundle 重新加载）
才能看到界面变化。

`src/mcp-dsh.js` 只在运行时动态导入。若只修改该文件，插件热重载可能仍使用旧
模块；需要重载/重启 DSH，或同时修改被静态引用的文件（如 `index.js`、
`src/orchestrator.js`）。

## 已知限制

- 组织面板是会话级入口，绑定打开它的 DSH 会话；面板按该会话解析工作区和项目。
- 首次创建项目固定生成 6 名默认角色，不能在引导页选择角色组合；创建后可自由
  编辑或删除。
- 项目默认和员工初始 DSH 权限取自 DSH 权限目录 `options` 中的预设（包括
  DSH 暴露的 `auto`、`custom` 等模式）；目录不可用时跳过校验。
- Agent 预设的定义由 DSH 管理：可在 DSH 中用 Creator 模式创建或自定义预设后
  选择；DSH Web 的预设配置查看器是只读的，插件不提供预设 YAML 编辑器。
- DSH Agent 预设名册不可用或为空时，员工表单使用回退选项（`standard`、
  `organization-employee` 与当前值），`employee.save` 跳过预设存在性与
  broken 校验（仍会校验 ID 格式与长度）；名册恢复后需确保所选预设存在且可用。
- 旧员工兼容：`organization-employee` 镜像 `standard` 的完整原生工具集，仅用于
  兼容旧会话；新员工及无会话旧员工使用 `standard`。若旧会话员工被显式改为其他
  预设，将按切换预设流程开启新会话。
- 兼容预设与 revision：`organization-employee` 是 DSH `standard.patch.yml` 完整
  工具集的静态镜像，DSH 升级后需要同步更新，否则可能落后于 `standard`；已与
  当前 DSH 版本核对一致。已有 DSH 会话只在冷恢复（重新打开或恢复旧会话）或
  DSH 完整重启后才会挂载新的 preset revision；若旧 live Agent 仍存活，会继续
  使用旧 revision，需要释放该会话或重启 DSH。
- 切换 Agent 预设会开启新 DSH 会话：后端释放并清空 `sessionId`，旧 DSH 会话
  仍保留在 DSH 中，组织聊天历史不受影响；新 DSH 会话从空白上下文开始，但提示词
  仍会带上组织聊天记录。切换时员工忙碌（执行任务、会话活跃、正在创建或恢复
  会话，或仍参与排队/运行中的任务，含路由员工在 worker 阶段、worker 在汇总
  阶段及排队任务目标）返回 `409 ORG_EMPLOYEE_BUSY`；重置会话也会再次检查并
  拒绝此类员工。
- 重置员工会话时如果释放 live handle 失败，错误会向上抛出，live handle 保留、
  `sessionId` 不会清空；本次保存的 `agentPreset` 回滚到原值（其他已保存字段
  保留），并刷新适配器/模型同步。
- 恢复员工会话失败时会创建新的 DSH 会话并更新 `sessionId`（不复用旧 id），旧
  DSH 会话日志保留在 DSH 中；新会话从空白上下文开始，提示词仍会带上组织聊天
  记录。
- 兼容预设与原生预设（如 `standard`）仍保留 `ask_user_question`、计划模式等
  交互工具；组织任务在后台执行，无人即时回答时 `ask_user_question` 可能失败或
  等待。员工提示词已要求不要进入计划模式、不要调用这类工具，把需确认的信息
  写入最终回复。
- MCP 作用域：MCP 工具、instructions 与 DSH mcp-client 的资源工具只挂载在员工
  本人的 Agent 作用域，**原生子代理不继承**；其他员工和主 DSH 会话看不到作用域
  内的工具、instructions 与资源。不同员工可以使用相同 `serverName`，互不冲突。
- MCP 挂载路径：只有经组织插件创建/恢复员工 Agent 时（组织面板聊天、
  `employee.open` 等）才挂载 MCP；直接通过 DSH 恢复员工会话不保证 MCP 已挂载，
  请在组织面板打开或发送消息。
- MCP 校验/启动/状态：保存时只做配置校验，不探测服务器连通性，也不创建会话或
  建立连接；首次打开员工可能等待启动预算（未设 `startupTimeoutMs` 时默认
  30000ms，多 server 并行，可由高级字段覆盖；MCP 重载后的首条消息同样可能
  等待）。连接/激活失败、`failOnStartupError: true` 下的启动失败和运行时
  挂载失败只记录 `[dsh-organization]` warning，失败 server 的工具不可用，员工
  继续使用其他工具；重连由 DSH mcp-client 处理。状态接口和界面不提供实时连接
  状态；`toolLoading: "on-demand"` 时 MCP 工具需显式加载后才可用。
- MCP 密钥与 OAuth：`oauth` 暂不支持；表单高级配置会拦截，服务端也会返回
  `400 ORG_BAD_MCP`；`env` 与 `headers` 以明文保存在项目数据文件并随 `state`
  回显给已授权的组织前端
  （不加密、不掩码；卡片仅显示数量和服务器名，编辑表单可读回完整配置）。建议
  使用 DSH credential 模板 `${credential:REF}` 配合 `expandTemplates: true`
  （依赖 DSH credentials 服务），不要明文保存 token。
- MCP 依赖与版本：插件声明 peerDependencies `@deepseek-ai/dsh-mcp-client`、
  `@deepseek-ai/dsh-scope`（`>=0.4.0-alpha.1 <0.5.0`，与 DSH 0.4.x 对齐；当前
  已在 DSH 0.4.0-alpha.1 上验证）；MCP 包不可用时保存非空 MCP 配置返回
  `503 ORG_MCP_UNAVAILABLE`，运行期挂载失败只记录 warning。缺少或不兼容 peer
  包时请先修复 DSH 安装。
- 群聊路由仍是保留的组织级派发层；原生 Agent Teams 未用于替换持久员工组织。
  员工内部执行与并行协助使用 DSH 原生工具/原生子代理，没有跨员工委派工具，
  员工之间的协作仅由用户 `@` 提及、`@所有人` 或群聊路由触发。
- 员工内部的原生子代理在员工的 DSH 会话中运行，不是组织员工；其运行过程不会
  逐条进入组织聊天记录或任务条，只有员工本轮的最终文本回复会发到群聊（路由
  任务中还会进入路由汇总）。
- 群聊路由的工单只分派给群内具备访问权限的员工，最多 8 个；每个员工的任务会
  合并为一个工单。同一员工同一时间只执行一个任务轮次，不冲突的员工/会话可
  并行执行；私聊仅对应员工回复。
- 历史 ack 消息在聊天时间线、左侧会话列表的预览和后续提示词上下文中隐藏，但
  不会从项目数据中删除；`state` 接口仍可能返回这些历史消息，由客户端负责
  隐藏。
- 上下文压缩依赖所选 Agent 预设：`standard` 与 `organization-employee` 均包含
  DSH 的压缩能力；若员工使用不含压缩能力的自定义预设，则不会自动压缩。旧会话
  在恢复时继续挂载其记录的预设，除非切换预设触发新会话。
- 图片消息需要当前 profile 启用 DSH 附件服务（Web 默认启用）；自定义 API Key
  的员工会按 OpenAI `image_url` 发送图片，模型是否支持视觉由该 Provider 决定。
- 自定义 API Key 走 OpenAI 兼容 Chat Completions 接口；使用非兼容协议的
  Provider 请留空 Key 并使用 DSH 自身配置的模型路由。
- 使用自定义 API Key 时只选择 Provider 与模型，推理强度（`reasoningEffort`）
  不会发送给该 OpenAI 兼容路由。
- 旧版 `data.json` 只迁移到第一个工作区，不会拆分或合并到其他项目；迁移后原
  文件仍保留。
- 目前没有项目重命名、删除或转移接口；`project.name` 在创建时确定，团队名称
  是独立的 `team.name`。
- 删除员工/群聊不会回滚历史消息或删除对应的 DSH 会话；删除忙碌员工（忙碌定义
  同切换 Agent 预设）会返回 `409 ORG_EMPLOYEE_BUSY`。删除员工会释放其 MCP
  连接作用域，但不会删除 MCP 服务器本身。
- 群聊消息不逐条自动唤醒所有员工，只由 `@提及`、`@所有人` 或路由员工拆解触发。

## 薄壳化取舍

- **保留**：组织 UI 与组织领域数据——项目隔离、员工与汇报关系、群聊/私信、
  群内系统通知与任务分工、图片附件、群聊路由、群聊可见范围、DSH 权限预设、
  自定义 API Key 适配器。
- **删除**：自研即时确认（ack）；自研 `team_delegate` 工具、异步组织委派、
  组织委派权限与子代理深度/数量限制；相关错误码与历史字段。
- **启用**：员工通过 DSH 原生 Agent 预设获得工具、技能、原生子代理与上下文
  压缩；按员工挂载 DSH 原生 MCP 服务器；员工的内部并行协助使用 DSH 原生
  子代理。
- **边界**：群聊路由是保留的唯一组织级派发层；未用 DSH 原生 Agent Teams 替换
  持久员工组织。
