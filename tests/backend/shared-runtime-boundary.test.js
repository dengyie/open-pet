"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { test } = require("node:test")

const repoRoot = path.resolve(__dirname, "../..")

const SHARED_RUNTIME_SHIM_PAIRS = [
  // Wave 6-1 (10 modules in apps/desktop/src/services/)
  ["log-safety.cjs", "apps/desktop/src/services/log-safety.js"],
  ["json-file-utils.cjs", "apps/desktop/src/services/json-file-utils.js"],
  ["bounded-response-body.cjs", "apps/desktop/src/services/bounded-response-body.js"],
  ["creator-studio-repair-auth.cjs", "apps/desktop/src/services/creator-studio-repair-auth.js"],
  ["plugin-runtime-safety.cjs", "apps/desktop/src/services/plugin-runtime-safety.js"],
  ["plugin-process-support.cjs", "apps/desktop/src/services/plugin-process-support.js"],
  ["plugin-network-client.cjs", "apps/desktop/src/services/plugin-network-client.js"],
  ["provider-response-limits.cjs", "apps/desktop/src/services/provider-response-limits.js"],
  ["provider-owner-policy.cjs", "apps/desktop/src/services/provider-owner-policy.js"],
  ["provider-model-catalog.cjs", "apps/desktop/src/services/provider-model-catalog.js"],
  // Wave 7-1 (18 modules)
  ["plugin-manifest.cjs", "apps/desktop/src/services/plugins/manifest.js"],
  ["plugin-config-schema.cjs", "apps/desktop/src/services/plugins/config-schema.js"],
  ["service-process-tree.cjs", "apps/desktop/src/services/service-process-tree.js"],
  ["zip-archive-utils.cjs", "apps/desktop/src/services/zip-archive-utils.js"],
  ["plugin-github-import-service.cjs", "apps/desktop/src/services/plugin-github-import-service.js"],
  ["plugin-install-service.cjs", "apps/desktop/src/services/plugin-install-service.js"],
  ["bundled-plugin-sync-service.cjs", "apps/desktop/src/services/bundled-plugin-sync-service.js"],
  ["hatch-pet-agent-contracts.cjs", "apps/desktop/src/services/hatch-pet-agent-contracts.js"],
  ["pet-utterance-log-service.cjs", "apps/desktop/src/services/pet-utterance-log-service.js"],
  ["ai-action-orchestrator.cjs", "apps/desktop/src/services/ai-action-orchestrator.js"],
  ["behavior-orchestrator-service.cjs", "apps/desktop/src/services/behavior-orchestrator-service.js"],
  ["plugin-service-state.cjs", "apps/desktop/src/services/plugin-service-state.js"],
  ["control-center-adapters.cjs", "apps/desktop/src/services/control-center-adapters.js"],
  ["pet-pack-schema.cjs", "apps/desktop/src/pet/pet-pack/schema.js"],
  ["pet-pack-codex.cjs", "apps/desktop/src/pet/pet-pack/codex-pet.js"],
  ["pet-pack-loader.cjs", "apps/desktop/src/pet/pet-pack/loader.js"],
  ["sharp-compat.cjs", "apps/desktop/src/services/sharp-compat.js"],
  ["image-generation-model-service.cjs", "apps/desktop/src/services/image-generation-model-service.js"]
]

const ALLOWED_CREATOR_STUDIO_BACKEND_BRIDGES = [
  "services/backend/domains/ai/image-generation.js -> apps/desktop/src/services/video-generation-model-service.js",
  "services/backend/domains/creator/index.js -> apps/desktop/src/services/creator-workflow-service.js",
  "services/backend/index.js -> apps/desktop/src/services/hatch-pet-agent-service.js",
  "services/backend/index.js -> examples/plugins/creator-studio/lib/video-provider-capabilities.js"
].sort()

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

