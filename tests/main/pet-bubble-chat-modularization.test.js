'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const layoutGeometryPath = require.resolve('../../apps/desktop/src/windows/pet-bubble-chat/layout-geometry')
const messageStatePath = require.resolve('../../apps/desktop/src/windows/pet-bubble-chat/message-state')
const bubbleWindowPath = require.resolve('../../apps/desktop/src/windows/pet-bubble-chat-window')

const loadPureModule = (targetPath) => {
  delete require.cache[targetPath]
  const originalLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      throw new Error(`Pure submodule must not require('electron'): ${targetPath}`)
    }
    if (request.endsWith('pet-bubble-chat-window') || request.endsWith('pet-bubble-chat-window.js')) {
      throw new Error(`Pure submodule must not depend on pet-bubble-chat-window: ${targetPath}`)
    }
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    return require(targetPath)
  } finally {
    Module._load = originalLoad
  }
}

test('layout-geometry and message-state load cleanly without electron or parent window module', () => {
  const layoutGeometry = loadPureModule(layoutGeometryPath)
  const messageState = loadPureModule(messageStatePath)

  assert.equal(typeof layoutGeometry.resolveBubbleBounds, 'function')
  assert.equal(typeof layoutGeometry.resolveDraggedBubbleBounds, 'function')
  assert.equal(typeof messageState.calculateBubbleTtlMs, 'function')
  assert.equal(typeof messageState.normalizeVoiceUtterancePayload, 'function')
})

test('layout-geometry: multi-monitor clamping clamps against target display workArea', () => {
  const {
    WORK_AREA_MARGIN,
    clampBubbleWindowPosition,
    resolveDraggedBubbleBounds
  } = require(layoutGeometryPath)

  const primaryWorkArea = { x: 0, y: 0, width: 1440, height: 900 }
  const rightMonitorWorkArea = { x: 1440, y: 0, width: 1920, height: 1080 }
  const leftMonitorWorkArea = { x: -1920, y: 0, width: 1920, height: 1080 }

  const screenService = {
    getPrimaryDisplay: () => ({ workArea: primaryWorkArea }),
    getDisplayMatching: () => ({ workArea: primaryWorkArea }),
    getDisplayNearestPoint: ({ x }) => {
      if (x >= 1440) return { workArea: rightMonitorWorkArea }
      if (x < 0) return { workArea: leftMonitorWorkArea }
      return { workArea: primaryWorkArea }
    }
  }

  // Drag within right monitor preserves secondary monitor coordinates
  const onRightMonitor = resolveDraggedBubbleBounds({
    currentBounds: { x: 200, y: 200, width: 340, height: 220 },
    x: 1500,
    y: 250,
    screenService,
    petBounds: { x: 300, y: 300, width: 120, height: 120 }
  })
  assert.equal(onRightMonitor.x, 1500)
  assert.equal(onRightMonitor.y, 250)

  // Drag past right edge of secondary monitor clamps to rightMonitorWorkArea maxX
  const clampedRightEdge = resolveDraggedBubbleBounds({
    currentBounds: { x: 1500, y: 250, width: 340, height: 220 },
    x: 3500,
    y: 1200,
    screenService,
    petBounds: { x: 300, y: 300, width: 120, height: 120 }
  })
  assert.equal(clampedRightEdge.x, 1440 + 1920 - 340 - WORK_AREA_MARGIN)
  assert.equal(clampedRightEdge.y, 1080 - 220 - WORK_AREA_MARGIN)

  // Drag onto negative-x left monitor clamps within leftMonitorWorkArea
  const onLeftMonitor = resolveDraggedBubbleBounds({
    currentBounds: { x: 200, y: 200, width: 340, height: 220 },
    x: -2500,
    y: -40,
    screenService,
    petBounds: { x: 300, y: 300, width: 120, height: 120 }
  })
  assert.equal(onLeftMonitor.x, -1920 + WORK_AREA_MARGIN)
  assert.equal(onLeftMonitor.y, WORK_AREA_MARGIN)

  // Direct clampBubbleWindowPosition respects explicit workArea bounds
  const direct = clampBubbleWindowPosition({
    bounds: { x: 1441, y: 2, width: 340, height: 200 },
    workArea: rightMonitorWorkArea
  })
  assert.equal(direct.x, 1440 + WORK_AREA_MARGIN)
  assert.equal(direct.y, WORK_AREA_MARGIN)
})

