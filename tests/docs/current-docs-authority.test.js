const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')
const readText = (relativePath) => fs.readFileSync(path.join(repoRoot, relativePath), 'utf8')
const readJson = (relativePath) => JSON.parse(readText(relativePath))

test('documentation map assigns one current owner to each project fact', () => {
  const map = readText('docs/README.md')
  for (const authority of [
    'HANDOFF.md', 'TODO.md', 'project-context.json', 'jishuwendang.md',
    'development-workflow.md', 'testing-strategy.md', 'release-checklist.md',
    'release-evidence/README.md'
  ]) assert.ok(map.includes(authority), authority)
  assert.match(map, /long-term-development-plan\.md.*subordinate to `TODO\.md`/i)
  assert.match(map, /resident-desktop-attach\/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/i)

  assert.match(map, /The only active work queue.*TODO\.md/i)
  assert.match(map, /desktop-release-design\.md/i)
  assert.match(map, /superseded October release design/i)
  assert.match(map, /README-map-2026-12-08\.md/)
  assert.match(map, /deployment\/openpet-mesh-backend\.md/)
  assert.match(map, /agent-awareness-development-design\.md/)
  assert.match(map, /mcp-compatibility\.md/)
})

test('subsystem entry docs use the current deployment, source paths, and MCP claim boundary', () => {
  const deployment = readText('docs/deployment/openpet-mesh-backend.md')
  const deploymentCurrent = deployment.split('## Historical Deployment Records')[0]
  const awareness = readText('docs/agent-awareness-development-design.md')
  const awarenessReference = readText('docs/agent-awareness-plugin-design.md')
  const mcp = readText('docs/mcp-compatibility.md')

  assert.match(deploymentCurrent, /2026-12-08/)
  assert.match(deploymentCurrent, /`tencent-lh`.*`10\.144\.144\.1`/)
  assert.match(deploymentCurrent, /127\.0\.0\.1:48340/)
  assert.match(deploymentCurrent, /`gz-cvm`.*decommissioned/i)
  assert.match(deploymentCurrent, /active web-control installer also fails closed.*OPENPET_MESH_IP.*no default mesh address/i)
  assert.doesNotMatch(deploymentCurrent, /OPENPET_MESH_IP=10\.144\.144\.8/)

  assert.match(awareness, /main@e14defcb/)
  assert.doesNotMatch(awareness, /codex\/dev7|src\/control-center/)
  assert.match(awareness, /apps\/control-center\/src\/hooks\/usePluginsPane\.ts/)
  assert.match(awarenessReference, /apps\/desktop\/src\/services\/bootstrap\/create-plugin-services\.js/)
  assert.match(awarenessReference, /session-store-schema\.js/)

  assert.match(mcp, /Not verified in a real client/)
  assert.match(mcp, /not a long-lived bidirectional transport/)
  assert.match(mcp, /`DELETE \/mcp` revokes one session/)
  assert.match(mcp, /2026-12-12.*main@e14defcb/)
})

test('current handoff and architecture describe real repository ownership', () => {
  const handoff = readText('docs/HANDOFF.md')
  const architecture = readText('docs/jishuwendang.md')

  for (const location of ['apps/desktop/', 'apps/control-center/', 'apps/web-control/', 'services/backend/', 'packages/contracts/', 'packages/shared/runtime/']) {
    assert.ok(architecture.includes(location), location)
  }
  assert.match(architecture, /PetService.*single source of truth/i)
  assert.match(architecture, /separately forked child process/i)
  assert.doesNotMatch(architecture, /in-process child/i)
  assert.match(architecture, /credentials are persisted by the Shell|Provider credentials are persisted by the Shell/i)
  assert.match(architecture, /Windows command processes use the Windows Job Object runner/i)
  assert.match(architecture, /resident host can also read or persist a separately managed protected provider-key file/i)
  assert.match(handoff, /loopback-only and disabled by default/i)
  assert.match(handoff, /apps\/desktop\/src\/services\/pet-service\.js/)
  assert.doesNotMatch(handoff, /Backend provider credentials are in-memory only/i)
})

test('machine context paths, route snapshot, and scripts match the checkout', () => {
  const context = readJson('docs/project-context.json')
  assert.equal(context.schemaVersion, 2)
  assert.equal(context.reviewedSource.commit, 'e14defcb')
  assert.ok(Array.isArray(context.currentFacts) && context.currentFacts.length > 0)
  assert.match(context.currentFacts.join('\n'), /PetService.*single source of truth/i)
  assert.match(context.currentFacts.join('\n'), /Shell-owned SecretService credential passed to the remote connector/i)
  assert.match(context.currentFacts.join('\n'), /Creator dashboard retry requests.*propagate client cancellation through the HTTP\/service bridge/i)
  assert.match(context.currentFacts.join('\n'), /retired gz-cvm value is migrated to empty/i)

  for (const sourcePath of Object.values(context.architecture)) {
    assert.ok(fs.existsSync(path.join(repoRoot, sourcePath)), sourcePath)
  }
  for (const command of Object.values(context.validation).flat()) {
    const script = command.replace(/^npm run /, '').split(/\s/)[0]
    if (command.startsWith('npm run ')) assert.equal(typeof require('../../package.json').scripts[script], 'string', command)
  }

  const api = readText('docs/refactor/03-api-contract.md')
  assert.match(api, new RegExp(`${context.apiSnapshot.registeredRestRoutes} 条已注册路由、${context.apiSnapshot.documentedRouteRows} 条契约路由行`))
  assert.match(api, new RegExp(`截至 ${context.apiSnapshot.asOf}`))
})

