const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const repoRoot = path.resolve(__dirname, '../..')
const viteConfigPath = path.join(repoRoot, 'apps/control-center/vite.config.js')
const MAX_JS_CHUNK_BYTES = 500 * 1024

describe('Control Center bundle budget and dependency gate', () => {
  it('splits lazy panes into chunks strictly under 500 kB with clean module-graph.json', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-cc-bundle-'))
    try {
      const viteCli = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js')
      const build = spawnSync(
        process.execPath,
        [viteCli, 'build', '--config', viteConfigPath, '--outDir', outDir],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          windowsHide: true,
        }
      )

      const output = `${build.stdout || ''}\n${build.stderr || ''}`
      assert.equal(build.status, 0, `Vite build failed:\n${output}`)
      assert.doesNotMatch(output, /larger than 500 kB/i, `Vite reported oversized chunk warning:\n${output}`)
      assert.doesNotMatch(output, /deprecated/i, `Vite reported deprecation warning:\n${output}`)

      const assetsDir = path.join(outDir, 'assets')
      assert.equal(fs.existsSync(assetsDir), true, 'expected assets directory in built output')

      const jsFiles = fs.readdirSync(assetsDir).filter((name) => name.endsWith('.js'))
      assert.ok(
        jsFiles.length >= 4,
        `expected at least 4 JS chunks from lazy pane splitting, got ${jsFiles.length}: ${jsFiles.join(', ')}`
      )

      for (const fileName of jsFiles) {
        const sizeBytes = fs.statSync(path.join(assetsDir, fileName)).size
        assert.ok(
          sizeBytes < MAX_JS_CHUNK_BYTES,
          `expected ${fileName} (${sizeBytes} bytes) to be strictly < ${MAX_JS_CHUNK_BYTES} bytes`
        )
      }

      const moduleGraphPath = path.join(outDir, 'module-graph.json')
      assert.equal(fs.existsSync(moduleGraphPath), true, 'expected module-graph.json in built output')

      const graph = JSON.parse(fs.readFileSync(moduleGraphPath, 'utf8'))
      assert.equal(graph.zodModules, 0, 'expected zodModules === 0 in module-graph.json')
      assert.ok(Array.isArray(graph.modules) && graph.modules.length > 0, 'expected non-empty modules list')

      for (const moduleId of graph.modules) {
        assert.equal(
          moduleId.includes('@tanstack/react-query'),
          false,
          `forbidden @tanstack/react-query in module-graph.json: ${moduleId}`
        )
        assert.equal(
          moduleId.includes('demo-control-center-api'),
          false,
          `forbidden demo-control-center-api in module-graph.json: ${moduleId}`
        )
        assert.equal(
          moduleId.replaceAll('\\', '/').includes('api/demo/'),
          false,
          `forbidden api/demo/ in module-graph.json: ${moduleId}`
        )
        assert.equal(
          /[A-Za-z]:[\\/]/.test(moduleId),
          false,
          `forbidden Windows drive path in module-graph.json: ${moduleId}`
        )
      }
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true })
    }
  })
})
