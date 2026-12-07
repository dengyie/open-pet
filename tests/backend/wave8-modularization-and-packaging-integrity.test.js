'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { describe, it } = require('node:test')

const repoRoot = path.resolve(__dirname, '../..')

function collectFilesRecursive(dirPath, predicate) {
  const results = []
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const fullPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath, predicate))
    } else if (entry.isFile() && predicate(fullPath, entry.name)) {
      results.push(fullPath)
    }
  }
  return results.sort()
}

function stripJsComments(source) {
  let out = ''
  let i = 0
  const len = source.length
  while (i < len) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch
      out += ch
      i += 1
      while (i < len) {
        const cur = source[i]
        out += cur
        if (cur === '\\' && i + 1 < len) {
          out += source[i + 1]
          i += 2
          continue
        }
        i += 1
        if (cur === quote) break
      }
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < len && source[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n'
        i += 1
      }
      i += 2
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function resolveRelativeModule(fromFile, specifier) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null
  const basePath = path.resolve(path.dirname(fromFile), specifier)
  const candidates = [
    basePath,
    `${basePath}.js`,
    `${basePath}.cjs`,
    `${basePath}.mjs`,
    path.join(basePath, 'index.js'),
    path.join(basePath, 'index.cjs'),
    path.join(basePath, 'index.mjs')
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  return null
}

function extractModuleSpecifiers(filePath) {
  const source = stripJsComments(fs.readFileSync(filePath, 'utf8'))
  const patterns = [
    /\brequire(?:\.resolve)?\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
    /\bcreateRequire\s*\([^)]*\)\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
    /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?(['"`])([^'"`]+)\1/g,
    /\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g
  ]
  const specifiers = new Set()
  for (const pattern of patterns) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(source)) !== null) {
      specifiers.add(match[2].replace(/\\/g, '/'))
    }
  }
  return [...specifiers].sort()
}

function hasElectronModuleReference(filePath) {
  return extractModuleSpecifiers(filePath).some(
    (spec) => spec === 'electron' || spec.startsWith('electron/')
  )
}

function extractRelativeDependencies(filePath) {
  const dependencies = new Set()
  for (const specifier of extractModuleSpecifiers(filePath)) {
    const resolved = resolveRelativeModule(filePath, specifier)
    if (resolved) {
      dependencies.add(path.relative(repoRoot, resolved).replace(/\\/g, '/'))
    }
  }
  return [...dependencies].sort()
}

function findDependencyCycles(seedFiles) {
  const visitState = new Map()
  const cycles = []

  function dfs(relPath, stack) {
    const state = visitState.get(relPath)
    if (state === 2) return
    if (state === 1) {
      const cycleStart = stack.indexOf(relPath)
      cycles.push([...stack.slice(cycleStart), relPath])
      return
    }
    visitState.set(relPath, 1)
    stack.push(relPath)
    const absPath = path.join(repoRoot, relPath)
    for (const depRel of extractRelativeDependencies(absPath)) {
      dfs(depRel, stack)
    }
    stack.pop()
    visitState.set(relPath, 2)
  }

  for (const absSeed of seedFiles) {
    const relSeed = path.relative(repoRoot, absSeed).replace(/\\/g, '/')
    dfs(relSeed, [])
  }

  return {
    visitedCount: visitState.size,
    cycles
  }
}

