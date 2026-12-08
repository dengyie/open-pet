const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const sharp = require('./sharp-compat')
const { removeOpaqueEdgeBackground } = require('./edge-background-cutout')
const { getActionSheetLayout } = require('./action-sheet-layout')
const { createPlaybackDiagnostics } = require('./action-frame-playback')
const { resolveActionLoop } = require('./single-action-contract')
const {
  FRAME_WIDTH,
  FRAME_HEIGHT,
  CONTACT_SHEET_THUMB_WIDTH,
  CONTACT_SHEET_THUMB_HEIGHT,
  CONTACT_SHEET_LABEL_HEIGHT,
  CONTACT_SHEET_GAP,
  CONTACT_SHEET_COLUMNS,
  VISIBLE_ALPHA_THRESHOLD,
  assertSafeActionId,
  normalizeFrameCount,
  normalizeFrameIndex,
  isCompleteFrameEvidence,
  writeJson,
  assertWritablePathInsideDataDir,
  toDataRelativePath,
  resolveGeneratedImageEntries,
  splitGridDimension,
  extractVisibleBounds,
  resolveIdentityReferenceMeanRgb,
  resolveIdentityReferenceDescriptor,
  createSharedSequenceCrop,
  normalizeSharedCrop,
  median,
  resolveRootStabilizationPolicy,
  clampFrameShift,
  createActionFrameQuality,
  createContactSheetLabel,
  createExtractionWithMode,
  isProviderKeyframeSpriteRowGeneration,
  createFrameEvidenceRecord
} = require('./action-frame-helpers')

const inspectVisibleSource = async (input) => {
  const decoded = await sharp(input)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const bounds = extractVisibleBounds(decoded)
  return {
    width: decoded.info.width,
    height: decoded.info.height,
    sha256: crypto.createHash('sha256').update(decoded.data).digest('hex'),
    visiblePixels: bounds?.visiblePixels || 0,
    bounds
  }
}

const inspectVisibleImage = (imagePath) => inspectVisibleSource(imagePath)

const inspectVisibleBuffer = (buffer) => inspectVisibleSource(buffer)

const hydrateFrameEvidenceFromDisk = async ({ frames, framesDir }) => {
  const hydratedFrames = []
  for (const [index, frame] of frames.entries()) {
    if (!frame) {
      hydratedFrames.push(frame)
      continue
    }
    const fileName = String(frame.fileName || '')
    const expectedFileName = `${String(index + 1).padStart(4, '0')}.png`
    const framePath = path.join(framesDir, fileName)
    if (fileName !== expectedFileName || !fs.existsSync(framePath)) {
      hydratedFrames.push(frame)
      continue
    }
    const needsVisibleEvidence = Number(frame.width) !== FRAME_WIDTH ||
      Number(frame.height) !== FRAME_HEIGHT ||
      !Number.isFinite(Number(frame.visiblePixels)) ||
      Number(frame.visiblePixels) < 1 ||
      !frame.frameBounds
    const needsRawHash = typeof frame.sha256 !== 'string' || !frame.sha256.trim()
    const needsFileHash = typeof frame.fileSha256 !== 'string' || !frame.fileSha256.trim()
    const needsIdentityDescriptor = !frame.identityDescriptor
    if (!needsVisibleEvidence && !needsRawHash && !needsFileHash && !needsIdentityDescriptor) {
      hydratedFrames.push(frame)
      continue
    }

    const frameInspection = await inspectVisibleImage(framePath)
    hydratedFrames.push({
      ...frame,
      width: needsVisibleEvidence ? FRAME_WIDTH : frame.width,
      height: needsVisibleEvidence ? FRAME_HEIGHT : frame.height,
      visiblePixels: needsVisibleEvidence ? frameInspection.visiblePixels : frame.visiblePixels,
      frameBounds: needsVisibleEvidence ? frameInspection.bounds : frame.frameBounds,
      identityDescriptor: needsIdentityDescriptor ? frameInspection.bounds?.identityDescriptor || null : frame.identityDescriptor,
      sha256: needsRawHash ? frameInspection.sha256 : frame.sha256,
      fileSha256: needsFileHash
        ? crypto.createHash('sha256').update(fs.readFileSync(framePath)).digest('hex')
        : frame.fileSha256
    })
  }
  return hydratedFrames
}

