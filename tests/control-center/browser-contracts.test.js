const { test } = require('node:test')
const assert = require('node:assert/strict')
const { assertBrowserModules } = require('../../scripts/browser-dependency-gate.cjs')

test('Browser dependency gate rejects zod even when a module would be tree-shaken', () => {
  assert.throws(() => assertBrowserModules(['/app/node_modules/zod/v4/core/index.js']), /contains zod/)
  assert.throws(() => assertBrowserModules(['C:\\app\\node_modules\\zod\\v4\\index.js']), /contains zod/)
  assert.doesNotThrow(() => assertBrowserModules(['/app/node_modules/valibot/dist/index.js']))
})

test('Generated browser validators agree with canonical contracts on valid and invalid payloads', async () => {
  const contracts = await import('@openpet/contracts')
  const browser = await import('../../apps/desktop/src/shared/browser-contracts.ts')
  const v = await import('valibot')
  const fixtures = {
    settingsPatchRequestSchema: [{ ifVersion: 0, patch: {} }, { ifVersion: -1, patch: {} }, { ifVersion: 0.1, patch: {} }, { ifVersion: '0', patch: {} }, { ifVersion: 1, patch: [] }],
    apiFailureSchema: [{ ok: false, error: { code: 'INTERNAL', message: 'error', retryable: false, requestId: 'r' } }, { ok: false, error: {} }, { ok: true }],
    jobProgressSchema: [{ phase: 'starting', percent: 0 }, { phase: 'done', percent: 100 }, { phase: '', percent: 10 }, { phase: 'x', percent: 101 }, { phase: 'x', percent: -1 }],
    settingsEnvelopeSchema: [{ version: 2, values: { any: { nested: true } } }, { version: null, values: {} }],
  }
  for (const [name, values] of Object.entries(fixtures)) {
    for (const value of values) {
      const expected = contracts[name].safeParse(value)
      const actual = v.safeParse(browser[name], value)
      assert.equal(actual.success, expected.success, `${name}: ${JSON.stringify(value)}`)
      if (expected.success) assert.deepEqual(actual.output, expected.data)
    }
  }
  const { buildBrowserContracts } = await import('../../scripts/build-browser-contracts.mjs')
  buildBrowserContracts({ check: true })
})

test('translateSchemas preserves positive float semantics via gtValue(0)', async () => {
  const { z } = await import('zod')
  const v = await import('valibot')
  const ts = (await import('typescript')).default
  const { translateSchemas } = await import('../../scripts/build-browser-contracts.mjs')

  const translated = translateSchemas('import { z } from "zod"; export const positiveFloatSchema = z.number().positive()')
  assert.match(translated, /v\.gtValue\(0\)/)
  assert.doesNotMatch(translated, /v\.minValue\(1\)/)

  const js = ts.transpileModule(translated, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', js)((id) => (id === 'valibot' ? v : null), mod, mod.exports)

  const zodSchema = z.number().positive()
  const valibotSchema = mod.exports.positiveFloatSchema
  for (const value of [Number.MIN_VALUE, 0.001, 0.5, 1, 1.5, 0, -0.5, -1]) {
    assert.equal(v.safeParse(valibotSchema, value).success, zodSchema.safeParse(value).success, `positive float: ${value}`)
  }
})
