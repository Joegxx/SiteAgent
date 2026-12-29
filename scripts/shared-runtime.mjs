// Both browser distributions package the same files byte for byte.
// Entry points and schema validation are supplied by each distribution.
export const adapterVersion = 6
export const sharedRuntime = Object.freeze([
  'bridge.svg',
  'bridge-16.png',
  'bridge-32.png',
  'bridge-48.png',
  'bridge-128.png',
  'float.js',
  'panel.html',
  'history.html',
  'history.css',
  'options.html',
  'options.css',
  'panel.css',
  'theme.css',
  'marked-LICENSE.md',
  ...[
    'background',
    'extraction',
    'context-schema',
    'context-engine',
    'standard-context',
    'task-context',
    'quote-preview',
    'selection-context',
    'task-mode',
    'turn-timeout',
    'watch-elements',
    'context-recorder',
    'context-editor',

    'connections',
    'dom',
    'en',
    'common-en',
    'floating',
    'http',
    'protocols',
    'i18n',
    'labels',
    'markdown',
    'marked',
    'page',
    'panel',
    'prefs',
    'routes',
    'threads',
    'history',
    'history-store',
    'history-menu',
    'history-chat',
    'editor',
    'options',
    'registry',
    'registry-ui',
    'sync',
    'catalog',
    'templates',
    'standard-agent-schema',
    'standard-platform',
    'sources',
  ].map((name) => name + '.mjs'),
])

// Check both bundles before writing them, including tests and documentation.
// Never include a matched value in an error.
const credential =
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\bBearer\s+[\w.-]{24,}|\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w.-]{20,}|\beyJ[\w-]{10,}\.[\w-]{8,}\.[\w-]{8,}|\b(?:api[_-]?key|app[_-]?key|access(?:[_-]?token)?|refresh(?:[_-]?token)?|client[_-]?secret|password|token)['"]?\s*[:=]\s*['"][a-z\d_.-]{24,}['"]/i
export function checkPackageFile(file, bytes) {
  if (!/\.(png|gif)$/.test(file) && credential.test(bytes.toString('utf8')))
    throw Error('Possible credential in ' + file)
}