const prepareFrameSource = async (sourceInput, { removeOpaqueBackground = false, allowOpaqueFullFrame = true } = {}) => {
  const backgroundRemoval = removeOpaqueBackground
    ? await removeOpaqueEdgeBackground(sourceInput)
    : { buffer: sourceInput, removed: false, removedPixelRatio: 0 }
  const decoded = await sharp(backgroundRemoval.buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const bounds = extractVisibleBounds(decoded)
  if (!bounds) {
    throw new Error('Generated action frame source contains no visible pixels')
  }
  const fullFrameVisible = bounds.left === 0 &&
    bounds.top === 0 &&
    bounds.width === decoded.info.width &&
    bounds.height === decoded.info.height
  if (!allowOpaqueFullFrame && fullFrameVisible) {
    throw new Error('Generated canonical source is missing a transparent cutout; opaque edge background could not be removed safely.')
  }
  return {
    buffer: backgroundRemoval.buffer,
    width: decoded.info.width,
    height: decoded.info.height,
    visiblePixels: bounds.visiblePixels,
    bounds,
    fullFrameVisible,
    sourceBackgroundRemoved: Boolean(backgroundRemoval.removed),
    sourceBackgroundRemovedRatio: Number(backgroundRemoval.removedPixelRatio || 0)
  }
}

const createNormalizedFrame = async (preparedFrame, sharedCrop = null) => {
  const maxWidth = Math.floor(FRAME_WIDTH * 0.82)
  const maxHeight = Math.floor(FRAME_HEIGHT * 0.82)
  const crop = sharedCrop || createSharedSequenceCrop([preparedFrame])
  const resized = await sharp(preparedFrame.buffer)
    .extract(crop)
    .resize({
      width: maxWidth,
      height: maxHeight,
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .png()
    .toBuffer()
  const metadata = await sharp(resized).metadata()
  const left = Math.max(0, Math.floor((FRAME_WIDTH - metadata.width) / 2))
  const top = Math.max(0, Math.floor((FRAME_HEIGHT - metadata.height) * 0.58))

  const frameBuffer = await sharp({
    create: {
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  })
    .composite([{ input: resized, left, top }])
    .png()
    .toBuffer()

  return {
    frameBuffer,
    sourceVisiblePixels: preparedFrame.visiblePixels,
    sourceBounds: preparedFrame.bounds,
    sourceFilledCell: preparedFrame.fullFrameVisible,
    sourceFilledFrame: preparedFrame.fullFrameVisible,
    sourceOpaqueFullFrameTrimmed: false,
    sourceBackgroundRemoved: preparedFrame.sourceBackgroundRemoved,
    sourceBackgroundRemovedRatio: preparedFrame.sourceBackgroundRemovedRatio
  }
}

const translateNormalizedFrame = async ({ normalized, shiftX, shiftY }) => {
  const inspection = await inspectVisibleBuffer(normalized.frameBuffer)
  const appliedShiftX = clampFrameShift({
    requestedShift: shiftX,
    bounds: inspection.bounds,
    axis: 'x',
    dimension: FRAME_WIDTH
  })
  const appliedShiftY = clampFrameShift({
    requestedShift: shiftY,
    bounds: inspection.bounds,
    axis: 'y',
    dimension: FRAME_HEIGHT
  })
  const frameBuffer = await sharp({
    create: {
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  })
    .composite([{ input: normalized.frameBuffer, left: appliedShiftX, top: appliedShiftY }])
    .png()
    .toBuffer()
  return {
    ...normalized,
    frameBuffer,
    stabilization: {
      requestedShiftX: Number(shiftX.toFixed(2)),
      requestedShiftY: Number(shiftY.toFixed(2)),
      shiftX: appliedShiftX,
      shiftY: appliedShiftY,
      clippedX: appliedShiftX !== Math.round(shiftX),
      clippedY: appliedShiftY !== Math.round(shiftY)
    }
  }
}

const stabilizeNormalizedFrameSources = async ({ frameSources, action, target = null }) => {
  const policy = resolveRootStabilizationPolicy(action)
  const inspections = []
  for (const frameSource of frameSources) {
    inspections.push(await inspectVisibleBuffer(frameSource.normalized.frameBuffer))
  }
  const targetRoot = {
    x: Number(Number.isFinite(Number(target?.x))
      ? Number(target.x)
      : median(inspections.map((inspection) => inspection.bounds?.lowerRootX)).toFixed(2)),
    y: Number(Number.isFinite(Number(target?.y))
      ? Number(target.y)
      : median(inspections.map((inspection) => inspection.bounds?.baselineY)).toFixed(2))
  }
  const stabilizedSources = []
  for (const [index, frameSource] of frameSources.entries()) {
    const bounds = inspections[index].bounds
    const requestedShiftX = policy.stabilizeX ? targetRoot.x - Number(bounds?.lowerRootX || 0) : 0
    const requestedShiftY = policy.stabilizeY ? targetRoot.y - Number(bounds?.baselineY || 0) : 0
    stabilizedSources.push({
      ...frameSource,
      normalized: await translateNormalizedFrame({
        normalized: frameSource.normalized,
        shiftX: requestedShiftX,
        shiftY: requestedShiftY
      })
    })
  }
  return {
    frameSources: stabilizedSources,
    rootStabilization: {
      ...policy,
      target: targetRoot,
      frameCount: frameSources.length,
      clippedFrameCount: stabilizedSources.filter((source) => (
        source.normalized.stabilization.clippedX || source.normalized.stabilization.clippedY
      )).length
    }
  }
}

const extractActionSheetCellBuffer = async ({ sourcePath, frameCount, frameIndex }) => {
  const metadata = await sharp(sourcePath).metadata()
  const layout = getActionSheetLayout(frameCount)
  const row = Math.floor(frameIndex / layout.columns)
  const column = frameIndex % layout.columns
  if (row >= layout.rows) {
    throw new Error('Generated action sheet does not contain enough rows')
  }
  const horizontal = splitGridDimension({ size: metadata.width, count: layout.columns, index: column })
  const vertical = splitGridDimension({ size: metadata.height, count: layout.rows, index: row })
  const cellBuffer = await sharp(sourcePath)
    .ensureAlpha()
    .extract({
      left: horizontal.start,
      top: vertical.start,
      width: horizontal.size,
      height: vertical.size
    })
    .png()
    .toBuffer()
  return {
    cellBuffer,
    layout,
    cell: {
      column,
      row,
      left: horizontal.start,
      top: vertical.start,
      width: horizontal.size,
      height: vertical.size
    }
  }
}

const inspectActionSheetLayout = async ({ dataDir, generationResult, frameCount }) => {
  const entries = resolveGeneratedImageEntries({ dataDir, generationResult })
  const layout = getActionSheetLayout(frameCount)
  const base = {
    checked: false,
    capacity: layout.columns * layout.rows,
    frameCount,
    unusedCellCount: Math.max(0, (layout.columns * layout.rows) - frameCount),
    visibleUnusedCellCount: 0,
    unusedCells: []
  }
  if (entries.length !== 1 || base.unusedCellCount === 0) return base

  const sourcePath = entries[0].sourcePath
  const sheetBackgroundRemoval = await removeOpaqueEdgeBackground(sourcePath)
  const sheetInput = sheetBackgroundRemoval?.buffer || sourcePath
  const metadata = await sharp(sheetInput).metadata()
  const unusedCells = []
  for (let index = frameCount; index < base.capacity; index += 1) {
    const row = Math.floor(index / layout.columns)
    const column = index % layout.columns
    const horizontal = splitGridDimension({ size: metadata.width, count: layout.columns, index: column })
    const vertical = splitGridDimension({ size: metadata.height, count: layout.rows, index: row })
    const cellBuffer = await sharp(sheetInput)
      .ensureAlpha()
      .extract({
        left: horizontal.start,
        top: vertical.start,
        width: horizontal.size,
        height: vertical.size
      })
      .png()
      .toBuffer()
    const cellBackgroundRemoval = await removeOpaqueEdgeBackground(cellBuffer)
    const { data, info } = await sharp(cellBackgroundRemoval?.buffer || cellBuffer)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    let visiblePixels = 0
    for (let offset = 3; offset < data.length; offset += info.channels) {
      if (data[offset] > VISIBLE_ALPHA_THRESHOLD) visiblePixels += 1
    }
    const pixelCount = info.width * info.height
    unusedCells.push({
      index,
      row,
      column,
      visiblePixels,
      visibleRatio: pixelCount > 0 ? Number((visiblePixels / pixelCount).toFixed(6)) : 0
    })
  }
  return {
    ...base,
    checked: true,
    visibleUnusedCellCount: unusedCells.filter((cell) => cell.visiblePixels > Math.max(4, Math.floor(metadata.width * metadata.height * 0.0002))).length,
    unusedCells
  }
}

const resolveFrameCellSource = async ({ dataDir, generationResult, frameCount, frameIndex }) => {
  const entries = resolveGeneratedImageEntries({ dataDir, generationResult })
  const sheetEntry = entries[0]
  const extracted = await extractActionSheetCellBuffer({
    sourcePath: sheetEntry.sourcePath,
    frameCount,
    frameIndex
  })
  const prepared = await prepareFrameSource(extracted.cellBuffer, {
    removeOpaqueBackground: true,
    allowOpaqueFullFrame: false
  })
  return {
    mode: 'action-sheet',
    sourceRelativePath: sheetEntry.sourceRelativePath,
    sourceRelativePaths: [sheetEntry.sourceRelativePath],
    prepared,
    extraction: {
      mode: 'action-sheet',
      outputCount: 1,
      layout: extracted.layout,
      sourceCell: extracted.cell
    }
  }
}

const materializeFrameSource = async ({ frameCellSource, sharedCrop = null }) => ({
  ...frameCellSource,
  normalized: await createNormalizedFrame(frameCellSource.prepared, sharedCrop)
})

const writeActionFrameContactSheet = async ({ dataDir, framesDir, qaDir, frames }) => {
  const frameEntries = Array.isArray(frames) ? frames : []
  const columns = Math.max(1, Math.min(CONTACT_SHEET_COLUMNS, frameEntries.length || 1))
  const rows = Math.max(1, Math.ceil((frameEntries.length || 1) / columns))
  const cellWidth = CONTACT_SHEET_THUMB_WIDTH + CONTACT_SHEET_GAP
  const cellHeight = CONTACT_SHEET_THUMB_HEIGHT + CONTACT_SHEET_LABEL_HEIGHT + CONTACT_SHEET_GAP
  const width = (columns * cellWidth) + CONTACT_SHEET_GAP
  const height = (rows * cellHeight) + CONTACT_SHEET_GAP
  const composites = []

  for (const [index, frame] of frameEntries.entries()) {
    const fileName = frame?.fileName
    const framePath = path.join(framesDir, fileName || '')
    if (!fileName || !fs.existsSync(framePath)) continue
    const left = CONTACT_SHEET_GAP + ((index % columns) * cellWidth)
    const top = CONTACT_SHEET_GAP + (Math.floor(index / columns) * cellHeight)
    const thumb = await sharp(framePath)
      .ensureAlpha()
      .resize({
        width: CONTACT_SHEET_THUMB_WIDTH,
        height: CONTACT_SHEET_THUMB_HEIGHT,
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 }
      })
      .png()
      .toBuffer()
    composites.push(
      { input: thumb, left, top },
      {
        input: createContactSheetLabel({ fileName, width: CONTACT_SHEET_THUMB_WIDTH }),
        left,
        top: top + CONTACT_SHEET_THUMB_HEIGHT
      }
    )
  }

  const contactSheetPath = path.join(qaDir, 'action-frame-contact-sheet.png')
  await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 253, b: 246, alpha: 1 }
    }
  })
    .composite(composites)
    .png()
    .toFile(contactSheetPath)
  return contactSheetPath
}

