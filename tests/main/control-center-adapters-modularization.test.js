'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')
const runtimeDir = path.join(repoRoot, 'packages/shared/runtime')
const adaptersDir = path.join(runtimeDir, 'adapters')

const commonAdapters = require('../../packages/shared/runtime/adapters/common.cjs')
const aiAdapters = require('../../packages/shared/runtime/adapters/ai-adapters.cjs')
const actionsPetPacksAdapters = require('../../packages/shared/runtime/adapters/actions-pet-packs-adapters.cjs')
const pluginsCatalogServiceAdapters = require('../../packages/shared/runtime/adapters/plugins-catalog-service-adapters.cjs')
const canonicalAdapters = require('../../packages/shared/runtime/control-center-adapters.cjs')
const desktopShimAdapters = require('../../apps/desktop/src/services/control-center-adapters')

const EXPECTED_EXPORT_KEYS = [
  'createAiBehaviorConfigView',
  'createAiBehaviorDecisionListView',
  'createAiBehaviorResultView',
  'createAiConfigView',
  'createAiMemoryProfileView',
  'createAiPersonaDraftView',
  'createAiPersonaProfileView',
  'createActionFrameImportResult',
  'createActionTriggerProposalPreviewResult',
  'createActionsMutationResult',
  'createAboutInfoView',
  'createAboutUpdateInfo',
  'createCatalogBlocklistResult',
  'createCatalogView',
  'createImageGenerationApiKeyResult',
  'createImageGenerationConfigView',
  'createImageGenerationHealthCheckResult',
  'createLocalHttpConfigView',
  'createLocalHttpRuntimeView',
  'createPetPackMutationResult',
  'createPluginCommandRunResult',
  'createPluginListView',
  'createPluginMutationResult',
  'createPluginServiceControlResult',
  'createPluginServiceHealthCheckResult',
  'createPluginSetupRunResult',
  'createPluginViewState',
  'createServiceStatusView',
  'createUpdateCheckView'
]

function extractRelativeRequires(filePath) {
  const source = fs.readFileSync(filePath, 'utf8')
  const specs = []
  const pattern = /\brequire\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    if (match[2].startsWith('.')) {
      specs.push(path.resolve(path.dirname(filePath), match[2]))
    }
  }
  return specs
}

test('control-center-adapters facade maintains 100% export parity with desktop shim and submodules', () => {
  const canonicalKeys = Object.keys(canonicalAdapters)
  const shimKeys = Object.keys(desktopShimAdapters)

  assert.deepEqual(canonicalKeys, EXPECTED_EXPORT_KEYS)
  assert.deepEqual(shimKeys, EXPECTED_EXPORT_KEYS)
  assert.deepEqual([...canonicalKeys].sort(), [...shimKeys].sort())

  for (const key of canonicalKeys) {
    assert.equal(typeof canonicalAdapters[key], 'function', `expected function export: ${key}`)
    assert.equal(desktopShimAdapters[key], canonicalAdapters[key], `desktop shim mismatch for ${key}`)
  }

  const combinedSubmoduleExports = {
    ...aiAdapters,
    ...actionsPetPacksAdapters,
    ...pluginsCatalogServiceAdapters
  }
  assert.deepEqual(
    Object.keys(combinedSubmoduleExports).sort(),
    [...canonicalKeys].sort(),
    'combined domain submodule exports must match canonical facade exports'
  )
  for (const key of canonicalKeys) {
    assert.equal(
      canonicalAdapters[key],
      combinedSubmoduleExports[key],
      `canonical facade export ${key} must re-export submodule function directly`
    )
  }
})

