const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { buildLive2DOpenRig, buildSkeletonSpineRig } = require('../../../../../packages/shared/runtime/rig/auto-rigger.cjs')
const { evaluateRigQa, decodePartTextures, rasterizeEvaluatedFrame } = require('../../../../../packages/shared/runtime/rig/rig-qa.cjs')
const { createRigEvaluator } = require('../../../../../apps/desktop/src/stage/rig-evaluator.js')
const { normalizePetPackManifest } = require('../../../../../packages/shared/runtime/pet-pack-schema.cjs')
const { decomposeCharacterToLayers } = require('./decompose-backends.cjs')
const sharp = require('sharp')

const CREATION_MODES = new Set(['live2d-rig', 'skeleton-spine'])

const assertNotAborted = (signal) => {
  if (signal?.aborted) {
    const err = new Error('Creator rig generation was canceled')
    err.code = 'CANCELED'
    throw err
  }
}

const buildManifestActionsForRig = (rig, creationMode) => {
  const isSpine = creationMode === 'skeleton-spine'
  const animIds = Object.keys(rig.animations || {})
  const preferredOrder = isSpine
    ? ['idle', 'walking', 'running-right', 'running-left', 'jumping', 'sit', 'peek', 'waving', 'petted', 'dragged', 'sleepy', 'speaking', 'happy', 'concerned', 'thinking', 'working', 'waiting', 'failed', 'success']
    : ['idle', 'speaking', 'thinking', 'working', 'waiting', 'waving', 'sit', 'peek', 'happy', 'concerned', 'petted', 'dragged', 'sleepy', 'walking', 'running-right', 'running-left', 'jumping', 'failed', 'success']
  const orderedIds = [
    ...preferredOrder.filter((id) => animIds.includes(id)),
    ...animIds.filter((id) => !preferredOrder.includes(id))
  ]

  const actions = orderedIds.map((clipId) => {
    const anim = rig.animations[clipId]
    const action = {
      id: clipId,
      label: clipId,
      loop: Boolean(anim.loop),
      clipId,
      durationMs: Math.min(60000, Math.max(16, Number(anim.durationMs || 1500)))
    }
    if (clipId === 'walking') action.motion = { type: 'run', speed: 85 }
    if (clipId === 'running-right') action.motion = { type: 'run', direction: 1, speed: 175 }
    if (clipId === 'running-left') action.motion = { type: 'run', direction: -1, speed: 175 }
    if (clipId === 'jumping') action.motion = { type: 'jump', height: 76 }
    return action
  })

  if (!actions.some((a) => a.id === 'idle')) {
    actions.unshift({ id: 'idle', label: 'Idle', kind: 'idle', loop: true, clipId: actions[0]?.clipId || 'idle' })
  }

  const hasId = (id) => actions.some((a) => a.id === id)
  const fallbackAction = 'idle'
  const clickAction = hasId('waving') ? 'waving' : (hasId('happy') ? 'happy' : fallbackAction)
  const presentation = {
    schemaVersion: 1,
    states: {
      idle: { actionId: fallbackAction, expression: 'normal' },
      ...(hasId('thinking') ? { thinking: { actionId: 'thinking', expression: 'question' } } : {}),
      ...(hasId('working') ? { working: { actionId: 'working', expression: 'focused' } } : {}),
      ...(hasId('waiting') ? { waiting: { actionId: 'waiting', expression: 'normal' } } : {}),
      ...(hasId('concerned') ? { blocked: { actionId: 'concerned', expression: 'concerned' } } : {}),
      ...(hasId('happy') ? { completed: { actionId: 'happy', expression: 'happy' } } : hasId('success') ? { completed: { actionId: 'success', expression: 'happy' } } : {}),
      ...(hasId('failed') ? { failed: { actionId: 'failed', expression: 'concerned' } } : {})
    },
    fallback: { actionId: fallbackAction, expression: 'normal' }
  }

  return { actions, defaultAction: fallbackAction, clickAction, presentation }
}