function findBackendExternalBridgeImports(backendFiles) {
  const matchedPairs = new Set()
  const staticSpecifierPatterns = [
    /\brequire(?:\.resolve)?\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
    /\bcreateRequire\s*\([^)]*\)\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
    /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)(['"`])([^'"`]+)\1/g,
    /(?:^|[;\n])\s*import\s+(['"`])([^'"`]+)\1/g,
    /\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g
  ]
  const dynamicExternalCallPattern = /\b(?:require(?:\.resolve)?|import)\s*\(([^)]*?(?:apps[/\\]desktop[/\\]|examples[/\\]plugins[/\\])[^)]*)\)/g

  for (const filePath of backendFiles) {
    const backendRel = path.relative(repoRoot, filePath).replace(/\\/g, "/")
    const source = fs.readFileSync(filePath, "utf8")

    for (const pattern of staticSpecifierPatterns) {
      pattern.lastIndex = 0
      let match
      while ((match = pattern.exec(source)) !== null) {
        const normalizedSpec = match[2].replace(/\\/g, "/")
        if (normalizedSpec.startsWith(".")) {
          const resolvedAbs = path.resolve(path.dirname(filePath), normalizedSpec)
          const resolvedRel = path.relative(repoRoot, resolvedAbs).replace(/\\/g, "/")
          if (resolvedRel.startsWith("apps/desktop/") || resolvedRel.startsWith("examples/plugins/")) {
            matchedPairs.add(`${backendRel} -> ${resolvedRel}`)
          }
        } else if (normalizedSpec.includes("apps/desktop/") || normalizedSpec.includes("examples/plugins/")) {
          matchedPairs.add(`${backendRel} -> ${normalizedSpec}`)
        }
      }
    }

    dynamicExternalCallPattern.lastIndex = 0
    let dynamicMatch
    while ((dynamicMatch = dynamicExternalCallPattern.exec(source)) !== null) {
      const argText = dynamicMatch[1].trim()
      if (/^(['"`])([^'"`]+)\1$/.test(argText)) continue
      matchedPairs.add(`${backendRel} -> dynamic(${argText.replace(/\s+/g, " ")})`)
    }
  }

  return [...matchedPairs].sort()
}

test("all 28 canonical shared runtime CJS modules are registered, exist, and load cleanly", () => {
  const runtimeDir = path.join(repoRoot, "packages/shared/runtime")
  const actualCjsFiles = fs.readdirSync(runtimeDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".cjs"))
    .map((entry) => entry.name)
    .sort()
  const registeredCjsFiles = SHARED_RUNTIME_SHIM_PAIRS.map(([canonicalFile]) => canonicalFile)

  assert.equal(SHARED_RUNTIME_SHIM_PAIRS.length, 28)
  assert.equal(new Set(registeredCjsFiles).size, 28, "duplicate canonical CJS entry in registry")
  assert.deepEqual(
    actualCjsFiles,
    [...registeredCjsFiles].sort(),
    "packages/shared/runtime/*.cjs files drifted from the 28-module registry"
  )

  for (const [canonicalFile] of SHARED_RUNTIME_SHIM_PAIRS) {
    const modulePath = path.join(runtimeDir, canonicalFile)
    assert.equal(fs.existsSync(modulePath), true, `missing canonical shared runtime module: ${modulePath}`)
    const loaded = require(modulePath)
    assert.ok(
      (typeof loaded === "object" || typeof loaded === "function") && loaded !== null,
      `expected object or function exports for ${canonicalFile}`
    )
    assert.ok(Object.keys(loaded).length > 0, `expected non-empty exports for ${canonicalFile}`)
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

test("services/backend only imports the exact 4 Creator-Studio-coupled bridges from apps/desktop/ or examples/plugins/", () => {
  const backendFiles = collectCodeFiles(path.join(repoRoot, "services/backend"))
  assert.ok(backendFiles.length > 0, "expected JS/MJS/CJS files under services/backend/")

  const matchedPairs = findBackendExternalBridgeImports(backendFiles)
  assert.deepEqual(
    matchedPairs,
    ALLOWED_CREATOR_STUDIO_BACKEND_BRIDGES,
    `services/backend/ external desktop/plugin bridge imports must match the exact 4-import Creator-Studio allowlist. Found: ${matchedPairs.join("; ")}`
  )
})

test("all 28 apps/desktop/src compatibility shims exist and re-export identical sorted keys", () => {
  for (const [canonicalFile, shimRelPath] of SHARED_RUNTIME_SHIM_PAIRS) {
    const canonicalPath = path.join(repoRoot, "packages/shared/runtime", canonicalFile)
    const shimPath = path.join(repoRoot, shimRelPath)
    assert.equal(fs.existsSync(shimPath), true, `missing compatibility shim: ${shimRelPath}`)

    const canonicalLoaded = require(canonicalPath)
    const shimLoaded = require(shimPath)
    assert.equal(
      typeof shimLoaded,
      typeof canonicalLoaded,
      `Shim ${shimRelPath} export type (${typeof shimLoaded}) does not match canonical ${canonicalFile} (${typeof canonicalLoaded})`
    )

    const canonicalKeys = Object.keys(canonicalLoaded).sort()
    const shimKeys = Object.keys(shimLoaded).sort()
    assert.deepEqual(
      shimKeys,
      canonicalKeys,
      `Shim ${shimRelPath} exports [${shimKeys.join(", ")}] do not match canonical ${canonicalFile} [${canonicalKeys.join(", ")}]`
    )
  }
})
