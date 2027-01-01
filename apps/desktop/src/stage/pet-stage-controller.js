(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetPetStage = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const MAX_STAGE_DISPLAY = 260
  const BUBBLE_TOP_INSET = 64

  const createPetStageController = ({
    canvas = null,
    catEl = null,
    openRigStageFactory = (opts) => ((typeof window !== 'undefined' && window.OpenPetOpenRigStage) || require('./open-rig-stage.js')).createOpenRigStage(opts),
    cubismStageFactory = (opts) => ((typeof window !== 'undefined' && window.OpenPetLive2DCubismStage) || require('./live2d-cubism-stage.js')).createLive2DCubismStage(opts),
    onViewport = () => {},
    onActionComplete = () => {},
    onHitArea = () => {},
    onMotionEvent = () => {},
    onDiagnostic = () => {}
  } = {}) => {
    let activeMode = 'sprite-atlas'
    let activeAdapter = null
    let currentConfig = null
    let currentScale = 0.5
    let currentViewport = null

    const computeRigViewport = (config, scale) => {
      const cw = Math.max(64, Number(config?.model?.canvasWidth || 512))
      const ch = Math.max(64, Number(config?.model?.canvasHeight || 512))
      const fitScale = Math.min(1, MAX_STAGE_DISPLAY / Math.max(cw, ch))
      const logicalW = Math.max(64, Math.round(cw * fitScale))
      const logicalH = Math.max(64, Math.round(ch * fitScale))
      const padding = 8
      return {
        viewport: {
          x: 0,
          y: 0,
          width: logicalW,
          height: logicalH,
          padding,
          topInset: BUBBLE_TOP_INSET,
          scale
        },
        cssWidth: Math.max(1, Math.round(logicalW * scale)),
        cssHeight: Math.max(1, Math.round(logicalH * scale))
      }
    }

    const syncVisibility = (mode) => {
      const isSprite = mode === 'sprite-atlas'
      if (canvas?.style) canvas.style.display = isSprite ? 'none' : 'block'
      if (catEl?.style) catEl.style.display = isSprite ? '' : 'none'
    }

    const applyStageLayout = (config, scale) => {
      if (activeMode === 'sprite-atlas') return null
      const { viewport, cssWidth, cssHeight } = computeRigViewport(config, scale)
      currentViewport = viewport
      const dpr = (typeof window !== 'undefined' && Number(window.devicePixelRatio)) || 1
      activeAdapter?.resize?.(cssWidth, cssHeight, dpr)
      if (canvas?.style) {
        const winW = Math.max(1, Math.round((viewport.width + viewport.padding * 2) * scale))
        canvas.style.left = `${Math.round((winW - cssWidth) / 2)}px`
        canvas.style.bottom = `${Math.round(viewport.padding * scale)}px`
      }
      onViewport(viewport)
      return viewport
    }

    const disposeActiveAdapter = () => {
      activeAdapter?.dispose?.()
      activeAdapter = null
    }

    const configure = async (config, scale = currentScale) => {
      currentConfig = config
      currentScale = scale
      const nextMode = config?.renderMode || 'sprite-atlas'
      activeMode = nextMode
      disposeActiveAdapter()
      syncVisibility(nextMode)

      if (nextMode === 'sprite-atlas') {
        currentViewport = null
        return { mode: 'sprite-atlas' }
      }

      let loadConfig = config
      if (nextMode === 'live2d-cubism') {
        const forwardedCoreUrl = config?.model?.cubismCoreUrl || config?.cubismCoreUrl || ''
        if (forwardedCoreUrl && config?.model && !config.model.cubismCoreUrl) {
          loadConfig = { ...config, model: { ...config.model, cubismCoreUrl: forwardedCoreUrl } }
        }
        activeAdapter = cubismStageFactory({
          canvas,
          onActionComplete: () => onActionComplete(config.defaultAction),
          onHitArea,
          onMotionEvent,
          onDiagnostic
        })
      } else {
        activeAdapter = openRigStageFactory({
          canvas,
          onActionComplete: () => onActionComplete(config.defaultAction),
          onHitArea,
          onMotionEvent,
          onDiagnostic
        })
      }

      applyStageLayout(loadConfig, scale)
      await activeAdapter.load(loadConfig)
      if (nextMode === 'live2d-cubism' && !(Number(loadConfig?.model?.canvasWidth) > 0 && Number(loadConfig?.model?.canvasHeight) > 0)) {
        const metrics = activeAdapter?.getCanvasMetrics?.()
        if (metrics && Number(metrics.canvasWidth) > 0 && Number(metrics.canvasHeight) > 0) {
          const aspect = Number(metrics.canvasWidth) / Number(metrics.canvasHeight)
          if (Number.isFinite(aspect) && Math.abs(aspect - 1) > 0.05) {
            loadConfig = {
              ...loadConfig,
              model: {
                ...loadConfig.model,
                canvasWidth: Math.round(metrics.canvasWidth),
                canvasHeight: Math.round(metrics.canvasHeight)
              }
            }
            currentConfig = loadConfig
            applyStageLayout(loadConfig, scale)
          }
        }
      }
      const stagePreset = loadConfig?.stagePreset && typeof loadConfig.stagePreset === 'object' && !Array.isArray(loadConfig.stagePreset)
        ? loadConfig.stagePreset
        : null
      if (stagePreset) {
        if (stagePreset.runtimeOptions && typeof stagePreset.runtimeOptions === 'object') {
          activeAdapter?.setRuntimeOptions?.(stagePreset.runtimeOptions)
        }
        if (stagePreset.facing === -1 || stagePreset.facing === 1) {
          activeAdapter?.setFacing?.(stagePreset.facing)
        }
        if (stagePreset.posture) {
          activeAdapter?.setMotionState?.({ posture: stagePreset.posture })
        }
        if (stagePreset.physicsTuning && typeof stagePreset.physicsTuning === 'object') {
          activeAdapter?.setPhysicsTuning?.(stagePreset.physicsTuning)
        }
        if (stagePreset.camera && typeof stagePreset.camera === 'object') {
          activeAdapter?.setCamera?.(stagePreset.camera)
        }
        if (typeof stagePreset.expressionIntensity === 'number') {
          activeAdapter?.setExpressionIntensity?.(stagePreset.expressionIntensity)
        }
        if (typeof stagePreset.skin === 'string' && stagePreset.skin) {
          activeAdapter?.setSkin?.(stagePreset.skin)
        }
        if (Array.isArray(stagePreset.skins) && stagePreset.skins.length > 0) {
          activeAdapter?.setSkins?.(stagePreset.skins)
        }
        if (typeof stagePreset.soundVolume === 'number' && Number.isFinite(stagePreset.soundVolume)) {
          activeAdapter?.setSoundVolume?.(stagePreset.soundVolume)
        }
        if (typeof stagePreset.timeScale === 'number' && Number.isFinite(stagePreset.timeScale)) {
          activeAdapter?.setTimeScale?.(stagePreset.timeScale)
        }
        if (stagePreset.stageTint && typeof stagePreset.stageTint === 'object') {
          activeAdapter?.setStageTint?.(stagePreset.stageTint)
        }
        if (stagePreset.expression) {
          activeAdapter?.setExpression?.(stagePreset.expression, { fadeMs: 0 })
        }
        if (Array.isArray(stagePreset.overlayExpressions) && stagePreset.overlayExpressions.length > 0) {
          activeAdapter?.setOverlayExpressions?.(stagePreset.overlayExpressions)
        }
        if (stagePreset.poseParts && typeof stagePreset.poseParts === 'object') {
          for (const [groupId, partId] of Object.entries(stagePreset.poseParts)) {
            if (typeof partId === 'string' && partId) activeAdapter?.setPosePart?.(partId, groupId)
          }
        }
        if (stagePreset.partOpacityOverrides && typeof stagePreset.partOpacityOverrides === 'object') {
          for (const [partId, opacity] of Object.entries(stagePreset.partOpacityOverrides)) {
            if (typeof opacity === 'number' && Number.isFinite(opacity)) {
              activeAdapter?.setPartOpacity?.(partId, opacity)
            }
          }
        }
        if (stagePreset.parameterOverrides && typeof stagePreset.parameterOverrides === 'object') {
          for (const [paramId, value] of Object.entries(stagePreset.parameterOverrides)) {
            if (typeof value === 'number' && Number.isFinite(value)) {
              activeAdapter?.setParameterOverride?.(paramId, value)
            }
          }
        }
      }
      if (loadConfig?.runtimeOptions && typeof loadConfig.runtimeOptions === 'object') {
        activeAdapter?.setRuntimeOptions?.(loadConfig.runtimeOptions)
      }
      if (loadConfig?.facing !== undefined) {
        activeAdapter?.setFacing?.(loadConfig.facing)
      }
      if (loadConfig?.motionState && typeof loadConfig.motionState === 'object') {
        activeAdapter?.setMotionState?.(loadConfig.motionState)
      }
      if (loadConfig?.physicsTuning && typeof loadConfig.physicsTuning === 'object') {
        activeAdapter?.setPhysicsTuning?.(loadConfig.physicsTuning)
      }
      if (loadConfig?.camera && typeof loadConfig.camera === 'object') {
        activeAdapter?.setCamera?.(loadConfig.camera)
      }
      return { mode: nextMode, state: activeAdapter.getState?.() || null }
    }

    const setScale = (scale) => {
      currentScale = scale
      if (activeMode !== 'sprite-atlas' && currentConfig) {
        applyStageLayout(currentConfig, scale)
      }
    }

    const forwardAdapterMethod = (methodName, ...args) => {
      if (activeMode === 'sprite-atlas') return false
      if (typeof activeAdapter?.[methodName] !== 'function') return false
      const result = activeAdapter[methodName](...args)
      return result === undefined ? true : result
    }

    return {
      isSpriteMode: () => activeMode === 'sprite-atlas',
      getMode: () => activeMode,
      getCurrentViewport: () => currentViewport,
      configure,
      setScale,
      setAction(actionId, opts) {
        if (activeMode === 'sprite-atlas') return false
        if (opts && typeof opts === 'object') {
          if (opts.facing !== undefined) activeAdapter?.setFacing?.(opts.facing)
          if (opts.motionState && typeof opts.motionState === 'object') activeAdapter?.setMotionState?.(opts.motionState)
        }
        return Boolean(activeAdapter?.setAction?.(actionId, opts))
      },
      setExpression(expr, opts) {
        if (activeMode !== 'sprite-atlas') activeAdapter?.setExpression?.(expr, opts)
      },
      setOverlayExpressions(...args) {
        return forwardAdapterMethod('setOverlayExpressions', ...args)
      },
      setLookAt(nx, ny) {
        if (activeMode !== 'sprite-atlas') activeAdapter?.setLookAt?.(nx, ny)
      },
      setLipSync(level, durationMs, vowel) {
        if (activeMode !== 'sprite-atlas') activeAdapter?.setLipSync?.(level, durationMs, vowel)
      },
      setPhysicsImpulse(vx, vy) {
        if (activeMode !== 'sprite-atlas') activeAdapter?.setPhysicsImpulse?.(vx, vy)
      },
      setFacing(...args) {
        return forwardAdapterMethod('setFacing', ...args)
      },
      setMotionState(...args) {
        return forwardAdapterMethod('setMotionState', ...args)
      },
      setOverlayAction(...args) {
        return forwardAdapterMethod('setOverlayAction', ...args)
      },
      clearOverlayAction(...args) {
        return forwardAdapterMethod('clearOverlayAction', ...args)
      },
      setPhysicsTuning(...args) {
        return forwardAdapterMethod('setPhysicsTuning', ...args)
      },
      resetPhysicsTuning(...args) {
        return forwardAdapterMethod('resetPhysicsTuning', ...args)
      },
      playVisemeTimeline(...args) {
        return forwardAdapterMethod('playVisemeTimeline', ...args)
      },
      clearVisemeTimeline(...args) {
        return forwardAdapterMethod('clearVisemeTimeline', ...args)
      },
      setParameterOverride(...args) {
        return forwardAdapterMethod('setParameterOverride', ...args)
      },
      clearParameterOverride(...args) {
        return forwardAdapterMethod('clearParameterOverride', ...args)
      },
      clearParameterOverrides(...args) {
        return forwardAdapterMethod('clearParameterOverrides', ...args)
      },
      setRuntimeOptions(...args) {
        return forwardAdapterMethod('setRuntimeOptions', ...args)
      },
      setCamera(...args) {
        return forwardAdapterMethod('setCamera', ...args)
      },
      resetCamera(...args) {
        return forwardAdapterMethod('resetCamera', ...args)
      },
      autoFrameCamera(...args) {
        return forwardAdapterMethod('autoFrameCamera', ...args)
      },
      setStageTint(...args) {
        return forwardAdapterMethod('setStageTint', ...args)
      },
      resetStageTint(...args) {
        return forwardAdapterMethod('resetStageTint', ...args)
      },
      setPosePart(...args) {
        return forwardAdapterMethod('setPosePart', ...args)
      },
      setPartOpacity(...args) {
        return forwardAdapterMethod('setPartOpacity', ...args)
      },
      clearPartOpacityOverrides(...args) {
        return forwardAdapterMethod('clearPartOpacityOverrides', ...args)
      },
      setExpressionIntensity(...args) {
        return forwardAdapterMethod('setExpressionIntensity', ...args)
      },
      setSkin(...args) {
        return forwardAdapterMethod('setSkin', ...args)
      },
      setSkins(...args) {
        return forwardAdapterMethod('setSkins', ...args)
      },
      setSoundVolume(...args) {
        return forwardAdapterMethod('setSoundVolume', ...args)
      },
      setTimeScale(...args) {
        return forwardAdapterMethod('setTimeScale', ...args)
      },
      setPaused(...args) {
        return forwardAdapterMethod('setPaused', ...args)
      },
      seekMotion(...args) {
        return forwardAdapterMethod('seekMotion', ...args)
      },
      triggerHitArea(...args) {
        return forwardAdapterMethod('triggerHitArea', ...args)
      },
      getInspectorState() {
        if (activeMode === 'sprite-atlas') return null
        return activeAdapter?.getInspectorState?.() ?? null
      },
      hitTest(clientX, clientY, opts) {
        if (activeMode === 'sprite-atlas') return null
        return activeAdapter?.hitTest?.(clientX, clientY, opts) || { hit: true, areaId: '', partId: '' }
      },
      dispose() {
        disposeActiveAdapter()
        activeMode = 'sprite-atlas'
        currentConfig = null
      }
    }
  }

  return { createPetStageController }
})