test('active work queue contains only unresolved target or conditional acceptance', () => {
  const todo = readText('docs/TODO.md')
  assert.match(todo, /only active project queue/i)
  assert.match(todo, /Last updated: 2026-12-12/)
  assert.match(todo, /source\/tooling baseline: `e14defcb`/)
  assert.match(todo, /fresh macOS arm64 packaged-runtime and picker acceptance/i)
  assert.match(todo, /three picker-linked checks/i)
  assert.match(todo, /remaining manual observations.*plugin-cleanup/i)
  assert.match(todo, /If the demo claims live Telegram, QQ, or WeCom behavior/i)
  assert.match(todo, /Creator dashboard retries and Shell retry-action, retry-identity, and accept-identity now propagate client cancellation/)
  assert.match(todo, /Make remote Desktop-to-resident-Backend session authentication executable/)
  assert.match(todo, /Shell stores the resident host credential in SecretService, using Electron `safeStorage` when available/i)
  assert.match(todo, /retired `gz-cvm` alias migration/i)
  assert.match(todo, /resident-desktop-attach-acceptance-report/i)
  assert.match(todo, /2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/i)
  assert.match(todo, /credential non-disclosure review/i)
  assert.match(todo, /long-term-development-plan\.md/i)
  assert.match(todo, /Add further items only when.*reproducible gap/i)
})

test('deployment authority distinguishes host readiness from remote Shell attachment', () => {
  const deployment = readText('docs/deployment/openpet-mesh-backend.md')
  const current = deployment.split('## Historical Deployment Records')[0]

  assert.match(current, /new and migrated settings leave this field empty/i)
  assert.match(current, /do not prove that the Desktop Shell can attach a session/i)
  assert.match(current, /OPENPET_HOST_SESSION_TOKEN/)
  assert.match(current, /Shell-owned SecretService/)
})

test('current release authorities identify the source/tooling baseline separately from the reviewed runtime baseline', () => {
  for (const relativePath of ['docs/HANDOFF.md', 'docs/release-checklist.md']) {
    const text = readText(relativePath)
    assert.match(text, /Last updated: 2026-12-12/)
    assert.match(text, /Reviewed runtime baseline: `e14defcb`/)
    assert.match(text, /current source\/tooling baseline: `e14defcb`/)
  }
})

test('current release checklist does not revive obsolete signing gates', () => {
  const checklist = readText('docs/release-checklist.md')
  assert.match(checklist, /Reviewed runtime baseline: `e14defcb`/)
  assert.match(checklist, /self-managed signing only/i)
  assert.match(checklist, /does not establish Gatekeeper approval, SmartScreen reputation, or publisher trust/i)
  assert.match(checklist, /11\/14/)
  assert.match(checklist, /3\/8/)
  assert.doesNotMatch(checklist, /--notarization-text|WINDOWS_CSC_LINK|Current policy \(2026-10-27\)/)
  assert.match(checklist, /release-checklist-history-2026-10-27\.md/)
  assert.match(checklist, /create-resident-desktop-attach-acceptance-report/)
  assert.match(checklist, /validate-resident-desktop-attach-acceptance-report/)
  assert.match(checklist, /credentialPolicy\.nonDisclosureConfirmed/)
  assert.match(checklist, /host health.*does not prove Desktop Shell attachment/i)
})

test('evidence indexes identify the newest matching runs without calling them current-source proof', () => {
  const runtimeIndex = readText('docs/release-evidence/packaged-runtime/README.md')
  const evidenceIndex = readText('docs/release-evidence/README.md')

  assert.match(runtimeIndex, /latest macOS arm64 packaged runtime.*2026-12-11T22-16-50-373Z/s)
  assert.match(runtimeIndex, /Windows x64 packaged runtime.*preceding `df2e13f6` baseline/s)
  assert.match(runtimeIndex, /do not prove current release readiness/i)
  assert.match(evidenceIndex, /current verified repository state/i)
  assert.doesNotMatch(evidenceIndex, /project-status-review\.md.*current truth/i)
})

test('current pet-generation contract no longer advertises an old branch owner', () => {
  const contract = readText('docs/pet-character-generation.md')
  assert.match(contract, /Source baseline: `e14defcb`/)
  assert.match(contract, /current implementation contract/i)
  assert.doesNotMatch(contract, /Owner: `codex\/dev8`|This branch does not claim/i)
  assert.match(contract, /does not claim `production-art-ready`/)
})

test('root README describes both current desktop targets and links to release authority', () => {
  const readme = readText('README.md')
  assert.match(readme, /desktop demo targets macOS and Windows/i)
  assert.match(readme, /docs\/release-checklist\.md/)
  assert.doesNotMatch(readme, /macOS-first/i)
})