test('layout-geometry: resolveBubbleBounds selects above, below, right, and left placements', () => {
  const { resolveBubbleBounds, resolveSyncedBubbleLayout, BUBBLE_ANCHOR_MODE } = require(layoutGeometryPath)
  const workArea = { x: 0, y: 0, width: 900, height: 700 }

  const above = resolveBubbleBounds({
    petBounds: { x: 300, y: 350, width: 120, height: 120 },
    workArea
  })
  assert.equal(above.placement, 'above')
  assert.equal(above.y + above.height + 2, 350)

  const below = resolveBubbleBounds({
    petBounds: { x: 300, y: 20, width: 120, height: 120 },
    workArea
  })
  assert.equal(below.placement, 'below')
  assert.equal(below.y, 148)

  const right = resolveBubbleBounds({
    petBounds: { x: 100, y: 120, width: 100, height: 120 },
    workArea: { x: 0, y: 0, width: 700, height: 360 }
  })
  assert.equal(right.placement, 'right')
  assert.equal(right.x, 204)

  const left = resolveBubbleBounds({
    petBounds: { x: 560, y: 120, width: 100, height: 120 },
    workArea: { x: 0, y: 0, width: 700, height: 360 }
  })
  assert.equal(left.placement, 'left')
  assert.equal(left.x, 560 - 340 - 4)

  // Synced layout preserves detached position when pet is stationary, re-anchors on move
  const preserved = resolveSyncedBubbleLayout({
    petBounds: { x: 300, y: 350, width: 120, height: 120 },
    workArea,
    anchorMode: BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY,
    currentWindowBounds: { x: 420, y: 180, width: 340, height: 260 },
    lastPetBoundsSnapshot: { x: 300, y: 350, width: 120, height: 120 }
  })
  assert.equal(preserved.anchorMode, BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY)
  assert.equal(preserved.placement, 'detached-temporary')
  assert.equal(preserved.bounds.x, 420)
  assert.equal(preserved.bounds.y, 180)
  assert.equal(preserved.reanchored, false)

  const reanchored = resolveSyncedBubbleLayout({
    petBounds: { x: 340, y: 350, width: 120, height: 120 },
    workArea,
    anchorMode: BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY,
    currentWindowBounds: { x: 420, y: 180, width: 340, height: 260 },
    lastPetBoundsSnapshot: { x: 300, y: 350, width: 120, height: 120 }
  })
  assert.equal(reanchored.anchorMode, BUBBLE_ANCHOR_MODE.ANCHORED)
  assert.equal(reanchored.placement, 'above')
  assert.equal(reanchored.reanchored, true)
})

