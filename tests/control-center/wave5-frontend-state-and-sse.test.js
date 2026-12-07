'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { describe, it } = require('node:test')

const rootDir = path.resolve(__dirname, '../..')
const readSource = (relPath) => fs.readFileSync(path.join(rootDir, relPath), 'utf8')

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const settle = async () => {
  for (let i = 0; i < 16; i += 1) await Promise.resolve()
}

describe('Wave 4A: SSE topic filtering & resync policy', () => {
  it('filters unrelated system events while delivering domain and resync events', async () => {
    const { SseManager, shouldDeliverSseEvent, shouldRefreshOnSseEvent } = await import(
      '../../apps/control-center/src/hooks/useSse.ts'
    )

    assert.equal(shouldDeliverSseEvent([], { event: 'backend.degraded', topic: 'system', data: {} }), false)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'settings.changed', topic: 'settings', data: {} }), true)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'backend.degraded', topic: 'system', data: { reason: 'slow' } }), false)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'backend.shutting-down', topic: 'system', data: {} }), false)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'system.jobs-recovered', topic: 'system', data: {} }), false)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'system.events-dropped', topic: 'system', data: { topic: 'jobs', dropped: 2 } }), false)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'system.events-dropped', topic: 'system', data: { topic: 'settings', dropped: 2 } }), true)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'system.events-dropped', topic: 'system', data: { topic: 'system', dropped: 1 } }), true)
    assert.equal(shouldDeliverSseEvent(['settings'], { event: 'system.resync', topic: 'system', data: {} }), true)

    assert.equal(shouldRefreshOnSseEvent('jobs', { lastEventName: null, lastEventTopic: null, lastEventData: null }), false)
    assert.equal(shouldRefreshOnSseEvent('jobs', { lastEventName: 'backend.degraded', lastEventTopic: 'system', lastEventData: {} }), false)
    assert.equal(shouldRefreshOnSseEvent('jobs', { lastEventName: 'system.jobs-recovered', lastEventTopic: 'system', lastEventData: {} }), true)
    assert.equal(shouldRefreshOnSseEvent('jobs', { lastEventName: 'system.resync', lastEventTopic: 'system', lastEventData: {} }), true)
    assert.equal(shouldRefreshOnSseEvent('jobs', { lastEventName: 'job.progress', lastEventTopic: 'jobs', lastEventData: {} }), true)

    const manager = new SseManager()
    const settingsEvents = []
    const jobsEvents = []
    const emptyEvents = []
    const ssePayload = [
      'id: 1\nevent: backend.degraded\ndata: {"reason":"overloaded"}\n\n',
      'id: 2\nevent: backend.shutting-down\ndata: {}\n\n',
      'id: 3\nevent: system.jobs-recovered\ndata: {"interrupted":[],"requeued":["j1"]}\n\n',
      'id: 4\nevent: system.events-dropped\ndata: {"topic":"jobs","dropped":3,"since":"2026-01-01T00:00:00Z"}\n\n',
      'id: 5\nevent: system.resync\ndata: {}\n\n',
      'id: 6\nevent: settings.changed\ndata: {"paths":["scale"],"version":2}\n\n',
      'id: 7\nevent: job.progress\ndata: {"jobId":"j1"}\n\n',
    ].join('')

    let holdOpen
    manager.configure({
      getBackend: () => ({ baseUrl: 'http://127.0.0.1:4321/api/v1', sessionToken: 'test-token' }),
      fetchImpl: async () => {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(ssePayload))
            holdOpen = () => controller.close()
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      },
      setTimeout: () => 0,
      clearTimeout: () => {},
    })

    const stopSettings = manager.subscribe(['settings'], (event) => settingsEvents.push(event.event), () => {})
    const stopJobs = manager.subscribe(['jobs'], (event) => jobsEvents.push(event.event), () => {})
    const stopEmpty = manager.subscribe([], (event) => emptyEvents.push(event.event), () => {})

    await settle()
    stopEmpty()
    stopJobs()
    stopSettings()
    manager.stop()
    try { holdOpen?.() } catch {}

    assert.deepEqual(settingsEvents, ['system.resync', 'settings.changed'])
    assert.deepEqual(jobsEvents, ['system.jobs-recovered', 'system.events-dropped', 'system.resync', 'job.progress'])
    assert.deepEqual(emptyEvents, [])
  })

  it('wires shouldRefreshOnSseEvent in useJob and usePetSettingsPane', () => {
    const useJobSource = readSource('apps/control-center/src/hooks/useJob.ts')
    const usePetSource = readSource('apps/control-center/src/hooks/usePetSettingsPane.ts')
    assert.match(useJobSource, /shouldRefreshOnSseEvent\('jobs', events\)/)
    assert.match(usePetSource, /shouldRefreshOnSseEvent\('settings', sse\)/)
  })
})

