import { sharedRuntime } from './shared-runtime.mjs'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const root = fileURLToPath(new URL('../', import.meta.url))
const extension = join(root, 'extension')
const { version } = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid version')

// Check both bundles before writing them, including tests and documentation.
// Never include a matched value in an error.
const credential =
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\bBearer\s+[\w.-]{24,}|\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w.-]{20,}|\beyJ[\w-]{10,}\.[\w-]{8,}\.[\w-]{8,}|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|token)['"]?\s*[:=]\s*['"][a-z\d_.-]{24,}['"]/i

// Keep the release allowlist explicit. Never archive a working directory recursively.
const notices = ['LICENSE', 'NOTICE']
const runtime = [
  ...sharedRuntime,
  'manifest.json',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json',
  ...['agent-schema', 'endpoints', 'platform'].map((name) => name + '.mjs'),
]
const source = [
  'README.md',
  'README.zh-CN.md',
  'docs/.nojekyll',
  'docs/index.html',
  'docs/privacy.html',
  'docs/demo.gif',
  'docs/catalog.example.json',
  'docs/local.png',
  'docs/server.png',
  'docs/sources.png',
  'docs/agents.png',
  '.gitignore',
  'package.json',
  'package-lock.json',
  'scripts/package.mjs',
  'scripts/shared-runtime.mjs',
  'server/center.mjs',
  'server/index.mjs',
  'server/setup.mjs',
  'tests/browser.cjs',
  'tests/context-browser.cjs',
  'tests/config.test.mjs',
  'tests/features.test.mjs',
  'tests/protocols.test.mjs',
  'tests/registry.test.mjs',
  'tests/server.test.mjs',
  'tests/site.test.mjs',
  'tests/sync.test.mjs',
  'tests/threads.test.mjs',
  ...runtime.map((name) => 'extension/' + name),
]
for (const file of [...notices, ...source]) {
  const path = join(root, file)
  if (!(await lstat(path)).isFile()) throw Error('Unexpected file ' + file)
  if (!/\.(png|gif)$/.test(file) && credential.test(await readFile(path, 'utf8')))
    throw Error('Possible credential in ' + file)
}
await mkdir(join(root, 'dist'), { recursive: true })
async function bundle(name, cwd, files) {
  const zip = join(root, 'dist', 'siteagent-' + name + '-' + version + '.zip')
  const tmp = join(root, 'dist', randomUUID() + '.zip')
  try {
    const names = [...notices, ...files]
    if (new Set(names).size !== names.length) throw Error('Duplicate package file')
    for (const [directory, entries] of [
      [root, notices],
      [cwd, files],
    ]) {
      for (const file of entries)
        if (!(await lstat(join(directory, file))).isFile()) throw Error('Unexpected file ' + file)
      execFileSync('zip', ['-Xq', tmp, ...entries], { cwd: directory })
    }
    const entries = execFileSync('unzip', ['-Z1', tmp], { encoding: 'utf8' }).trim().split('\n')
    if (JSON.stringify(entries.sort()) !== JSON.stringify(names.sort()))
      throw Error('Unexpected package contents')
    execFileSync('unzip', ['-tq', tmp])
    await rename(tmp, zip)
    console.log(zip)
  } finally {
    await rm(tmp, { force: true })
  }
}
await bundle('extension', extension, runtime)
await bundle('source', root, source)
