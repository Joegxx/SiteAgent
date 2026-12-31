// Only the service worker creates keys and commits snapshots. No raw key or
// plaintext copy is put in chrome.storage, including during a legacy upgrade.
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const additionalData = encoder.encode('SiteAgent:history:v1')
const keyName = 'archive'

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('siteagent-history', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('keys')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function storedKey(candidate) {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', candidate ? 'readwrite' : 'readonly')
      const store = tx.objectStore('keys')
      const read = store.get(keyName)
      read.onsuccess = () => {
        if (!read.result && candidate) store.add(candidate, keyName)
      }
      tx.oncomplete = () => resolve(read.result || candidate)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

async function keyFor(create) {
  const existing = await storedKey()
  if (existing) return existing
  if (!create) throw Error('History key unavailable')
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  await storedKey(key)
  // Check that IndexedDB can actually restore this key before a migration.
  const restored = await storedKey()
  if (!restored) throw Error('History key unavailable')
  return restored
}

// Chrome 116 predates the typed array base64 APIs.
function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}
function bytes(text) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text)
  const binary = atob(text)
  const result = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i)
  return result
}

function rows(value) {
  if (!Array.isArray(value) || value.some((row) => !Array.isArray(row?.dialog?.turns)))
    throw Error('Unsupported history format')
  return value
}

async function encrypt(threads, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = encoder.encode(JSON.stringify(rows(threads)))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, data)
  return { version: 1, iv: base64(iv), data: base64(new Uint8Array(cipher)) }
}

export const historyStorage = {
  keyFor,
  async decode(value) {
    if (value === undefined) return []
    if (Array.isArray(value) && !value.length) return []
    if (value?.version !== 1 || typeof value.iv !== 'string' || typeof value.data !== 'string')
      throw Error('Unsupported history format')
    const iv = bytes(value.iv)
    if (iv.length !== 12) throw Error('Invalid history record')
    const data = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      await this.keyFor(false),
      bytes(value.data),
    )
    return rows(JSON.parse(decoder.decode(data)))
  },
  async get(keys, migrate = false) {
    const state = await chrome.storage.local.get(keys)
    const raw = state.threads
    if (raw === undefined) return state
    try {
      // Only the serialized writer may open a legacy array. This also prevents
      // a newer UI from mistaking a stale plaintext worker for a safe upgrade.
      const legacy = migrate && Array.isArray(raw) && raw.length
      const threads = legacy ? rows(raw) : await this.decode(raw)
      if (legacy) {
        const sealed = await encrypt(threads, await this.keyFor(true))
        if (JSON.stringify(await this.decode(sealed)) !== JSON.stringify(threads))
          throw Error('History verification failed')
        // Replace only this key, once. Failed or interrupted writes are retryable.
        await chrome.storage.local.set({ threads: sealed })
      }
      return { ...state, threads }
    } catch {
      // A locked archive is never treated as an empty one by the writer.
      return { ...state, threads: [], historyLocked: true }
    }
  },
  async set({ threads, ...other }) {
    const sealed = rows(threads).length ? await encrypt(threads, await this.keyFor(true)) : []
    await chrome.storage.local.set({ ...other, threads: sealed })
  },
}