test('adapter submodules form a strictly acyclic dependency graph with no back-edges to facade', () => {
  const facadePath = path.join(runtimeDir, 'control-center-adapters.cjs')
  const submoduleFiles = fs.readdirSync(adaptersDir)
    .filter((name) => name.endsWith('.cjs'))
    .sort()

  assert.deepEqual(submoduleFiles, [
    'actions-pet-packs-adapters.cjs',
    'ai-adapters.cjs',
    'common.cjs',
    'plugins-catalog-service-adapters.cjs'
  ])

  const commonPath = path.join(adaptersDir, 'common.cjs')
  assert.deepEqual(extractRelativeRequires(commonPath), [], 'common.cjs must not have relative requires')

  const domainModules = [
    'ai-adapters.cjs',
    'actions-pet-packs-adapters.cjs',
    'plugins-catalog-service-adapters.cjs'
  ]
  for (const fileName of domainModules) {
    const filePath = path.join(adaptersDir, fileName)
    const deps = extractRelativeRequires(filePath)
    assert.equal(
      deps.includes(facadePath),
      false,
      `${fileName} must never require ../control-center-adapters.cjs`
    )
    for (const peerName of domainModules) {
      if (peerName === fileName) continue
      assert.equal(
        deps.includes(path.join(adaptersDir, peerName)),
        false,
        `${fileName} must not depend on peer domain module ${peerName}`
      )
    }
    assert.equal(
      deps.includes(commonPath),
      true,
      `${fileName} should consume shared helpers from ./common.cjs`
    )
  }

  // DFS cycle detection across all files reachable from facade inside packages/shared/runtime/
  const visiting = new Set()
  const visited = new Set()
  const visit = (filePath) => {
    if (visited.has(filePath)) return
    assert.equal(visiting.has(filePath), false, `dependency cycle detected at ${filePath}`)
    visiting.add(filePath)
    for (const depPath of extractRelativeRequires(filePath)) {
      if (depPath.startsWith(runtimeDir) && fs.existsSync(depPath)) {
        visit(depPath)
      }
    }
    visiting.delete(filePath)
    visited.add(filePath)
  }
  visit(facadePath)
  assert.equal(visited.has(commonPath), true)
})

test('adapters/common.cjs sanitizers and bounded JSON helpers work directly', () => {
  assert.equal(commonAdapters.DEFAULT_LOOPBACK_HOST, '127.0.0.1')
  assert.equal(commonAdapters.MAX_JSON_VIEW_DEPTH, 16)

  assert.deepEqual(commonAdapters.toRecord({ a: 1 }), { a: 1 })
  assert.deepEqual(commonAdapters.toRecord(['not-a-record']), {})
  assert.deepEqual(commonAdapters.toRecord(null), {})

  assert.equal(commonAdapters.toNonNegativeInteger('12.6'), 13)
  assert.equal(commonAdapters.toNonNegativeInteger(-5), 0)
  assert.equal(commonAdapters.toNonNegativeInteger('oops'), 0)

  assert.equal(commonAdapters.toFiniteNumber('3.5'), 3.5)
  assert.equal(commonAdapters.toFiniteNumber(Infinity), 0)

  assert.equal(commonAdapters.isPlainObject({}), true)
  assert.equal(commonAdapters.isPlainObject(Object.create(null)), true)
  assert.equal(commonAdapters.isPlainObject([]), false)
  assert.equal(commonAdapters.isPlainObject(new Date()), false)

  assert.deepEqual(commonAdapters.uniqueStrings(['a', '', 123, 'b', 'a']), ['a', 'b'])
  assert.equal(commonAdapters.toViewString('hello'), 'hello')
  assert.equal(commonAdapters.toViewString(42), '')

  // Circular reference & non-JSON value pruning
  const circular = { ok: true, fn: () => 'drop', big: 1n, badNum: Infinity }
  circular.self = circular
  assert.deepEqual(commonAdapters.createJsonObjectView(circular), { ok: true, badNum: null })

  // Depth guard truncation at MAX_JSON_VIEW_DEPTH
  let deep = { leaf: 'ok' }
  for (let i = 0; i < commonAdapters.MAX_JSON_VIEW_DEPTH + 2; i += 1) {
    deep = { nested: deep }
  }
  const cloned = commonAdapters.createJsonObjectView(deep)
  let cursor = cloned
  let depth = 0
  while (cursor && typeof cursor === 'object' && 'nested' in cursor) {
    cursor = cursor.nested
    depth += 1
  }
  assert.equal(depth, commonAdapters.MAX_JSON_VIEW_DEPTH - 1)
  assert.deepEqual(cursor, {})
  assert.deepEqual(commonAdapters.toJsonValueArray([1, () => {}, 'two']), [1, 'two'])
})

