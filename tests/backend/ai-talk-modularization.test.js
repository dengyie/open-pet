const assert = require('node:assert/strict')
const fs = require('node:fs')
const fsPromises = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

test('talk.js preserves all public exports, CJS require(esm) compatibility, and acyclic submodules', async () => {
  const [talkModule, promptCompiler, bubbleFormatter, memoryRelevance] = await Promise.all([
    import('../../services/backend/domains/ai/talk.js'),
    import('../../services/backend/domains/ai/talk/prompt-compiler.js'),
    import('../../services/backend/domains/ai/talk/bubble-formatter.js'),
    import('../../services/backend/domains/ai/talk/memory-relevance.js')
  ])

  assert.equal(talkModule.FALLBACK_PERSONA, promptCompiler.FALLBACK_PERSONA)
  assert.equal(talkModule.compilePersonaPrompt, promptCompiler.compilePersonaPrompt)
  assert.equal(talkModule.compileSystemPrompt, promptCompiler.compileSystemPrompt)
  assert.equal(talkModule.mergePersona, promptCompiler.mergePersona)
  assert.equal(typeof talkModule.createAiTalkService, 'function')

  // Verify CJS require(esm) bridge still works cleanly
  const requiredTalk = require('../../apps/desktop/src/services/ai-talk-service.js')
  assert.equal(typeof requiredTalk.createAiTalkService, 'function')
  assert.equal(requiredTalk.FALLBACK_PERSONA.name, 'OpenPet')

  // Verify talk/*.js submodules do not import ../talk.js (acyclic extraction)
  const talkDir = path.resolve(__dirname, '../../services/backend/domains/ai/talk')
  for (const fileName of ['prompt-compiler.js', 'bubble-formatter.js', 'memory-relevance.js']) {
    const source = fs.readFileSync(path.join(talkDir, fileName), 'utf8')
    assert.doesNotMatch(source, /\.\.\/talk\.js/, `${fileName} must not import ../talk.js`)
  }
  const promptSource = fs.readFileSync(path.join(talkDir, 'prompt-compiler.js'), 'utf8')
  assert.doesNotMatch(promptSource, /bubble-formatter\.js|memory-relevance\.js/)
  assert.equal(typeof bubbleFormatter.createBubbleSegments, 'function')
  assert.equal(typeof memoryRelevance.selectRelevantMemories, 'function')
})