describe('Wave 8 modularization, acyclic dependency graph, and packaging integrity', () => {
  it('loads every packages/shared/runtime/** .cjs module cleanly with zero electron refs and full asarUnpack coverage', () => {
    const runtimeRoot = path.join(repoRoot, 'packages/shared/runtime')
    const cjsFiles = collectFilesRecursive(runtimeRoot, (_fullPath, name) => name.endsWith('.cjs'))
    const relFiles = cjsFiles.map((filePath) => path.relative(repoRoot, filePath).replace(/\\/g, '/'))

    assert.ok(
      relFiles.some((rel) => /^packages\/shared\/runtime\/[^/]+\.cjs$/.test(rel)),
      'expected root .cjs files in packages/shared/runtime/'
    )
    assert.ok(
      relFiles.some((rel) => rel.startsWith('packages/shared/runtime/image-generation/')),
      'expected .cjs files in packages/shared/runtime/image-generation/'
    )
    assert.ok(
      relFiles.some((rel) => rel.startsWith('packages/shared/runtime/adapters/')),
      'expected .cjs files in packages/shared/runtime/adapters/'
    )

    const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
    const asarUnpack = Array.isArray(rootPkg.build?.asarUnpack) ? rootPkg.build.asarUnpack : []
    assert.equal(
      asarUnpack.includes('packages/shared/runtime/**'),
      true,
      'package.json build.asarUnpack must include "packages/shared/runtime/**"'
    )

    for (const absPath of cjsFiles) {
      const relPath = path.relative(repoRoot, absPath).replace(/\\/g, '/')
      assert.equal(
        hasElectronModuleReference(absPath),
        false,
        `shared runtime module must have zero references to electron module: ${relPath}`
      )
      assert.equal(
        relPath.startsWith('packages/shared/runtime/'),
        true,
        `expected ${relPath} to be covered by package.json build.asarUnpack "packages/shared/runtime/**"`
      )

      const loaded = require(absPath)
      assert.ok(
        (typeof loaded === 'object' || typeof loaded === 'function') && loaded !== null,
        `expected object or function exports from ${relPath}`
      )
      assert.ok(Object.keys(loaded).length > 0, `expected non-empty exports from ${relPath}`)
    }
  })

  it('proves zero dependency cycles across all Wave 6-8 modularized domains and keeps pet-bubble-chat helpers free of electron', () => {
    const isCodeFile = (_fullPath, name) => /\.(?:js|cjs|mjs)$/.test(name)

    const modularizedGroups = [
      {
        name: 'packages/shared/runtime/**',
        files: collectFilesRecursive(path.join(repoRoot, 'packages/shared/runtime'), isCodeFile)
      },
      {
        name: 'services/backend/domains/ai/provider (+ provider.js)',
        files: [
          ...collectFilesRecursive(path.join(repoRoot, 'services/backend/domains/ai/provider'), isCodeFile),
          path.join(repoRoot, 'services/backend/domains/ai/provider.js')
        ]
      },
      {
        name: 'services/backend/domains/ai/talk (+ talk.js)',
        files: [
          ...collectFilesRecursive(path.join(repoRoot, 'services/backend/domains/ai/talk'), isCodeFile),
          path.join(repoRoot, 'services/backend/domains/ai/talk.js')
        ]
      },
      {
        name: 'services/backend/domains/ai/talk-store (+ talk-store.js)',
        files: [
          ...collectFilesRecursive(path.join(repoRoot, 'services/backend/domains/ai/talk-store'), isCodeFile),
          path.join(repoRoot, 'services/backend/domains/ai/talk-store.js')
        ]
      },
      {
        name: 'apps/desktop/src/windows/pet-bubble-chat (+ pet-bubble-chat-window.js)',
        files: [
          ...collectFilesRecursive(path.join(repoRoot, 'apps/desktop/src/windows/pet-bubble-chat'), isCodeFile),
          path.join(repoRoot, 'apps/desktop/src/windows/pet-bubble-chat-window.js')
        ]
      },
      {
        name: 'examples/plugins/creator-studio/service/',
        files: collectFilesRecursive(path.join(repoRoot, 'examples/plugins/creator-studio/service'), isCodeFile)
      },
      {
        name: 'examples/plugins/creator-studio/lib/action-frame-*.js',
        files: collectFilesRecursive(
          path.join(repoRoot, 'examples/plugins/creator-studio/lib'),
          (_fullPath, name) => /^action-frame-.*\.js$/.test(name)
        )
      }
    ]

    const allSeedFiles = []
    for (const group of modularizedGroups) {
      assert.ok(group.files.length > 0, `expected files in modularized group: ${group.name}`)
      for (const filePath of group.files) {
        assert.equal(fs.existsSync(filePath), true, `missing expected modularized file: ${filePath}`)
      }
      const { visitedCount, cycles } = findDependencyCycles(group.files)
      assert.ok(visitedCount >= group.files.length, `expected DFS to visit all files in ${group.name}`)
      assert.deepEqual(
        cycles,
        [],
        `dependency cycle detected in ${group.name}: ${cycles.map((c) => c.join(' -> ')).join('; ')}`
      )
      allSeedFiles.push(...group.files)
    }

    const combined = findDependencyCycles(allSeedFiles)
    assert.deepEqual(
      combined.cycles,
      [],
      `cross-group dependency cycle detected: ${combined.cycles.map((c) => c.join(' -> ')).join('; ')}`
    )

    const petBubbleChatJsFiles = collectFilesRecursive(
      path.join(repoRoot, 'apps/desktop/src/windows/pet-bubble-chat'),
      (_fullPath, name) => name.endsWith('.js')
    )
    assert.ok(petBubbleChatJsFiles.length > 0, 'expected .js files under apps/desktop/src/windows/pet-bubble-chat/')
    for (const absPath of petBubbleChatJsFiles) {
      const relPath = path.relative(repoRoot, absPath).replace(/\\/g, '/')
      const source = fs.readFileSync(absPath, 'utf8')
      assert.equal(
        /\brequire\s*\(\s*(['"`])electron\1\s*\)/.test(source),
        false,
        `pet-bubble-chat helper must not require('electron'): ${relPath}`
      )
      assert.equal(
        /\belectron\b/i.test(source),
        false,
        `pet-bubble-chat helper must have zero references to electron: ${relPath}`
      )
    }
  })

  it('verifies scripts/check-packaged-sidecar.cjs passes node --check and docs/project-context.json parses cleanly', () => {
    const sidecarCheckScript = path.join(repoRoot, 'scripts/check-packaged-sidecar.cjs')
    assert.equal(fs.existsSync(sidecarCheckScript), true, 'missing scripts/check-packaged-sidecar.cjs')

    const syntaxResult = spawnSync(process.execPath, ['--check', sidecarCheckScript], {
      cwd: repoRoot,
      encoding: 'utf8',
      windowsHide: true
    })
    assert.equal(
      syntaxResult.status,
      0,
      `node --check failed for scripts/check-packaged-sidecar.cjs:\n${syntaxResult.stdout || ''}\n${syntaxResult.stderr || ''}`
    )

    const projectContextPath = path.join(repoRoot, 'docs/project-context.json')
    assert.equal(fs.existsSync(projectContextPath), true, 'missing docs/project-context.json')
    const projectContext = JSON.parse(fs.readFileSync(projectContextPath, 'utf8'))
    assert.equal(typeof projectContext, 'object')
    assert.notEqual(projectContext, null)
    assert.equal(projectContext.project, 'OpenPet')
    assert.ok(Array.isArray(projectContext.currentFacts) && projectContext.currentFacts.length > 0)
  })
})
