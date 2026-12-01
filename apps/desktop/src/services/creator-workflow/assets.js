// Read-only discovery of persisted action and process assets.

const path = require('path')
const fs = require('fs')
const { getSafeCreatorRunDir, isPathInsideDirectory, normalizeSafeRelativePath, isRunRelativePath, isSafePathSegment } = require('./paths')
const { isPlainObject, createUniqueTextList, normalizeText, OFFICIAL_PROGRESS_ACTION_IDS } = require('./values')
const { createActionAvailabilityView } = require('./views')
const { PROCESS_ASSET_SCAN_MAX_ENTRIES, PROCESS_ASSET_MAX_FILES, listImageFilesRecursive, toRunRelativePath, canPreviewImageFile, fileToPreviewDataUrl, readJsonIfExists, PROCESS_CANDIDATE_MAX_FILES, listPromptFilesRecursive, readPromptTextIfExists } = require('./media')
const { createFailureEvidenceList } = require('./failure')
const { readAcceptedActionFrames } = require('./action-frames')

const readBasicActionCoverage = ({ pluginDataDir, runId }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) return null
  const qaPath = path.join(safeRun.runDir, 'qa', 'atlas-validation.json')
  if (!fs.existsSync(qaPath)) return null
  try {
    const qa = JSON.parse(fs.readFileSync(qaPath, 'utf-8'))
    if (qa?.ok !== true) return null
    const basicActions = qa?.basicActions
    return basicActions && typeof basicActions === 'object' && !Array.isArray(basicActions)
      ? basicActions
      : null
  } catch (_) {
    return null
  }
}

const resolveOfficialActionCoverage = (basicActions) => {
  const defaultRequiredActionIds = ['idle']
  if (!isPlainObject(basicActions)) {
    return {
      basicActions: null,
      missingOfficialActionIds: defaultRequiredActionIds
    }
  }

  const hasPartialCoverageEvidence = (
    Array.isArray(basicActions.availableActionIds) ||
    Array.isArray(basicActions.omittedActionIds) ||
    isPlainObject(basicActions.actionAvailability)
  )
  const explicitRequiredActionIds = createUniqueTextList(basicActions.requiredActionIds)
  const legacyRequiredActionIds = !hasPartialCoverageEvidence
    ? createUniqueTextList(basicActions.requiredOfficialActionIds)
    : []
  const requiredActionIds = explicitRequiredActionIds.length > 0
    ? explicitRequiredActionIds
    : legacyRequiredActionIds.length > 0
      ? legacyRequiredActionIds
      : defaultRequiredActionIds

  const availableActionIds = new Set(createUniqueTextList(
    Array.isArray(basicActions.availableActionIds)
      ? basicActions.availableActionIds
      : basicActions.realActionIds
  ))
  const omittedActionIds = new Set(createUniqueTextList(basicActions.omittedActionIds))
  const actionAvailability = createActionAvailabilityView(basicActions.actionAvailability)

  for (const [sourceActionId, derivedActionId] of [['running-right', 'running-left']]) {
    if (availableActionIds.has(sourceActionId) === availableActionIds.has(derivedActionId)) continue
    availableActionIds.delete(sourceActionId)
    availableActionIds.delete(derivedActionId)
    omittedActionIds.add(sourceActionId)
    omittedActionIds.add(derivedActionId)
    actionAvailability[sourceActionId] = { available: false, quality: '', reason: 'directional-pair-incomplete' }
    actionAvailability[derivedActionId] = { available: false, quality: '', reason: 'directional-pair-incomplete' }
  }

  const reportedMissingActionIds = createUniqueTextList(
    explicitRequiredActionIds.length > 0
      ? basicActions.missingRequiredActionIds
      : legacyRequiredActionIds.length > 0
        ? basicActions.missingRequiredOfficialActionIds
        : []
  )
  const computedMissingActionIds = requiredActionIds.filter((actionId) => !availableActionIds.has(actionId))
  const missingOfficialActionIds = createUniqueTextList([...reportedMissingActionIds, ...computedMissingActionIds])
  return {
    basicActions: {
      ...basicActions,
      requiredActionIds,
      availableActionIds: [...availableActionIds],
      omittedActionIds: [...omittedActionIds].filter((actionId) => !availableActionIds.has(actionId)),
      actionAvailability,
      missingRequiredActionIds: missingOfficialActionIds
    },
    missingOfficialActionIds
  }
}

