# SiteAgent · Chrome Web Store 提交核对

本文供发布者填写商店表单和复核提交包使用。实际申报以所上传的版本、当前表单和服务条款为准。发布扩展前在未登录窗口核对[线上隐私政策](https://joegxx.github.io/SiteAgent/privacy.html)，确保中英文内容均与[随源码提供的版本](privacy.html)一致。

## 商店详情文案

### 简体中文

SiteAgent 在侧栏中按当前网站切换你配置的 AI 专家。扩展在本机检查当前网址和已选规则，按需读取选文及你指定的页面字段。你可以在发送前检查服务地址、引用和参数。

点击发送后，所选服务会收到问题、引用、已配置的字段与提示，以及适用的近期对话或会话标识。你可以连接本地服务、自己的 API 或可选的免费模型。中国大陆预设使用硅基流动中国站，其他受支持地区的预设通过 OpenRouter 请求指定服务商。免费入口需个人账号、密钥及相应授权，可能要求实名认证。服务地区、可用性和费用以提供方规则为准。只向免费服务提交有权公开的内容。

个人 API 密钥仅在当前浏览器会话中保存。默认使用临时对话。开启本机历史后，扩展在本机加密保存对话，同一 Chrome 个人资料的使用者可查看和删除记录。重启后，使用个人密钥的服务需要重新授权。配置中心和站点划词权限均由你另行启用。安装前请阅读隐私政策以及你选择的服务条款。

### English

SiteAgent helps you ask site-specific AI agents about the current page. It checks the current URL against your rules on this device. It can read selected text and configured page fields. Check the destination, quote and fields in the side panel before sending.

When you send, the chosen service receives the question, quote, configured fields and instructions, and relevant recent messages or conversation identifiers. Connect a local service, your own API or an optional free model. Presets use SiliconFlow in mainland China or a named provider through OpenRouter in other supported regions. You need your own eligible account, API key and consent. Identity verification may be required. Prices, capacity and regional availability can change. Only submit public material to free services.

Personal API keys last for the browser session. Chats are temporary by default. Optional history is encrypted on this device. Anyone using your Chrome profile can view and delete saved chats. Authorize your API key again after a restart. You can separately enable configuration sources and site access for selection shortcuts. Review the privacy policy and the terms of the services you choose before installing.

## Privacy practices

**Single purpose** — Ask the agent selected for the current website about explicitly reviewed page content in a side panel.

| Permission | Justification for reviewers |
| --- | --- |
| `sidePanel` | Show the chat, its destination and pending page context beside the source tab. |
| `activeTab` | Match the tab where the user invokes the extension and read the current selection on demand. |
| `contextMenus` | Let the user ask about a selection or pick an element to configure a rule. |
| `scripting` | Read allowed fields and inject the packaged selection button on approved sites. |
| `storage` | Keep settings, session credentials, pending conversations and optional encrypted local chat history. |
| `alarms` | Refresh user-enabled configuration sources on a schedule. |
| Optional `https://*/*` and `http://*/*` | Users choose websites for the selection button and their own API and configuration hosts. Requests for grants name individual origins. Remote API and configuration endpoints require HTTPS. Only localhost and IPv4 loopback endpoints permit HTTP for local integrations. |

**Remote code** — All executable components ship in the extension. Authorized configuration sources return declarative rules checked against a local schema. The extension does not download scripts or execute model output. The model and source APIs are data services. The optional free selection UI is loaded from the package.

**Data usage** — Review website content, web history (current website and path), authentication information (user-provided keys), and personal communications (chat messages and selected messages). Consider user activity for the optional selection and template recorder, and review the actual configured fields and examples for personal identifiers or other sensitive categories. A current tab URL can contain identifiers even without the Chrome history permission. Explain the local-only time zone or locale suggestion separately. Recheck the scope and any exceptions against the current dashboard. Local processing also requires disclosure. Do not claim that no data is handled or shared.

## 复核顺序

1. 在商店详情、开发者后台的隐私保护做法、在线隐私政策和授权弹窗中核对用途、收件方、留存、凭据和撤销方法。更新政策和商店说明后再提交。确认遵守有限使用要求，禁止将浏览活动用于广告、画像、转售或无关训练。勾选同意不能豁免这些约束。
2. 在每个目标地区使用合规测试账号，检查 API 价格、可用性、服务条款、内容留存、人工访问以及训练设置。硅基流动中国站需核对实名认证与当前免费价格。OpenRouter 限定上游，排除数据收集并关闭备用线路，GLM-5.3 另要求零常规留存。不得为避免报错而自动放宽条件。无法满足条件的线路应下线或保持不可用。
3. 核对个人 API 密钥和配置中心凭据仅在 `chrome.storage.session` 保留。本机历史默认关闭。0.8.1 开始，启用后向 `chrome.storage.local` 写入 AES-256-GCM 密文，历史密钥为扩展 IndexedDB 内不可导出的 CryptoKey。验证旧数据升级、浏览器重启、异常中断、缺失密钥、拒绝授权和主动清除。不得声称加密所有数据或无法从同一 Chrome 个人资料查看聊天。核查配置快照、固定参数和导出文件中是否存在敏感信息，核对明文回环 HTTP 是否满足安全传输要求。
4. 从全新个人资料验证不联网的配置预演、取消授权、拒绝主机权限、切换线路清空输入、重新授权、撤销和清理数据。测试站点规则不能指向真实客户数据。为审核提供可复现步骤，不要提交生产密钥或在公开文档中放入测试凭据。
5. 使用公开扩展 ZIP 核对文件、权限和远程配置范围。检查版本号高于商店已有版本，并使用桌面与窄窗口最新截图。只声明本次实际审核过的数据用途。

## 审核者测试步骤

1. 在空白 Chrome 个人资料中进入扩展选项，预览示例规则并查看目标。无须提供个人密钥或连接真实业务系统。
2. 在偏好设置中启用本机历史。使用受控测试站点、无敏感数据的样例和可供审核的测试服务进行两轮问答，检查发送目标和引用。重启 Chrome，搜索记录，按需重新授权并追问，确认仅发送所选会话的上下文。
3. 打开免费线路设置，切换地区，检查隐私协议链接和未勾选时的阻止行为。取消操作后核对未创建授权。最后关闭本机历史并检查会话清除。
4. 如果功能需要登录、地区资格或测试凭据，请在开发者后台的测试说明中提供专用的受限测试方式和可复现地址。提交前核实发布者邮箱、两步验证、单一用途、数据种类、主机权限、政策链接、图标和截图。不要在公开仓库发布密钥。

## Suggested reviewer notes

Start with a clean Chrome profile. Open Options to preview a rule offline and check the destination. No account is needed for this preview. To test messages, connect the designated test agent, use a sample page with non-sensitive text, and inspect the destination and quoted fields in the side panel before sending. Use Preferences → History & privacy to opt in to encrypted local history. Restart the browser, open History, search for the conversation, reauthorize the same API credential if required, and send a follow-up. Turning off history deletes the local archive. To inspect optional providers without sharing data, open Try a free model, change region, review the recipients and cancel without authorizing.

Provide the actual test endpoint and any restricted test credentials separately in the developer dashboard. Do not include them in public listing text.

## 官方政策

- [开发者协议](https://developer.chrome.com/docs/webstore/program-policies/terms) 和 [开发者计划政策](https://developer.chrome.com/docs/webstore/program-policies/policies) 约束第三方条款、用户信息、授权和商店描述。
- [有限使用](https://developer.chrome.com/docs/webstore/program-policies/limited-use) 与 [显著披露要求](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) 适用于第三方传输以及站点和网页内容。
- [隐私与安全处理 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) 和 [开发者后台填写指南](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) 提供数据披露与安全处理的具体说明。
- [权限最小化](https://developer.chrome.com/docs/webstore/program-policies/permissions) 和 [Manifest V3 要求](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements) 约束主机范围和远程配置能力。
