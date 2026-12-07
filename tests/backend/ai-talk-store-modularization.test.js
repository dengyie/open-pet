'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const repoRoot = path.resolve(__dirname, '../..')

test('talk-store submodules are strictly acyclic and preserve talk-store.js export parity', async () => {
  const normalizersPath = path.join(repoRoot, 'services/backend/domains/ai/talk-store/normalizers.js')
  const policyPath = path.join(repoRoot, 'services/backend/domains/ai/talk-store/memory-policy.js')

  const normalizersSource = fs.readFileSync(normalizersPath, 'utf8')
  const policySource = fs.readFileSync(policyPath, 'utf8')

  assert.equal(/from\s+['"]\.\.?\/.*talk-store(\.js)?['"]/.test(normalizersSource), false)
  assert.equal(/from\s+['"]\.\.?\/.*talk-store(\.js)?['"]/.test(policySource), false)
  assert.equal(/from\s+['"]\.\/memory-policy(\.js)?['"]/.test(normalizersSource), false)
  assert.equal(/from\s+['"]\./.test(normalizersSource), false)

  const [talkStoreEsm, normalizers, memoryPolicy] = await Promise.all([
    import('../../services/backend/domains/ai/talk-store.js'),
    import('../../services/backend/domains/ai/talk-store/normalizers.js'),
    import('../../services/backend/domains/ai/talk-store/memory-policy.js')
  ])
  const talkStoreCjs = require('../../apps/desktop/src/services/ai-talk-store.js')

  assert.deepEqual(Object.keys(talkStoreEsm).sort(), [
    'DEFAULT_CONTEXT_POLICY',
    'SCHEMA_VERSION',
    'createAiTalkStore',
    'createEmptyState',
    'normalizeState'
  ])
  assert.deepEqual(Object.keys(talkStoreCjs).sort(), Object.keys(talkStoreEsm).sort())
  assert.equal(talkStoreEsm.SCHEMA_VERSION, normalizers.SCHEMA_VERSION)
  assert.equal(talkStoreEsm.DEFAULT_CONTEXT_POLICY, normalizers.DEFAULT_CONTEXT_POLICY)
  assert.equal(talkStoreEsm.createEmptyState, normalizers.createEmptyState)
  assert.equal(talkStoreEsm.normalizeState, normalizers.normalizeState)
  assert.equal(memoryPolicy.hashText, normalizers.hashText)
})

test('normalizers.js normalizes messages, pet utterances, state, operations, personas, and trace views', async () => {
  const n = await import('../../services/backend/domains/ai/talk-store/normalizers.js')

  assert.equal(n.SCHEMA_VERSION, 1)
  assert.equal(n.MAX_ACTIVE_MEMORIES, 200)
  assert.equal(n.MAX_INACTIVE_MEMORIES, 400)
  assert.equal(n.isPlainObject({ a: 1 }), true)
  assert.equal(n.isPlainObject([]), false)
  assert.equal(n.isPlainObject(null), false)

  const empty = n.createEmptyState()
  assert.deepEqual(Object.keys(empty).sort(), [
    'conversations',
    'memories',
    'memoryJobs',
    'messages',
    'personaOverrides',
    'petUtterances',
    'schemaVersion',
    'sessions',
    'traces'
  ])
  const cloned = n.clone(empty)
  cloned.sessions.x = {}
  assert.deepEqual(empty.sessions, {})

  assert.equal(n.createSessionId({ entrypoint: 'im-gateway', petPackId: 'mochi' }), 'im-gateway:mochi')
  assert.match(n.createMessageId({ sessionId: 's', conversationId: 'c' }), /^s:c:message:/)

  const msgs = n.normalizeMessages([
    { role: 'user', content: '  hello  ', id: 'm1', createdAt: '2026-01-01T00:00:00.000Z' },
    { role: 'system', content: 'ignored' },
    { role: 'assistant', content: '   ' },
    { role: 'assistant', content: 'x'.repeat(n.MAX_MESSAGE_CHARS + 50) }
  ])
  assert.equal(msgs.length, 2)
  assert.equal(msgs[0].content, 'hello')
  assert.equal(msgs[1].content.length, n.MAX_MESSAGE_CHARS)

  const packed = n.normalizePetUtterances({
    ' mochi ': Array.from({ length: n.MAX_PET_UTTERANCES_PER_PACK + 5 }, (_, i) => ({
      text: `  hi   ${i}  `,
      ttlMs: 1234.6,
      source: '  chat  '
    })),
    '': [{ text: 'dropped', petPackId: '' }]
  })
  assert.equal(packed.mochi.length, n.MAX_PET_UTTERANCES_PER_PACK)
  assert.equal(packed.mochi[0].text, 'hi 5')
  assert.equal(packed.mochi[0].ttlMs, 1235)
  assert.equal(packed.mochi[0].source, 'chat')
  assert.equal(Object.hasOwn(packed, ''), false)

  const state = n.normalizeState({
    schemaVersion: 'bad',
    sessions: 'invalid',
    messages: { k: [{ role: 'user', content: ' ok ' }] }
  })
  assert.equal(state.schemaVersion, n.SCHEMA_VERSION)
  assert.deepEqual(state.sessions, {})
  assert.equal(state.messages.k[0].content, 'ok')

  assert.deepEqual(n.normalizeMemoryTags([' a ', 'a', '', 123, ...Array.from({ length: 20 }, (_, i) => `t${i}`)]).length, n.MAX_MEMORY_TAGS)
  assert.equal(n.normalizeScore(2), 1)
  assert.equal(n.normalizeScore(-1), 0)
  assert.equal(n.normalizeScore('bad', 0.4), 0.4)

  assert.deepEqual(n.normalizeMemoryOperation({ operation: 'ignore' }, 'mochi'), { operation: 'ignore' })
  assert.equal(n.normalizeMemoryOperation({ operation: 'create', scope: 'invalid', text: 'hi' }, 'mochi'), null)
  const op = n.normalizeMemoryOperation({ operation: 'create', scope: 'petPack', text: '  likes   tea ', tags: ['tea'] }, 'mochi')
  assert.equal(op.petPackId, 'mochi')
  assert.equal(op.text, 'likes tea')

  assert.deepEqual(n.normalizePersonaOverride({ name: ' Mochi ', coreTraits: [' calm ', ''], unknown: 'drop' }), {
    name: 'Mochi',
    coreTraits: ['calm']
  })

  const msgSummary = n.summarizeMessage({ id: 'm1', role: 'user', content: 'secret', createdAt: 't1' })
  assert.equal(msgSummary.contentChars, 6)
  assert.equal(msgSummary.contentSha256, n.hashText('secret'))
  assert.equal('content' in msgSummary, false)

  const memSummary = n.summarizeMemory({ id: 'mem1', text: 'likes tea', scope: 'petPack', petPackId: 'mochi' })
  assert.equal(memSummary.textChars, 9)
  assert.equal(memSummary.textSha256, n.hashText('likes tea'))
  assert.equal('text' in memSummary, false)

  const traceView = n.createTraceView({
    id: 'tr1',
    petPackId: 'mochi',
    conversationId: 'c1',
    memoryIdsInjected: ['mem1', 'missing'],
    hasBehaviorIntent: true,
    behaviorIntentIntent: 'greet',
    behaviorIntentDisplayMode: 'bubble',
    createdAt: '2026-01-01T00:00:00.000Z'
  }, { mem1: { id: 'mem1', text: 'likes tea', scope: 'petPack', petPackId: 'mochi' } })
  assert.equal(traceView.memory.injected.length, 1)
  assert.equal(traceView.behavior.providerIntent.intent, 'greet')
  assert.equal(traceView.result.displayMode, 'bubble')
})

test('memory-policy.js detects sensitive text, prunes active/inactive caps, and resolves dedup/reinforce/update', async () => {
  const n = await import('../../services/backend/domains/ai/talk-store/normalizers.js')
  const p = await import('../../services/backend/domains/ai/talk-store/memory-policy.js')

  assert.equal(p.normalizeMemoryTextKey('  Hello   World '), 'hello world')
  assert.equal(p.hasSensitiveMemoryText('My key is sk-cpa-1234567890abcd'), true)
  assert.equal(p.hasSensitiveMemoryText('api_key: secretvalue123'), true)
  assert.equal(p.hasSensitiveMemoryText('card 4111111111111111'), true)
  assert.equal(p.hasSensitiveMemoryText('ssn 123-45-6789'), true)
  assert.equal(p.hasSensitiveMemoryText('12345 Maple Street'), true)
  assert.equal(p.hasSensitiveMemoryText('User enjoys oolong tea in the afternoon.'), false)

  const activeMemories = Array.from({ length: n.MAX_ACTIVE_MEMORIES + 3 }, (_, i) => ({
    id: `m-${i}`,
    importance: i < 3 ? 0.1 : 0.8,
    confidence: 0.5,
    updatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`
  }))
  const demoteIds = p.selectActiveMemoriesToDemote(activeMemories)
  assert.deepEqual(demoteIds, ['m-0', 'm-1', 'm-2'])

  const memoriesRecord = Object.fromEntries(
    Array.from({ length: n.MAX_INACTIVE_MEMORIES + 2 }, (_, i) => [
      `old-${i}`,
      {
        id: `old-${i}`,
        status: 'superseded',
        updatedAt: `2026-01-${String(Math.floor(i / 24) + 1).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00:00.000Z`
      }
    ])
  )
  const evictIds = p.selectInactiveMemoriesToEvict(memoriesRecord)
  assert.deepEqual(evictIds, ['old-1', 'old-0'])

  const memories = {}
  const activeIndex = p.createActiveMemoryIndex()
  const setMemory = (id, mem) => {
    const current = memories[id] ? n.normalizeExistingMemory(memories[id]) : null
    activeIndex.remove(current, memories)
    const next = n.normalizeExistingMemory({ ...mem, id })
    memories[id] = next
    activeIndex.add(next)
    return next
  }

  const created = p.resolveMemoryCandidate({
    candidate: { operation: 'create', scope: 'global', text: 'User likes green tea.', tags: ['tea'], confidence: 0.7, importance: 0.6 },
    petPackId: 'mochi',
    conversationId: 'c1',
    messageIds: ['msg-1'],
    timestamp: '2026-01-01T00:00:00.000Z',
    memories,
    findActiveMemory: (m) => activeIndex.find(m, memories),
    createId: () => 'mem-1'
  })
  assert.equal(created.action, 'create')
  setMemory(created.memory.id, created.memory)

  const reinforced = p.resolveMemoryCandidate({
    candidate: { operation: 'reinforce', scope: 'global', text: '  user likes   green tea. ', tags: ['habit'], confidence: 0.9, importance: 0.5 },
    petPackId: 'mochi',
    conversationId: 'c1',
    messageIds: ['msg-2'],
    timestamp: '2026-01-02T00:00:00.000Z',
    memories,
    findActiveMemory: (m) => activeIndex.find(m, memories)
  })
  assert.equal(reinforced.action, 'upsert')
  assert.equal(reinforced.memory.id, 'mem-1')
  assert.equal(reinforced.memory.useCount, 1)
  assert.equal(reinforced.memory.confidence, 0.9)
  assert.equal(reinforced.memory.importance, 0.6)
  assert.deepEqual(reinforced.memory.tags, ['tea', 'habit'])
  setMemory(reinforced.memory.id, reinforced.memory)

  const updated = p.resolveMemoryCandidate({
    candidate: { operation: 'update', scope: 'global', targetId: 'mem-1', text: 'User prefers jasmine green tea.', tags: ['jasmine'], confidence: 0.95, importance: 0.8 },
    petPackId: 'mochi',
    conversationId: 'c1',
    messageIds: ['msg-3'],
    timestamp: '2026-01-03T00:00:00.000Z',
    memories,
    findActiveMemory: (m) => activeIndex.find(m, memories)
  })
  assert.equal(updated.action, 'upsert')
  assert.equal(updated.memory.text, 'User prefers jasmine green tea.')
  assert.equal(updated.memory.useCount, 1)
  setMemory(updated.memory.id, updated.memory)

  const filtered = p.resolveMemoryCandidate({
    candidate: { operation: 'create', scope: 'global', text: 'My token=supersecret123' },
    petPackId: 'mochi',
    timestamp: '2026-01-04T00:00:00.000Z',
    memories,
    findActiveMemory: (m) => activeIndex.find(m, memories)
  })
  assert.deepEqual(filtered, {
    action: 'filtered',
    filtered: { operation: 'create', scope: 'global', reason: 'sensitive' }
  })

  const ranked = p.rankActiveMemories({ memories, activeIds: activeIndex.listIds(), petPackId: 'mochi', limit: 5 })
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].id, 'mem-1')
})
