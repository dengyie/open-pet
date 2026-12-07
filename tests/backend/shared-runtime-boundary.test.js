"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { test } = require("node:test")

const repoRoot = path.resolve(__dirname, "../..")

const SHARED_RUNTIME_MODULES = [
  "log-safety",
  "json-file-utils",
  "bounded-response-body",
  "creator-studio-repair-auth",
  "plugin-runtime-safety",
  "plugin-process-support",
  "plugin-network-client",
  "provider-response-limits",
  "provider-owner-policy",
  "provider-model-catalog"
]

function collectCodeFiles(dirPath) {
  const files = []
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue
    const fullPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectCodeFiles(fullPath))
    } else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
      files.push(fullPath)
    }
  }
  return files
}

test("all 10 shared runtime CJS modules exist and load cleanly", () => {
  for (const name of SHARED_RUNTIME_MODULES) {
    const modulePath = path.join(repoRoot, "packages/shared/runtime", `${name}.cjs`)
    assert.equal(fs.existsSync(modulePath), true, `missing canonical shared runtime module: ${modulePath}`)
    const loaded = require(modulePath)
    assert.equal(typeof loaded, "object", `expected object exports for ${name}.cjs`)
    assert.ok(loaded !== null && Object.keys(loaded).length > 0, `expected non-empty exports for ${name}.cjs`)
  }
})

test("packaging and shared workspace manifest expose packages/shared/runtime/**", () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"))
  const sharedPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "packages/shared/package.json"), "utf8"))

  assert.ok(
    Array.isArray(rootPkg.build?.asarUnpack) && rootPkg.build.asarUnpack.includes("packages/shared/runtime/**"),
    "package.json build.asarUnpack must include packages/shared/runtime/**"
  )
  assert.ok(
    Array.isArray(rootPkg.build?.asarUnpack) && rootPkg.build.asarUnpack.includes("node_modules/@openpet/shared/**"),
    "package.json build.asarUnpack must include node_modules/@openpet/shared/**"
  )
  assert.ok(
    Array.isArray(sharedPkg.files) && sharedPkg.files.includes("runtime"),
    "packages/shared/package.json files must include runtime"
  )
  assert.equal(
    sharedPkg.exports?.["./node/*"],
    "./runtime/*.cjs",
    "packages/shared/package.json exports must expose ./node/* -> ./runtime/*.cjs"
  )
})

test("services/backend does not import any of the 10 extracted utilities from apps/desktop/src/services", () => {
  const backendFiles = collectCodeFiles(path.join(repoRoot, "services/backend"))
  const utilityAlt = SHARED_RUNTIME_MODULES.join("|")
  const invertedPattern = new RegExp(`apps/desktop/src/services/(?:${utilityAlt})(?:\\.js)?['"\`]`)

  const violations = []
  for (const filePath of backendFiles) {
    const content = fs.readFileSync(filePath, "utf8")
    const match = content.match(invertedPattern)
    if (match) {
      violations.push(`${path.relative(repoRoot, filePath)}: ${match[0]}`)
    }
  }
  assert.deepEqual(violations, [], `Found inverted desktop utility imports in services/backend: ${violations.join("; ")}`)
})

test("apps/desktop/src/services compatibility shims re-export identical symbol sets", () => {
  for (const name of SHARED_RUNTIME_MODULES) {
    const canonicalPath = path.join(repoRoot, "packages/shared/runtime", `${name}.cjs`)
    const shimPath = path.join(repoRoot, "apps/desktop/src/services", `${name}.js`)
    assert.equal(fs.existsSync(shimPath), true, `missing compatibility shim: ${shimPath}`)

    const canonicalKeys = Object.keys(require(canonicalPath)).sort()
    const shimKeys = Object.keys(require(shimPath)).sort()
    assert.deepEqual(
      shimKeys,
      canonicalKeys,
      `Shim ${name}.js exports [${shimKeys.join(", ")}] do not match canonical [${canonicalKeys.join(", ")}]`
    )
  }
})
