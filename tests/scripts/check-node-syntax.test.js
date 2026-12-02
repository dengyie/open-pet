const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { DEFAULT_TARGET_DIRS, collectJsFiles, runNodeSyntaxCheck } = require('../../scripts/check-node-syntax')

test('check-node-syntax covers canonical repo directories and detects syntax errors cross-platform', async (t) => {
  assert.deepEqual(DEFAULT_TARGET_DIRS, ['apps', 'scripts', 'services', 'tests', 'examples'])

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-syntax-check-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'apps'), { recursive: true })
  fs.mkdirSync(path.join(root, 'scripts', 'node_modules'), { recursive: true })
  fs.writeFileSync(path.join(root, 'apps', 'valid.js'), 'const x = 1\nmodule.exports = x\n')
  fs.writeFileSync(path.join(root, 'scripts', 'node_modules', 'broken-ignored.js'), 'const =\n')

  const okResult = await runNodeSyntaxCheck({ rootDir: root })
  assert.equal(okResult.checkedCount, 1)
  assert.deepEqual(okResult.failures, [])

  const invalidPath = path.join(root, 'apps', 'invalid.js')
  fs.writeFileSync(invalidPath, 'function broken( {\n')
  const failResult = await runNodeSyntaxCheck({ rootDir: root })
  assert.equal(failResult.checkedCount, 2)
  assert.equal(failResult.failures.length, 1)
  assert.equal(failResult.failures[0].filePath, invalidPath)
  assert.equal(collectJsFiles(root).length, 2)
})