const runRigCreationPipeline = async ({
  creationMode = 'live2d-rig',
  decomposeBackend = 'fixture',
  sourceImagePath = '',
  psdPath = '',
  layersDir = '',
  outputDir,
  petId = 'custom-rig-pet',
  displayName = 'Custom Rig Pet',
  workerConfig = {},
  providerBridge = null,
  signal = null
} = {}) => {
  if (!CREATION_MODES.has(creationMode)) {
    throw new Error(`Unsupported creationMode: ${creationMode}`)
  }
  if (!outputDir) {
    throw new Error('outputDir is required for rig creation pipeline')
  }

  assertNotAborted(signal)
  const parentDir = path.dirname(path.resolve(outputDir))
  fs.mkdirSync(parentDir, { recursive: true })
  const stagingDir = path.join(parentDir, `.openpet-rig-stage-${crypto.randomUUID()}`)

  try {
    // Stage 1: Semantic layer decomposition
    const decomposed = await decomposeCharacterToLayers({
      backend: decomposeBackend,
      sourceImagePath,
      psdPath,
      layersDir,
      workerConfig,
      providerBridge,
      signal
    })
    assertNotAborted(signal)

    // Stage 2: Materialize part images & build rig
    const layersOutDir = path.join(stagingDir, 'layers')
    const qaOutDir = path.join(stagingDir, 'qa')
    fs.mkdirSync(layersOutDir, { recursive: true })
    fs.mkdirSync(qaOutDir, { recursive: true })

    const partBuffers = {}
    const rigLayers = []
    for (let i = 0; i < decomposed.layers.length; i += 1) {
      assertNotAborted(signal)
      const layer = decomposed.layers[i]
      const safeName = `${String(i).padStart(2, '0')}_${String(layer.id || 'part').replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`
      const relPath = `layers/${safeName}`
      fs.writeFileSync(path.join(stagingDir, relPath), layer.pngBuffer)
      partBuffers[relPath] = layer.pngBuffer
      rigLayers.push({
        id: layer.id,
        name: layer.name,
        role: layer.role,
        image: relPath,
        x: layer.x,
        y: layer.y,
        width: layer.width,
        height: layer.height,
        zIndex: layer.zIndex,
        opacity: layer.opacity,
        visible: layer.visible,
        ...(layer.blendMode ? { blendMode: layer.blendMode } : {}),
        ...(layer.clipping !== undefined ? { clipping: Boolean(layer.clipping) } : {}),
        ...(layer.clippingBaseName ? { clippingBaseName: layer.clippingBaseName } : {}),
        ...(Array.isArray(layer.clippingMask) ? { clippingMask: layer.clippingMask } : {}),
        ...(layer.alphaBbox ? { alphaBbox: layer.alphaBbox } : {}),
        ...(layer.alphaGrid ? { alphaGrid: layer.alphaGrid } : {})
      })
    }

    const rig = creationMode === 'skeleton-spine'
      ? buildSkeletonSpineRig({ layers: rigLayers, landmarks: decomposed.landmarks, canvas: decomposed.canvas })
      : buildLive2DOpenRig({ layers: rigLayers, landmarks: decomposed.landmarks, canvas: decomposed.canvas })

    // Stage 3: Deterministic headless QA + contact sheet + neutral preview
    assertNotAborted(signal)
    const qa = await evaluateRigQa({ rig, partBuffers, sampleSize: 128, layers: rigLayers })
    if (!qa.ok) {
      const failedGates = qa.gates.filter((g) => !g.ok).map((g) => `${g.id}: ${g.detail}`).join('; ')
      throw new Error(`Rig QA gates failed: ${failedGates}`)
    }

    const decodedParts = await decodePartTextures(partBuffers)
    const evaluator = createRigEvaluator(rig)
    const neutralEval = evaluator.step({ timeMs: 0, actionId: 'idle', expression: 'normal' })
    const previewRgba = rasterizeEvaluatedFrame({
      evaluated: neutralEval,
      decodedParts,
      width: 256,
      height: 256
    })
    const previewPng = await sharp(Buffer.from(previewRgba), {
      raw: { width: 256, height: 256, channels: 4 }
    }).png().toBuffer()

    // Stage 4: Persist rig.json, qa artifacts, and Pet Pack v2 manifest
    assertNotAborted(signal)
    fs.writeFileSync(path.join(stagingDir, 'rig.json'), JSON.stringify(rig, null, 2))
    fs.writeFileSync(path.join(stagingDir, 'preview.png'), previewPng)
    fs.writeFileSync(path.join(qaOutDir, 'contact-sheet.png'), qa.contactSheetPng)

    const report = {
      ok: qa.ok,
      creationMode,
      decomposeBackend: decomposed.backend,
      rigType: rig.rigType,
      gates: qa.gates,
      metrics: qa.metrics
    }
    fs.writeFileSync(path.join(qaOutDir, 'report.json'), JSON.stringify(report, null, 2))

    const renderMode = creationMode === 'skeleton-spine' ? 'skeleton-spine' : 'live2d-open'
    const actionBundle = buildManifestActionsForRig(rig, creationMode)
    const rawManifest = {
      schemaVersion: 2,
      renderMode,
      id: petId,
      displayName,
      version: '1.0.0',
      provenance: {
        originalFormat: `${renderMode}:${decomposed.backend}`
      },
      model: {
        ...(renderMode === 'skeleton-spine' ? { format: 'openpet-rig-v1' } : {}),
        entry: 'rig.json',
        preview: 'preview.png',
        canvasWidth: rig.canvas.width,
        canvasHeight: rig.canvas.height
      },
      defaultAction: actionBundle.defaultAction,
      clickAction: actionBundle.clickAction,
      presentation: actionBundle.presentation,
      actions: actionBundle.actions
    }
    const normalizedManifest = normalizePetPackManifest(rawManifest)
    fs.writeFileSync(path.join(stagingDir, 'pet.json'), JSON.stringify(normalizedManifest, null, 2))

    assertNotAborted(signal)
    fs.rmSync(outputDir, { recursive: true, force: true })
    fs.renameSync(stagingDir, outputDir)

    return {
      ok: true,
      outputDir,
      renderMode,
      creationMode,
      decomposeBackend: decomposed.backend,
      manifest: normalizedManifest,
      qa: report
    }
  } finally {
    if (fs.existsSync(stagingDir)) {
      fs.rmSync(stagingDir, { recursive: true, force: true })
    }
  }
}

module.exports = {
  CREATION_MODES,
  runRigCreationPipeline
}
