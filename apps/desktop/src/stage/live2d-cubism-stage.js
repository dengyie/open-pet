(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetLive2DCubismStage = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const defaultLoadImage = (url) => new Promise((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load preview image: ${url}`))
    img.src = url
  })

  const createLive2DCubismStage = ({
    canvas,
    loadImage = defaultLoadImage,
    getCubismCore = () => (typeof window !== 'undefined' ? window.Live2DCubismCore || null : null),
    onDiagnostic = () => {}
  } = {}) => {
    let currentConfig = null
    let previewImg = null
    let coreAvailable = false
    let currentAction = 'idle'
    let currentExpression = 'normal'
    let cssWidth = 256
    let cssHeight = 256

    const drawPreviewFallback = () => {
      if (!canvas || !previewImg) return
      const ctx = canvas.getContext?.('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const scale = Math.min(canvas.width / Math.max(1, previewImg.width), canvas.height / Math.max(1, previewImg.height))
      const w = previewImg.width * scale
      const h = previewImg.height * scale
      ctx.drawImage(previewImg, (canvas.width - w) / 2, canvas.height - h, w, h)
    }

    const load = async (config) => {
      currentConfig = config
      currentAction = config?.defaultAction || 'idle'
      currentExpression = 'normal'
      const core = getCubismCore()
      coreAvailable = Boolean(core)

      if (!coreAvailable) {
        onDiagnostic({
          event: 'live2d.cubism.core-missing',
          level: 'warn',
          message: 'Live2D Cubism Core (live2dcubismcore.min.js) is not installed; displaying static preview fallback'
        })
        if (config?.model?.previewUrl) {
          try {
            previewImg = await loadImage(config.model.previewUrl)
            drawPreviewFallback()
          } catch (_) {
            previewImg = null
          }
        }
        return { ok: true, mode: 'preview-fallback', coreAvailable: false }
      }

      onDiagnostic({
        event: 'live2d.cubism.core-ready',
        level: 'info',
        message: 'Live2D Cubism Core detected for Track 2 model',
        modelJsonUrl: config?.model?.modelJsonUrl || ''
      })
      if (config?.model?.previewUrl) {
        try {
          previewImg = await loadImage(config.model.previewUrl)
          drawPreviewFallback()
        } catch (_) {
          previewImg = null
        }
      }
      return { ok: true, mode: 'cubism-core', coreAvailable: true }
    }

    const resize = (width, height, dpr = 1) => {
      cssWidth = Math.max(1, Math.round(width))
      cssHeight = Math.max(1, Math.round(height))
      if (canvas) {
        canvas.width = Math.max(1, Math.round(cssWidth * dpr))
        canvas.height = Math.max(1, Math.round(cssHeight * dpr))
        if (canvas.style) {
          canvas.style.width = `${cssWidth}px`
          canvas.style.height = `${cssHeight}px`
        }
      }
      if (previewImg) drawPreviewFallback()
    }

    const hitTest = (clientX, clientY) => {
      const rect = canvas?.getBoundingClientRect?.() || { left: 0, top: 0, width: cssWidth, height: cssHeight }
      const inside = clientX >= rect.left && clientX <= rect.left + rect.width && clientY >= rect.top && clientY <= rect.top + rect.height
      return { hit: inside, areaId: inside ? 'body' : '', partId: '' }
    }

    return {
      load,
      setAction(actionId, opts = {}) {
        currentAction = actionId || currentAction
        if (opts.expression) currentExpression = opts.expression
        return true
      },
      setExpression(expr) {
        if (expr) currentExpression = expr
      },
      setLookAt() {},
      setLipSync() {},
      setPhysicsImpulse() {},
      hitTest,
      resize,
      getState() {
        return {
          loaded: Boolean(currentConfig),
          coreAvailable,
          currentAction,
          currentExpression
        }
      },
      dispose() {
        currentConfig = null
        previewImg = null
      }
    }
  }

  return { createLive2DCubismStage }
})