test('layout-geometry: getPetVisibleBounds and getPetAnchorDetails apply topInset from viewport', () => {
  const { getPetVisibleBounds, getPetAnchorDetails } = require(layoutGeometryPath)
  const customSymbol = Symbol('test.viewport')

  const winWithOpenPetViewport = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 200, y: 300, width: 140, height: 160 }),
    __openPetViewport: { topInset: 48 }
  }
  assert.deepEqual(getPetVisibleBounds(winWithOpenPetViewport), {
    x: 200,
    y: 348,
    width: 140,
    height: 112
  })

  const winWithSymbolViewport = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 100, y: 200, width: 120, height: 150 }),
    [customSymbol]: { topInset: 30 }
  }
  assert.deepEqual(getPetVisibleBounds(winWithSymbolViewport, customSymbol), {
    x: 100,
    y: 230,
    width: 120,
    height: 120
  })
  assert.deepEqual(getPetAnchorDetails(winWithSymbolViewport, customSymbol), {
    petWindowX: 100,
    petWindowY: 200,
    petWindowWidth: 120,
    petWindowHeight: 150,
    petViewportTopInset: 30,
    petVisibleX: 100,
    petVisibleY: 230,
    petVisibleWidth: 120,
    petVisibleHeight: 120
  })

  // Guard: topInset >= height falls back to raw bounds
  const oversizedInsetWin = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 100, height: 80 }),
    __openPetViewport: { topInset: 80 }
  }
  assert.deepEqual(getPetVisibleBounds(oversizedInsetWin), { x: 0, y: 0, width: 100, height: 80 })
  assert.equal(getPetVisibleBounds({ isDestroyed: () => true, getBounds: () => ({ x: 0, y: 0, width: 100, height: 80 }) }), null)
})

