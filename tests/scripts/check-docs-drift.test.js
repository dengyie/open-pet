const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const { LIVE_DOC_FILES, parseArgs, checkDocsDrift } = require('../../scripts/check-docs-drift')
const repoDocsRoot = path.resolve(__dirname, '../../docs')

const createDocsFixture = (t) => {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-docs-drift-'))
  t.after(() => fs.rmSync(docsRoot, { recursive: true, force: true }))
  for (const relativePath of LIVE_DOC_FILES) {
    fs.mkdirSync(path.dirname(path.join(docsRoot, relativePath)), { recursive: true })
    fs.copyFileSync(path.join(repoDocsRoot, relativePath), path.join(docsRoot, relativePath))
  }
  return docsRoot
}

const read = (docsRoot, relativePath) => fs.readFileSync(path.join(docsRoot, relativePath), 'utf8')
const write = (docsRoot, relativePath, content) => fs.writeFileSync(path.join(docsRoot, relativePath), content, 'utf8')

test('parseArgs accepts docs root and JSON output options', () => {
  const parsed = parseArgs(['--docs-root', '/tmp/openpet-docs', '--json'])
  assert.equal(parsed.docsRoot, path.resolve('/tmp/openpet-docs'))
  assert.equal(parsed.json, true)
  assert.throws(() => parseArgs(['--docs-root']), /requires a value/i)
})

test('checkDocsDrift passes for the current authority set', (t) => {
  const result = checkDocsDrift({ docsRoot: repoDocsRoot })
  t.diagnostic(JSON.stringify(result.checks.filter((check) => !check.ok)))
  assert.equal(result.ok, true)
  assert.equal(result.errors.length, 0)
  assert.equal(result.checks.every((check) => check.ok), true)
})

test('checkDocsDrift reports a missing required authority', (t) => {
  const docsRoot = createDocsFixture(t)
  fs.rmSync(path.join(docsRoot, 'HANDOFF.md'))

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, ['Missing live doc: HANDOFF.md'])
})

test('checkDocsDrift reports malformed project context as structured output', (t) => {
  const docsRoot = createDocsFixture(t)
  write(docsRoot, 'project-context.json', '{ invalid json')

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.ok, false)
  assert.equal(result.checks.length, 0)
  assert.match(result.errors.join('\n'), /Invalid live doc JSON: project-context\.json/i)
})

test('checkDocsDrift detects architecture paths that no longer exist', (t) => {
  const docsRoot = createDocsFixture(t)
  const context = JSON.parse(read(docsRoot, 'project-context.json'))
  context.architecture.controlCenter = 'apps/control-center-retired/'
  write(docsRoot, 'project-context.json', JSON.stringify(context, null, 2))

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.ok, false)
  assert.ok(result.checks.find((check) => check.id === 'source-architecture-paths').ok === false)
})

test('checkDocsDrift enforces the current resident Backend deployment boundary', (t) => {
  const docsRoot = createDocsFixture(t)
  const deploymentPath = path.join(docsRoot, 'deployment/openpet-mesh-backend.md')
  write(docsRoot, 'deployment/openpet-mesh-backend.md', read(docsRoot, 'deployment/openpet-mesh-backend.md')
    .replace('The recorded `ready/resident` host health, HTTPS response, and SQLite check establish host-side readiness only; they do not prove that the Desktop Shell can attach a session.', 'The host is ready.'))

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.checks.find((check) => check.id === 'remote-backend-deployment-boundary').ok, false)
  assert.ok(fs.existsSync(deploymentPath))
})

test('checkDocsDrift rejects the retired Control Center source location', (t) => {
  const docsRoot = createDocsFixture(t)
  const architecturePath = path.join(docsRoot, 'jishuwendang.md')
  write(docsRoot, 'jishuwendang.md', read(docsRoot, 'jishuwendang.md').replace('apps/control-center/', 'src/control-center/'))

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.ok, false)
  assert.equal(result.checks.find((check) => check.id === 'current-paths-and-ownership').ok, false)
  assert.ok(fs.existsSync(architecturePath))
})

test('checkDocsDrift enforces a sole active queue and explicit ownership boundaries', (t) => {
  const docsRoot = createDocsFixture(t)
  write(docsRoot, 'README.md', read(docsRoot, 'README.md').replace('The only active work queue', 'A current status page'))
  write(docsRoot, 'jishuwendang.md', read(docsRoot, 'jishuwendang.md').replace('PetService` is the single source of truth', 'PetService` currently stores'))

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.checks.find((check) => check.id === 'single-active-queue').ok, false)
  assert.equal(result.checks.find((check) => check.id === 'security-and-state-boundaries').ok, false)
})

test('checkDocsDrift compares API route rows against machine-readable context', (t) => {
  const docsRoot = createDocsFixture(t)
  const context = JSON.parse(read(docsRoot, 'project-context.json'))
  context.apiSnapshot.registeredRestRoutes += 1
  write(docsRoot, 'project-context.json', JSON.stringify(context, null, 2))

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.checks.find((check) => check.id === 'api-ledger-snapshot').ok, false)
})

test('checkDocsDrift checks local links from fixture docs against the project tree', (t) => {
  const docsRoot = createDocsFixture(t)
  write(docsRoot, 'HANDOFF.md', `${read(docsRoot, 'HANDOFF.md')}\n[missing](./never-created.md)\n`)

  const result = checkDocsDrift({ docsRoot })

  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /Broken local links:.*never-created\.md/i)
})

test('CLI emits valid JSON and exits nonzero for documentation drift', (t) => {
  const docsRoot = createDocsFixture(t)
  write(docsRoot, 'HANDOFF.md', `${read(docsRoot, 'HANDOFF.md')}\n[missing](./never-created.md)\n`)
  const scriptPath = path.resolve(__dirname, '../../scripts/check-docs-drift.js')
  const result = spawnSync(process.execPath, [scriptPath, '--docs-root', docsRoot, '--json'], { encoding: 'utf8' })

  assert.equal(result.status, 1)
  const output = JSON.parse(result.stdout)
  assert.equal(output.ok, false)
  assert.match(output.errors.join('\n'), /never-created\.md/i)
})
