"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")

const ROOT = path.resolve(__dirname, "../..")

function countLines(relativePath) {
	return fs.readFileSync(path.join(ROOT, relativePath), "utf8").split(/\r?\n/).length
}

test("wave10 modularized monoliths stay under strict LOC budgets and preserve acyclic exports", async () => {
	const budgets = [
		["apps/desktop/src/windows/pet-bubble-chat-window.js", 750, "apps/desktop/src/windows/pet-bubble-chat", /\.\.\/pet-bubble-chat-window/, ["createPetBubbleChatWindowManager"]],
		["apps/control-center/src/hooks/useAiPane.ts", 650, "apps/control-center/src/hooks/ai", /\.\.\/useAiPane/, null],
		["services/backend/domains/ai/talk.js", 950, "services/backend/domains/ai/talk", /\.\.\/talk(?:\.js)?/, ["createAiTalkService", "FALLBACK_PERSONA", "compilePersonaPrompt", "compileSystemPrompt", "mergePersona"]],
		["services/backend/domains/ai/provider.js", 850, "services/backend/domains/ai/provider", /\.\.\/provider(?:\.js)?/, ["createAiService", "DEFAULT_AI_CONFIG", "parseChatResult", "parseNamedToolCall", "getBehaviorToolDefinition"]],
	]

	for (const [entryFile, maxLines, helperDir, forbiddenParentImportRe, expectedExports] of budgets) {
		const loc = countLines(entryFile)
		assert.ok(loc <= maxLines, `${entryFile} exceeded Wave 10 LOC budget: ${loc} > ${maxLines}`)

		const helperEntries = fs.readdirSync(path.join(ROOT, helperDir)).filter((name) => /\.(js|ts)$/.test(name))
		assert.ok(helperEntries.length >= 4, `${helperDir} expected extracted submodules, got ${helperEntries.length}`)

		for (const fileName of helperEntries) {
			const content = fs.readFileSync(path.join(ROOT, helperDir, fileName), "utf8")
			assert.doesNotMatch(content, forbiddenParentImportRe, `${helperDir}/${fileName} must not import parent module`)
		}

		if (expectedExports) {
			const mod = entryFile.startsWith("services/")
				? await import(pathToFileURL(path.join(ROOT, entryFile)).href)
				: require(path.join(ROOT, entryFile))
			for (const exportName of expectedExports) {
				assert.notEqual(mod[exportName], undefined, `${entryFile} missing export ${exportName}`)
			}
		}
	}

	const bubbleChatHelpers = fs.readdirSync(path.join(ROOT, "apps/desktop/src/windows/pet-bubble-chat")).filter((name) => name.endsWith(".js") && name !== "renderer.js")
	for (const fileName of bubbleChatHelpers) {
		const content = fs.readFileSync(path.join(ROOT, "apps/desktop/src/windows/pet-bubble-chat", fileName), "utf8")
		assert.doesNotMatch(content, /require\(['"]electron['"]\)/, `pet-bubble-chat/${fileName} must stay free of electron imports`)
	}
})

test("wave10 packaged evidence orchestrators isolate OPENPET_USER_DATA_DIR and clean up auto-created profiles", async (t) => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-iso-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const fakeApp = path.join(tmpRoot, "OpenPet.exe")
	const fakePluginSource = path.join(tmpRoot, "plugin-fixture")
	fs.writeFileSync(fakeApp, "stub")
	fs.mkdirSync(fakePluginSource, { recursive: true })

	const runnerSpecs = [
		{
			scriptPath: "scripts/run-packaged-plugin-cleanup-evidence.js",
			outputFile: "packaged-plugin-cleanup-runtime.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir, pluginSource: fakePluginSource, pluginId: "openpet.cleanup-evidence-fixture", hostApp: "OpenPet.exe", now: () => new Date("2026-12-08T10:00:00Z") }),
		},
		{
			scriptPath: "scripts/run-packaged-creator-studio-evidence.js",
			outputFile: "packaged-creator-studio-runtime.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir, backend: "fixture" }),
		},
		{
			scriptPath: "scripts/run-packaged-creator-studio-ui-e2e.js",
			outputFile: "packaged-creator-studio-ui-e2e.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir, backend: "fixture" }),
		},
		{
			scriptPath: "scripts/run-packaged-create-ui-smoke.js",
			outputFile: "packaged-create-ui-smoke.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir }),
		},
	]

	for (const spec of runnerSpecs) {
		const mod = require(path.join(ROOT, spec.scriptPath))
		assert.equal(typeof mod.defaultOrchestratePackagedApp, "function", `${spec.scriptPath} must export defaultOrchestratePackagedApp`)

		const autoDir = path.join(tmpRoot, `${path.basename(spec.scriptPath)}-auto`)
		fs.mkdirSync(autoDir, { recursive: true })
		let capturedAutoEnv = null
		await mod.defaultOrchestratePackagedApp({
			appPath: fakeApp,
			...spec.buildExtraArgs(autoDir),
			env: {},
			spawnImpl: (_exe, _args, opts) => {
				capturedAutoEnv = opts.env
				fs.writeFileSync(path.join(autoDir, spec.outputFile), JSON.stringify({ ok: true }))
				return { pid: 99999, kill: () => {} }
			},
		})
		assert.ok(capturedAutoEnv?.OPENPET_USER_DATA_DIR, `${spec.scriptPath} must populate OPENPET_USER_DATA_DIR when unset`)
		assert.equal(fs.existsSync(capturedAutoEnv.OPENPET_USER_DATA_DIR), false, `${spec.scriptPath} must remove auto-created OPENPET_USER_DATA_DIR on exit`)
		assert.equal(fs.readdirSync(autoDir).some((entry) => entry.startsWith("user-data-")), false, `${spec.scriptPath} must not leave user-data-* in archiveDir`)

		const callerOwnedProfile = path.join(tmpRoot, `${path.basename(spec.scriptPath)}-explicit-profile`)
		fs.mkdirSync(callerOwnedProfile, { recursive: true })
		const explicitDir = path.join(tmpRoot, `${path.basename(spec.scriptPath)}-explicit`)
		fs.mkdirSync(explicitDir, { recursive: true })
		let capturedExplicitEnv = null
		await mod.defaultOrchestratePackagedApp({
			appPath: fakeApp,
			...spec.buildExtraArgs(explicitDir),
			env: { OPENPET_USER_DATA_DIR: callerOwnedProfile },
			spawnImpl: (_exe, _args, opts) => {
				capturedExplicitEnv = opts.env
				fs.writeFileSync(path.join(explicitDir, spec.outputFile), JSON.stringify({ ok: true }))
				return { pid: 99998, kill: () => {} }
			},
		})
		assert.equal(capturedExplicitEnv?.OPENPET_USER_DATA_DIR, path.resolve(callerOwnedProfile))
		assert.equal(fs.existsSync(callerOwnedProfile), true, `${spec.scriptPath} must preserve caller-supplied OPENPET_USER_DATA_DIR`)
	}
})
