# SiteAgent

[English](README.md) · **简体中文** · [隐私政策](https://joegxx.github.io/SiteAgent/privacy.html#zh)

在 Chrome 里选中文字，打开侧栏向当前网站的 Agent 提问。可以按域名和路径切换 Agent，映射页面参数，预览本轮输入，也可以直接从工具栏开始对话。

**本地配置和多个远程配置中心同时生效。** 只用本地时无需服务端。团队可以通过 SiteAgent 自托管中心、静态 JSON、Nacos、Apollo 或 Consul KV 分发配置。每个中心只负责自己的配置，插件直接请求选中的 Agent。推理位置取决于 Agent 的调用地址。

![本地与远程 Agent 的来源标记和匹配预演](docs/agents.png)

## 先用本地配置

1. 在 Chrome 116 或更新版本打开 `chrome://extensions`，开启开发者模式，选择「加载已解压的扩展程序」。源码用户选择 `extension/`，插件包用户先解压，再选择含 `manifest.json` 的目录。无需构建。
2. 右键工具栏中的 SiteAgent，打开「选项」→「Agent 目录」，编辑「本地助手」。填写**完整调用地址**、协议、认证方式和模型。内置示例使用 `http://127.0.0.1:11434/v1/chat/completions` 和 `qwen3:8b`，需自行准备提供该模型的服务，或改成自己的接口。
3. 弹窗「保存」只更新草稿。点击右上角「保存到本机」生效。需要认证时，在「连接与凭据」核对目标地址并输入个人访问令牌。Bearer 只填写令牌值。
4. 打开普通网页。选中文字后用右键菜单「用 SiteAgent 提问」，或直接点工具栏图标。核对引用和页面参数后点发送。点击「＋」开始新对话。
5. 要显示划词图标，在「偏好设置」中按网站授权。站点规则可单独关闭划词，或禁止该站点的所有调用。可以先在「匹配预演」输入测试网址，查看选中的规则和本轮输入，预演不调用 Agent。

![本地配置与匹配预演](docs/local.png)

## 站点模板与首轮提示词

可以先在选项中试用，无需调用真实模型。打开「站点模板」→「客服工单」，确认默认 Agent，保存到草稿。点击规则名称，在「匹配预演」填入测试网址 `https://support.example.com/cases?caseId=00427`，将模拟页面元素设为「待审核」。点击「预览发送内容」查看替换后的首轮，再勾选「模拟追问」对比。预演只用手动输入的示例数据。

![模板、参数与首轮发送预览](docs/demo.gif)

| 参数来源 | 来源值示例 | 传给专家的字段 | 取值 |
| --- | --- | --- | --- |
| 网址参数 | `caseId` | `case_id` | 查询串中的 `00427`，保留前导零 |
| 页面元素 | `#case-status` | `status` | 唯一匹配元素的可见文字，如「待审核」 |
| 固定值 | `support` | `team` | 每轮固定传递的业务标记 |
| 网页选文 | 留空 | `excerpt` | 用户本轮主动引用的文字，可按需添加 |

### 从页面选取

1. 修改模板中的示例域名、路径和字段，使用真实网站前请确认它允许读取和发送这些数据。网址和页面元素需要完整的 HTTPS 域名。可用「读取条件」要求某个查询参数精确匹配，条件字段只做判断。
2. **插件选项** 在同一浏览器窗口打开目标页面，点击规则编辑器的「从页面选取」。授权后会切换到最近访问的匹配标签页。移动鼠标查看高亮和选择器，点击文字返回，Esc 取消。选取操作只填入 CSS 选择器。
3. **自托管管理页** 在已安装插件的浏览器中右键点击目标页，选择「SiteAgent · 选取并复制页面元素选择器」，再点击需要的元素。将选择器粘贴到配置中心的「来源值」。若剪贴板被阻止，可以手动复制。配置中心不需要访问业务页面。
4. 只支持顶层文档中的可见文本，选择器可用 ID、类名、标签、`data-testid`、`data-test`、`data-qa`、子代或后代路径、`:nth-of-type(n)`。不跨 iframe 和 Shadow DOM，不读取表单控件、可编辑区域和隐藏元素。页面改版后请核对选择器，优先使用稳定标识。
5. 每条规则最多 12 个字段，可按数字串、标识符、短文本校验。页面元素和选文还支持最多 2000 字的正文。缺少必填值、选择器重复匹配或字段格式错误会阻止发送。选文若设为必填，每一轮都需要重新引用。发送前会重新读取页面字段，值变化时须确认后重试。
6. 内置模板包括客服工单、日志排查、文档解读、划词翻译。也可以复制已有规则，或单独导出、导入一个站点模板。单站点模板不带 Agent 地址、密钥或关联 ID，导入后请核对目标 Agent。域名、选择器、固定值、提示词会保留，外发前请检查。完整配置导入会替换草稿。

### 每个站点单独配置首轮

在「站点规则」编辑器中填写「首轮提示词」。点击字段标签插入变量，引用的是**传给专家的字段名**。例如客服工单模板可以这样写。

```text
工单 {{case_id}} 当前状态为 {{status}}。
请为 {{team}} 团队列出待核实信息和下一步建议。
参考本轮选文 {{selection}}，优先回答 {{question}}。
```

- 模板最多 2000 字。变量名区分大小写。`{{question}}` 表示用户输入，`{{selection}}` 表示本轮引用。缺失的可选值显示为 `null`。有值时以 JSON 字符串插入，仅替换一次。未知字段或花括号错误会阻止保存。
- 用户先在侧栏检查参数和实际提示词，可补充问题，也可直接点击发送。打开网页或侧栏不会自动请求 Agent。提示词作为首轮用户输入的一部分发送，与 Agent 的长期任务、仅用于展示的开场白相互独立。
- 多轮模式在首次成功回复后停止追加首轮提示词。追问继续附带已配置的页面参数。失败可重试，点击「＋」重开。单轮模式下每次发送都是新会话。
- 默认按标签页、配置来源、规则、路径、网址和页面元素参数、Agent 等区分会话。可用必填网址或页面元素字段作为「区分会话」的键。例如只选 `case_id`，同一工单换路径或状态可以延续对话，换工单号则切换。选文变化不会单独重置会话。

### 语言

插件和配置中心均支持简体中文、English，首次按浏览器语言选择，可在页面顶部切换。配置中心登录页也可切换。两处独立保存偏好，切换前请保存草稿。已保存的规则、提示词、问题及模型回答保留原文。Chrome 工具栏的默认标题和扩展描述跟随浏览器界面语言。

## 添加配置中心

在「连接与凭据」点击「添加配置中心」。填写名称、权重、协议和地址，核对下方实际请求地址。按需选择认证方式、添加请求头，点击「连接并同步」。可重复添加不同来源，最多 32 个中心。同一服务可以订阅多个不同的配置项。每个远程 Agent 首次使用前都要在下方核对接口并授权。

![多个独立配置中心的权重、版本和同步状态](docs/sources.png)

### 三种第三方配置中心

将[示例配置](docs/catalog.example.json)或插件导出的**完整配置 JSON** 作为一个值发布，保留 `schema: 1` 和整数 `revision`。可先把示例原样放入配置中心，连接后在「匹配预演」输入 `https://docs.example.com/?doc=042`，核对 `doc_id` 和首轮提示词。实际调用前替换示例地址与模型。插件只读配置，不写入第三方服务。

| 配置中心 | 定位配置的方式 | 读取与认证 |
| --- | --- | --- |
| [Nacos 3.x](https://nacos.io/docs/latest/manual/user/open-api/) / [2.x 与 v1 API](https://nacos.io/docs/v2.5/manual/user/open-api/) | 填服务根地址或以 `/nacos` 结尾的地址，选择 API 版本。默认 Data ID 为 `siteagent.json`，Group 为 `DEFAULT_GROUP`，可指定 Namespace ID | v3 取 `data.content`，v2 取 `data`，v1 读取正文。可选择 `accessToken` 请求头。旧网关若只接受查询串令牌，需要网关支持请求头认证 |
| [Apollo Config Service](https://github.com/apolloconfig/apollo/wiki/%E5%85%B6%E5%AE%83%E8%AF%AD%E8%A8%80%E5%AE%A2%E6%88%B7%E7%AB%AF%E6%8E%A5%E5%85%A5%E6%8C%87%E5%8D%97) | 填 Config Service 地址、App ID、集群、Namespace、Property key。默认读取 `siteagent/default/application` 下的 `siteagent` | 读取 `configurations` 中的指定属性。使用默认键时，`.json` 命名空间也支持 `content`。开启 AccessKey 时输入密钥，插件为每次请求计算签名 |
| [Consul KV](https://developer.hashicorp.com/consul/api-docs/kv) | 填服务根地址、Key 和可选的 Datacenter。默认 Key 为 `siteagent/config` | 通过 `GET /v1/kv/{key}?raw` 读取原文。可使用 `X-Consul-Token` |

**内置 HTTP 入口** 选择 `SiteAgent / HTTP JSON`。自托管中心填写根地址，插件自动拼接 `/api/config`。选择 `HTTP JSON · URL` 时填写能直接返回同一份 JSON 的完整地址。

**认证** 每个中心可选无认证、Bearer Token、Basic（`user:password`）或对应的专用认证。还可添加最多 12 个自定义请求头，例如 `X-API-Key` 和 `X-Tenant-ID`。手动填写 `Authorization` 时选择「无需认证」，避免重复。禁用 Cookie、Host 等受限头和重复头。请求只发给指定地址，不跟随重定向，不带浏览器 Cookie。地址限 HTTPS 或本机 HTTP，不接收查询串、片段、凭据。中心的读取凭据和自定义头仅保留在浏览器会话里，重启或重载后点击「重新认证」重新填写。它们不会传给 Agent 或写入导出文件。

### 合并、更新与故障处理

- 用 **Agent ID** 去重。来源权重范围 0–999，默认 100，数值越大越优先。同权重时本地优先，远程之间先添加的优先。同名不同 ID 会并存。两个中心若沿用示例的 `assistant`，只会显示一个。要并存，可在编辑器修改 ID，同一份配置里的规则会自动更新。
- 目录、侧栏和授权列表会标出本地或远程中心名称。远程条目只读。勾选「仅编辑本地配置」可查看、编辑被覆盖的条目，不影响运行时选择。插件的保存、导入和导出只作用于本地。各来源的历史保留上限逐项取最小值。
- 任一启用来源命中禁止调用规则时阻止全部调用。命中具体网站时不追加 `*` 通用规则。每个来源选一条最匹配规则，再合并可用 Agent。规则只能向本来源胜出的 Agent 提供参数和首轮提示词。切换 Agent 时会重新读取其来源的字段。没有可用 Agent 的被覆盖规则不会被转换成全局禁用规则。
- 支持单独同步、全部同步和每小时自动检查。修改外部配置时请递增该文档的 `revision`。各中心独立检查版本，断网、认证失败、非法配置、版本倒退或同版本不同内容都会保留该中心的上次有效版本。停用后不再参与合并和同步。移除会清理该中心的快照和授权。更换地址或配置项时请新增来源。
- 从 0.2 升级会保留本地配置和已有中心。原来处于 Local 时，旧中心默认停用。原来处于 Server 时，旧中心启用，和本地同权重。若要远程覆盖同 ID 的本地示例，可将其权重设为 110。

## 自托管 SiteAgent 配置中心

在解压的源码目录执行以下命令。配置中心只用 Node.js 内置模块，启动时无需安装 npm 依赖。

```sh
npm run setup:server
npm start
```

初始化会在当前目录生成仅本机使用的 `.env`，包含两个独立随机令牌，已有文件不会被覆盖。也可直接用环境变量注入令牌并运行 `node server/index.mjs`。

1. 管理员打开 [本机配置中心](http://127.0.0.1:8787/)，输入 `SITEAGENT_ADMIN_TOKEN` 的值。编辑接口、站点规则与保留上限。可以导入插件导出的本地 JSON，核对目标后点击「核对并发布」→「确认发布」。
2. 将配置中心地址与 `SITEAGENT_READ_TOKEN` 的值交给获准读取配置的用户。管理员令牌只用于管理页面。
3. 在插件「连接与凭据」添加配置中心，保留默认的 SiteAgent 入口，填写中心根地址。认证方式选 Bearer Token，只输入读取令牌值，点击「连接并同步」。公开读取时选择「无需认证」。

![自托管团队配置中心](docs/server.png)

| 环境变量 | 说明 |
| --- | --- |
| `SITEAGENT_ADMIN_TOKEN` | 发布凭据，至少 24 位可见 ASCII 字符，不含空格 |
| `SITEAGENT_READ_TOKEN` | 独立的只读凭据，至少 24 位，默认必填 |
| `SITEAGENT_PUBLIC_READ` | 仅当配置允许匿名读取时设为 `1`。发布仍需管理员令牌 |
| `SITEAGENT_DATA` | 默认 `./data`，保存当前版本 `config.json` |
| `SITEAGENT_LANGUAGE` | 服务端初始示例配置及命令行提示的语言，可用 `zh-CN` 或 `en`，默认根据系统语言选择 |
| `HOST`、`PORT` | 默认 `127.0.0.1`、`8787` |

升级时可继续沿用旧版的 `AGENT_BRIDGE_*` 令牌和数据目录设置。请同时升级插件与配置中心，再发布含新字段的规则。旧客户端会拒绝无法识别的字段。

多人部署请在配置中心前配置 HTTPS 反向代理，保留 `Authorization` 和 `If-Match` 请求头。插件地址填写对用户可达的中心根地址，`127.0.0.1` 在每台机器上都指向机器自身。不要把 `.env`、数据目录或整个源码目录暴露为静态站点。当前支持一个进程管理一个数据目录。管理员并发编辑时，后提交的旧版本会收到 HTTP 409。刷新前可先导出自己的草稿。

### 配置接口

| 请求 | 用途 |
| --- | --- |
| `GET /api/config` | 读取令牌获取配置。匿名读取需显式开启 |
| `GET /api/admin` | 管理员加载当前配置 |
| `PUT /api/config` | 管理员提交完整 JSON。若当前版本为 3，请求头为 `If-Match: "3"`，正文中 `revision` 必须为 4 |

配置最多 180,000 字节，最多 50 个 Agent 和 200 条规则。每次成功发布递增一个版本，写临时文件后原子替换。需要恢复旧内容时，将备份导入并发布为新版本。服务保留当前版本，请自行备份。

## 调用协议

输入完整的请求 URL，插件不拼接路径。可选无认证、Bearer 和 `x-api-key`。公网和内网接口使用 HTTPS，只有 `localhost` 和 `127.0.0.1` 允许 HTTP。不要在地址中携带用户信息、查询串或片段。

| 类型 | 接口示例 | 本版覆盖范围 |
| --- | --- | --- |
| [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) | `/v1/chat/completions` | `messages`，支持 JSON 和 SSE。也可接兼容网关 |
| [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) | `/v1/responses` | 文本输入和输出，JSON 或 SSE，使用 `store: false` 和本机历史 |
| [Anthropic Messages](https://platform.claude.com/docs/en/build-with-claude/streaming) | `/v1/messages` | `anthropic-version: 2023-06-01`、`max_tokens: 4096`，JSON 或 SSE 文本块 |
| [A2A 1.0](https://a2a-protocol.org/latest/specification/) 和 [0.3](https://a2a-protocol.org/v0.3.0/specification/) | `/a2a` | 指定 JSON-RPC 地址，支持直接消息、异步任务轮询、文本产物、上下文续聊和任务取消请求 |
| [AG-UI](https://docs.ag-ui.com/concepts/events) | `/agent` | HTTP POST、SSE 文本事件、线程和运行标识。客户端工具列表为空 |
| [Dify Chat / Agent](https://docs.dify.ai/en/api-reference/guides/get-started) | `/v1/chat-messages` | Chat 阻塞或流式，Agent 使用流式。按对话生成用户标识并续传 `conversation_id`。自定义 `inputs` 为空 |
| HTTP 文本流 | `/chat` | 约定 POST `{"input":"…"}`，响应为 `text/plain` |

适配范围是文本对话。插件不跟随 Agent Card 中的新地址，不执行工具、自动批准操作或上传文件。停止按钮中断本机接收，A2A 在拿到任务 ID 后还会尝试远端取消。其他接口的任务可能仍在执行。流中断不会自动重发问题。

## 页面范围与隐私

- 禁止调用的规则优先。其他规则按域名精确度、域名长度、路径长度、优先级、列表顺序决定。`*.example.com` 只匹配子域名，`/doc` 不会匹配 `/document`。默认的 `*` 允许普通网页从菜单或工具栏提问，使用前请按需要缩小范围。
- 只有精确域名的 HTTPS 页面能映射查询参数。支持读取条件、必填、格式和会话区分字段。长数字以字符串保留。缺失必填项、同名参数重复或格式不合法时阻止发送。
- 发送内容包括任务说明、问题、可选引用、已映射字段和适用的首轮提示词。多轮模式还会按协议携带对话标识或最近的完整问答，回放上限为六轮、约一万字符。不会自动发送整页正文或完整网址。基础脱敏不能识别所有敏感信息，请在发送前检查。
- 配置和个人偏好保存在 `chrome.storage.local`。个人 Agent 密钥、读取令牌和临时对话仅保存在 `chrome.storage.session`。浏览器重启或插件重载后，受保护的配置中心需要重新输入读取令牌，各 Agent 也需要重新授权。已有有效配置仍可查看。管理员令牌只留在管理页面的内存里。
- 授权按配置来源、Agent ID、协议、地址、模型和认证方式区分。配置变更后，新目标无法沿用旧目标的令牌。推荐使用自己的网关或个人短期令牌。团队长期服务密钥应放在受控后端。提供方是否允许浏览器直连取决于其网关策略。
- 每个标签、站点规则、业务会话和 Agent 分开保存对话。默认保留 10 个对话，每个最多 20 轮，总计 1024 KB。可进一步降低个人上限。清理浏览器历史不会删除远程服务记录。

## 开发与打包

```sh
npm test
npm ci
npx playwright install chromium
npm run test:browser
npm run package
```

单元和 HTTP 集成测试不需要模型账号。浏览器测试在临时扩展副本上预授予两个测试站点，启动独立 Chromium、配置中心和模拟模型接口，覆盖双语界面、真实划词侧栏、点选元素、模板、首轮与追问、发布、多中心同步、权重、三种第三方协议的模拟 HTTP 服务与授权隔离。测试不会向真实模型发送消息。

打包命令需要系统提供 `zip` 和 `unzip`。`dist/` 生成插件包和完整源码包。只有 `scripts/package.mjs` 列出的文件会进入压缩包。

- `extension/editor.mjs` 与 `extension/routes.mjs` 负责插件与配置中心共用的编辑器、配置校验与匹配。
- `extension/connections.mjs` 与 `extension/protocols.mjs` 负责协议声明及请求适配，新增协议时同步扩展 `tests/protocols.test.mjs`。
- `extension/registry.mjs` 负责配置中心协议与认证，`extension/sync.mjs` 负责迁移、来源管理与同步，`server/index.mjs` 负责鉴权、版本检查和写入。

### 共用插件核心

`scripts/shared-runtime.mjs` 列出配置编辑器、多中心管理、侧栏、站点路由、提示词、会话存储、HTTP 流处理和协议客户端共用的文件。本仓库可独立打包。`extension/platform.mjs` 默认导出 `standard-platform.mjs`，负责接入本地配置和多个远程配置中心，`extension/agent-schema.mjs` 校验调用目标。

下游发行版可在自己的仓库中提供独立的入口、选项页和清单，直接复用上述文件。适配器在打包时确定，远端配置不能加载代码或切换发行版。适配接口发生不兼容变更时需更新接口版本。

## 许可

SiteAgent 采用 [Apache License 2.0](LICENSE)（`Apache-2.0`）。源码包和插件包均附带完整许可证与 [NOTICE](NOTICE)。

随包的 Marked 17.0.5 保留其原有 MIT 许可。相关版权声明及 Markdown 许可条款见 [marked-LICENSE.md](extension/marked-LICENSE.md)。