test('adapters/ai-adapters.cjs exports and normalizes AI, persona, memory, behavior, and image payloads directly', () => {
  const aiConfig = aiAdapters.createAiConfigView({
    enabled: 1,
    provider: 'openai-compatible',
    model: 'gpt-5',
    vision: { mode: 'override', effectiveModel: 'gpt-4.1-mini', effectiveHasApiKey: 1 }
  })
  assert.equal(aiConfig.enabled, true)
  assert.equal(aiConfig.vision.mode, 'override')
  assert.equal(aiConfig.vision.effectiveHasApiKey, true)

  const behaviorConfig = aiAdapters.createAiBehaviorConfigView({
    enabled: 1,
    rules: [{ id: '', when: { contains: ['hi', 1] }, then: { type: 'say', text: 'hey' } }],
    decisions: [{ id: '4', matched: 1, replay: { reply: 'hey', behaviorIntent: { actionId: 'wave', confidence: '0.9' } } }]
  })
  assert.equal(behaviorConfig.rules[0].id, 'rule-1')
  assert.equal(behaviorConfig.decisions[0].id, 4)
  assert.equal(aiAdapters.createAiBehaviorDecisionListView([{}])[0].id, 1)
  assert.equal(aiAdapters.createAiBehaviorResultView({ matched: 1, reason: 'ok', replayOf: '2' }).replayOf, 2)

  assert.equal(aiAdapters.createAiPersonaProfileView({ petPackId: 'doro' }).petPackId, 'doro')
  assert.equal(aiAdapters.createAiPersonaDraftView({ petPackId: 'doro', compiledPersonaPrompt: 'p' }).compiledPersonaPrompt, 'p')
  assert.equal(aiAdapters.createAiMemoryProfileView({ globalMemories: [{ text: 'hello' }] }).globalMemories[0].status, 'active')

  assert.equal(aiAdapters.createImageGenerationConfigView({}).apiKeyLabel, 'Image API Key')
  assert.equal(aiAdapters.createImageGenerationApiKeyResult({ hasApiKey: 1 }).hasApiKey, true)
  assert.equal(aiAdapters.createImageGenerationHealthCheckResult({ ok: 1, modelsProbe: 'ok' }).modelsProbe, 'ok')
})

test('adapters/actions-pet-packs-adapters.cjs normalizes actions, trigger proposals, and pet packs directly', () => {
  const packResult = actionsPetPacksAdapters.createPetPackMutationResult({
    activePackId: 'doro',
    pack: { id: 'doro', displayName: 'Doro', version: '1.0.0', source: 'bundled', rootPath: '/packs/doro' }
  }, { activePackId: 'doro', packs: [] })
  assert.equal(packResult.activePackId, 'doro')
  assert.equal(packResult.pack?.id, 'doro')

  const importResult = actionsPetPacksAdapters.createActionFrameImportResult({
    ok: false,
    inspectionResult: { canceled: true, selectionId: 'sel-1' }
  })
  assert.deepEqual(importResult, {
    ok: false,
    inspectionResult: { canceled: true, selectionId: 'sel-1' }
  })

  const preview = actionsPetPacksAdapters.createActionTriggerProposalPreviewResult({
    ok: true,
    type: 'state',
    code: 'will_create_rule',
    triggerRule: {
      id: 'rule-1',
      actionId: 'sleep',
      type: 'state',
      ruleSpec: { summary: 'Secret sk-1234567890 at /Users/dev/file' }
    }
  })
  assert.equal(preview.triggerRule?.ruleSpec.summary, 'Secret [redacted-secret] at [redacted-path]')

  const animations = { defaultAction: 'idle', clickAction: 'wave', actions: [] }
  const mutation = actionsPetPacksAdapters.createActionsMutationResult(animations, {
    proposal: { id: 'p-1', type: 'event', actionId: 'wave', status: 'pending' },
    triggerProposal: { ok: true, applied: true, actionId: 'wave', type: 'click', code: 'applied' }
  })
  assert.equal(mutation.proposal?.ruleSpec?.type, 'event')
  assert.equal(mutation.triggerProposal?.applied, true)
})