describe('Wave 4A: usePetSettingsPane state safety & preview-scale coalescing', () => {
  it('coalesces rapid preview-scale requests sequentially and supports clear()', async () => {
    const { createLatestPreviewScaleSender } = await import(
      '../../apps/control-center/src/hooks/usePetSettingsPane.ts'
    )

    const sent = []
    const gates = []
    let inFlight = 0
    let maxInFlight = 0

    const sender = createLatestPreviewScaleSender(async (scale) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      sent.push(scale)
      const gate = deferred()
      gates.push(gate)
      try {
        await gate.promise
      } finally {
        inFlight -= 1
      }
    })

    const firstDone = sender.enqueue(1.1)
    void sender.enqueue(1.2)
    void sender.enqueue(1.3)
    const lastDone = sender.enqueue(1.4)

    assert.deepEqual(sent, [1.1])
    assert.equal(maxInFlight, 1)

    gates[0].resolve()
    await settle()
    assert.deepEqual(sent, [1.1, 1.4])
    assert.equal(maxInFlight, 1)

    gates[1].resolve()
    await Promise.all([firstDone, lastDone])
    assert.deepEqual(sent, [1.1, 1.4])

    // Verify clear() drops a pending scale before the next flush iteration
    const errors = []
    const errorSender = createLatestPreviewScaleSender(async (scale) => {
      sent.push(scale)
      const gate = deferred()
      gates.push(gate)
      await gate.promise
    }, (err) => errors.push(err))

    const p1 = errorSender.enqueue(0.8)
    void errorSender.enqueue(0.9)
    errorSender.clear()
    gates[2].reject(new Error('network'))
    await p1
    assert.equal(errors.length, 1)
    assert.deepEqual(sent, [1.1, 1.4, 0.8])
  })

  it('guards snapshotRef, runtimeStatusRef, active diagnostics polling, and keepalive restore', () => {
    const source = readSource('apps/control-center/src/hooks/usePetSettingsPane.ts')

    // 1. Out-of-order save gate happens BEFORE snapshotRef and acceptedSettingsVersionRef updates
    const gateIdx = source.indexOf('if (!shouldApplySaveResponse(revision, appliedSaveRevisionRef.current)) return null')
    const snapshotIdx = source.indexOf('snapshotRef.current = savedSnapshot')
    const versionIdx = source.indexOf('acceptedSettingsVersionRef.current = Math.max(')
    assert.ok(gateIdx > 0, 'shouldApplySaveResponse guard must exist')
    assert.ok(snapshotIdx > gateIdx, 'snapshotRef.current must be updated after shouldApplySaveResponse guard')
    assert.ok(versionIdx > gateIdx, 'acceptedSettingsVersionRef.current must be updated after shouldApplySaveResponse guard')

    // 2. runtimeStatusRef synced in onRuntimeStatusChanged and read in reloadSettings
    assert.match(source, /runtimeStatusRef\.current = next/)
    assert.match(source, /settingsEnvelopeToViewModel\(snapshot, runtimeStatusRef\.current\)/)

    // 3. active parameter gates 2s companion diagnostics polling
    assert.match(source, /export function usePetSettingsPane\(active = true\)/)
    assert.match(source, /if \(!active\) return/)
    assert.match(source, /setTimeout\(poll, 2000\)/)

    // 4. beforeunload keepalive restore preserved
    assert.match(source, /beforeunload/)
    assert.match(source, /keepalive: true/)
  })
})

describe('Wave 4A: usePluginsPaneData log targeting & timestamp sorting', () => {
  it('targets only filters.pluginId when specified and sorts multi-plugin logs descending', async () => {
    const { selectLogTargetPluginIds, mergeAndSortPluginLogEntries } = await import(
      '../../apps/control-center/src/hooks/usePluginsPaneData.ts'
    )

    const plugins = [{ id: 'alpha' }, { id: 'beta' }, { id: 'gamma' }]
    assert.deepEqual(selectLogTargetPluginIds({ pluginId: 'beta', level: '', query: '' }, plugins), ['beta'])
    assert.deepEqual(selectLogTargetPluginIds({ pluginId: '', level: '', query: '' }, plugins), ['alpha', 'beta', 'gamma'])

    const merged = mergeAndSortPluginLogEntries([
      {
        items: [
          { id: 'a1', at: '2026-06-01T10:00:00.000Z', message: 'oldest' },
          { id: 'a2', timestamp: '2026-06-01T12:00:00.000Z', message: 'newest' },
        ],
      },
      {
        entries: [
          { id: 'b1', at: '2026-06-01T11:00:00.000Z', message: 'middle' },
        ],
      },
    ])

    assert.deepEqual(merged.map((entry) => entry.id), ['a2', 'b1', 'a1'])
  })
})

describe('Wave 4A: App shell, accessibility, and react-query removal', () => {
  it('gates loading on active tab, passes active flag to pet hook, and sets aria/lang attributes', () => {
    const app = readSource('apps/control-center/src/App.jsx')
    const html = readSource('apps/control-center/index.html')
    const feedback = readSource('apps/control-center/src/components/Feedback.tsx')
    const main = readSource('apps/control-center/src/main.jsx')
    const sse = readSource('apps/control-center/src/hooks/useSse.ts')

    assert.match(app, /usePetSettingsPane\(activeTab === 'pet'\)/)
    assert.doesNotMatch(app, /pet\.loading\s*\|\|\s*actions\.loading/)
    assert.match(app, /aria-current=\{activeTab === tab\.id \? 'page' : undefined\}/)

    assert.match(html, /<html\s+lang="zh-CN">/)
    assert.match(feedback, /role="status"\s+aria-live="polite"/)

    assert.doesNotMatch(main, /QueryClientProvider|queryClient|@tanstack\/react-query/)
    assert.doesNotMatch(sse, /queryClient|invalidateQueries|@tanstack\/react-query/)
  })
})
