const test = require('node:test')
const assert = require('node:assert/strict')

test('cloneServiceStatus normalizes config logs through cloneServiceLogs', async () => {
  const { cloneServiceStatus } = await import('../../apps/control-center/src/lib/defaults.ts')

  assert.deepEqual(cloneServiceStatus({
    config: {
      enabled: true,
      host: '127.0.0.1',
      port: 4317,
      token: 'demo-token',
      logs: [
        {
          timestamp: '2026-06-29T00:00:01.000Z',
          method: 'POST',
          path: '/mcp',
          statusCode: '201',
          authorized: 1,
          remoteAddress: '127.0.0.1',
          error: null,
          ignored: 'internal'
        },
        {
          method: 'GET',
          statusCode: 'oops'
        }
      ],
      backendMode: 'local',
      sshAlias: 'resident-host',
      backendPort: 48330,
      hasRemoteSessionSecret: false
    },
    runtime: {
      enabled: true,
      host: '127.0.0.1',
      port: 4317,
      mcp: { activeSessions: 1, sessionTtlMs: 5000 }
    }
  }), {
    config: {
      enabled: true,
      host: '127.0.0.1',
      port: 4317,
      token: 'demo-token',
      logs: [
        {
          id: '2026-06-29T00:00:01.000Z-POST-/mcp-201',
          timestamp: '2026-06-29T00:00:01.000Z',
          method: 'POST',
          path: '/mcp',
          statusCode: 201,
          authorized: true,
          remoteAddress: '127.0.0.1',
          error: ''
        }
      ],
      backendMode: 'local',
      sshAlias: 'resident-host',
      backendPort: 48330,
      hasRemoteSessionSecret: false
    },
    runtime: {
      enabled: true,
      host: '127.0.0.1',
      port: 4317,
      mcp: { activeSessions: 1, sessionTtlMs: 5000 }
    }
  })
})

test('cloneServiceStatus leaves a missing remote SSH alias unconfigured', async () => {
  const { cloneServiceStatus } = await import('../../apps/control-center/src/lib/defaults.ts')
  assert.equal(cloneServiceStatus({ config: { backendMode: 'remote' } }).config.sshAlias, '')
})
