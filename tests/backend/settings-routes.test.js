"use strict"

const assert = require("node:assert/strict")
const { createServer } = require("node:http")
const { before, describe, it } = require("node:test")

let createRouter
let middleware
let settingsRoutes
let ApiError

before(async () => {
	;({ createRouter } = await import("../../services/backend/http/router.js"))
	middleware = await import("../../services/backend/http/middleware.js")
	;({ ApiError } = middleware)
	settingsRoutes = await import("../../services/backend/routes/settings.js")
})

function createStore(extraValues = {}) {
	let current = {
		version: 3,
		values: {
			"pet.scale": 1,
			apiKey: "sk-plain",
			apiKeyRef: "ai.default",
			localHttp: { token: "secret-token" },
			secretTokens: ["array-secret"],
			...extraValues,
		},
	}
	return {
		read: () => structuredClone(current),
		patch({ ifVersion, patch }) {
			if (ifVersion !== current.version) {
				throw new ApiError("CONFLICT", "版本已变化", {
					details: { currentVersion: current.version },
				})
			}
			const changedPaths = Object.keys(patch).filter((key) => current.values[key] !== patch[key])
			if (changedPaths.length > 0) {
				current = { version: current.version + 1, values: { ...current.values, ...patch } }
			}
			return { version: current.version, changedPaths }
		},
	}
}

async function withServer(run, commands, extras = {}) {
	const router = createRouter({ basePath: "/api/v1" })
	const store = createStore(extras.extraValues)
	const events = []
	router.use(middleware.requestId())
	router.use(middleware.errorBoundary())
	router.use(middleware.loopbackOnly())
	router.use(middleware.jsonBody())
	settingsRoutes.registerSettingsRoutes({ router, store, commands, emit: (...event) => events.push(event), ...extras })
	const server = createServer((req, res) => void router.handle(req, res))
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	try {
		await run({ url: `http://127.0.0.1:${server.address().port}/api/v1`, router, events })
	} finally {
		await new Promise((resolve) => server.close(resolve))
	}
}

function jsonRequest(url, init) {
	return fetch(url, {
		...init,
		headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
	})
}