const buildActionFramesFromGeneratedImage = async ({
  dataDir,
  generationResult,
  action,
  outputFramesDir,
  qaDir,
  extractionMode = ''
}) => {
  const actionId = String(action?.actionId || '').trim()
  assertSafeActionId(actionId)
  const frameCount = normalizeFrameCount(action?.frameCount || 16)
  const safeOutputFramesDir = assertWritablePathInsideDataDir({
    dataDir,
    targetPath: outputFramesDir,
    label: 'action frames output directory'
  })
  const safeQaDir = assertWritablePathInsideDataDir({
    dataDir,
    targetPath: qaDir,
    label: 'action QA directory'
  })

  fs.rmSync(safeOutputFramesDir, { recursive: true, force: true })
  fs.mkdirSync(safeOutputFramesDir, { recursive: true })
  fs.mkdirSync(safeQaDir, { recursive: true })
  const sheetLayout = await inspectActionSheetLayout({
    dataDir,
    generationResult,
    frameCount
  })

  const frames = []
  let sourceRelativePath = ''
  let sourceRelativePaths = []
  let extraction = null
  const frameCellSources = []
  for (let index = 0; index < frameCount; index += 1) {
    frameCellSources.push(await resolveFrameCellSource({
      dataDir,
      generationResult,
      frameCount,
      frameIndex: index
    }))
  }
  const sharedCrop = createSharedSequenceCrop(frameCellSources.map((source) => source.prepared))
  const materializedFrameSources = []
  for (let index = 0; index < frameCount; index += 1) {
    materializedFrameSources.push(await materializeFrameSource({
      frameCellSource: frameCellSources[index],
      sharedCrop
    }))
  }
  const stabilized = await stabilizeNormalizedFrameSources({
    frameSources: materializedFrameSources,
    action
  })
  for (let index = 0; index < frameCount; index += 1) {
    const fileName = `${String(index + 1).padStart(4, '0')}.png`
    const framePath = path.join(safeOutputFramesDir, fileName)
    const frameSource = stabilized.frameSources[index]
    sourceRelativePath = sourceRelativePath || frameSource.sourceRelativePath
    sourceRelativePaths = frameSource.sourceRelativePaths
    const frameExtraction = createExtractionWithMode({
      extraction: frameSource.extraction,
      mode: extractionMode
    })
    extraction = frameExtraction
    const fileSha256 = crypto.createHash('sha256').update(frameSource.normalized.frameBuffer).digest('hex')
    fs.writeFileSync(framePath, frameSource.normalized.frameBuffer)
    const frameInspection = await inspectVisibleImage(framePath)
    frames.push(createFrameEvidenceRecord({
      fileName,
      frameInspection,
      fileSha256,
      frameSource,
      extraction: frameExtraction,
      includeMeanRgb: true,
      includeSourceOutputIndex: true
    }))
  }

  const contactSheetPath = await writeActionFrameContactSheet({
    dataDir,
    framesDir: safeOutputFramesDir,
    qaDir: safeQaDir,
    frames
  })
  const qaPath = path.join(safeQaDir, 'action-frame-validation.json')
  const playback = createPlaybackDiagnostics({
    frameCount,
    loop: Boolean(resolveActionLoop(action))
  })
  const quality = await createActionFrameQuality({
    frames,
    frameCount,
    action,
    loop: playback.loop,
    framesDir: safeOutputFramesDir,
    extraction: extraction || {
      mode: 'action-sheet',
      outputCount: 1,
      layout: getActionSheetLayout(frameCount),
      sharedCrop
    },
    identityReferenceMeanRgb: resolveIdentityReferenceMeanRgb(generationResult),
    identityReferenceDescriptor: resolveIdentityReferenceDescriptor(generationResult),
    sheetLayout
  })
  writeJson(qaPath, {
    ok: quality.ok,
    actionId,
    name: String(action?.name || actionId),
    sourceRelativePath,
    sourceRelativePaths,
    frameCount,
    frameWidth: FRAME_WIDTH,
    frameHeight: FRAME_HEIGHT,
    loop: playback.loop,
    ...(action.actionContract ? { actionContract: action.actionContract } : {}),
    playback,
    extraction: {
      ...(extraction || {
        mode: 'action-sheet',
        outputCount: 1,
        layout: getActionSheetLayout(frameCount)
      }),
      sharedCrop,
      rootStabilization: stabilized.rootStabilization
    },
    triggerProposal: action?.triggerProposal || { type: 'unbound' },
    contactSheetRelativePath: toDataRelativePath({ dataDir, targetPath: contactSheetPath }),
    frames,
    errors: quality.errors,
    warnings: quality.warnings,
    quality
  })

  return {
    actionId,
    frameCount,
    frameWidth: FRAME_WIDTH,
    frameHeight: FRAME_HEIGHT,
    framesDir: safeOutputFramesDir,
    contactSheetPath,
    qaPath
  }
}

