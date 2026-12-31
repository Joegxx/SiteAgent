# SiteAgent

**English** · [简体中文](README.zh-CN.md) · [Privacy policy](https://joegxx.github.io/SiteAgent/privacy.html)

SiteAgent is a Chrome extension that connects a website to the AI agents you choose. Select text, open the side panel, and ask a question with the right page fields attached. Define a different **first-turn prompt** for each site. Check the resolved values before sending.

**Local agents and multiple remote configuration centers work together.** Start in extension options with no server. Add a SiteAgent center, a static JSON file, Nacos, Apollo or Consul KV when you want to share a configuration. Each center distributes only its own configuration. The extension talks directly to the selected agent.

![A merged catalog with local and remote source labels](docs/agents.png)

![Choose a site template, map page fields and preview a first-turn prompt](docs/demo.gif)

## 0.8.1 · Encrypted local history

If history is enabled, the upgrade encrypts the entire archive on this device with AES-256-GCM. Chrome stores a separate non-extractable key in the extension's IndexedDB for this profile. Update the same extension in the same profile, preserving its ID. For unpacked builds, replace the files in the original folder and reload. Avoid uninstalling or opening the archive with an older version.

Migration checks that the encrypted snapshot can be read before replacing legacy data. A failed migration may leave the original in plain text. If history is unavailable, check free storage and restart Chrome before clearing anything. Resetting history deletes saved chats. Losing the key can make them unrecoverable. Settings, configuration snapshots and exported files are outside this encryption.

## 0.8.0 · Local chat history and conditional URL fields

**Find a previous conversation** in **Preferences → History & privacy → Keep chat history in this browser**. Once enabled, the side panel’s History menu opens a searchable archive across tabs and restarts. Search by question, answer, session ID or a saved field, and filter by agent. Opening a transcript makes no agent request. A follow-up uses the original fields after checking the rule, destination and authorization. Reauthorize protected endpoints with the same key after a restart. If the rule, destination or key no longer matches, the transcript stays read-only.

**Chats are temporary by default.** Enabling history clears temporary chats and saves only new ones. Disabling it deletes local history. Both actions ask for confirmation. Messages, quotes, opening prompts, approved fields, the matched site and path, conversation identifiers and timestamps may be visible to anyone using this Chrome profile. Leave history off on a shared profile.

**Use a URL field when an element is missing.** Under **Extraction and change tracking**, enable **Use a URL parameter only when the element is absent**. For example, use a required numeric `#case-id` field to group chats. Enter `recordId`, `type` and `record` in the three alternate lookup fields. Approve exact HTTPS paths and every recipient. Choose **Page fields only** if no other selection fields are needed. Clear the simulated element in Preview and try `https://docs.example.com/cases?type=record&recordId=0042` to get `0042`. A visible match takes priority. Hidden, duplicate, unreadable or malformed nodes and ambiguous query values cannot trigger an alternate lookup.

## 0.6.0 · Live page fields and long replies

- Add multiple prefixes in one rule. Deny rules win, then the longest matching path segment for a given host. Set a required session key to keep the same record across paths, or enable separate chats by matched prefix.
- In an element mapping, expand **Extraction and change tracking**. Capture group 1 in `^Case #([0-9]+)$` reads `00427` from `Case #00427`. Patterns use literals, character classes, single-character repetition and up to eight non-nested groups. Matching is greedy and does not backtrack. Watch a field on a granted HTTPS site to follow record changes while the panel is open. Changes never send questions.
- Preview up to 160 nearby characters on each side of a quote. Including the excerpt is optional for each send. Review it even when sensitive fields are filtered.
- Include task instructions every turn or on the first turn and input changes. Dify and A2A default to the latter when a remote conversation ID is available. Keep every turn for local history replay. A request times out after six minutes without reply text. Partial replies remain visible and questions are never automatically retried.
- Upgrade the extension and self-hosted center before publishing new fields. Older clients reject unknown fields and keep their last valid configuration.

## 0.7.0 · Structured selections

In a rule for an exact HTTPS host, open **Selection context and recipients**. Pick a preset for JSON, key-value pairs, a table, a paragraph, a record number or an active menu. Adjust selectors, output names and formats in the JSON. For a table, set `column` to the exact visible header. For a menu, set `mapping` to a map from labels to codes. No scripts are accepted. Review each destination, optional outputs and path scope, then confirm and save. A single-site export carries the template without destination bindings. Review and bind again on import.

Use the context menu to record a structure. Choose a region, then open the result in the local rule editor or copy its JSON into a self-hosted center. Recorded rules start disabled. Set the path and enable the rule after review. The template for record numbers reads one visible numeric heading from the same record. Only plain quotes and this restricted template can use the floating button in eligible same-origin HTTPS frames. The child page's own restrictions win.

Use a test URL and the sample in Options. Select either `0042` in the JSON sample, then preview the actual input. In a site prompt, use `{{selection_context.path}}` or a mapped variable such as `{{record_id}}`. A missing required output blocks a quoted turn. A changed record or selection must be selected again. Review the visible context before sending. Only the nearby excerpt requires an extra checkbox per turn.


## Try it in Chrome

1. Open `chrome://extensions` in Chrome 116 or newer. Enable Developer mode, choose **Load unpacked** and select the [extension](extension/) directory or the extracted extension ZIP containing `manifest.json`. No build is required. If you have no local model, you can [add a free model](#add-a-free-model).
2. Right-click the SiteAgent icon, open **Options → Agents** and edit the sample assistant. Enter a protocol, full request URL, model if applicable, and authentication method. The example uses `http://127.0.0.1:11434/v1/chat/completions` with `qwen3:8b`. Provide a compatible service or replace the example.
3. **Save** updates the draft. **Save locally** applies it. Under **Connections**, verify the endpoint and supply your personal key if required. Enter the token alone for Bearer authentication.
4. On a regular web page, select text and choose **Ask SiteAgent** from the context menu, or click the toolbar icon. Check the quote, fields and prompt, then send. Use **+** to start over.
5. Under **Preferences**, grant individual sites access to show the selection button. Site rules can disable this button or block all agents. The default wildcard rule permits manual requests on regular web pages. Narrow it to suit your needs.

The extension and configuration center support English and Simplified Chinese. Each defaults to the browser language and stores its own choice. Save drafts before switching. The configuration center may ask you to sign in again. Saved agent names, prompts, rules and answers are preserved in their original language.

![Local options and rule preview](docs/local.png)

### Add a free model

1. Open **Try a free model** in the first-run panel or in **Options**. Confirm the suggested region or change it. This suggestion uses your browser’s time zone or locale on the device. There is no IP lookup.
2. Select a model and local site rule. Wildcards may cover many sites. Only enabled rules with an existing agent and no page parameters, structured selections or opening prompts are offered. Your current default stays in place.
3. Check the recipients, privacy policies, service terms, price and eligibility for your region and use. Supply your own key, consent to the described transfer and choose **Add and authorize**. Setup sends no test prompt. Changing regions or models clears the pending key and consent. Renew or remove the session grant under **Connections**.
4. Return to a matching site, open the panel and choose the new agent. Review the recipient and quote before sending. You can add other routes from a free agent's welcome view. Grants and chats stay separate. Failure never triggers a retry in another region or on a paid model.

| Region | Model and provider | Pricing and privacy |
| --- | --- | --- |
| Mainland China | SiliconFlow China · `THUDM/GLM-Z1-9B-0414` | [API key](https://cloud.siliconflow.cn/account/ak) · [Identity verification and limits](https://docs.siliconflow.cn/docs/userguide/faqs/rate-limit-and-upgradation) · [Pricing](https://www.siliconflow.cn/pricing) · [Privacy](https://docs.siliconflow.cn/docs/legals/privacy-policy) · [Terms](https://docs.siliconflow.cn/docs/legals/terms-of-service) |
| Other supported regions | OpenRouter · [GLM-5.3 / Decart](https://openrouter.ai/provider/decart), [INTELLECT-4 / Prime Intellect](https://openrouter.ai/provider/primeintellect), [Flint 1.1 / Recursive](https://openrouter.ai/provider/recursive) | [API key](https://openrouter.ai/settings/keys) · [Free routes](https://openrouter.ai/docs/guides/routing/model-variants/free) · [Privacy](https://openrouter.ai/privacy) · [Terms](https://openrouter.ai/terms) |

The services process questions, quotes, recent turns and applicable prompts and fields. Send only material you can share publicly. Never send customer data, private messages, internal pages, secrets or private code. SiliconFlow logs usage metadata. Leave enhanced diagnostics off. Check current pricing before enabling the service as SiteAgent cannot enforce a price ceiling there. OpenRouter presets pin the `:free` model and provider, disable fallbacks, cap input, output and request prices at zero, and deny provider data collection. GLM-5.3 also requires zero routine retention. Requests can fail when no route qualifies. Keep content logging and paid extras off. Abuse checks and legal exceptions can still apply. [Routing policies](https://openrouter.ai/docs/guides/routing/provider-selection) · [Retention](https://openrouter.ai/docs/guides/features/zdr)

SiteAgent provides no model weights, shared keys or credits. The shortcut is for eligible adults aged 18+. Model licenses and hosted service terms apply separately. Commercial use, availability and free capacity depend on current terms. Check the recipient, grant and pricing again if you edit the model ID or endpoint. [Privacy details](docs/privacy.html) · [Store submission checklist](docs/chrome-web-store.md)

## Walkthrough with no model account

Choose **Templates → Support case** and save the example as a draft. Click the new rule name. In **Rule preview**, enter `https://support.example.com/cases?caseId=00427`, type `Awaiting review` into the mock element field and choose **Preview request**. Then enable **Simulate a follow-up** and compare the two requests. The preview uses fictional data and makes no agent request.

| Source | Source value | Agent field | Example |
| --- | --- | --- | --- |
| URL query | `caseId` | `case_id` | `00427` with leading zeros |
| Page element | `#case-status` | `status` | Awaiting review |
| Constant | `support` | `team` | Plain text shared with the agent |
| Selected text | Empty | `excerpt` | An optional mapping of this turn's explicit quote |

### Pick a page element

Replace the sample hostname and path with a site you can use. URL queries and DOM fields require an exact HTTPS hostname. An optional query condition is checked before reading fields. The condition is omitted from the request.

- **Extension options** — Open the matching page in another tab in the same window. In the rule editor choose **Page element → Pick on page**. Grant access. On the most recently visited matching tab, hover over visible text and click it to return the selector, or press Esc to cancel.
- **Center editor** — On the target page, use the extension's **Pick and copy an element selector** context menu. Click the element and paste the selector into **Source value** in the configuration center. If clipboard access fails, copy it manually. The center requires no access to the target website.

Use a stable ID, class, tag, `data-testid`, `data-test`, `data-qa`, child or descendant path, or `:nth-of-type(n)`. Only visible text in the top document is supported. Frames, shadow trees, form controls, hidden and editable elements are excluded. The picker returns a selector only. Review it after site changes.

Rules allow up to 12 fields. Choose digits, identifier, short text, or body text up to 2,000 characters for DOM and selection fields. Missing required values, duplicate matches and invalid formats prevent sending. A required selection must be quoted again each turn. SiteAgent rechecks page values before sending and stops if the page changed.

### Write a first-turn prompt

Insert an **agent field name** from the chips below the prompt editor. For example, the support case rule could use this prompt.

```text
Case {{case_id}} has status {{status}}.
List what the {{team}} team should verify and recommend next steps.
Use the excerpt {{selection}} and prioritize the question {{question}}.
```

- Prompts accept up to 2,000 characters. Field names are case sensitive. The built-ins `{{selection}}` and `{{question}}` refer to the current quote and typed question. Missing optional values become `null`. Values are inserted once as JSON strings. Invalid placeholders and unknown fields prevent saving.
- The resolved prompt is part of the first user message. It is independent of the agent task and the display-only welcome message. Opening a page or panel makes no automatic agent request. You can add a question or send the prompt on its own.
- After a successful response, follow-ups keep the mapped fields without appending the prompt again. Retry a failed turn, or choose **+** to start again. In single-turn mode every request is a new chat.
- By default the tab, source, rule, page path, URL and DOM fields, agent and connection help identify the conversation. Use required URL or DOM fields as session keys to group related views. For example, using only `case_id` keeps a conversation through status or path changes for that case. Changing a quote does not create a chat.

Templates include support cases, log analysis, documentation and translation. Duplicate an existing rule or export and import a single site template. A site template retains the host, selectors, constants and prompt. It omits agent IDs, credentials and connections. Review it before sharing and pick the destination agent after importing. Full configuration imports replace the draft.

## Connect configuration centers

Open **Connections → Add center**. Set a name, weight, protocol and address. Check the resolved request URL, add authentication and optional headers, then choose **Connect and sync**. Add up to 32 centers. Separate entries can read different keys from the same service. Verify and authorize each remote agent under **Agent access**, including endpoints that require no key.

![Configuration centers with individual weights, versions and sync status](docs/sources.png)

### Third-party configuration centers

Publish the [example catalog](docs/catalog.example.json) or an **entire local export** as one JSON value. Keep `schema: 1` and an integer `revision`. Try `https://docs.example.com/?doc=042` in the rule preview to check `doc_id` and the first-turn prompt. Replace the example endpoint and model before making a real request. SiteAgent only reads from these services.

| Service | Location | Read behavior and authentication |
| --- | --- | --- |
| [Nacos 3.x](https://nacos.io/docs/latest/manual/user/open-api/) / [2.x and v1 API](https://nacos.io/docs/v2.5/manual/user/open-api/) | Service root or a URL ending in `/nacos`. Select the API version. Defaults to Data ID `siteagent.json` and Group `DEFAULT_GROUP` with optional Namespace ID | Reads `data.content` in v3, `data` in v2, or the raw document in v1. Supports the `accessToken` header. Legacy deployments requiring tokens in query strings need a gateway that accepts headers |
| [Apollo Config Service](https://github.com/apolloconfig/apollo/wiki/%E5%85%B6%E5%AE%83%E8%AF%AD%E8%A8%80%E5%AE%A2%E6%88%B7%E7%AB%AF%E6%8E%A5%E5%85%A5%E6%8C%87%E5%8D%97) | Config Service URL, App ID, cluster, namespace and property. Defaults to `siteagent/default/application` and key `siteagent` | Reads the named property from `configurations`. With the default key, a `.json` namespace can also use `content`. Enter the AccessKey secret for signed requests |
| [Consul KV](https://developer.hashicorp.com/consul/api-docs/kv) | Service root, key and optional datacenter. The default key is `siteagent/config` | Reads the raw value via `GET /v1/kv/{key}?raw`. Supports `X-Consul-Token` |

**Built-in HTTP support** uses the `SiteAgent / HTTP JSON` entry. Supply a server root for SiteAgent to append `/api/config`, or choose `HTTP JSON · URL` and supply the full document URL.

**Authentication** can be anonymous, Bearer, Basic (`user:password`) or service-specific. Add up to 12 custom headers, such as `X-API-Key` or `X-Tenant-ID`. Select no built-in authentication to set `Authorization` yourself. Duplicate and restricted headers such as Cookie and Host are rejected. Requests omit browser cookies and reject redirects. Use HTTPS or loopback HTTP. Keep credentials, query strings and fragments out of URLs. Reader credentials and headers stay in session storage, separate from agent calls and exports. Choose **Reauthenticate** after a browser restart or extension reload and re-enter all credentials and headers.

### Merging and updates

- **Agent ID** determines identity. Each source has a weight from 0 to 999, initially 100. Higher weights win. Ties favor local, then earlier centers. Agents with the same display name and different IDs coexist. Two copies of the example `assistant` will produce one entry. Edit the ID to keep both. Rules in the same document update with it.
- The catalog, side panel and access list show the source. Remote entries are read-only. **Edit local only** reveals overridden entries without changing runtime behavior. Save, import and export affect the local document. Retention uses the lowest limit for each setting across active sources.
- A block from any active source wins. A specific website match excludes generic `*` fallback rules. The extension selects the best matching rule per source and combines its eligible agents. Each rule supplies fields and prompts only to winning agents from its own source. Switching agents re-evaluates that source’s fields. A rule that loses all its agents to deduplication cannot become a global block.
- Sync one center or all centers manually, or wait for the hourly check. Increase each document’s `revision` on every update. Network and authentication failures, invalid catalogs, downgrades and conflicting revisions preserve the last good snapshot for that source. Disable a center to exclude it from merging and polling. Removing it clears its snapshot and authorizations. Add a new entry to change the destination.
- Upgrading from 0.2 preserves the local document and previous subscription. A former Local profile leaves the earlier center disabled. A former Server profile enables it at the same weight as local. Set its weight to 110 to override a local example with the same ID.

## Self-host the configuration center

From the source directory, use Node.js 22.9 or later. The server uses built-in modules.

```sh
npm run setup:server
npm start
```

Setup creates a private `.env` with independent random tokens and leaves existing files untouched. You can also supply environment variables and run `node server/index.mjs` directly.

1. Sign in to the [local center](http://127.0.0.1:8787/) with `SITEAGENT_ADMIN_TOKEN`. Edit agents, rules, prompts and retention, or import a local export. Choose **Review and publish → Publish**.
2. Give authorized subscribers the center URL and `SITEAGENT_READ_TOKEN`. Keep the admin token private.
3. Choose **Connections → Add center**, keep the default SiteAgent endpoint and enter the root URL. Select **Bearer Token**, enter only the read token and click **Connect and sync**. For a public configuration, leave authentication off.

![Self-hosted center](docs/server.png)

| Variable | Purpose |
| --- | --- |
| `SITEAGENT_ADMIN_TOKEN` | Admin access, at least 24 printable ASCII characters without spaces |
| `SITEAGENT_READ_TOKEN` | Separate read token, same minimum, required by default |
| `SITEAGENT_PUBLIC_READ` | Set to `1` only for a configuration intended for anonymous reads |
| `SITEAGENT_DATA` | Directory for the current `config.json`, defaults to `./data` |
| `SITEAGENT_LANGUAGE` | Initial sample data and CLI messages, `en` or `zh-CN`, defaults to system locale |
| `HOST`, `PORT` | Defaults to `127.0.0.1` and `8787` |

Earlier `AGENT_BRIDGE_*` tokens and data directory settings remain supported. Upgrade the center and extension before publishing new fields. Older clients reject unrecognized configuration fields.

For a team deployment, use an HTTPS reverse proxy that preserves `Authorization` and `If-Match`. Use a URL reachable from the users' machines. Keep the source directory, data and `.env` private. Run one process per data directory. Back up the current snapshot. To restore a backup, import and publish it as a new revision.

| Request | Behavior |
| --- | --- |
| `GET /api/config` | Read token unless public access is enabled |
| `GET /api/admin` | Current configuration with admin authentication |
| `PUT /api/config` | Admin submits a full snapshot. For revision 3, send `If-Match: "3"` and set `revision` to 4 |

Snapshots are limited to 180,000 bytes, 50 agents and 200 rules. Publication replaces the current snapshot atomically. Stale edits receive HTTP 409. Export your draft before reloading.

## Agent protocols

Enter the full URL. Use HTTPS except for HTTP on localhost or 127.0.0.1. Omit credentials, query strings and fragments. Supported authentication is none, Bearer or `x-api-key`.

| Adapter | Example path | Coverage |
| --- | --- | --- |
| OpenAI Chat Completions | `/v1/chat/completions` | Messages, JSON and SSE, including compatible gateways |
| OpenAI Responses | `/v1/responses` | Text input and output, JSON or SSE, local history and `store: false` |
| Anthropic Messages | `/v1/messages` | Text blocks, JSON or SSE |
| A2A 1.0 and 0.3 | `/a2a` | JSON-RPC messages, task polling, text artifacts, context and cancellation requests |
| AG-UI | `/agent` | HTTP POST, SSE, text events, thread and run IDs. No client tools |
| Dify Chat and Agent | `/v1/chat-messages` | Blocking or streaming chat, streaming agents, conversation IDs. Mapped fields go into the prompt, custom inputs stay empty |
| HTTP text stream | `/chat` | POST `{"input":"…"}` with a `text/plain` response |

Adapters handle text conversations. SiteAgent does not execute tools, approve actions, upload files or follow endpoint changes from agent cards. Stop ends local reception. A2A also requests cancellation when a task ID is available. Remote tasks may keep running.

## Data handling

Block rules take precedence. Other matches use domain specificity, host length, path length, priority and list order. `*.example.com` covers subdomains only. `/doc` does not match `/document`.

Requests contain the task, question, optional quote, mapped fields and applicable first-turn prompt. Multi-turn adapters may carry a conversation ID or replay up to six complete turns within roughly 10,000 characters. Basic masking cannot catch all sensitive information. Review the fields and quotes before sending. Do not put secrets in prompts, selectors or constants.

Settings, configurations and opt-in chat history use `chrome.storage.local`. Agent keys, read tokens and temporary chats use `chrome.storage.session`. Reauthorize after restarting the browser or reloading the extension. Keys are bound to the source, agent, protocol, URL, model and authentication type. Use short-lived personal tokens for direct connections. Keep shared service keys on a controlled backend.

Default retention is 10 chats, 20 turns per chat and 1,024 KB total. Users can lower the limits. Clearing local chats does not delete remote records.

## Development

```sh
npm test
npm ci
npx playwright install chromium
npm run test:browser
npm run package
```

Unit and HTTP tests require no model account. Browser tests use an isolated Chromium profile, a test copy with two fixture hosts granted, a SiteAgent center, local HTTP fixtures for Nacos, Apollo and Consul, and a mock model. They exercise real selection, native side panel, field picking, templates, both languages, prompts, stale values, authorization and sync.

Packaging needs the system `zip` and `unzip` commands. [The package script](scripts/package.mjs) includes only allowlisted files and produces separate extension and source ZIPs under `dist/`. The extension and center share [the editor](extension/editor.mjs), [field validation and prompt rendering](extension/routes.mjs), and [page tools](extension/dom.mjs). The extension separates [configuration protocols](extension/registry.mjs), [source management and sync](extension/sync.mjs) and [agent protocols](extension/protocols.mjs).

### Shared extension runtime

`scripts/shared-runtime.mjs` lists the files that implement the options editor, registry management, side panel, site routing, prompt rendering, conversation storage, HTTP streams and protocol clients. This repository builds a complete extension on its own. The default `extension/platform.mjs` exports `standard-platform.mjs`, which connects local and remote configuration sources to the runtime. Target validation lives in `extension/agent-schema.mjs`.

A downstream distribution can package the same files with its own static entry points, settings and manifest. Keep those files in the downstream project. A downloaded catalog cannot load adapter code or select a different distribution. Update the adapter version when changing this interface incompatibly.

## License

SiteAgent is distributed under [Apache License 2.0](LICENSE). Both packages include the license and [NOTICE](NOTICE). Marked 17.0.5 retains its [MIT license and third-party notices](extension/marked-LICENSE.md).