describe("T10 settings routes", () => {
	it("registers the complete Settings route surface", () => {
		const router = createRouter({ basePath: "/api/v1" })
		settingsRoutes.registerSettingsRoutes({ router, store: createStore() })
		assert.deepEqual(router.routes(), settingsRoutes.SETTINGS_ROUTES_LIST.map((route) => {
			const [method, path] = route.split(" ")
			return `${method} /api/v1${path}`
		}))
		assert.equal(router.routes().length, 10)
	})

	it("serves its schema and requires the Shell owner for native commands", async () => {
		await withServer(async ({ url }) => {
			const schema = await fetch(url + "/settings/schema")
			assert.equal(schema.status, 200)
			assert.deepEqual((await schema.json()).data, settingsRoutes.SETTINGS_SCHEMA)
			const unavailable = await jsonRequest(url + "/settings/cursor/import", { method: "POST", body: "{}" })
			assert.equal(unavailable.status, 503)
			assert.equal((await unavailable.json()).error.code, "BACKEND_UNAVAILABLE")
		})
	})

	it("validates scale preview and returns the Shell-settled scale", async () => {
		const calls = []
		await withServer(async ({ url }) => {
			const invalid = await jsonRequest(url + "/settings/preview-scale", { method: "POST", body: JSON.stringify({ scale: 1.6 }) })
			assert.equal(invalid.status, 400)
			assert.deepEqual(calls, [])
			const valid = await jsonRequest(url + "/settings/preview-scale", { method: "POST", body: JSON.stringify({ scale: 1.25 }) })
			assert.equal(valid.status, 200)
			assert.deepEqual((await valid.json()).data, { scale: 1.25 })
			assert.deepEqual(calls, [1.25])
		}, { previewScale: async (scale) => { calls.push(scale); return { scale } } })
	})

	it("validates the imported cursor DTO and preserves picker cancellation", async () => {
		const cursor = {
			id: "cursor-test", type: "custom", source: "uploaded", name: "Test", enabled: true,
			assetPath: "/user-data/cursors/test.png", assetUrl: "file:///user-data/cursors/test.png",
			fileName: "test.png", width: 32, height: 32, byteSize: 120, hotspotX: 16, hotspotY: 16,
			createdAt: "2026-10-09T00:00:00.000Z",
		}
		await withServer(async ({ url }) => {
			const imported = await jsonRequest(url + "/settings/cursor/import", { method: "POST", body: "{}" })
			assert.equal(imported.status, 200)
			assert.deepEqual((await imported.json()).data, { canceled: false, cursor })
		}, { importCursor: async () => ({ canceled: false, cursor }) })
		await withServer(async ({ url }) => {
			const canceled = await jsonRequest(url + "/settings/cursor/import", { method: "POST", body: "{}" })
			assert.equal(canceled.status, 200)
			assert.deepEqual((await canceled.json()).data, { canceled: true })
		}, { importCursor: async () => ({ canceled: true }) })
	})

	it("reads and patches with optimistic locking and emits only real changes", async () => {
		await withServer(async ({ url, events }) => {
			const read = await fetch(url + "/settings")
			assert.equal(read.status, 200)
			assert.deepEqual((await read.json()).data, { version: 3, values: { "pet.scale": 1, apiKeyRef: "ai.default", localHttp: {} } })
			const patch = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 3, patch: { "pet.scale": 1.25 } }),
			})
			assert.equal(patch.status, 200)
			assert.deepEqual((await patch.json()).data, { version: 4, changedPaths: ["pet.scale"] })
			assert.deepEqual(events, [["settings.changed", { paths: ["pet.scale"], version: 4 }]])
			const noop = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 4, patch: { "pet.scale": 1.25 } }),
			})
			assert.deepEqual((await noop.json()).data, { version: 4, changedPaths: [] })
			assert.equal(events.length, 1)
		})
	})

	it("returns conflict details and rejects invalid patch paths", async () => {
		await withServer(async ({ url }) => {
			const conflict = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 2, patch: { "pet.scale": 2 } }),
			})
			assert.equal(conflict.status, 409)
			assert.equal((await conflict.json()).error.details.currentVersion, 3)
			const invalid = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 3, patch: { "__proto__.polluted": true } }),
			})
			assert.equal(invalid.status, 400)
			assert.equal((await invalid.json()).error.code, "VALIDATION_FAILED")
		})
	})

	it("rejects home-anchor persistence from every HTTP client", async () => {
		const router = createRouter({ basePath: "/api/v1" })
		const store = createStore()
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use(middleware.loopbackOnly())
		router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
		router.use(middleware.jsonBody())
		settingsRoutes.registerSettingsRoutes({ router, store })
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const url = `http://127.0.0.1:${server.address().port}/api/v1/settings`
			const init = { method: "PATCH", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ ifVersion: 3, patch: { "petBehavior.home.anchor": { displayId: "display", x: 1, y: 2 } } }) }
			const untrusted = await fetch(url, init)
			assert.equal(untrusted.status, 403)
			const forged = await fetch(url, { ...init, headers: { ...init.headers, "x-client": "pet-window" } })
			assert.equal(forged.status, 403)
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("awaits the Shell host result before publishing a settled settings event and rolls back new paths", async () => {
		const router = createRouter({ basePath: "/api/v1" })
		const store = createStore()
		const events = []
		let releaseHost
		const hostStarted = new Promise((resolve) => { releaseHost = resolve })
		let hostCalls = 0
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use(middleware.loopbackOnly())
		router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
		router.use(middleware.jsonBody())
		settingsRoutes.registerSettingsRoutes({
			router, store, emit: (...event) => events.push(event),
			awaitHostApply: async () => { hostCalls += 1; await hostStarted; throw new Error("native helper failed") }
		})
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const url = `http://127.0.0.1:${server.address().port}/api/v1/settings`
			const responsePromise = fetch(url, { method: "PATCH", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ ifVersion: 3, patch: { scale: 1.5, walkSpeed: 4 } }) })
			await new Promise((resolve) => setTimeout(resolve, 10))
			assert.equal(hostCalls, 1)
			assert.equal(events.length, 0)
			releaseHost()
			const response = await responsePromise
			assert.equal(response.status, 503)
			assert.equal(events.length, 0)
			const restored = store.read().values
			assert.equal(restored.scale, undefined)
			assert.equal(restored.walkSpeed, undefined)
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("serializes HTTP settlement with trusted normalization and publishes only the final version", async () => {
		const router = createRouter({ basePath: "/api/v1" })
		const store = createStore()
		const events = []
		const coordinator = settingsRoutes.createSettingsMutationCoordinator({ emit: (...event) => events.push(event) })
		let hostDone
		const hostStarted = new Promise((resolve) => { hostDone = resolve })
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use(middleware.loopbackOnly())
		router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
		router.use(middleware.jsonBody())
		settingsRoutes.registerSettingsRoutes({
			router, store, emit: (...event) => events.push(event), mutationCoordinator: coordinator,
			awaitHostApply: async ({ version }) => {
				await coordinator.runTrusted(async () => {
					const trusted = store.patch({ ifVersion: version, patch: { "petBehavior.home.anchor": { displayId: "display", x: 1, y: 2 } } })
					coordinator.publish("settings.changed", { paths: trusted.changedPaths, version: trusted.version })
				})
				await hostStarted
			}
		})
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const url = `http://127.0.0.1:${server.address().port}/api/v1/settings`
			const responsePromise = fetch(url, { method: "PATCH", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ ifVersion: 3, patch: { scale: 1.5 } }) })
			await new Promise((resolve) => setTimeout(resolve, 10))
			assert.equal(events.length, 0)
			hostDone()
			const response = await responsePromise
			assert.equal(response.status, 200)
			assert.deepEqual((await response.json()).data, { version: 5, changedPaths: ["scale"] })
			assert.deepEqual(events, [["settings.changed", { paths: ["scale", "petBehavior.home.anchor"], version: 5 }]])
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("rolls back the HTTP change after a trusted mutation during a rejected host apply", async () => {
		const router = createRouter({ basePath: "/api/v1" })
		const store = createStore()
		const events = []
		const coordinator = settingsRoutes.createSettingsMutationCoordinator({ emit: (...event) => events.push(event) })
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use(middleware.loopbackOnly())
		router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
		router.use(middleware.jsonBody())
		settingsRoutes.registerSettingsRoutes({
			router, store, emit: (...event) => events.push(event), mutationCoordinator: coordinator,
			awaitHostApply: async ({ version }) => {
				await coordinator.runTrusted(async () => {
					const trusted = store.patch({ ifVersion: version, patch: { "petBehavior.home.anchor": { displayId: "display", x: 1, y: 2 } } })
					coordinator.publish("settings.changed", { paths: trusted.changedPaths, version: trusted.version })
				})
				throw new Error("native helper failed")
			}
		})
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const url = `http://127.0.0.1:${server.address().port}/api/v1/settings`
			const response = await fetch(url, { method: "PATCH", headers: { authorization: "Bearer session", "content-type": "application/json" }, body: JSON.stringify({ ifVersion: 3, patch: { scale: 1.5 } }) })
			assert.equal(response.status, 503)
			assert.equal(store.read().values.scale, undefined)
			assert.deepEqual(store.read().values["petBehavior.home.anchor"], { displayId: "display", x: 1, y: 2 })
			assert.deepEqual(events, [["settings.changed", { paths: ["petBehavior.home.anchor"], version: 6 }]])
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("does not expose an HTTP transient value to GET while host apply is pending", async () => {
		const router = createRouter({ basePath: "/api/v1" })
		const store = createStore()
		let releaseHost
		const hostStarted = new Promise((resolve) => { releaseHost = resolve })
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use(middleware.loopbackOnly())
		router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
		router.use(middleware.jsonBody())
		settingsRoutes.registerSettingsRoutes({
			router, store,
			awaitHostApply: async () => hostStarted,
		})
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const url = `http://127.0.0.1:${server.address().port}/api/v1/settings`
			const patchPromise = jsonRequest(url, {
				method: "PATCH", headers: { authorization: "Bearer session" },
				body: JSON.stringify({ ifVersion: 3, patch: { scale: 1.5 } }),
			})
			await new Promise((resolve) => setTimeout(resolve, 10))
			const getPromise = fetch(url, { headers: { authorization: "Bearer session" } })
			const pending = await Promise.race([
				getPromise.then(() => false),
				new Promise((resolve) => setTimeout(() => resolve(true), 10)),
			])
			assert.equal(pending, true)
			releaseHost()
			assert.equal((await patchPromise).status, 200)
			assert.deepEqual((await (await getPromise).json()).data.values, {
				"pet.scale": 1, scale: 1.5, apiKeyRef: "ai.default", localHttp: {},
			})
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("returns a restored snapshot to GET after host apply rejects", async () => {
		const router = createRouter({ basePath: "/api/v1" })
		const store = createStore()
		let releaseHost
		const hostStarted = new Promise((resolve) => { releaseHost = resolve })
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use(middleware.loopbackOnly())
		router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
		router.use(middleware.jsonBody())
		settingsRoutes.registerSettingsRoutes({
			router, store,
			awaitHostApply: async () => { await hostStarted; throw new Error("native helper failed") },
		})
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const url = `http://127.0.0.1:${server.address().port}/api/v1/settings`
			const patchPromise = jsonRequest(url, {
				method: "PATCH", headers: { authorization: "Bearer session" },
				body: JSON.stringify({ ifVersion: 3, patch: { scale: 1.5 } }),
			})
			await new Promise((resolve) => setTimeout(resolve, 10))
			const getPromise = fetch(url, { headers: { authorization: "Bearer session" } })
			const pending = await Promise.race([
				getPromise.then(() => false),
				new Promise((resolve) => setTimeout(() => resolve(true), 10)),
			])
			assert.equal(pending, true)
			releaseHost()
			assert.equal((await patchPromise).status, 503)
			assert.deepEqual((await (await getPromise).json()).data.values, { "pet.scale": 1, apiKeyRef: "ai.default", localHttp: {} })
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("redacts live2d.cubismCorePath, blocks direct PATH writes, and validates rigWorker settings", async () => {
		await withServer(async ({ url }) => {
			const snapshot = await (await fetch(url + "/settings")).json()
			assert.equal(snapshot.data.values.live2d.cubismCorePath, undefined)
			assert.equal(JSON.stringify(snapshot).includes("/Users/private"), false)

			const blocked = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 3, patch: { "live2d.cubismCorePath": "/tmp/evil.js" } }),
			})
			assert.equal(blocked.status, 403)

			const badUrl = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 3, patch: { "rigWorker.seeThroughUrl": "file:///etc/passwd" } }),
			})
			assert.equal(badUrl.status, 400)

			const badBackend = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 3, patch: { "rigWorker.backend": "arbitrary" } }),
			})
			assert.equal(badBackend.status, 400)

			const valid = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({
					ifVersion: 3,
					patch: {
						"live2d.enabled": false,
						"rigWorker.backend": "see-through-http",
						"rigWorker.seeThroughUrl": "http://127.0.0.1:8787/",
						"rigWorker.timeoutMs": 90000,
					},
				}),
			})
			assert.equal(valid.status, 200)
		}, undefined, { extraValues: { live2d: { enabled: true, cubismCorePath: "/Users/private/live2dcubismcore.min.js" } } })
	})

	it("handles Live2D core status/pick/clear without leaking paths", async () => {
		let state = { configured: false, fileName: "" }
		await withServer(async ({ url }) => {
			const initial = await (await fetch(url + "/settings/live2d-core")).json()
			assert.deepEqual(initial.data, { configured: false, fileName: "" })

			const picked = await jsonRequest(url + "/settings/live2d-core", {
				method: "POST",
				body: JSON.stringify({ operation: "pick" }),
			})
			assert.equal(picked.status, 200)
			assert.deepEqual((await picked.json()).data, { canceled: false, configured: true, fileName: "live2dcubismcore.min.js" })

			const cleared = await jsonRequest(url + "/settings/live2d-core", {
				method: "POST",
				body: JSON.stringify({ operation: "clear" }),
			})
			assert.equal(cleared.status, 200)
			assert.deepEqual((await cleared.json()).data, { configured: false, fileName: "" })

			const invalidOp = await jsonRequest(url + "/settings/live2d-core", {
				method: "POST",
				body: JSON.stringify({ operation: "delete-all" }),
			})
			assert.equal(invalidOp.status, 400)
		}, {
			getLive2dCore: async () => state,
			pickCubismCore: async () => {
				state = { configured: true, fileName: "live2dcubismcore.min.js" }
				return { canceled: false, ...state }
			},
			clearCubismCore: async () => {
				state = { configured: false, fileName: "" }
				return state
			},
		})
	})

	it("manages rig-worker bearer token in SecretService and probes worker /health without leaking token", async () => {
		let storedToken = ""
		const secrets = {
			get: () => storedToken,
			set: async (_id, token) => {
				storedToken = token
				return { configured: true, maskedTail: "…" + token.slice(-4) }
			},
			clear: async () => {
				storedToken = ""
				return { configured: false, maskedTail: "" }
			},
			sanitizeLogValue: (val) => (storedToken ? String(val).split(storedToken).join("[REDACTED]") : val),
		}
		const worker = createServer((req, res) => {
			if (req.url === "/health" && req.headers.authorization === "Bearer worker-secret-9988") {
				res.writeHead(200, { "content-type": "application/json" })
				res.end(JSON.stringify({ ok: true, engine: "see-through", device: "cuda:0", vramMb: 12288, mode: "live2d" }))
				return
			}
			res.writeHead(401, { "content-type": "application/json" })
			res.end(JSON.stringify({ ok: false }))
		})
		await new Promise((resolve) => worker.listen(0, "127.0.0.1", resolve))
		try {
			const workerUrl = `http://127.0.0.1:${worker.address().port}`
			await withServer(async ({ url }) => {
				const putToken = await jsonRequest(url + "/settings/rig-worker/token", {
					method: "PUT",
					body: JSON.stringify({ token: "worker-secret-9988" }),
				})
				assert.equal(putToken.status, 200)
				assert.deepEqual((await putToken.json()).data, { configured: true, maskedTail: "…9988" })
				const activeSettings = await (await fetch(url + "/settings")).json()
				assert.equal(activeSettings.data.values.rigWorker.hasToken, true)
				assert.equal(JSON.stringify(activeSettings).includes("worker-secret-9988"), false)

				const probeOk = await jsonRequest(url + "/settings/rig-worker/test", {
					method: "POST",
					body: JSON.stringify({ seeThroughUrl: workerUrl }),
				})
				assert.equal(probeOk.status, 200)
				const okPayload = await probeOk.json()
				assert.equal(okPayload.data.ok, true)
				assert.equal(okPayload.data.hasToken, true)
				assert.equal(okPayload.data.engine, "see-through")
				assert.equal(okPayload.data.device, "cuda:0")
				assert.equal(okPayload.data.vramMb, 12288)
				assert.equal(JSON.stringify(okPayload).includes("worker-secret-9988"), false)

				const delToken = await jsonRequest(url + "/settings/rig-worker/token", { method: "DELETE" })
				assert.equal(delToken.status, 200)
				assert.deepEqual((await delToken.json()).data, { configured: false, maskedTail: "" })

				const probeUnauth = await jsonRequest(url + "/settings/rig-worker/test", {
					method: "POST",
					body: JSON.stringify({ seeThroughUrl: workerUrl }),
				})
				assert.equal(probeUnauth.status, 200)
				assert.equal((await probeUnauth.json()).data.ok, false)
				const settingsSnapshot = await (await fetch(url + "/settings")).json()
				assert.equal(JSON.stringify(settingsSnapshot).includes("worker-secret-9988"), false)
			}, undefined, { secrets })
		} finally {
			await new Promise((resolve) => worker.close(resolve))
		}
	})

	it("Wave 24: validates live2d.packPresets and supports null deletion semantics", async () => {
		await withServer(async ({ url }) => {
			const okRes = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({
					ifVersion: 3,
					patch: {
						"live2d.packPresets": {
							"hero-pack": { camera: { zoom: 9, offsetX: -0.2, offsetY: 0.3 }, facing: -1, posture: "sitting" },
							"old-pack": null,
						},
					},
				}),
			})
			assert.equal(okRes.status, 200)
			const readRes = await (await fetch(url + "/settings")).json()
			assert.deepEqual(readRes.data.values["live2d.packPresets"], {
				"hero-pack": { camera: { zoom: 2.5, offsetX: -0.2, offsetY: 0.3 }, facing: -1, posture: "sitting" },
			})

			const badId = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 4, patch: { "live2d.packPresets": { "../escape": { facing: 1 } } } }),
			})
			assert.equal(badId.status, 400)
			assert.equal((await badId.json()).error.code, "VALIDATION_FAILED")

			const badProto = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: '{"ifVersion":4,"patch":{"live2d.packPresets":{"__proto__":{"facing":1}}}}',
			})
			assert.equal(badProto.status, 400)

			const badType = await jsonRequest(url + "/settings", {
				method: "PATCH",
				body: JSON.stringify({ ifVersion: 4, patch: { "live2d.packPresets": [] } }),
			})
			assert.equal(badType.status, 400)
		})
	})
})