test('adapters/plugins-catalog-service-adapters.cjs normalizes plugins, catalog, service, and about views directly', () => {
  const status = pluginsCatalogServiceAdapters.createServiceStatusView(
    { enabled: 1, port: '4317', logs: [{ path: '/health', statusCode: '200' }] },
    { enabled: true, port: '4317', mcp: { activeSessions: '1', sessionTtlMs: '5000' } }
  )
  assert.equal(status.config.host, '127.0.0.1')
  assert.equal(status.config.logs[0].statusCode, 200)
  assert.equal(status.runtime.mcp.activeSessions, 1)
  assert.equal(pluginsCatalogServiceAdapters.createLocalHttpConfigView({}).backendMode, 'local')
  assert.equal(pluginsCatalogServiceAdapters.createLocalHttpRuntimeView({}).host, '127.0.0.1')

  const catalogResult = pluginsCatalogServiceAdapters.createCatalogBlocklistResult(
    { plugins: [{ id: 'p1', name: 'P1', version: '1.0.0' }] },
    { pluginIds: ['p1'] }
  )
  assert.equal(catalogResult.catalog.schemaVersion, 1)
  assert.deepEqual(catalogResult.blocklist.pluginIds, ['p1'])
  assert.equal(pluginsCatalogServiceAdapters.createCatalogView({}).schemaVersion, 1)

  const plugin = pluginsCatalogServiceAdapters.createPluginViewState({
    id: 'demo',
    name: 'Demo',
    version: '1.0.0',
    profile: 'runtime'
  })
  assert.equal(plugin.profile, 'runtime')
  assert.equal(pluginsCatalogServiceAdapters.createPluginListView([plugin]).length, 1)
  assert.equal(pluginsCatalogServiceAdapters.createPluginMutationResult({ ok: 1 }, [plugin]).plugins.length, 1)
  assert.equal(pluginsCatalogServiceAdapters.createPluginCommandRunResult({ ok: 1, exitCode: '0' }).exitCode, 0)
  assert.equal(pluginsCatalogServiceAdapters.createPluginSetupRunResult({ ok: 1, pluginId: 'demo', setupId: 's1' }).runtime.status, 'not-run')
  assert.equal(pluginsCatalogServiceAdapters.createPluginServiceControlResult({ ok: 1, pluginId: 'demo', serviceId: 'svc' }).runtime.status, 'stopped')
  assert.equal(
    pluginsCatalogServiceAdapters.createPluginServiceHealthCheckResult({
      ok: false,
      pluginId: 'demo',
      serviceId: 'svc',
      health: { details: [{ label: 'Token', value: 'token=abc' }] }
    }).health.status,
    'unknown'
  )

  assert.equal(pluginsCatalogServiceAdapters.createAboutUpdateInfo({ configured: 1 }).configured, true)
  assert.equal(pluginsCatalogServiceAdapters.createAboutInfoView({}).productName, 'OpenPet')
  assert.equal(pluginsCatalogServiceAdapters.createUpdateCheckView({ assets: [{ size: '100' }] }).assets[0].size, 100)
})