const collectProcessAssetsForRun = ({ pluginDataDir, runId, includePreviews = false }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) return []
  const { dataRoot, runDir, runId: normalizedRunId } = safeRun
  const processAssets = []
  const seen = new Set()
  const scanBudget = { remaining: PROCESS_ASSET_SCAN_MAX_ENTRIES }
  const remaining = () => Math.max(0, PROCESS_ASSET_MAX_FILES - processAssets.length)
  const scanImages = (directory, limit) => listImageFilesRecursive(directory, Math.min(limit, remaining()), scanBudget)

  const add = ({
    absolutePath,
    kind,
    label,
    role = '',
    actionId = 'process',
    promptText = '',
    promptRelativePath = ''
  }) => {
    if (remaining() === 0 || !absolutePath || !fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) return
    const relative = toRunRelativePath({ pluginDataDir, runId: normalizedRunId, absolutePath })
    if (!relative || seen.has(relative)) return
    seen.add(relative)
    const previewable = canPreviewImageFile(absolutePath)
    const previewDataUrl = includePreviews && previewable ? fileToPreviewDataUrl(absolutePath) : ''
    processAssets.push({
      actionId: normalizeText(actionId) || 'process',
      kind: normalizeText(kind) || 'process',
      relativePath: relative,
      label: normalizeText(label).slice(0, 80),
      role: normalizeText(role).slice(0, 80),
      previewable,
      ...(previewDataUrl ? { previewDataUrl } : {}),
      ...(promptText ? { promptText } : {}),
      ...(promptRelativePath ? { promptRelativePath } : {}),
      failureEvidence: null
    })
  }

  const runJson = readJsonIfExists(path.join(runDir, 'run.json'), null)
  for (const candidate of [runJson?.qualityFirst?.package?.spritesheetRelativePath, runJson?.qualityFirst?.package?.visualEvaluation?.boardRelativePath]) {
    const relativePath = normalizeSafeRelativePath(candidate)
    if (!relativePath || !isRunRelativePath({ runId: normalizedRunId, relativePath })) continue
    add({ absolutePath: path.join(dataRoot, relativePath), kind: 'sheet', label: 'Quality-first package output', role: 'quality-first-package' })
  }
  const publishedQaPath = normalizeSafeRelativePath(runJson?.qualityFirst?.package?.atlasQaRelativePath)
  if (publishedQaPath && isRunRelativePath({ runId: normalizedRunId, relativePath: publishedQaPath })) {
    const qaPath = path.join(dataRoot, publishedQaPath)
    if (isPathInsideDirectory({ rootPath: runDir, targetPath: qaPath, requireExisting: true })) {
      const qa = readJsonIfExists(qaPath, null)
      for (const value of [qa?.visualReview?.contactSheet, ...(qa?.visualReview?.previews || []).map(item => item?.path)]) {
        const relativePath = normalizeSafeRelativePath(value)
        if (relativePath && isRunRelativePath({ runId: normalizedRunId, relativePath })) {
          add({ absolutePath: path.join(dataRoot, relativePath), kind: 'sheet', label: 'Published package preview', role: 'quality-first-package' })
        }
      }
    }
  }
  const qualityPackageDir = path.join(runDir, 'quality-first')
  for (const absolute of scanImages(qualityPackageDir, PROCESS_CANDIDATE_MAX_FILES)) {
    const base = path.basename(absolute).toLowerCase()
    add({
      absolutePath: absolute,
      kind: /sprite/.test(base) ? 'sheet' : 'process',
      label: /sprite/.test(base) ? 'Quality-first Sprite Sheet' : 'Quality-first review artifact',
      role: 'quality-first-package'
    })
  }

  const artifactCandidates = [
    runJson?.artifacts?.spritesheet,
    runJson?.artifacts?.spriteSheet,
    runJson?.artifacts?.contactSheet,
    path.join(runDir, 'spritesheet.webp'),
    path.join(runDir, 'spritesheet.png'),
    path.join(runDir, 'output', 'spritesheet.webp'),
    path.join(runDir, 'qa', 'full-pet-contact-sheet.png'),
    path.join(runDir, 'qa', 'previews', 'full-pet-contact-sheet.png')
  ]
  for (const candidate of artifactCandidates) {
    if (!candidate) continue
    const absolute = path.isAbsolute(String(candidate))
      ? String(candidate)
      : path.join(path.resolve(pluginDataDir), normalizeSafeRelativePath(candidate) || String(candidate))
    const base = path.basename(String(absolute)).toLowerCase()
    const isSheet = /sprite/.test(base)
    add({
      absolutePath: absolute,
      kind: isSheet ? 'sheet' : 'process',
      label: isSheet ? 'Sprite Sheet' : 'Contact Sheet',
      role: isSheet ? 'spritesheet' : 'contact-sheet'
    })
  }

  for (const actionId of OFFICIAL_PROGRESS_ACTION_IDS) {
    for (const name of ['strip.png', 'strip.webp']) {
      add({
        absolutePath: path.join(runDir, 'rows', actionId, name),
        kind: 'row',
        label: actionId + ' 动作条',
        role: 'row-strip',
        actionId
      })
    }
  }
  const anchorDir = path.join(runDir, 'inputs', 'anchors')
  for (const absolute of scanImages(anchorDir, 12)) {
    const base = path.basename(absolute).toLowerCase()
    const isIdentity = /identity|canonical|character-anchor/.test(base)
    add({
      absolutePath: absolute,
      kind: isIdentity ? 'identity' : 'anchor',
      label: isIdentity ? '身份参考' : '锚定板',
      role: isIdentity ? 'identity-reference' : 'anchor-board'
    })
  }

  const keyframeActionDir = path.join(runDir, 'inputs', 'keyframes', 'actions')
  for (const absolute of scanImages(keyframeActionDir, 24)) {
    const base = path.basename(absolute).toLowerCase()
    if (!/conditioning|reference-board|identity-board/.test(base)) continue
    const actionIdGuess = base.split('-')[0]
    const kind = /conditioning/.test(base)
      ? 'conditioning-board'
      : (/identity/.test(base) ? 'identity' : 'anchor')
    add({
      absolutePath: absolute,
      kind,
      label: kind === 'conditioning-board' ? '条件板' : (kind === 'identity' ? '身份板' : '参考板'),
      role: base.replace(/\.(png|webp|jpe?g|gif)$/i, ''),
      actionId: isSafePathSegment(actionIdGuess) ? actionIdGuess : 'process'
    })
  }

  const qualityReferenceDir = path.join(runDir, 'references')
  for (const absolute of scanImages(qualityReferenceDir, 32)) {
    const relativeToReferences = path.relative(qualityReferenceDir, absolute).split(path.sep)
    const actionId = isSafePathSegment(relativeToReferences[0]) ? relativeToReferences[0] : 'process'
    const base = path.basename(absolute).toLowerCase()
    add({
      absolutePath: absolute,
      kind: /action-reference-board/.test(base) ? 'conditioning-board' : 'anchor',
      label: /action-reference-board/.test(base) ? `${actionId} 条件板` : `${actionId} 角色锚定板`,
      role: base.replace(/\.(png|webp|jpe?g|gif)$/i, ''),
      actionId
    })
  }

  const qualityCandidateDir = path.join(runDir, 'candidates')
  for (const absolute of scanImages(qualityCandidateDir, PROCESS_CANDIDATE_MAX_FILES)) {
    const relativeToCandidates = path.relative(qualityCandidateDir, absolute).split(path.sep)
    const scope = normalizeText(relativeToCandidates[0])
    const actionId = scope.startsWith('action-') ? scope.slice('action-'.length) : scope
    if (!isSafePathSegment(actionId) || actionId === 'canonical') continue
    const relativeText = relativeToCandidates.join('/').toLowerCase()
    const base = path.basename(absolute).toLowerCase()
    const kind = /\/frames\//.test(`/${relativeText}`)
      ? 'frame'
      : /contact-sheet/.test(base)
        ? 'process'
        : /animation\.gif$/.test(base)
          ? 'process'
          : /sheet/.test(base) || /\/raw\//.test(`/${relativeText}`)
            ? 'sheet'
            : 'process'
    add({
      absolutePath: absolute,
      kind,
      label: kind === 'frame' ? `${actionId} 候选帧` : kind === 'sheet' ? `${actionId} 候选原图` : `${actionId} 处理产物`,
      role: relativeText.includes('/raw/') ? 'raw-candidate' : relativeText.includes('/processed/') ? 'processed-candidate' : 'candidate-evidence',
      actionId
    })
  }

  const repairRoot = path.join(runDir, 'repairs')
  if (fs.existsSync(repairRoot)) {
    let repairEntries = []
    try {
      repairEntries = fs.readdirSync(repairRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((left, right) => right.name.localeCompare(left.name))
    } catch (_) {}
    for (const repairEntry of repairEntries) {
      if (remaining() === 0 || scanBudget.remaining <= 0) break
      const archiveId = normalizeText(repairEntry.name).slice(0, 120)
      for (const candidateDirName of ['candidates', 'candidate-archives']) {
        const archivedCandidateRoot = path.join(repairRoot, repairEntry.name, candidateDirName)
        for (const absolute of scanImages(archivedCandidateRoot, PROCESS_CANDIDATE_MAX_FILES)) {
          const relativeParts = path.relative(archivedCandidateRoot, absolute).split(path.sep)
          const scope = normalizeText(relativeParts[0])
          const scopedActionId = scope === 'canonical'
            ? 'identity'
            : scope.startsWith('action-')
              ? scope.slice('action-'.length)
              : scope
          const actionId = isSafePathSegment(scopedActionId) ? scopedActionId : 'process'
          const identityAsset = actionId === 'identity'
          add({
            absolutePath: absolute,
            kind: 'process',
            label: identityAsset
              ? `历史身份候选 · ${archiveId}`
              : `历史 ${actionId} 付费候选 · ${archiveId}`,
            role: 'repair-archive',
            actionId
          })
        }
      }
      const archivedPromptRoot = path.join(repairRoot, repairEntry.name, 'prompts')
      for (const absolute of listPromptFilesRecursive(archivedPromptRoot, Math.min(256, remaining()), scanBudget)) {
        const base = path.basename(absolute, path.extname(absolute))
        const candidateMatch = base.match(/^([a-z0-9][a-z0-9._-]*?)-candidate(?:-|$)/i)
        const normalizedBase = normalizeText(candidateMatch?.[1] || base)
        const scopedActionId = /^canonical(?:-|$)/i.test(base) ? 'identity' : normalizedBase
        const actionId = isSafePathSegment(scopedActionId) ? scopedActionId : 'process'
        const promptRelativePath = toRunRelativePath({ pluginDataDir, runId: normalizedRunId, absolutePath: absolute })
        const promptText = readPromptTextIfExists(absolute).slice(0, 1200)
        if (!promptRelativePath || !promptText) continue
        add({
          absolutePath: absolute,
          kind: 'prompt',
          label: actionId === 'identity'
            ? `历史身份提示词 · ${archiveId}`
            : `历史 ${actionId} 提示词 · ${archiveId}`,
          role: 'repair-archive',
          actionId,
          promptText,
          promptRelativePath
        })
      }
    }
  }

  return processAssets.filter((asset) => normalizeSafeRelativePath(asset.relativePath))
}