const buildCanonicalActionFramesFromGeneratedImage = async ({
  dataDir,
  generationResult,
  action,
  outputFramesDir,
  qaDir
}) => {
  if (!isProviderKeyframeSpriteRowGeneration(generationResult)) {
    const actionId = String(action?.actionId || 'canonical action').trim()
    if (generationResult?.keyframeSpriteRow?.ok === true && Array.isArray(generationResult.outputs) && generationResult.outputs.length !== 1) {
      throw new Error(
        `Provider keyframe sprite row must be one single provider-generated sprite sheet for ${actionId}; multi-output frame sets are not allowed for deliverable action generation.`
      )
    }
    throw new Error(
      `Provider keyframe sprite row is required for ${actionId}; local frame synthesis is not allowed for deliverable action generation.`
    )
  }

  return buildActionFramesFromGeneratedImage({
    dataDir,
    generationResult,
    action,
    outputFramesDir,
    qaDir,
    extractionMode: 'provider-keyframe-row'
  })
}

const repairActionFrameFromGeneratedImage = async ({
  dataDir,
  generationResult,
  action,
  outputFramesDir,
  qaDir,
  fileName,
  now = () => new Date().toISOString()
}) => {
  const actionId = String(action?.actionId || '').trim()
  assertSafeActionId(actionId)
  const frameCount = normalizeFrameCount(action?.frameCount || 16)
  const frameIndex = normalizeFrameIndex({ fileName, frameCount })
  const safeOutputFramesDir = assertWritablePathInsideDataDir({
    dataDir,
    targetPath: outputFramesDir,
    label: 'action frames output directory'
  })
  const safeQaDir = assertWritablePathInsideDataDir({
    dataDir,
    targetPath: qaDir,
    label: 'action QA directory'
  })

  fs.mkdirSync(safeOutputFramesDir, { recursive: true })
  fs.mkdirSync(safeQaDir, { recursive: true })
  const currentQa = fs.existsSync(path.join(safeQaDir, 'action-frame-validation.json'))
    ? JSON.parse(fs.readFileSync(path.join(safeQaDir, 'action-frame-validation.json'), 'utf-8'))
    : null
  let sharedCrop = normalizeSharedCrop(currentQa?.extraction?.sharedCrop)
  if (!sharedCrop) {
    const preparedSources = []
    for (let index = 0; index < frameCount; index += 1) {
      preparedSources.push(await resolveFrameCellSource({
        dataDir,
        generationResult,
        frameCount,
        frameIndex: index
      }))
    }
    sharedCrop = createSharedSequenceCrop(preparedSources.map((source) => source.prepared))
  }
  const frameCellSource = await resolveFrameCellSource({
    dataDir,
    generationResult,
    frameCount,
    frameIndex
  })
  let frameSource = await materializeFrameSource({ frameCellSource, sharedCrop })
  const storedRootStabilization = currentQa?.extraction?.rootStabilization
  if (storedRootStabilization?.target) {
    const stabilized = await stabilizeNormalizedFrameSources({
      frameSources: [frameSource],
      action,
      target: storedRootStabilization.target
    })
    frameSource = stabilized.frameSources[0]
  }
  const framePath = path.join(safeOutputFramesDir, fileName)
  const fileSha256 = crypto.createHash('sha256').update(frameSource.normalized.frameBuffer).digest('hex')
  fs.writeFileSync(framePath, frameSource.normalized.frameBuffer)
  const frameInspection = await inspectVisibleImage(framePath)
  const frame = createFrameEvidenceRecord({
    fileName,
    frameInspection,
    fileSha256,
    frameSource,
    extraction: frameSource.extraction,
    repairedAt: now()
  })

  const qaPath = path.join(safeQaDir, 'action-frame-validation.json')
  const storedQa = currentQa
    ? currentQa
    : {
        ok: true,
        actionId,
        name: String(action?.name || actionId),
        sourceRelativePath: frameSource.sourceRelativePath,
        sourceRelativePaths: frameSource.sourceRelativePaths,
        frameCount,
        frameWidth: FRAME_WIDTH,
        frameHeight: FRAME_HEIGHT,
        loop: Boolean(resolveActionLoop(action)),
        extraction: frameSource.extraction,
        triggerProposal: action?.triggerProposal || { type: 'unbound' },
        frames: [],
        warnings: []
      }
  const frames = Array.isArray(storedQa.frames) ? storedQa.frames.slice() : []
  frames[frameIndex] = frame
  const hydratedFrames = await hydrateFrameEvidenceFromDisk({
    frames,
    framesDir: safeOutputFramesDir
  })
  const qaComplete = isCompleteFrameEvidence({ frames: hydratedFrames, frameCount })
  const warnings = Array.isArray(storedQa.warnings) ? storedQa.warnings.slice() : []
  const incompleteWarning = 'Action frame QA is incomplete after repair.'
  const nextWarnings = qaComplete
    ? warnings.filter((warning) => warning !== incompleteWarning)
    : [...new Set([...warnings, incompleteWarning])]
  const contactSheetPath = await writeActionFrameContactSheet({
    dataDir,
    framesDir: safeOutputFramesDir,
    qaDir: safeQaDir,
    frames: hydratedFrames
  })
  const playback = createPlaybackDiagnostics({
    frameCount,
    loop: Boolean(action.actionContract?.loop ?? storedQa.loop ?? action.loop),
    frameDurationsMs: storedQa.playback?.frameDurationsMs
  })
  const extraction = {
    ...(storedQa.extraction || frameSource.extraction),
    sharedCrop
  }
  const quality = qaComplete
    ? await createActionFrameQuality({
        frames: hydratedFrames,
        frameCount,
        action,
        loop: playback.loop,
        extraction,
        framesDir: safeOutputFramesDir,
        identityReferenceMeanRgb: resolveIdentityReferenceMeanRgb(generationResult),
        identityReferenceDescriptor: resolveIdentityReferenceDescriptor(generationResult)
      })
    : {
        ok: false,
        errors: [],
        warnings: [],
        metrics: { frameCount: frames.filter(Boolean).length }
      }
  writeJson(qaPath, {
    ...storedQa,
    ok: qaComplete && quality.ok,
    actionId,
    sourceRelativePath: storedQa.sourceRelativePath || frameSource.sourceRelativePath,
    sourceRelativePaths: Array.isArray(storedQa.sourceRelativePaths) && storedQa.sourceRelativePaths.length > 0
      ? storedQa.sourceRelativePaths
      : frameSource.sourceRelativePaths,
    frameCount,
    frameWidth: FRAME_WIDTH,
    frameHeight: FRAME_HEIGHT,
    loop: playback.loop,
    ...(action.actionContract ? { actionContract: action.actionContract } : {}),
    playback,
    extraction,
    contactSheetRelativePath: toDataRelativePath({ dataDir, targetPath: contactSheetPath }),
    frames: hydratedFrames,
    errors: quality.errors,
    warnings: [...nextWarnings, ...quality.warnings],
    quality,
    repairs: [
      ...(Array.isArray(storedQa.repairs) ? storedQa.repairs : []),
      { fileName, repairedAt: frame.repairedAt }
    ]
  })

  return {
    actionId,
    fileName,
    frameIndex,
    frame,
    framePath,
    contactSheetPath,
    qaPath
  }
}

module.exports = {
  buildCanonicalActionFramesFromGeneratedImage,
  buildActionFramesFromGeneratedImage,
  repairActionFrameFromGeneratedImage
}
