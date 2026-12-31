import { sharedRuntime, checkPackageFile } from './shared-runtime.mjs'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const root = fileURLToPath(new URL('../', import.meta.url))
const extension = join(root, 'extension')
const { version } = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid version')

// Keep the release allowlist explicit. Never archive a working directory recursively.
const notices = ['LICENSE', 'NOTICE']
const runtime = [
  ...sharedRuntime,
  'manifest.json',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json',
  'starter.css',
  ...['agent-schema', 'endpoints', 'platform', 'starter', 'free-models', 'vault'].map((name) => name + '.mjs'),
]
const source = [
  'README.md',
  'README.zh-CN.md',
  'docs/.nojekyll',
  'docs/index.html',
  'docs/privacy.html',
  'docs/chrome-web-store.md',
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
  'tests/history-browser.cjs',
  'tests/history.test.mjs',
  'tests/config.test.mjs',
  'tests/features.test.mjs',
  'tests/protocols.test.mjs',
  'tests/registry.test.mjs',
  'tests/server.test.mjs',
  'tests/site.test.mjs',
  'tests/starter.test.mjs',
  'tests/sync.test.mjs',
  'tests/threads.test.mjs',
  ...runtime.map((name) => 'extension/' + name),
]
for (const file of [...notices, ...source]) {
  const path = join(root, file)
  if (!(await lstat(path)).isFile()) throw Error('Unexpected file ' + file)
  checkPackageFile(file, await readFile(path))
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