test('prompt-compiler merges personas, compiles prompts, and parses JSON drafts safely', async () => {
  const {
    FALLBACK_PERSONA,
    buildMemoryExtractionMessages,
    buildPersonaGenerationMessages,
    compileMemoryContextPrompt,
    compilePersonaPrompt,
    compileRecentPetActivityPrompt,
    compileSystemPrompt,
    mergePersona,
    normalizeActionCandidates,
    normalizePersonaOverride,
    parseMemoryOperations,
    parsePersonaDraft
  } = await import('../../services/backend/domains/ai/talk/prompt-compiler.js')

  const merged = mergePersona(
    { name: 'Mochi', tone: 'playful', coreTraits: ['curious'] },
    { tone: 'calm', boundaries: ['  Keep replies brief.  '] }
  )
  assert.equal(merged.name, 'Mochi')
  assert.equal(merged.tone, 'calm')
  assert.deepEqual(merged.coreTraits, ['curious'])
  assert.deepEqual(merged.boundaries, ['Keep replies brief.'])
  assert.equal(merged.speakingStyle, FALLBACK_PERSONA.speakingStyle)

  const fallbackMerged = mergePersona(null, { coreTraits: ['   '], boundaries: [] })
  assert.deepEqual(fallbackMerged.coreTraits, FALLBACK_PERSONA.coreTraits)
  assert.deepEqual(fallbackMerged.boundaries, FALLBACK_PERSONA.boundaries)

  const normalizedOverride = normalizePersonaOverride({
    name: `  ${'A'.repeat(600)}  `,
    coreTraits: Array.from({ length: 15 }, (_, index) => `trait-${index}-${'x'.repeat(250)}`)
  })
  assert.equal(normalizedOverride.name.length, 500)
  assert.equal(normalizedOverride.coreTraits.length, 12)
  assert.equal(normalizedOverride.coreTraits[0].length, 240)

  const personaPrompt = compilePersonaPrompt(merged)
  assert.match(personaPrompt, /^# Pet Persona/m)
  assert.match(personaPrompt, /^Name: Mochi/m)
  assert.match(personaPrompt, /^Core traits: curious/m)

  assert.equal(compileSystemPrompt({ personaPrompt, globalPrompt: '   ' }), personaPrompt)
  const systemPrompt = compileSystemPrompt({ personaPrompt, globalPrompt: 'Always stay helpful.' })
  assert.match(systemPrompt, /^# Global Instructions\nAlways stay helpful\.\n\n# Pet Persona/m)

  const memoryPrompt = compileMemoryContextPrompt([
    { scope: 'petPack', text: 'Loves naps on sunny keyboards', tags: ['preference', 'sun'] },
    { scope: 'global', text: 'Prefers jasmine tea', tags: [] }
  ])
  assert.match(memoryPrompt, /\[pet-pack relationship\] Loves naps on sunny keyboards tags=preference,sun/)
  assert.match(memoryPrompt, /\[global user\] Prefers jasmine tea/)
  assert.equal(compileMemoryContextPrompt([]), '')

  const activityPrompt = compileRecentPetActivityPrompt([
    { source: 'idle', text: 'Stretched lazily' },
    { source: 'pet', text: '' }
  ])
  assert.match(activityPrompt, /# Recent pet activity outside the main chat/)
  assert.match(activityPrompt, /- \[idle\] Stretched lazily/)

  assert.deepEqual(
    normalizeActionCandidates([{ id: '  wave ', label: '', kind: '' }, { id: '' }, null]),
    [{ id: 'wave', label: 'wave', kind: 'custom' }]
  )

  const extractionMessages = buildMemoryExtractionMessages({
    userMessage: 'I drink jasmine tea',
    assistantReply: 'Noted!',
    petPackId: 'mochi',
    persona: merged
  })
  assert.equal(extractionMessages.length, 2)
  assert.match(extractionMessages[1].content, /Pet pack: mochi/)

  const draftMessages = buildPersonaGenerationMessages({
    instruction: 'Be extra cozy',
    profile: { petPackId: 'mochi', petPackDisplayName: 'Mochi', packPersona: FALLBACK_PERSONA, effectivePersona: merged }
  })
  assert.equal(draftMessages.length, 2)
  assert.match(draftMessages[1].content, /User instruction: Be extra cozy/)

  assert.deepEqual(
    parseMemoryOperations('```json\n{"memories":[{"operation":"create","text":"Likes tea"}]}\n```'),
    [{ operation: 'create', text: 'Likes tea' }]
  )
  assert.deepEqual(parseMemoryOperations('not-json'), [])

  assert.deepEqual(
    parsePersonaDraft('Here is the draft:\n{"persona":{"name":"Yuzu","tone":"gentle"}}'),
    { name: 'Yuzu', tone: 'gentle' }
  )
  assert.deepEqual(parsePersonaDraft(''), {})
})

test('prompt-compiler enforces path containment, realpath checks, and 8 MiB reference image limit', async (t) => {
  const {
    MAX_PERSONA_REFERENCE_IMAGE_BYTES,
    getMimeTypeForImagePath,
    isPathWithin,
    readImageAsDataUrl,
    resolveContainedExistingPath
  } = await import('../../services/backend/domains/ai/talk/prompt-compiler.js')

  assert.equal(MAX_PERSONA_REFERENCE_IMAGE_BYTES, 8 * 1024 * 1024)
  assert.equal(getMimeTypeForImagePath('sprite.PNG'), 'image/png')
  assert.equal(getMimeTypeForImagePath('photo.jpeg'), 'image/jpeg')
  assert.equal(getMimeTypeForImagePath('anim.webp'), 'image/webp')
  assert.equal(getMimeTypeForImagePath('notes.txt'), '')

  const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'openpet-prompt-compiler-'))
  t.after(() => fsPromises.rm(tmpDir, { recursive: true, force: true }))

  const packRoot = path.join(tmpDir, 'pack')
  const outsideDir = path.join(tmpDir, 'outside')
  fs.mkdirSync(path.join(packRoot, 'assets'), { recursive: true })
  fs.mkdirSync(outsideDir, { recursive: true })

  const insidePng = path.join(packRoot, 'assets', 'sprite.png')
  const outsidePng = path.join(outsideDir, 'secret.png')
  const emptyPng = path.join(packRoot, 'empty.png')
  const exactLimitPng = path.join(packRoot, 'exact-limit.png')
  const oversizedPng = path.join(packRoot, 'oversized.png')
  const escapingLink = path.join(packRoot, 'escape.png')

  const tinyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
  fs.writeFileSync(insidePng, tinyPng)
  fs.writeFileSync(outsidePng, tinyPng)
  fs.writeFileSync(emptyPng, Buffer.alloc(0))

  const fdExact = fs.openSync(exactLimitPng, 'w')
  fs.ftruncateSync(fdExact, MAX_PERSONA_REFERENCE_IMAGE_BYTES)
  fs.closeSync(fdExact)

  const fdOver = fs.openSync(oversizedPng, 'w')
  fs.ftruncateSync(fdOver, MAX_PERSONA_REFERENCE_IMAGE_BYTES + 1)
  fs.closeSync(fdOver)

  assert.equal(isPathWithin(packRoot, insidePng), true)
  assert.equal(isPathWithin(packRoot, packRoot), false)
  assert.equal(isPathWithin(packRoot, outsidePng), false)

  assert.equal(resolveContainedExistingPath(packRoot, '../outside/secret.png'), '')
  assert.equal(resolveContainedExistingPath(packRoot, path.resolve(insidePng)), '')
  assert.equal(resolveContainedExistingPath(packRoot, 'assets\0/sprite.png'), '')
  assert.equal(resolveContainedExistingPath(packRoot, 'missing.png'), '')

  const resolvedInside = resolveContainedExistingPath(packRoot, 'assets/sprite.png')
  assert.ok(resolvedInside)
  const dataUrlResult = readImageAsDataUrl(resolvedInside)
  assert.equal(dataUrlResult.mimeType, 'image/png')
  assert.equal(dataUrlResult.byteLength, tinyPng.length)
  assert.equal(dataUrlResult.fileName, 'sprite.png')
  assert.match(dataUrlResult.dataUrl, /^data:image\/png;base64,/)

  assert.equal(readImageAsDataUrl(emptyPng), null)
  assert.equal(readImageAsDataUrl(oversizedPng), null)
  assert.equal(readImageAsDataUrl(exactLimitPng)?.byteLength, MAX_PERSONA_REFERENCE_IMAGE_BYTES)

  let symlinkCreated = false
  try {
    fs.symlinkSync(outsidePng, escapingLink, 'file')
    symlinkCreated = true
  } catch {
    // Windows without Developer Mode / symlink privilege may reject file symlinks
  }
  if (symlinkCreated) {
    assert.equal(resolveContainedExistingPath(packRoot, 'escape.png'), '')
  }
})

test('bubble-formatter handles CJK/long bubble segmentation, display modes, and secret redaction', async () => {
  const {
    MAX_BUBBLE_SEGMENTS,
    MAX_BUBBLE_SEGMENT_CHARS,
    createBubbleSegments,
    createReplyBubble,
    normalizeBubbleDisplayMode,
    sanitizeDiagnosticText,
    splitLongBubbleChunk,
    splitReplyIntoBubbleSegments,
    summarizeBehavior
  } = await import('../../services/backend/domains/ai/talk/bubble-formatter.js')

  assert.equal(MAX_BUBBLE_SEGMENTS, 4)
  assert.equal(MAX_BUBBLE_SEGMENT_CHARS, 72)

  assert.equal(normalizeBubbleDisplayMode('  bubble  '), 'bubble')
  assert.equal(normalizeBubbleDisplayMode('x'.repeat(80)).length, 40)

  assert.equal(
    sanitizeDiagnosticText('Failure with token sk-1234567890abcdef inside message'),
    'Failure with token [redacted-secret] inside message'
  )
  assert.equal(sanitizeDiagnosticText('a'.repeat(300)).length, 240)

  // CJK comma-aware splitting for a long single sentence
  const longCjk = '今天窗外的雨声很轻柔，桌上正冒着热气的茉莉花茶也很香，要不要先一起专心做完手头上的这一小段工作，然后再站起来伸个懒腰休息五分钟呢'
  const chunkedCjk = splitLongBubbleChunk(longCjk, 36)
  assert.ok(chunkedCjk.length >= 2 && chunkedCjk.length <= MAX_BUBBLE_SEGMENTS)
  assert.ok(chunkedCjk.every((segment) => segment.length <= 36))
  assert.match(chunkedCjk[0], /[，、：]$/)

  // Exceeding MAX_BUBBLE_SEGMENTS in splitLongBubbleChunk appends ellipsis on the final segment
  const overflowingCjk = '第一段话比较长一点点，第二段话也比较长一点点，第三段话同样比较长一点，第四段话还是比较长一点，第五段话应该被省略掉'
  const cappedChunk = splitLongBubbleChunk(overflowingCjk, 14)
  assert.equal(cappedChunk.length, MAX_BUBBLE_SEGMENTS)
  assert.ok(cappedChunk[MAX_BUBBLE_SEGMENTS - 1].endsWith('...'))

  // Sentence grouping & segment cap for mixed CJK and English text
  const mixedReply = [
    '早安呀，先喝口温水吧！',
    'Ready for a sprint?',
    '记得保持好心情呀！',
    '做完这一段然后再休息一下吧！',
    '额外第五句应该被截断掉！'
  ].join('')
  const segments = createBubbleSegments(mixedReply, 3, 22)
  assert.equal(segments.length, 3)
  assert.ok(segments.every((segment) => segment.length <= 22))
  assert.ok(segments[2].endsWith('...'))

  assert.deepEqual(splitReplyIntoBubbleSegments('   '), [])
  assert.deepEqual(
    splitReplyIntoBubbleSegments('First short sentence. Second short sentence!'),
    ['First short sentence.', 'Second short sentence!']
  )

  assert.deepEqual(
    createReplyBubble({ reply: 'Hello', behaviorIntent: { displayMode: 'none', bubbleText: 'Hidden' } }),
    { text: '', segments: [], displayMode: 'none', source: 'behavior-intent' }
  )
  const preferredBubble = createReplyBubble({
    reply: 'Full assistant reply',
    behaviorIntent: { displayMode: 'bubble', bubbleText: 'Custom bubble!' }
  })
  assert.equal(preferredBubble.source, 'behavior-intent')
  assert.equal(preferredBubble.text, 'Custom bubble!')
  assert.deepEqual(preferredBubble.segments, ['Custom bubble!'])

  const summarized = summarizeBehavior({
    intent: ' greet ',
    actionId: ' wave ',
    confidence: 0.9,
    matched: true,
    reason: 'Used sk-secret9876543210',
    displayMode: 'bubble'
  })
  assert.equal(summarized.intent, 'greet')
  assert.equal(summarized.actionId, 'wave')
  assert.equal(summarized.reason, 'Used [redacted-secret]')
})

test('memory-relevance tokenizes with aliases, scores relevance, and filters top-K memories', async () => {
  const {
    MAX_MEMORY_CONTEXT_ITEMS,
    MIN_MEMORY_CONTEXT_SCORE,
    RECENT_HISTORY_MEMORY_MATCH_WINDOW,
    calculateLastUsedPenalty,
    calculateRecencyBoost,
    scoreMemoryContext,
    selectRelevantMemories,
    tokenizeForMemoryScore
  } = await import('../../services/backend/domains/ai/talk/memory-relevance.js')

  assert.equal(MAX_MEMORY_CONTEXT_ITEMS, 8)
  assert.equal(RECENT_HISTORY_MEMORY_MATCH_WINDOW, 6)
  assert.equal(MIN_MEMORY_CONTEXT_SCORE, 0.5)

  const focusTokens = new Set(tokenizeForMemoryScore('我准备开始专注了'))
  assert.equal(focusTokens.has('focus'), true)
  assert.equal(focusTokens.has('focused'), true)
  assert.equal(focusTokens.has('专注'), true)

  const teaTokens = new Set(tokenizeForMemoryScore('jasmine tea'))
  assert.equal(teaTokens.has('茉莉花茶'), true)
  assert.equal(teaTokens.has('花茶'), true)
  assert.equal(teaTokens.has('茶'), false)

  const nowMs = Date.UTC(2026, 5, 20, 12, 0, 0)
  assert.equal(calculateRecencyBoost(new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(), nowMs), 0.12)
  assert.equal(calculateRecencyBoost(new Date(nowMs - 3 * 24 * 60 * 60 * 1000).toISOString(), nowMs), 0.08)
  assert.equal(calculateRecencyBoost(new Date(nowMs - 15 * 24 * 60 * 60 * 1000).toISOString(), nowMs), 0.04)
  assert.equal(calculateRecencyBoost(new Date(nowMs - 60 * 24 * 60 * 60 * 1000).toISOString(), nowMs), 0)

  assert.equal(calculateLastUsedPenalty(new Date(nowMs - 10 * 60 * 1000).toISOString(), nowMs), -0.18)
  assert.equal(calculateLastUsedPenalty(new Date(nowMs - 3 * 60 * 60 * 1000).toISOString(), nowMs), -0.1)
  assert.equal(calculateLastUsedPenalty(new Date(nowMs - 12 * 60 * 60 * 1000).toISOString(), nowMs), -0.04)
  assert.equal(calculateLastUsedPenalty(new Date(nowMs - 48 * 60 * 60 * 1000).toISOString(), nowMs), 0)

  const directMatchMemory = {
    id: 'm-tea',
    scope: 'global',
    text: 'User loves drinking jasmine tea during afternoon breaks',
    tags: ['preference'],
    importance: 0.8,
    confidence: 0.9,
    useCount: 3,
    updatedAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString()
  }
  const historyMatchMemory = {
    id: 'm-rain',
    scope: 'petPack',
    text: 'Likes watching rainy windows together',
    tags: [],
    importance: 0.7,
    confidence: 0.8,
    useCount: 0,
    updatedAt: new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString()
  }
  const lowScoreUnmatchedPetPack = {
    id: 'm-unrelated',
    scope: 'petPack',
    text: 'Once chased a laser pointer',
    tags: [],
    importance: 0.2,
    confidence: 0.5,
    useCount: 0,
    lastUsedAt: new Date(nowMs - 5 * 60 * 1000).toISOString()
  }

  const directScore = scoreMemoryContext({
    memory: directMatchMemory,
    currentTokens: new Set(tokenizeForMemoryScore('今天想喝点茉莉花茶')),
    historyTokens: new Set(),
    nowMs
  })
  const unmatchedScore = scoreMemoryContext({
    memory: lowScoreUnmatchedPetPack,
    currentTokens: new Set(tokenizeForMemoryScore('今天想喝点茉莉花茶')),
    historyTokens: new Set(),
    nowMs
  })
  assert.ok(directScore >= MIN_MEMORY_CONTEXT_SCORE)
  assert.ok(unmatchedScore < MIN_MEMORY_CONTEXT_SCORE)

  const selected = selectRelevantMemories({
    memories: [lowScoreUnmatchedPetPack, historyMatchMemory, directMatchMemory],
    userMessage: '今天想喝点茉莉花茶',
    history: [
      { role: 'user', content: '外面下雨了' },
      { role: 'assistant', content: '听雨声很放松呢' }
    ],
    limit: 2,
    nowMs
  })

  assert.deepEqual(selected.map((item) => item.id), ['m-tea', 'm-rain'])
})
