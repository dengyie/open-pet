const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const http = require('node:http')
const { mkdtemp, rm } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createSidecarRuntimeCoordinator } = require('../../apps/desktop/src/sidecar/runtime-coordinator')
const { connectRemoteBackend } = require('../../apps/desktop/src/sidecar/remote-backend')
const hostModule = import('../../services/backend/host.js')

class BackendChild extends EventEmitter {
	constructor(upstreamPort) {
		super()
		this.pid = 91_001
		this.exitCode = null
		this.upstreamPort = upstreamPort
	}

	send(envelope) {
		if (envelope?.body?.type === 'init') {
			setImmediate(() => this.emit('message', {
				v: 1,
				id: 'resident-ready',
				at: Date.now(),
				body: { type: 'ready', port: this.upstreamPort, apiVersion: 'v1', pid: this.pid, sessionToken: 'resident-session-token-for-integration', startupMs: 1 },
			}))
		}
		if (envelope?.body?.type === 'shutdown') this.exit(0)
	}

	kill() { this.exit(0) }

	exit(code) {
		if (this.exitCode !== null) return
		this.exitCode = code
		setImmediate(() => this.emit('exit', code, null))
	}
}

async function startResidentHost(t, expectedSecret) {
	const { createBackendHost } = await hostModule
	const root = await mkdtemp(path.join(os.tmpdir(), 'openpet-resident-session-auth-'))
	const upstream = http.createServer((_request, response) => {
		response.writeHead(200, { 'content-type': 'application/json' })
		response.end(JSON.stringify({ ok: true }))
	})
	const upstreamAddress = await new Promise((resolve) => upstream.listen(0, '127.0.0.1', () => resolve(upstream.address())))
	const child = new BackendChild(upstreamAddress.port)
	const host = createBackendHost({
		port: 0,
		bridgePort: 48_357,
		backendPort: 48_358,
		dataDir: path.join(root, 'data'),
		providerKeysFile: path.join(root, 'data', 'provider-keys.json'),
		residentBackend: true,
		sessionSecret: expectedSecret,
		startupTimeoutMs: 1000,
		fork: () => child,
	})
	const address = await host.listen()
	t.after(async () => {
		await host.close()
		await new Promise((resolve) => upstream.close(resolve))
		await rm(root, { recursive: true, force: true })
	})
	return address
}

for (const scenario of [
	{ name: 'accepts', storedSecret: 'expected-resident-secret', expectedStatus: 'ready' },
	{ name: 'rejects', storedSecret: 'wrong-resident-secret', expectedStatus: 'degraded' },
]) {
	test(`coordinator-to-resident-host handshake ${scenario.name} the Shell-owned credential`, async (t) => {
		const address = await startResidentHost(t, 'expected-resident-secret')
		const sshChildren = []
		const sessionRequests = []
		const coordinator = createSidecarRuntimeCoordinator({
			getRemoteBackend: () => ({ sshAlias: 'resident-host', hostPort: 48_330 }),
			secretService: { getSecretValue: (id) => id === 'remote-backend.session' ? scenario.storedSecret : '' },
			connectRemoteBackend: (options) => connectRemoteBackend({
				...options,
				fetchImpl: (url, requestOptions) => {
					const pathname = new URL(url).pathname
					if (pathname === '/__openpet/session') sessionRequests.push(requestOptions)
					return fetch(`http://127.0.0.1:${address.port}${pathname}`, requestOptions)
				},
				spawnImpl: () => {
					const child = new EventEmitter()
					child.pid = 92_001 + sshChildren.length
					child.kill = (signal) => {
						child.killedWith = signal
						setImmediate(() => child.emit('exit', 0, signal))
					}
					sshChildren.push(child)
					return child
				},
			}),
			logger: { info() {}, warn() {}, error() {} },
		})

		const backend = await coordinator.start()
		assert.equal(coordinator.getState().status, scenario.expectedStatus)
		if (scenario.expectedStatus === 'ready') {
			assert.match(backend?.sessionToken, /^[a-f0-9]{64}$/)
			assert.notEqual(backend?.sessionToken, 'resident-session-token-for-integration')
			assert.equal(sessionRequests[0]?.headers?.authorization, 'Bearer expected-resident-secret')
			assert.equal(sessionRequests[0]?.body.includes('expected-resident-secret'), false)
			const attachedHealth = await fetch(`http://127.0.0.1:${address.port}/api/v1/health`, {
				headers: { authorization: `Bearer ${backend.sessionToken}` },
			})
			assert.equal(attachedHealth.status, 200)
			await coordinator.stop()
			const revokedHealth = await fetch(`http://127.0.0.1:${address.port}/api/v1/health`, {
				headers: { authorization: `Bearer ${backend.sessionToken}` },
			})
			assert.equal(revokedHealth.status, 401)
			const revokedHeartbeat = await fetch(`http://127.0.0.1:${address.port}/__openpet/heartbeat`, {
				method: 'POST',
				headers: { authorization: `Bearer ${backend.sessionToken}` },
			})
			assert.equal(revokedHeartbeat.status, 401)
		} else {
			assert.equal(backend, null)
			assert.equal(coordinator.getBackend(), null)
			assert.equal(sessionRequests[0]?.headers?.authorization, 'Bearer wrong-resident-secret')
			assert.equal(sshChildren[0].killedWith, 'SIGTERM')
			await coordinator.stop()
		}
	})
}