test('message-state: escapeHtml, calculateBubbleTtlMs, and queue bounds', () => {
  const {
    MAX_DIALOGUE_ITEMS,
    MAX_NOTICE_ITEMS,
    MAX_NOTICE_BUFFER_ITEMS,
    escapeHtml,
    calculateBubbleTtlMs,
    createDialogueItemsFromMessages,
    normalizeNoticeItems,
    appendNoticeItem,
    normalizeTransientDialogueItems,
    upsertTransientDialogueItem,
    buildBubbleChatItems
  } = require(messageStatePath)

  assert.equal(escapeHtml(`<script>alert("x" & 'y')</script>`), '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;')
  assert.equal(escapeHtml(null), '')

  assert.equal(calculateBubbleTtlMs({ text: '' }), 6000)
  assert.equal(calculateBubbleTtlMs({ text: 'hi', source: 'ai' }), 9000)
  assert.equal(calculateBubbleTtlMs({ text: 'hi', ttlMs: 100 }), 6000)
  assert.equal(calculateBubbleTtlMs({ text: 'hi', ttlMs: 999999 }), 30000)
  assert.ok(calculateBubbleTtlMs({ text: 'a'.repeat(180), source: 'ai' }) <= 24000)

  const manyMessages = Array.from({ length: 14 }, (_, index) => ({
    id: `m-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `msg-${index}`,
    createdAt: `2026-12-07T00:00:${String(index).padStart(2, '0')}.000Z`
  }))
  const dialogueSlice = createDialogueItemsFromMessages(manyMessages)
  assert.equal(dialogueSlice.length, MAX_DIALOGUE_ITEMS)
  assert.equal(dialogueSlice[0].text, 'msg-6')
  assert.equal(dialogueSlice.at(-1).text, 'msg-13')

  const rawNotices = Array.from({ length: 25 }, (_, index) => ({
    text: `notice-${index}`,
    source: 'plugin:weather',
    createdAt: `2026-12-07T00:01:${String(index).padStart(2, '0')}.000Z`
  }))
  const bufferedNotices = normalizeNoticeItems(rawNotices)
  assert.equal(bufferedNotices.length, MAX_NOTICE_BUFFER_ITEMS)
  assert.equal(bufferedNotices[0].text, 'notice-5')

  const afterAppend = appendNoticeItem(bufferedNotices, {
    text: 'notice-25',
    source: 'plugin:weather',
    createdAt: '2026-12-07T00:02:00.000Z'
  })
  assert.equal(afterAppend.length, MAX_NOTICE_BUFFER_ITEMS)
  assert.equal(afterAppend[0].text, 'notice-6')
  assert.equal(afterAppend.at(-1).text, 'notice-25')

  const combined = buildBubbleChatItems({
    conversationMessages: manyMessages,
    noticeItems: rawNotices
  })
  assert.equal(combined.filter((item) => item.kind === 'dialogue').length, MAX_DIALOGUE_ITEMS)
  assert.equal(combined.filter((item) => item.kind === 'notice').length, MAX_NOTICE_ITEMS)

  const transients = normalizeTransientDialogueItems(
    Array.from({ length: 12 }, (_, i) => ({ id: `t-${i}`, text: `t-${i}`, source: 'pet-renderer' }))
  )
  assert.equal(transients.length, MAX_DIALOGUE_ITEMS)
  const upserted = upsertTransientDialogueItem(transients, { id: 't-11', text: 'updated-11', source: 'pet-renderer' })
  assert.equal(upserted.length, MAX_DIALOGUE_ITEMS)
  assert.equal(upserted.at(-1).text, 'updated-11')
})

test('message-state: normalizeVoiceUtterancePayload preserves language, volume, and enforces gates', () => {
  const { normalizeVoiceUtterancePayload } = require(messageStatePath)

  const resolvedEn = normalizeVoiceUtterancePayload({
    message: { id: 'msg-1', role: 'pet', text: 'Hello from OpenPet', source: 'ai' },
    rawRequestId: 'req-42',
    companionSettings: {
      enabled: true,
      quietHours: { enabled: false },
      voice: { enabled: true, language: 'en-US', volume: 0.45 }
    }
  })
  assert.equal(resolvedEn.utterance.id, 'voice:req-42')
  assert.equal(resolvedEn.utterance.text, 'Hello from OpenPet')
  assert.equal(resolvedEn.utterance.language, 'en-US')
  assert.equal(resolvedEn.utterance.volume, 0.45)
  assert.equal(resolvedEn.leaseRequest.ownerId, 'pet-bubble-chat')
  assert.equal(resolvedEn.leaseRequest.signalId, 'voice:req-42')

  const resolvedClampedVol = normalizeVoiceUtterancePayload({
    message: { id: 'msg-2', role: 'pet', text: '你好', source: 'pet-renderer' },
    companionSettings: {
      enabled: true,
      voice: { enabled: true, language: 'zh-CN', volume: 3.5 }
    }
  })
  assert.equal(resolvedClampedVol.utterance.language, 'zh-CN')
  assert.equal(resolvedClampedVol.utterance.volume, 1)

  // Disabled voice returns null
  assert.equal(normalizeVoiceUtterancePayload({
    message: { role: 'pet', text: 'Hi' },
    companionSettings: { enabled: true, voice: { enabled: false, language: 'en-US', volume: 0.5 } }
  }), null)

  // User message returns null
  assert.equal(normalizeVoiceUtterancePayload({
    message: { role: 'user', text: 'Hi' },
    companionSettings: { enabled: true, voice: { enabled: true, language: 'en-US', volume: 0.5 } }
  }), null)

  // Quiet hours returns null
  assert.equal(normalizeVoiceUtterancePayload({
    message: { role: 'pet', text: 'Shh' },
    companionSettings: {
      enabled: true,
      quietHours: { enabled: true, start: '22:00', end: '08:00' },
      voice: { enabled: true, language: 'zh-CN', volume: 0.7 }
    },
    now: new Date('2026-12-07T23:30:00')
  }), null)
})

test('pet-bubble-chat-window preserves all original module exports', () => {
  delete require.cache[bubbleWindowPath]
  const originalLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return { BrowserWindow: class {}, screen: {}, app: { on() {} } }
    return originalLoad.call(this, request, parent, isMain)
  }
  let exported
  try {
    exported = require(bubbleWindowPath)
  } finally {
    Module._load = originalLoad
  }

  assert.deepEqual(Object.keys(exported).sort(), [
    'buildBubbleChatItems',
    'calculateBubbleTtlMs',
    'clampBubbleWindowPosition',
    'classifyBubbleChatKind',
    'createBubbleRequestId',
    'createDialogueItemsFromMessages',
    'createPetBubbleChatWindowManager',
    'normalizeBubbleChatItem',
    'normalizeBubbleChatSettings',
    'resolveBubbleBounds'
  ])
})