const collectActionAssetsForRun = ({ pluginDataDir, runId, checkpoints = null, includePreviews = false }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) {
    return {
      actions: [],
      actionAssets: [],
      processAssets: [],
      availableActionIds: [],
      failedActionIds: [],
      importableActionIds: [],
      completeness: 'none'
    }
  }
  const { dataRoot, runDir, runId: normalizedRunId } = safeRun
  const checkpointActions = isPlainObject(checkpoints?.actions)
    ? checkpoints.actions
    : readJsonIfExists(path.join(runDir, 'full-pet-action-checkpoints.json'), { actions: {} })?.actions || {}
  const actionIds = createUniqueTextList([
    ...OFFICIAL_PROGRESS_ACTION_IDS,
    ...Object.keys(isPlainObject(checkpointActions) ? checkpointActions : {})
  ]).filter(isSafePathSegment)
  const actionAssets = []
  const actionViews = []
  const availableActionIds = []
  const failedActionIds = []
  const importableActionIds = []
  const processAssets = collectProcessAssetsForRun({
    pluginDataDir,
    runId: normalizedRunId,
    includePreviews
  })
  const identityProcess = processAssets.find((asset) => asset.kind === 'identity')
    || processAssets.find((asset) => asset.kind === 'anchor')
    || null

  for (const actionId of actionIds) {
    const record = isPlainObject(checkpointActions?.[actionId]) ? checkpointActions[actionId] : null
    const assets = []
    const failureEvidence = createFailureEvidenceList(record || {})
    let promptRelativePath = ''
    let promptText = ''

    const promptCandidates = [
      ...(() => {
        const qualityPromptDir = path.join(runDir, 'prompts', 'quality-first')
        if (!fs.existsSync(qualityPromptDir)) return []
        return fs.readdirSync(qualityPromptDir)
          .filter((name) => name.startsWith(`${actionId}-`) && /\.(txt|md)$/i.test(name))
          .sort()
          .map((name) => path.join(qualityPromptDir, name))
      })(),
      path.join(runDir, 'prompts', 'rows', `${actionId}.txt`),
      path.join(runDir, 'prompts', 'rows', `${actionId}.md`),
      path.join(runDir, 'prompts', 'keyframes', 'actions', `${actionId}-sprite-row.md`),
      path.join(runDir, 'prompts', 'keyframes', 'actions', `${actionId}.md`)
    ]
    for (const candidate of promptCandidates) {
      if (!fs.existsSync(candidate)) continue
      promptRelativePath = toRunRelativePath({ pluginDataDir, runId: normalizedRunId, absolutePath: candidate })
      promptText = readPromptTextIfExists(candidate)
      if (promptRelativePath) {
        assets.push({
          actionId,
          kind: 'prompt',
          relativePath: promptRelativePath,
          label: '提示词',
          role: 'prompt',
          previewable: false,
          promptText,
          promptRelativePath,
          failureEvidence: null
        })
      }
      break
    }

    if (identityProcess) {
      assets.push({
        ...identityProcess,
        actionId,
        kind: 'identity',
        label: identityProcess.label || '参考身份',
        role: identityProcess.role || 'identity-reference',
        failureEvidence: null
      })
    }

    for (const processAsset of processAssets) {
      if (processAsset.actionId !== actionId) continue
      if (!['conditioning-board', 'anchor', 'sheet', 'row', 'frame', 'process'].includes(processAsset.kind)) continue
      if (assets.some((asset) => asset.relativePath === processAsset.relativePath)) continue
      assets.push({
        ...processAsset,
        actionId,
        failureEvidence: record?.ok === false ? (failureEvidence[0] || null) : null
      })
      if (processAsset.kind !== 'row') {
        actionAssets.push(assets[assets.length - 1])
      }
    }

    const keyframes = Array.isArray(record?.keyframes) ? record.keyframes : []
    for (const [index, keyframe] of keyframes.slice(0, 4).entries()) {
      const relative = normalizeSafeRelativePath(
        keyframe?.relativePath || keyframe?.dataRelativePath || keyframe?.outputRelativePath
      )
      if (!relative) continue
      if (!isRunRelativePath({ runId: normalizedRunId, relativePath: relative })) continue
      const absolute = path.join(dataRoot, relative)
      const previewable = canPreviewImageFile(absolute)
      const previewDataUrl = includePreviews && previewable ? fileToPreviewDataUrl(absolute) : ''
      const keyframePrompt = normalizeSafeRelativePath(keyframe?.promptRelativePath)
      const keyframePromptInRun = isRunRelativePath({ runId: normalizedRunId, relativePath: keyframePrompt })
      const keyframePromptText = keyframePromptInRun
        ? readPromptTextIfExists(path.join(dataRoot, keyframePrompt))
        : ''
      assets.push({
        actionId,
        kind: 'keyframe',
        relativePath: relative,
        label: `关键帧 ${index + 1}`,
        role: normalizeText(keyframe?.role || keyframe?.stage || `keyframe-${index + 1}`),
        previewable,
        ...(previewDataUrl ? { previewDataUrl } : {}),
        ...(keyframePromptInRun
          ? {
              promptRelativePath: keyframePrompt,
              ...(keyframePromptText ? { promptText: keyframePromptText } : {})
            }
          : {}),
        failureEvidence: failureEvidence[0] || null
      })
      actionAssets.push(assets[assets.length - 1])
    }

    const failedStage = Array.isArray(record?.generationStages)
      ? record.generationStages.find((stage) => stage?.ok === false && stage?.promptRelativePath)
      : null
    const failedStagePrompt = normalizeSafeRelativePath(failedStage?.promptRelativePath)
    const hasKeyframeFailure = record?.ok === false && (
      /keyframe/i.test(normalizeText(failedStage?.stage || failedStage?.id || record?.error)) ||
      assets.some((asset) => asset.kind === 'keyframe' && /soft-retry/i.test(asset.promptRelativePath || ''))
    )
    const failedKeyframePrompt = hasKeyframeFailure
      ? (
          assets.find((asset) => asset.kind === 'keyframe' && asset.promptRelativePath === failedStagePrompt && asset.promptText) ||
          assets.find((asset) => asset.kind === 'keyframe' && /soft-retry/i.test(asset.promptRelativePath || '') && asset.promptText) ||
          assets.find((asset) => asset.kind === 'keyframe' && asset.promptText && asset.promptRelativePath)
        )
      : null
    if (failedKeyframePrompt) {
      promptText = failedKeyframePrompt.promptText
      promptRelativePath = failedKeyframePrompt.promptRelativePath
      const promptAsset = assets.find((asset) => asset.kind === 'prompt')
      if (promptAsset) {
        promptAsset.promptText = promptText
        promptAsset.promptRelativePath = promptRelativePath
        promptAsset.relativePath = promptRelativePath
      }
    }

    const rowFrames = Array.isArray(record?.row?.frames) ? record.row.frames : []
    for (const [index, frame] of rowFrames.slice(0, 8).entries()) {
      const relative = normalizeSafeRelativePath(frame?.relativePath || frame?.path)
      if (!relative) continue
      if (!isRunRelativePath({ runId: normalizedRunId, relativePath: relative })) continue
      const absolute = path.join(dataRoot, relative)
      const previewable = canPreviewImageFile(absolute)
      const previewDataUrl = includePreviews && previewable ? fileToPreviewDataUrl(absolute) : ''
      assets.push({
        actionId,
        kind: 'frame',
        relativePath: relative,
        label: `帧 ${index + 1}`,
        role: 'official-row-frame',
        previewable,
        ...(previewDataUrl ? { previewDataUrl } : {}),
        failureEvidence: record?.ok === false ? (failureEvidence[0] || null) : null
      })
      actionAssets.push(assets[assets.length - 1])
    }

    // Disk fallback for failed actions that still wrote frames/prompts.
    const officialFrameDir = path.join(runDir, 'official-row-frames', actionId)
    if (rowFrames.length === 0 && fs.existsSync(officialFrameDir)) {
      for (const [index, absolute] of listImageFilesRecursive(officialFrameDir, 8).entries()) {
        const relative = toRunRelativePath({ pluginDataDir, runId: normalizedRunId, absolutePath: absolute })
        if (!relative) continue
        const previewable = canPreviewImageFile(absolute)
        const previewDataUrl = includePreviews && previewable ? fileToPreviewDataUrl(absolute) : ''
        assets.push({
          actionId,
          kind: 'frame',
          relativePath: relative,
          label: `磁盘帧 ${index + 1}`,
          role: 'official-row-frame',
          previewable,
          ...(previewDataUrl ? { previewDataUrl } : {}),
          failureEvidence: failureEvidence[0] || null
        })
        actionAssets.push(assets[assets.length - 1])
      }
    }

    const stripCandidates = [
      path.join(runDir, 'rows', actionId, 'strip.png'),
      path.join(runDir, 'rows', actionId, 'strip.webp')
    ]
    for (const absolute of stripCandidates) {
      if (!fs.existsSync(absolute)) continue
      const relative = toRunRelativePath({ pluginDataDir, runId: normalizedRunId, absolutePath: absolute })
      if (!relative) continue
      if (assets.some((asset) => asset.relativePath === relative)) break
      const previewable = canPreviewImageFile(absolute)
      const previewDataUrl = includePreviews && previewable ? fileToPreviewDataUrl(absolute) : ''
      assets.push({
        actionId,
        kind: 'row',
        relativePath: relative,
        label: '动作条',
        role: 'row-strip',
        previewable,
        ...(previewDataUrl ? { previewDataUrl } : {}),
        failureEvidence: failureEvidence[0] || null
      })
      actionAssets.push(assets[assets.length - 1])
      break
    }

    const hasRow = rowFrames.length > 0 || assets.some((asset) => asset.kind === 'frame')
    const quality = normalizeText(record?.row?.quality || record?.quality)
    let status = 'pending'
    let reason = ''
    if (record?.ok === true && hasRow) {
      status = actionId === 'running-left' || quality === 'approved-mirror' ? 'mirrored' : 'passed'
      reason = status === 'mirrored' ? '已从 running-right 镜像' : '已通过'
    } else if (record?.ok === false || failureEvidence.length > 0) {
      status = 'failed'
      reason = failureEvidence[0]?.message || '动作生成失败'
    } else if (record) {
      status = hasRow ? 'passed' : 'pending'
      reason = hasRow ? '已通过' : ''
    }

    let importable = false
    if (status === 'passed' || status === 'mirrored') {
      try {
        readAcceptedActionFrames({ pluginDataDir, runId: normalizedRunId, record })
        importable = true
      } catch (_) {
        status = 'failed'
        reason = '动作帧缺失、已更改或没有完整的接受记录，请恢复后再导入'
      }
    }
    const previewable = assets.some((asset) => asset.previewable)
    if (importable) {
      availableActionIds.push(actionId)
      importableActionIds.push(actionId)
    }
    if (status === 'failed') failedActionIds.push(actionId)

    actionViews.push({
      actionId,
      status,
      reason,
      quality,
      updatedAt: normalizeText(record?.updatedAt),
      importable,
      previewable,
      score: failureEvidence[0]?.score ?? null,
      promptText,
      promptRelativePath,
      assets,
      failureEvidence
    })
  }

  // Directional pair consistency for importables.
  const availableSet = new Set(importableActionIds)
  if (availableSet.has('running-right') !== availableSet.has('running-left')) {
    for (const actionId of ['running-right', 'running-left']) {
      availableSet.delete(actionId)
      const view = actionViews.find((item) => item.actionId === actionId)
      if (view && view.importable) {
        view.importable = false
        if (view.status === 'passed' || view.status === 'mirrored') {
          view.reason = view.reason
            ? `${view.reason}；方向配对不完整，暂不可导入`
            : '方向配对不完整，暂不可导入'
        }
      }
    }
  }

  const finalImportable = actionViews.filter((item) => item.importable).map((item) => item.actionId)
  const finalAvailable = finalImportable.slice()
  const finalFailed = actionViews.filter((item) => item.status === 'failed').map((item) => item.actionId)
  const completeness = finalAvailable.length === 0
    ? 'none'
    : (finalFailed.length > 0 || finalAvailable.length < OFFICIAL_PROGRESS_ACTION_IDS.length)
      ? 'partial'
      : 'full'

  return {
    actions: actionViews,
    actionAssets: actionAssets.filter((asset) => normalizeSafeRelativePath(asset.relativePath)),
    processAssets,
    availableActionIds: finalAvailable,
    failedActionIds: finalFailed,
    importableActionIds: finalImportable,
    completeness
  }
}

module.exports = {
  readBasicActionCoverage,
  resolveOfficialActionCoverage,
  collectActionAssetsForRun,
  collectProcessAssetsForRun
}
