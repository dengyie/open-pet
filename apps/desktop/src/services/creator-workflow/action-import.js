// Workflow operation with explicit service dependencies.
const { getExpectedInstalledPackageHash } = require('../../../../../examples/plugins/creator-studio/lib/run-store')
const { readAcceptedActionFrames } = require('./action-frames')
const createImportAvailableActions = dependencies => {
  const { CREATOR_STUDIO_PLUGIN_ID, OFFICIAL_PROGRESS_ACTION_IDS, assertPluginReady, collectActionAssetsForRun, createRunView, createUniqueTextList, createWorkflowResult, fs, getCommandMessage, getCreatorStudioRun, getSafeCreatorRunDir, isPathInsideDirectory, isPlainObject, isSafePathSegment, isSafeRunId, normalizeText, nowMs, path, petPackService, pluginService, readJsonIfExists, readWorkflowDiagnostics, recordLog, runExclusively, sanitizeLogText, slugify, writeJsonAtomic } = dependencies
  return async ({ runId, activate = true } = {}) => {
    const normalizedRunId = normalizeText(runId)
    if (!normalizedRunId) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_run_id',
        message: '导入可用动作需要 run id'
      })
    }
    if (!isSafeRunId(normalizedRunId)) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_run_id',
        message: '导入可用动作需要安全的 run id'
      })
    }

    return runExclusively({
      mode: 'full-pet',
      message: `正在导入 run ${normalizedRunId} 的可用动作`
    }, async () => {
      assertPluginReady()
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId: normalizedRunId, requireExisting: true })
      if (!safeRun) {
        return createWorkflowResult({
          state: 'missing-input',
          code: 'run_not_found',
          message: `找不到 run ${normalizedRunId}`
        })
      }
      const { runDir } = safeRun
      const runPath = path.join(runDir, 'run.json')
      const run = readJsonIfExists(runPath, null)
      if (!isPlainObject(run) || normalizeText(run.runId) !== normalizedRunId) {
        return createWorkflowResult({
          state: 'missing-input',
          code: 'run_not_found',
          message: `找不到 run ${normalizedRunId}`
        })
      }

      const checkpoints = readJsonIfExists(path.join(runDir, 'full-pet-action-checkpoints.json'), null)
      const diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: normalizedRunId })
      const assetBundle = collectActionAssetsForRun({
        pluginDataDir,
        runId: normalizedRunId,
        checkpoints
      })
      const progress = diagnostics?.progress || null
      let availableActionIds = createUniqueTextList(
        assetBundle.importableActionIds
      )
      const availableSet = new Set(availableActionIds)
      if (availableSet.has('running-right') !== availableSet.has('running-left')) {
        availableSet.delete('running-right')
        availableSet.delete('running-left')
      }
      availableActionIds = [...availableSet]
      let failedActionIds = createUniqueTextList([...(progress?.failedActionIds || []), ...assetBundle.failedActionIds])
      let omittedActionIds = createUniqueTextList([
        ...failedActionIds,
        ...OFFICIAL_PROGRESS_ACTION_IDS.filter((actionId) => !availableSet.has(actionId))
      ])
      const idleRequiredResult = () => createWorkflowResult({
        state: 'review-required',
        code: 'idle_action_required',
        message: '缺少已接受且完整的默认待机动作，请先生成或恢复 idle 再导入。',
        run: createRunView({ state: 'review-required', mode: 'full-pet', runId: normalizedRunId,
          commandId: 'import-available-actions', message: 'Accepted idle action required', diagnostics }),
        diagnostics,
        actionAssets: assetBundle.actionAssets,
        processAssets: assetBundle.processAssets || [],
        completeness: 'none',
        availableActionIds: [],
        failedActionIds,
        omittedActionIds,
        importNotes: '缺少真实 idle，尚未导入；已生成素材保留供审查和恢复。'
      })
      const outputDirExisting = normalizeText(run?.artifacts?.outputDir)
      const creationMode = normalizeText(run?.creationMode || run?.generationTask?.creationMode)
      const isRigRun = creationMode === 'live2d-rig' || creationMode === 'skeleton-spine'
      const hasExistingRigOutput = Boolean(
        isRigRun &&
        outputDirExisting &&
        isPathInsideDirectory({ rootPath: runDir, targetPath: outputDirExisting, requireExisting: true }) &&
        fs.existsSync(outputDirExisting) &&
        fs.existsSync(path.join(outputDirExisting, 'pet.json')) &&
        fs.existsSync(path.join(outputDirExisting, 'rig.json')) &&
        ['ready_for_review', 'approved', 'imported'].includes(normalizeText(run?.status))
      )
      if (!hasExistingRigOutput && !availableActionIds.includes('idle')) return idleRequiredResult()

      const defaultActionNote = ''
      let importedPackId = ''
      let importedPackageHash = ''
      let activatedPackId = ''
      let activePet = null
      let importMessage = ''
      let usedPartialComposer = false

      const hasExistingImportableOutput = hasExistingRigOutput || Boolean(
        outputDirExisting &&
        isPathInsideDirectory({ rootPath: runDir, targetPath: outputDirExisting, requireExisting: true }) &&
        fs.existsSync(outputDirExisting) &&
        fs.existsSync(path.join(outputDirExisting, 'pet.json')) &&
        availableActionIds.includes('idle') &&
        Object.entries(checkpoints?.actions || {}).every(([id, record]) => record?.ok !== true || availableActionIds.includes(id)) &&
        ['ready_for_review', 'approved', 'imported'].includes(normalizeText(run?.status))
      )

      if (hasExistingImportableOutput && petPackService?.inspectPackSource && petPackService?.importPack) {
        try {
          if (normalizeText(run.status) === 'ready_for_review') {
            await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, 'approve-run', {
              runId: normalizedRunId,
              humanApproval: {
                approved: true,
                source: 'control-center',
                approvedAt: new Date(nowMs()).toISOString(),
                evidenceVersion: 1
              }
            })
          }
          const imported = await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, 'import-approved-pet', {
            runId: normalizedRunId,
            activate: activate !== false
          })
          const importedRun = getCreatorStudioRun(imported)
          importedPackId = normalizeText(importedRun?.importedPackId || imported?.result?.imported?.pack?.id)
          importedPackageHash = normalizeText(importedRun?.importedPackageHash || imported?.result?.imported?.pack?.packageHash)
          activatedPackId = normalizeText(importedRun?.activatedPackId || imported?.result?.activated?.activePackId)
          activePet = imported?.result?.imported?.pack || null
          importMessage = getCommandMessage(imported, `已导入可用动作：${availableActionIds.join(', ')}`)
          if (!importedPackId) throw new Error('Published pet import did not return an installed pack')
        } catch (error) {
          recordLog({ level: 'warn', event: 'creator.workflow.published-import-failed',
            message: 'Published pet import failed; preserving its native playback format',
            details: { runId: normalizedRunId, errorMessage: sanitizeLogText(error?.message || 'import failed', { maxChars: 160 }) } })
          const latestDiagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: normalizedRunId })
          const message = '动作包导入未完成，生成素材已保留；请重试导入以完成安装和激活。'
          return createWorkflowResult({
            state: 'import-failed', code: 'published_pack_import_failed', message,
            run: createRunView({ state: 'import-failed', mode: 'full-pet', runId: normalizedRunId,
              commandId: 'import-available-actions', message, diagnostics: latestDiagnostics }),
            diagnostics: latestDiagnostics, actionAssets: assetBundle.actionAssets,
            processAssets: assetBundle.processAssets || [], completeness: assetBundle.completeness,
            availableActionIds, failedActionIds, omittedActionIds
          })
        }
      }

      const degradedActionIds = []
      if (!importedPackId) {
        if (!petPackService?.inspectPackSource || !petPackService?.importPack) {
          return createWorkflowResult({
            state: 'import-failed',
            code: 'pet_pack_import_unavailable',
            message: '当前 Host 未启用 pet pack 导入能力，无法导入可用动作',
            run: createRunView({
              state: 'import-failed',
              mode: 'full-pet',
              runId: normalizedRunId,
              commandId: 'import-available-actions',
              message: 'pet pack import unavailable',
              diagnostics
            }),
            diagnostics,
            actionAssets: assetBundle.actionAssets,
          processAssets: assetBundle.processAssets || [],
            completeness: 'partial',
            availableActionIds,
            failedActionIds,
            omittedActionIds
          })
        }

        const partialRoot = path.join(runDir, 'partial-import')
        const framesRoot = path.join(partialRoot, 'frames')
        const spritesRoot = path.join(partialRoot, 'sprites')
        fs.rmSync(partialRoot, { recursive: true, force: true })
        fs.mkdirSync(framesRoot, { recursive: true })
        fs.mkdirSync(spritesRoot, { recursive: true })

        let actions = []
        const partialCompositionFailedActionIds = []
        const { processActionFolder } = require('../sprite-generator')
        const markPartialCompositionFailure = (actionId, error = null) => {
          const safeActionId = isSafePathSegment(actionId) ? actionId : 'invalid-action'
          if (!partialCompositionFailedActionIds.includes(safeActionId)) {
            partialCompositionFailedActionIds.push(safeActionId)
          }
          recordLog({
            level: 'warn',
            event: 'creator.workflow.partial-action-skipped',
            message: 'Creator partial import skipped an invalid action asset',
            details: {
              runId: normalizedRunId,
              actionId: safeActionId,
              errorMessage: sanitizeLogText(error?.message || 'frame composition failed', { maxChars: 160 })
            }
          })
        }
        for (const actionId of availableActionIds) {
          if (!isSafePathSegment(actionId)) {
            markPartialCompositionFailure(actionId)
            continue
          }
          const actionDir = path.join(framesRoot, actionId)
          try {
            // Re-read after any awaited command, and copy the exact bytes that
            // were hashed rather than reopening a possibly changed source.
            const frames = readAcceptedActionFrames({ pluginDataDir, runId: normalizedRunId,
              record: checkpoints?.actions?.[actionId], includeBytes: true })
            const frameDurations = checkpoints.actions[actionId].row.frames.map(frame => Number(frame.durationMs) || 100)
            fs.mkdirSync(actionDir, { recursive: true })
            frames.forEach((frame, index) => {
              const ext = path.extname(frame.path) || '.png'
              fs.writeFileSync(path.join(actionDir, `${String(index + 1).padStart(2, '0')}${ext}`), frame.bytes)
            })
            const files = fs.readdirSync(actionDir).filter((name) => !name.startsWith('.')).sort()
            if (!files.length) {
              markPartialCompositionFailure(actionId)
              continue
            }
            const generatedAction = await processActionFolder({
              folderEntry: { name: actionId },
              framesRoot,
              spritesDir: spritesRoot,
              labels: { [actionId]: actionId },
              logger: { log: () => {}, warn: () => {} },
              spriteRelativeDir: 'sprites'
            })
            if (!generatedAction) {
              markPartialCompositionFailure(actionId)
              continue
            }
            actions.push({
              ...generatedAction,
              kind: actionId === 'idle' ? 'state' : 'action',
              loop: actionId === 'idle' || actionId.startsWith('running'),
              frameMs: Math.round(frameDurations.reduce((total, duration) => total + duration, 0) / frameDurations.length),
              frameDurations,
              frameRow: 0,
              frameColumn: 0
            })
          } catch (error) {
            fs.rmSync(actionDir, { recursive: true, force: true })
            fs.rmSync(path.join(spritesRoot, `${actionId}.png`), { force: true })
            markPartialCompositionFailure(actionId, error)
          }
        }

        const hasRunningRight = actions.some((action) => action.id === 'running-right')
        const hasRunningLeft = actions.some((action) => action.id === 'running-left')
        if (hasRunningRight !== hasRunningLeft) {
          actions = actions.filter((action) => !['running-right', 'running-left'].includes(action.id))
          markPartialCompositionFailure('running-right')
          markPartialCompositionFailure('running-left')
        }
        availableActionIds = createUniqueTextList(actions.map((action) => action.id))
        failedActionIds = createUniqueTextList([...failedActionIds, ...partialCompositionFailedActionIds])
        omittedActionIds = createUniqueTextList([...omittedActionIds, ...partialCompositionFailedActionIds])

        if (!actions.some((action) => action.id === 'idle')) return idleRequiredResult()

        availableActionIds = createUniqueTextList(actions.map((action) => action.id))

        const petId = normalizeText(run?.petId) || slugify(run?.input?.petName || normalizedRunId)
        const displayName = normalizeText(run?.input?.petName) || petId
        const clickAction = actions.some((action) => action.id === 'waving') ? 'waving' : 'idle'
        const actionAvailability = Object.fromEntries(OFFICIAL_PROGRESS_ACTION_IDS.map((actionId) => {
          const available = actions.some((action) => action.id === actionId)
          const degraded = degradedActionIds.includes(actionId)
          return [actionId, {
            available: available && !degraded,
            quality: degraded ? 'placeholder' : (available ? 'row-real' : ''),
            reason: degraded
              ? 'idle-placeholder-fallback'
              : (available ? '' : (failedActionIds.includes(actionId) ? 'failed' : 'omitted'))
          }]
        }))
        const manifest = {
          schemaVersion: 1,
          id: petId,
          displayName,
          version: '1.0.0-partial',
          defaultAction: 'idle',
          clickAction,
          requiredActionIds: ['idle'],
          availableActionIds: actions.map((action) => action.id),
          degradedActionIds,
          omittedActionIds: omittedActionIds.filter((actionId) => !actions.some((action) => action.id === actionId)),
          actionAvailability,
          actions,
          creatorStudio: {
            sourceRunId: normalizedRunId,
            importMode: 'available-actions',
            completeness: 'partial',
            failedActionIds,
            degradedActionIds,
            notes: defaultActionNote
          }
        }
        try {
          writeJsonAtomic(path.join(partialRoot, 'pet.json'), manifest)
        } catch (error) {
          recordLog({
            level: 'error',
            message: 'Failed to persist pet.json during partial import',
            error: error.message,
            runId: normalizedRunId
          })
          return createWorkflowResult({
            state: 'import-failed',
            code: 'persist_failed',
            message: `pet.json 写入失败：${error.message}`,
            run: createRunView({
              state: 'import-failed',
              mode: 'full-pet',
              runId: normalizedRunId,
              commandId: 'import-available-actions',
              message: `pet.json persist failed: ${error.message}`,
              diagnostics
            }),
            diagnostics,
            actionAssets: assetBundle.actionAssets,
            processAssets: assetBundle.processAssets || [],
            completeness: 'partial',
            availableActionIds,
            failedActionIds,
            omittedActionIds,
            importNotes: `pet.json 写入失败：${error.message}`,
            persistFailed: true
          })
        }
        usedPartialComposer = true

        const inspection = await petPackService.inspectPackSource(partialRoot)
        if (!inspection?.valid || !inspection.selectionId) {
          const errors = Array.isArray(inspection?.errors) ? inspection.errors.join('; ') : 'partial pack inspection failed'
          return createWorkflowResult({
            state: 'import-failed',
            code: 'partial_pack_invalid',
            message: `可用动作包校验失败：${errors}`,
            run: createRunView({
              state: 'import-failed',
              mode: 'full-pet',
              runId: normalizedRunId,
              commandId: 'import-available-actions',
              message: errors,
              diagnostics
            }),
            diagnostics,
            actionAssets: assetBundle.actionAssets,
          processAssets: assetBundle.processAssets || [],
            completeness: 'partial',
            availableActionIds,
            failedActionIds,
            omittedActionIds,
            importNotes: errors
          })
        }

        const expectedInstalledPackageHash = getExpectedInstalledPackageHash(run, inspection.pack)
        let imported
        try {
          if (inspection.pack?.conflict?.installed && !expectedInstalledPackageHash) {
            throw Object.assign(new Error(`已安装 ID 为 "${petId}" 的宠物包；未替换现有宠物包。`), { code: 'pet_pack_import_conflict' })
          }
          imported = await petPackService.importPack(inspection.selectionId, { expectedInstalledPackageHash })
        } catch (error) {
          if (error?.code !== 'pet_pack_import_conflict') throw error
          return createWorkflowResult({ state: 'import-failed', code: error.code, message: error.message,
            run: createRunView({ state: 'import-failed', mode: 'full-pet', runId: normalizedRunId,
              commandId: 'import-available-actions', message: error.message, diagnostics }), diagnostics,
            actionAssets: assetBundle.actionAssets, processAssets: assetBundle.processAssets || [],
            availableActionIds, failedActionIds, omittedActionIds })
        }
        importedPackId = normalizeText(imported?.pack?.id || imported?.manifest?.id)
        importedPackageHash = normalizeText(imported?.pack?.packageHash)
        activePet = imported?.pack || null
        if (activate !== false && importedPackId && petPackService.setActivePack) {
          const activated = await petPackService.setActivePack(importedPackId)
          activatedPackId = normalizeText(activated?.activePackId || importedPackId)
          activePet = activated?.pack || activePet
        }
        importMessage = `已导入可用动作（partial）：${availableActionIds.join(', ')}`
      }

      let runPersistFailed = false
      try {
        const latest = readJsonIfExists(runPath, run) || run
        writeJsonAtomic(runPath, {
          ...latest,
          status: 'imported',
          importStatus: 'imported',
          currentStep: 'imported',
          importedPackId,
          importedPackageHash,
          activatedPackId,
          importCompleteness: failedActionIds.length ? 'partial' : 'full',
          availableActionIds,
          omittedActionIds,
          failedActionIds,
          importNotes: defaultActionNote || (failedActionIds.length
            ? `已导入可用动作，失败动作未导入：${failedActionIds.join(', ')}`
            : '已导入全部可用动作')
        })
      } catch (error) {
        runPersistFailed = true
        recordLog({
          level: 'error',
          message: 'Failed to persist run.json after import',
          error: error.message,
          runId: normalizedRunId,
          runPath
        })
      }

      const nextDiagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: normalizedRunId })
      const notes = [
        failedActionIds.length ? `失败未导入：${failedActionIds.join(', ')}` : '',
        defaultActionNote,
        usedPartialComposer ? '使用了可用动作 partial 包导入' : '',
        runPersistFailed ? 'run.json 状态更新失败（导入已成功）' : ''
      ].filter(Boolean).join('；')

      return createWorkflowResult({
        state: 'completed',
        code: failedActionIds.length ? 'partial_actions_imported' : 'actions_imported',
        message: importMessage || `已导入可用动作：${availableActionIds.join(', ')}`,
        run: createRunView({
          state: 'completed',
          mode: 'full-pet',
          runId: normalizedRunId,
          commandId: 'import-available-actions',
          message: importMessage || 'imported available actions',
          importedPackId,
          importedPackageHash,
          activatedPackId,
          diagnostics: nextDiagnostics
        }),
        activePet,
        diagnostics: nextDiagnostics,
        actionAssets: assetBundle.actionAssets,
        processAssets: assetBundle.processAssets || [],
        completeness: failedActionIds.length || usedPartialComposer ? 'partial' : 'full',
        availableActionIds,
        failedActionIds,
        omittedActionIds,
        degradedActionIds,
        importNotes: notes,
        persistFailed: runPersistFailed
      })
    })
  }
}

module.exports = { createImportAvailableActions }
