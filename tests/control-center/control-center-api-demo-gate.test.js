const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const apiSourcePath = path.resolve(__dirname, '../../apps/control-center/src/api/control-center-api.ts')
const talkApiSourcePath = path.resolve(__dirname, '../../apps/control-center/src/features/ai/talk-api.ts')
const readApiSource = () => fs.readFileSync(apiSourcePath, 'utf8')
const readTalkApiSource = () => fs.readFileSync(talkApiSourcePath, 'utf8')
const { assertBrowserModules } = require('../../scripts/browser-dependency-gate.cjs')

// 静态守卫：demo API 是一份 4.8k 行的全量内存假后端。真机上 preload 桥总会注入，
// 所以走到回退意味着桥加载失败——此时静默返回伪造的设置/宠物包/Provider 健康，
// 比直接失败更糟：用户会在一个永远同步不到主进程的状态上做修改。
//
// 门禁必须写成内联的 import.meta.env.DEV 判断，Vite 才能常量折叠掉该分支并把
// demo 模块整体 tree-shake 出生产包。抽成 isDemoFallbackAllowed() 之类的辅助函数
// 会让常量折叠失效（实测：56 modules / 无 demo chunk 退回 57 modules / 92.4kB chunk），
// 门禁在运行时仍然生效但产物里仍然带着这份假后端。
test('demo control center backend stays gated behind an inlined import.meta.env.DEV check', () => {
  const source = readApiSource()

  const demoImportLine = source
    .split('\n')
    .find((line) => line.includes("import('./demo-control-center-api.ts')"))
  assert.ok(demoImportLine, 'expected a dynamic import of the demo Control Center API')

  assert.match(
    source,
    /if \(!import\.meta\.env\?\.DEV\) throw/,
    'demo fallback must be gated by an inlined `if (!import.meta.env?.DEV) throw` guard'
  )

  const guardIndex = source.indexOf('if (!import.meta.env?.DEV) throw')
  const demoImportIndex = source.indexOf("import('./demo-control-center-api.ts')")
  assert.ok(
    guardIndex >= 0 && guardIndex < demoImportIndex,
    'the DEV guard must run before the demo module is imported'
  )
})

test('talk-api demo fallback stays gated behind an inlined import.meta.env.DEV check', () => {
  const source = readTalkApiSource()

  const demoImportLines = source
    .split('\n')
    .filter((line) => line.includes("import('../../api/demo-control-center-api.ts')") && !line.trim().startsWith('type '))
  assert.equal(demoImportLines.length, 1, 'expected exactly one runtime dynamic import of demo-control-center-api.ts in talk-api.ts')

  assert.match(
    source,
    /if \(!import\.meta\.env\?\.DEV\) throw/,
    'talk-api demo fallback must be gated by an inlined `if (!import.meta.env?.DEV) throw` guard'
  )

  const fromDemoIndex = source.indexOf('const fromDemo')
  assert.ok(fromDemoIndex >= 0, 'expected fromDemo helper in talk-api.ts')
  const guardIndex = source.indexOf('if (!import.meta.env?.DEV) throw', fromDemoIndex)
  const demoImportIndex = source.indexOf("import('../../api/demo-control-center-api.ts')", fromDemoIndex)
  assert.ok(
    guardIndex > fromDemoIndex && demoImportIndex > guardIndex,
    'the DEV guard must run inside fromDemo before demo-control-center-api.ts is imported'
  )
})

test('browser dependency gate rejects demo-control-center-api paths', () => {
  assert.throws(
    () => assertBrowserModules(['/app/apps/control-center/src/api/demo-control-center-api.ts']),
    /contains demo-control-center-api/
  )
  assert.throws(
    () => assertBrowserModules(['E:\\code\\open-pet\\apps\\control-center\\src\\api\\demo-control-center-api.ts']),
    /contains demo-control-center-api/
  )
  assert.throws(
    () => assertBrowserModules(['./demo-control-center-api.js']),
    /contains demo-control-center-api/
  )
  assert.doesNotThrow(
    () => assertBrowserModules(['/app/apps/control-center/src/api/control-center-api.ts'])
  )
})

test('browser dependency gate rejects api/demo/ subpath modules on POSIX and Windows paths', () => {
  assert.throws(
    () => assertBrowserModules(['/app/apps/control-center/src/api/demo/ai-fixtures.ts']),
    /contains api\/demo\//
  )
  assert.throws(
    () => assertBrowserModules(['E:\\code\\open-pet\\apps\\control-center\\src\\api\\demo\\ai-fixtures.ts']),
    /contains api\/demo\//
  )
  assert.throws(
    () => assertBrowserModules(['api/demo/ai-fixtures.ts']),
    /contains api\/demo\//
  )
  assert.doesNotThrow(
    () => assertBrowserModules(['/app/apps/control-center/src/api/ai-fixtures.ts'])
  )
})
