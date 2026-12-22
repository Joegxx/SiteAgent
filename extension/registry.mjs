import { tr } from './i18n.mjs'
import { checkCatalog, maxBytes } from './catalog.mjs'
import { endpoint, validToken } from './connections.mjs'
import { hasSecret } from './routes.mjs'
import { chunks, isolated } from './http.mjs'

// The options page and worker use the same descriptors. Only these non-secret
// location fields are persisted. Adapters cannot be supplied by a remote catalog.
export const registries = {
  siteagent: {
    name: 'SiteAgent / HTTP JSON',
    fields: [['format', 'HTTP', 'server', { server: 'SiteAgent · /api/config', json: 'HTTP JSON · URL' }]],
  },
  nacos: {
    name: 'Nacos',
    auth: 'nacos',
    fields: [
      ['version', 'API', '3', { 3: 'v3 · Nacos 3.x', 2: 'v2 · Nacos 2.x', 1: 'v1 · Legacy' }],
      ['dataId', 'Data ID', 'siteagent.json'],
      ['group', 'Group', 'DEFAULT_GROUP'],
      ['namespace', 'Namespace ID', ''],
    ],
  },
  apollo: {
    name: 'Apollo Config Service',
    auth: 'apollo',
    fields: [
      ['app', 'App ID', 'siteagent'],
      ['cluster', 'Cluster', 'default'],
      ['namespace', 'Namespace', 'application'],
      ['property', 'Property key', 'siteagent'],
    ],
  },
  consul: {
    name: 'Consul KV',
    auth: 'consul',
    fields: [
      ['key', 'Key', 'siteagent/config'],
      ['dc', 'Datacenter', ''],
    ],
  },
}
export const authNames = {
  bearer: 'Bearer Token',
  basic: 'Basic · user:password',
  nacos: 'Nacos · accessToken',
  consul: 'Consul · X-Consul-Token',
  apollo: 'Apollo · AccessKey secret',
}
export function isDirect(input) {
  return input.kind === 'siteagent' && input.params?.format === 'json'
}
export const defaultWeight = 100
export function checkWeight(value) {
  if (!Number.isInteger(value) || value < 0 || value > 999) throw Error(tr('权重为 0 到 999 的整数'))
  return value
}
export function centerUrl(raw) {
  return endpoint(raw).replace(/\/+$/, '') + '/'
}
export function normalizeCenter(input) {
  const kind = input.kind ?? 'siteagent'
  if (typeof kind !== 'string' || !Object.hasOwn(registries, kind)) throw Error(tr('未知配置中心协议'))
  const url = isDirect({ kind, params: input.params }) ? endpoint(input.url) : centerUrl(input.url)
  const name = input.name?.trim() || new URL(url).host
  if (
    name.length > 60 ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
    hasSecret(name) ||
    hasSecret(url)
  )
    throw Error(tr('请检查配置中心名称和地址，不要填写凭据'))
  const params = {}
  for (const [key, , fallback, choices] of registries[kind].fields) {
    const v = input.params?.[key] ?? fallback
    if (
      typeof v !== 'string' ||
      v.length > 300 ||
      v !== v.trim() ||
      hasSecret(v) ||
      (choices && !Object.hasOwn(choices, v)) ||
      (fallback && !v) ||
      /[\x00-\x1f\x7f]/.test(v) ||
      v.split('/').some((part) => part === '.' || part === '..') ||
      /[?#\\]/.test(v) ||
      (key === 'key' && kind === 'consul' && v.split('/').some((x) => !x)) ||
      (key === 'app' && kind === 'apollo' && !/^[\w.-]+$/.test(v))
    )
      throw Error(tr('配置定位参数无效') + ' · ' + key)
    params[key] = v
  }
  return { name, kind, url, params, weight: checkWeight(input.weight ?? defaultWeight) }
}

// Each destination is constructed from the user-entered base. A response can
// never select another URL, issue a redirect or introduce request headers.
export function registryRequest(input) {
  const { kind, url, params: p } = normalizeCenter(input)
  const u = new URL(url)

  const path = (...segments) => {
    u.pathname += segments.map((x) => encodeURIComponent(x)).join('/')
  }
  if (kind === 'siteagent' && p.format === 'server') path('api', 'config')
  if (kind === 'nacos') {
    if (!u.pathname.endsWith('/nacos/')) u.pathname += 'nacos/'
    const version = p.version
    u.pathname += version === '3' ? 'v3/client/cs/config' : version === '2' ? 'v2/cs/config' : 'v1/cs/configs'
    u.searchParams.set('dataId', p.dataId)
    u.searchParams.set(version === '3' ? 'groupName' : 'group', p.group)
    if (p.namespace) u.searchParams.set(version === '1' ? 'tenant' : 'namespaceId', p.namespace)
  }
  if (kind === 'apollo') path('configs', p.app, p.cluster, p.namespace)
  if (kind === 'consul') {
    path('v1', 'kv', ...p.key.split('/'))
    if (p.dc) u.searchParams.set('dc', p.dc)
    u.search += (u.search ? '&' : '?') + 'raw'
  }
  return { method: 'GET', url: u.href }
}
export function destination(input) {
  const { url } = registryRequest(input)
  return JSON.stringify([url, input.kind === 'apollo' ? normalizeCenter(input).params.property : ''])
}
function base64(bytes) {
  let binary = ''
  for (const v of bytes) binary += String.fromCharCode(v)
  return btoa(binary)
}
const forbidden =
  /^(?:proxy-|sec-|access-control-|x-http-method|x-method-override|x-forwarded-|(?:accept|accept-charset|accept-encoding|connection|content-length|content-type|cookie2?|date|dnt|expect|forwarded|host|keep-alive|origin|permissions-policy|referer|referrer|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via|constructor|prototype|__proto__)$)/i
export function normalizeAuth(raw = {}, kind) {
  const { type = 'none', secret = '', headers = [] } = raw
  if (
    type !== 'none' &&
    (typeof type !== 'string' ||
      !Object.hasOwn(authNames, type) ||
      (!['basic', 'bearer'].includes(type) && registries[kind].auth !== type))
  )
    throw Error(tr('未知认证方式'))
  if (
    type !== 'none' &&
    (type === 'basic'
      ? typeof secret !== 'string' || secret.length > 4096 || !/^[^:\r\n]+:[^\r\n]+$/.test(secret)
      : !validToken(secret))
  )
    throw Error(tr('请检查配置中心的认证信息'))
  if (!Array.isArray(headers) || headers.length > 12) throw Error(tr('每个中心最多添加 12 个请求头'))
  const reserved = new Set(
    type === 'none'
      ? []
      : type === 'nacos'
        ? ['accesstoken']
        : type === 'consul'
          ? ['x-consul-token']
          : type === 'apollo'
            ? ['timestamp', 'authorization']
            : ['authorization'],
  )
  const clean = headers.map(({ name, value }) => {
    if (
      typeof name !== 'string' ||
      !/^[A-Za-z][\w-]{0,63}$/.test(name) ||
      forbidden.test(name) ||
      reserved.has(name.toLowerCase()) ||
      typeof value !== 'string' ||
      !value.trim() ||
      !/^[\x20-\x7e]{1,4096}$/.test(value)
    )
      throw Error(tr('请求头重复、受限制或包含无效字符'))
    reserved.add(name.toLowerCase())
    return { name, value: value.trim() }
  })
  return { type, secret: type === 'none' ? '' : secret, headers: clean }
}
export async function requestHeaders(center, request, raw) {
  const { type, secret, headers } = normalizeAuth(raw, center.kind)
  const out = { Accept: 'application/json, text/plain' }

  if (type === 'bearer') out.Authorization = 'Bearer ' + secret
  if (type === 'basic') out.Authorization = 'Basic ' + base64(new TextEncoder().encode(secret))
  if (type === 'nacos') out.accessToken = secret
  if (type === 'consul') out['X-Consul-Token'] = secret
  if (type === 'apollo') {
    const encode = new TextEncoder()
    const key = await crypto.subtle.importKey(
      'raw',
      encode.encode(secret),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign'],
    )
    const target = new URL(request.url)
    out.Timestamp = String(Date.now())
    const bytes = await crypto.subtle.sign(
      'HMAC',
      key,
      encode.encode(out.Timestamp + '\n' + target.pathname + target.search),
    )
    out.Authorization = 'Apollo ' + center.params.app + ':' + base64(new Uint8Array(bytes))
  }
  for (const { name, value } of headers) out[name] = value
  return out
}
function parse(text) {
  if (typeof text !== 'string') throw Error(tr('配置中心缺少指定的配置内容'))
  try {
    return JSON.parse(text)
  } catch {
    throw Error(tr('服务返回了无效 JSON'))
  }
}
function extract(center, text) {
  const { kind, params: p } = center
  const result = parse(text)
  let value
  if (kind === 'nacos' && p.version !== '1') {
    if (result?.code !== 0 || result.data?.success === false)
      throw Error(tr('配置中心返回错误，请检查定位参数与权限'))
    value = p.version === '3' ? result.data?.content : result.data
  } else if (kind === 'apollo') {
    const entries = result?.configurations
    value = entries?.[p.property]
    if (value === undefined && p.property === 'siteagent' && p.namespace.endsWith('.json'))
      value = entries?.content
  } else return result
  return value && typeof value === 'object' ? value : parse(value)
}
export async function fetchCatalog(input, auth = {}, transport = fetch) {
  const center = normalizeCenter(input)
  const request = registryRequest(center)
  const headers = await requestHeaders(center, request, auth)
  const res = await transport(request.url, {
    ...isolated,
    method: request.method,
    headers,
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok)
    throw Error(
      [401, 403].includes(res.status)
        ? tr('请检查配置中心的令牌和访问权限')
        : tr('配置中心 HTTP ') + res.status,
    )
  if (
    center.kind === 'siteagent' &&
    !isDirect(center) &&
    !res.headers.get('content-type')?.toLowerCase().includes('json')
  )
    throw Error(tr('请检查接口路径，预期 JSON 响应'))
  const direct =
    center.kind === 'siteagent' ||
    center.kind === 'consul' ||
    (center.kind === 'nacos' && center.params.version === '1')
  let text = ''
  for await (const chunk of chunks(res, direct ? maxBytes : maxBytes * 4)) text += chunk
  return checkCatalog(extract(center, text))
}
