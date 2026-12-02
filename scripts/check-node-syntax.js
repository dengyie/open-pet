#!/usr/bin/env node

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

const DEFAULT_TARGET_DIRS = ['apps', 'scripts', 'services', 'tests', 'examples']
const IGNORED_DIR_NAMES = new Set(['.git', 'node_modules', 'dist', 'release'])

const collectJsFiles = (rootDir, targetDirs = DEFAULT_TARGET_DIRS) => {
  const files = []
  const visit = (dirPath) => {
    if (!fs.existsSync(dirPath)) return
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIR_NAMES.has(entry.name)) continue
        visit(path.join(dirPath, entry.name))
      } else if (entry.isFile() && entry.name.endsWith('.js')) {
        files.push(path.join(dirPath, entry.name))
      }
    }
  }

  for (const relativeDir of targetDirs) {
    visit(path.join(rootDir, relativeDir))
  }
  return files
}

const checkSingleFile = (filePath, execPath = process.execPath) => new Promise((resolve) => {
  execFile(execPath, ['--check', filePath], { windowsHide: true }, (error, _stdout, stderr) => {
    if (!error) {
      resolve({ ok: true, filePath, stderr: '' })
      return
    }
    resolve({
      ok: false,
      filePath,
      stderr: String(stderr || error.message || '').trim()
    })
  })
})

const runNodeSyntaxCheck = async ({
  rootDir = path.resolve(__dirname, '..'),
  targetDirs = DEFAULT_TARGET_DIRS,
  concurrency = Math.max(2, Math.min(16, typeof os.availableParallelism === 'function' ? os.availableParallelism() : 8)),
  execPath = process.execPath
} = {}) => {
  const files = collectJsFiles(rootDir, targetDirs)
  const failures = []
  let cursor = 0

  const worker = async () => {
    while (cursor < files.length) {
      const currentIndex = cursor
      cursor += 1
      const result = await checkSingleFile(files[currentIndex], execPath)
      if (!result.ok) failures.push(result)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, files.length)) }, () => worker()))
  return {
    checkedCount: files.length,
    failures
  }
}

if (require.main === module) {
  runNodeSyntaxCheck().then(({ failures }) => {
    if (failures.length > 0) {
      for (const failure of failures) {
        console.error(failure.stderr || `Syntax check failed: ${failure.filePath}`)
      }
      process.exitCode = 1
    }
  }).catch((error) => {
    console.error(error?.message || error)
    process.exitCode = 1
  })
}

module.exports = {
  DEFAULT_TARGET_DIRS,
  collectJsFiles,
  runNodeSyntaxCheck
}
