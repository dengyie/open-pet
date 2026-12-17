(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetOpenRigStage = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const VS_SOURCE = `#version 300 es
    in vec2 a_pos;
    in vec2 a_uv;
    uniform vec2 u_res;
    out vec2 v_uv;
    void main() {
      vec2 clip = (a_pos / u_res) * 2.0 - 1.0;
      gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
      v_uv = a_uv;
    }
  `

  const FS_SOURCE = `#version 300 es
    precision mediump float;
    in vec2 v_uv;
    uniform sampler2D u_tex;
    uniform float u_opacity;
    uniform float u_alphaCutoff;
    uniform float u_premultiply;
    out vec4 outColor;
    void main() {
      vec4 c = texture(u_tex, v_uv);
      float a = c.a * u_opacity;
      if (u_alphaCutoff > 0.0 && c.a <= u_alphaCutoff) {
        discard;
      }
      outColor = u_premultiply > 0.5 ? vec4(c.rgb * a, a) : vec4(c.rgb, a);
    }
  `

  const mapBlendModeToCompositeOp = (blendMode) => {
    if (blendMode === 'multiply') return 'multiply'
    if (blendMode === 'screen') return 'screen'
    if (blendMode === 'add') return 'lighter'
    return 'source-over'
  }

  const createWebGl2Renderer = (canvas, { onContextLost: notifyContextLost = null, onContextRestored: notifyContextRestored = null } = {}) => {
    const gl = canvas?.getContext?.('webgl2', { alpha: true, premultipliedAlpha: false, antialias: true, stencil: true })
    if (!gl) return null

    const compile = (type, src) => {
      const sh = gl.createShader(type)
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh)
        return null
      }
      return sh
    }

    let program = null
    let posLoc = -1
    let uvLoc = -1
    let resLoc = null
    let opacityLoc = null
    let alphaCutoffLoc = null
    let premultiplyLoc = null
    let posBuf = null
    let uvBuf = null
    let idxBuf = null
    let contextLost = Boolean(gl.isContextLost?.())
    const textures = new Map()

    const initResources = () => {
      const vs = compile(gl.VERTEX_SHADER, VS_SOURCE)
      const fs = compile(gl.FRAGMENT_SHADER, FS_SOURCE)
      if (!vs || !fs) return false
      const nextProgram = gl.createProgram()
      gl.attachShader(nextProgram, vs)
      gl.attachShader(nextProgram, fs)
      gl.linkProgram(nextProgram)
      if (!gl.getProgramParameter(nextProgram, gl.LINK_STATUS)) {
        gl.deleteProgram?.(nextProgram)
        gl.deleteShader?.(vs)
        gl.deleteShader?.(fs)
        return false
      }
      program = nextProgram
      posLoc = gl.getAttribLocation(program, 'a_pos')
      uvLoc = gl.getAttribLocation(program, 'a_uv')
      resLoc = gl.getUniformLocation(program, 'u_res')
      opacityLoc = gl.getUniformLocation(program, 'u_opacity')
      alphaCutoffLoc = gl.getUniformLocation(program, 'u_alphaCutoff')
      premultiplyLoc = gl.getUniformLocation(program, 'u_premultiply')
      posBuf = gl.createBuffer()
      uvBuf = gl.createBuffer()
      idxBuf = gl.createBuffer()
      return true
    }

    if (!initResources()) return null

    const handleContextLost = (event) => {
      event?.preventDefault?.()
      contextLost = true
      textures.clear()
      program = null
      posBuf = null
      uvBuf = null
      idxBuf = null
      notifyContextLost?.()
    }

    const handleContextRestored = () => {
      contextLost = false
      textures.clear()
      if (initResources()) {
        notifyContextRestored?.()
      }
    }

    canvas?.addEventListener?.('webglcontextlost', handleContextLost)
    canvas?.addEventListener?.('webglcontextrestored', handleContextRestored)

    const getTexture = (key, img) => {
      if (textures.has(key)) return textures.get(key)
      const tex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, tex)
      if (typeof gl.pixelStorei === 'function' && gl.UNPACK_FLIP_Y_WEBGL !== undefined) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
      textures.set(key, tex)
      return tex
    }

    const applyBlendMode = (blendMode) => {
      gl.blendEquation(gl.FUNC_ADD)
      if (blendMode === 'add') {
        gl.uniform1f(premultiplyLoc, 0.0)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else if (blendMode === 'screen') {
        gl.uniform1f(premultiplyLoc, 0.0)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else if (blendMode === 'multiply') {
        gl.uniform1f(premultiplyLoc, 1.0)
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else {
        gl.uniform1f(premultiplyLoc, 0.0)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }
    }

    const drawGeometry = (item, tex, opacity, alphaCutoff) => {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1f(opacityLoc, opacity)
      gl.uniform1f(alphaCutoffLoc, alphaCutoff)

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
      gl.bufferData(gl.ARRAY_BUFFER, item.vertices, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(posLoc)
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf)
      gl.bufferData(gl.ARRAY_BUFFER, item.uvs instanceof Float32Array ? item.uvs : new Float32Array(item.uvs), gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(uvLoc)
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, item.triangles instanceof Uint16Array ? item.triangles : new Uint16Array(item.triangles), gl.DYNAMIC_DRAW)
      gl.drawElements(gl.TRIANGLES, item.triangles.length, gl.UNSIGNED_SHORT, 0)
    }

    const render = (evaluated, imagesByRelPath) => {
      if (contextLost || gl.isContextLost?.() || !program) return
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clearStencil(0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.disable(gl.STENCIL_TEST)
      if (gl.CULL_FACE !== undefined) gl.disable?.(gl.CULL_FACE)
      gl.useProgram(program)
      gl.uniform2f(resLoc, evaluated.canvas.width, evaluated.canvas.height)

      const drawablesById = new Map(evaluated.drawList.map((d) => [d.id, d]))

      for (const item of evaluated.drawList) {
        const img = imagesByRelPath[item.image]
        if (!img) continue
        const tex = getTexture(item.image, img)
        const maskItems = Array.isArray(item.clippingMask) && item.clippingMask.length > 0
          ? item.clippingMask.map((id) => drawablesById.get(id)).filter((m) => m && imagesByRelPath[m.image])
          : []

        if (maskItems.length > 0) {
          gl.enable(gl.STENCIL_TEST)
          gl.clear(gl.STENCIL_BUFFER_BIT)
          gl.colorMask(false, false, false, false)
          gl.stencilFunc(gl.ALWAYS, 1, 0xFF)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
          gl.uniform1f(premultiplyLoc, 0.0)
          for (const maskItem of maskItems) {
            const maskTex = getTexture(maskItem.image, imagesByRelPath[maskItem.image])
            drawGeometry(maskItem, maskTex, 1.0, 0.05)
          }
          gl.colorMask(true, true, true, true)
          gl.stencilFunc(gl.EQUAL, 1, 0xFF)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
          applyBlendMode(item.blendMode)
          drawGeometry(item, tex, item.opacity ?? 1, 0.0)
          gl.disable(gl.STENCIL_TEST)
        } else {
          applyBlendMode(item.blendMode)
          drawGeometry(item, tex, item.opacity ?? 1, 0.0)
        }
      }
    }

    const dispose = () => {
      canvas?.removeEventListener?.('webglcontextlost', handleContextLost)
      canvas?.removeEventListener?.('webglcontextrestored', handleContextRestored)
      if (!contextLost && !gl.isContextLost?.()) {
        for (const tex of textures.values()) gl.deleteTexture(tex)
        if (posBuf) gl.deleteBuffer(posBuf)
        if (uvBuf) gl.deleteBuffer(uvBuf)
        if (idxBuf) gl.deleteBuffer(idxBuf)
        if (program) gl.deleteProgram(program)
      }
      textures.clear()
      program = null
      posBuf = null
      uvBuf = null
      idxBuf = null
    }

    return { kind: 'webgl2', render, dispose }
  }

  const createCanvas2DRenderer = (canvas) => {
    const ctx = canvas?.getContext?.('2d')
    if (!ctx) return null

    const render = (evaluated, imagesByRelPath) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const sx = canvas.width / Math.max(1, evaluated.canvas.width)
      const sy = canvas.height / Math.max(1, evaluated.canvas.height)
      const drawablesById = new Map(evaluated.drawList.map((d) => [d.id, d]))

      for (const item of evaluated.drawList) {
        const img = imagesByRelPath[item.image]
        if (!img || !(img.width > 0 && img.height > 0)) continue
        const verts = item.vertices
        const uvs = item.uvs
        const tris = item.triangles
        ctx.save()
        ctx.globalCompositeOperation = mapBlendModeToCompositeOp(item.blendMode)
        ctx.globalAlpha = Math.max(0, Math.min(1, item.opacity ?? 1))

        const maskItems = Array.isArray(item.clippingMask) && item.clippingMask.length > 0
          ? item.clippingMask.map((id) => drawablesById.get(id)).filter(Boolean)
          : []
        if (maskItems.length > 0) {
          ctx.beginPath()
          for (const maskItem of maskItems) {
            const mv = maskItem.vertices
            const mt = maskItem.triangles
            for (let t = 0; t < mt.length; t += 3) {
              const m0 = mt[t]
              const m1 = mt[t + 1]
              const m2 = mt[t + 2]
              ctx.moveTo(mv[m0 * 2] * sx, mv[m0 * 2 + 1] * sy)
              ctx.lineTo(mv[m1 * 2] * sx, mv[m1 * 2 + 1] * sy)
              ctx.lineTo(mv[m2 * 2] * sx, mv[m2 * 2 + 1] * sy)
              ctx.closePath()
            }
          }
          ctx.clip()
        }

        for (let t = 0; t < tris.length; t += 3) {
          const i0 = tris[t]
          const i1 = tris[t + 1]
          const i2 = tris[t + 2]
          const x0 = verts[i0 * 2] * sx
          const y0 = verts[i0 * 2 + 1] * sy
          const x1 = verts[i1 * 2] * sx
          const y1 = verts[i1 * 2 + 1] * sy
          const x2 = verts[i2 * 2] * sx
          const y2 = verts[i2 * 2 + 1] * sy
          const u0 = uvs[i0 * 2] * img.width
          const v0 = uvs[i0 * 2 + 1] * img.height
          const u1 = uvs[i1 * 2] * img.width
          const v1 = uvs[i1 * 2 + 1] * img.height
          const u2 = uvs[i2 * 2] * img.width
          const v2 = uvs[i2 * 2 + 1] * img.height
          const denom = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - v1 * u2)
          if (Math.abs(denom) < 1e-6) continue

          const a = (x0 * (v1 - v2) - v0 * (x1 - x2) + (x1 * v2 - v1 * x2)) / denom
          const b = (y0 * (v1 - v2) - v0 * (y1 - y2) + (y1 * v2 - v1 * y2)) / denom
          const c = (u0 * (x1 - x2) - x0 * (u1 - u2) + (u1 * x2 - x1 * u2)) / denom
          const d = (u0 * (y1 - y2) - y0 * (u1 - u2) + (u1 * y2 - y1 * u2)) / denom
          const e = (u0 * (v1 * x2 - v2 * x1) - v0 * (u1 * x2 - u2 * x1) + x0 * (u1 * v2 - u2 * v1)) / denom
          const f = (u0 * (v1 * y2 - v2 * y1) - v0 * (u1 * y2 - u2 * y1) + y0 * (u1 * v2 - u2 * v1)) / denom

          ctx.save()
          ctx.beginPath()
          ctx.moveTo(x0, y0)
          ctx.lineTo(x1, y1)
          ctx.lineTo(x2, y2)
          ctx.closePath()
          ctx.clip()
          ctx.transform(a, b, c, d, e, f)
          ctx.drawImage(img, 0, 0)
          ctx.restore()
        }
        ctx.restore()
      }
    }

    return { kind: 'canvas2d', render, dispose() {} }
  }

  const defaultFetchJson = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`)
    return res.json()
  }

  const defaultLoadImage = (url) => new Promise((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load part texture: ${url}`))
    img.src = url
  })

  const createOpenRigStage = ({
    canvas,
    evaluatorApi = (typeof window !== 'undefined' ? window.OpenPetRigEvaluator : null) || require('./rig-evaluator.js'),
    fetchJson = defaultFetchJson,
    loadImage = defaultLoadImage,
    scheduleFrame = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(() => cb(Date.now()), 16)),
    cancelScheduledFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
    onActionComplete = () => {},
    onHitArea = null,
    onDiagnostic = () => {}
  } = {}) => {
    const notifyHitArea = typeof onHitArea === 'function' ? onHitArea : () => {}
    let rig = null
    let evaluator = null
    let images = {}
    let renderer = null
    let rafId = 0
    let disposed = false
    let loadSeq = 0
    let lastTickTs = 0
    let actionStartedTs = 0
    let currentAction = 'idle'
    let prevAction = ''
    let prevActionStartedTs = 0
    let fadeStartedTs = 0
    let fadeDurationMs = 0
    let currentExpression = 'normal'
    let prevExpression = ''
    let exprFadeStartedTs = 0
    let exprFadeDurationMs = 0
    let lookAtX = 0
    let lookAtY = 0
    let smoothLookAtX = 0
    let smoothLookAtY = 0
    let lipSync = 0
    let lipVowel = 'neutral'
    let lipDecayTs = 0
    let impulseX = 0
    let impulseY = 0
    let targetFacing = 1
    let facingScale = 1
    const motionState = {
      moving: false,
      velocityX: 0,
      velocityY: 0,
      dragging: false,
      airborne: false,
      petting: 0,
      landingImpact: 0
    }
    let pettingHoldRemainingMs = 0
    let pendingLandingImpact = 0
    let cssWidth = 256
    let cssHeight = 256
    const parameterOverrides = new Map()
    let autonomousMicroLifeExplicit = false
    const runtimeOptions = {
      autoBlink: true,
      physicsEnabled: true,
      lookAtEnabled: true,
      lipSyncEnabled: true,
      autonomousMicroLife: true
    }

    const snapshotRuntimeOptions = () => {
      const snap = {
        autoBlink: runtimeOptions.autoBlink,
        physicsEnabled: runtimeOptions.physicsEnabled,
        lookAtEnabled: runtimeOptions.lookAtEnabled,
        lipSyncEnabled: runtimeOptions.lipSyncEnabled
      }
      if (autonomousMicroLifeExplicit) {
        snap.autonomousMicroLife = runtimeOptions.autonomousMicroLife
      } else {
        Object.defineProperty(snap, 'autonomousMicroLife', {
          value: runtimeOptions.autonomousMicroLife,
          enumerable: false,
          configurable: true,
          writable: true
        })
      }
      return snap
    }

    const snapshotMotionState = () => ({ ...motionState })

    const resetMotionAndFacing = () => {
      targetFacing = 1
      facingScale = 1
      motionState.moving = false
      motionState.velocityX = 0
      motionState.velocityY = 0
      motionState.dragging = false
      motionState.airborne = false
      motionState.petting = 0
      motionState.landingImpact = 0
      pettingHoldRemainingMs = 0
      pendingLandingImpact = 0
    }

    const advanceFacingScale = (current, target, stepSec) => {
      if (current === target) return target
      const alpha = 1 - Math.exp(-Math.max(0.001, stepSec) * 16)
      let next = current + (target - current) * alpha
      if (Math.abs(next) < 0.08) {
        next = target < 0 ? -0.08 : 0.08
      }
      if (Math.abs(target - next) <= 0.01) {
        next = target
      }
      return next
    }

    const ensureRenderer = () => {
      if (renderer || !canvas) return renderer
      renderer = createWebGl2Renderer(canvas, {
        onContextLost: () => {
          onDiagnostic({ event: 'rig.webgl.context-lost', level: 'warn' })
        },
        onContextRestored: () => {
          onDiagnostic({ event: 'rig.webgl.context-restored', level: 'info' })
          if (!disposed && evaluator && rig) renderNow(Date.now())
        }
      }) || createCanvas2DRenderer(canvas)
      return renderer
    }

    const transitionExpression = (nextExpression, { fadeMs, fadeInMs } = {}, now = Date.now()) => {
      if (!nextExpression || nextExpression === currentExpression) return
      const explicitFade = fadeMs ?? fadeInMs
      const resolvedFade = explicitFade ?? rig?.expressions?.[nextExpression]?.fadeInMs ?? 220
      const clampedFade = Math.max(0, Number(resolvedFade) || 0)
      if (clampedFade > 0) {
        prevExpression = currentExpression
        exprFadeStartedTs = now
        exprFadeDurationMs = clampedFade
      } else {
        prevExpression = ''
        exprFadeDurationMs = 0
      }
      currentExpression = nextExpression
    }

    const renderNow = (nowTs = Date.now()) => {
      if (disposed || !evaluator || !rig) return null
      const rawDtMs = lastTickTs ? Math.max(0, nowTs - lastTickTs) : 0
      const dtMs = lastTickTs ? Math.min(33, Math.max(1, nowTs - lastTickTs)) : 16.67
      lastTickTs = nowTs

      if (lipSync > 0 && lipDecayTs > 0 && nowTs > lipDecayTs) {
        lipSync = Math.max(0, lipSync * 0.85)
        if (lipSync < 0.02) {
          lipSync = 0
          lipVowel = 'neutral'
          lipDecayTs = 0
        }
      }

      const clip = rig.animations?.[currentAction]
      const elapsed = Math.max(0, nowTs - actionStartedTs)
      if (clip && !clip.loop && elapsed >= clip.durationMs) {
        onActionComplete(currentAction)
      }

      let crossfadeAlpha = 1
      let previousTimeMs = 0
      if (fadeDurationMs > 0 && prevAction) {
        const fadeElapsed = Math.max(0, nowTs - fadeStartedTs)
        if (fadeElapsed < fadeDurationMs) {
          crossfadeAlpha = Math.max(0, Math.min(1, fadeElapsed / fadeDurationMs))
          previousTimeMs = Math.max(0, nowTs - prevActionStartedTs)
        } else {
          prevAction = ''
          fadeDurationMs = 0
        }
      }

      let expressionBlendAlpha = 1
      if (exprFadeDurationMs > 0 && prevExpression) {
        const exprElapsed = Math.max(0, nowTs - exprFadeStartedTs)
        if (exprElapsed < exprFadeDurationMs) {
          expressionBlendAlpha = Math.max(0, Math.min(1, exprElapsed / exprFadeDurationMs))
        } else {
          prevExpression = ''
          exprFadeDurationMs = 0
        }
      }

      // Exponential look-at damping + subtle idle micro-saccade
      const lookAlpha = rawDtMs > 0 ? 1 - Math.exp(-(rawDtMs / 1000) * 18) : 0
      smoothLookAtX += (lookAtX - smoothLookAtX) * lookAlpha
      smoothLookAtY += (lookAtY - smoothLookAtY) * lookAlpha
      if (Math.abs(lookAtX - smoothLookAtX) < 0.005) smoothLookAtX = lookAtX
      if (Math.abs(lookAtY - smoothLookAtY) < 0.005) smoothLookAtY = lookAtY

      const isUnsteered =
        runtimeOptions.lookAtEnabled &&
        runtimeOptions.autonomousMicroLife &&
        lookAtX === 0 &&
        lookAtY === 0 &&
        Math.abs(smoothLookAtX) < 0.01 &&
        Math.abs(smoothLookAtY) < 0.01
      const tSec = nowTs / 1000
      const saccadeX = isUnsteered ? (0.032 * Math.sin(tSec * 1.15) + 0.014 * Math.sin(tSec * 2.9)) : 0
      const saccadeY = isUnsteered ? (0.022 * Math.sin(tSec * 0.78) + 0.01 * Math.cos(tSec * 2.1)) : 0
      const gazeX = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothLookAtX + saccadeX)) : 0
      const gazeY = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothLookAtY + saccadeY)) : 0

      const motionStepMs = rawDtMs > 0
        ? Math.min(rawDtMs, 2000)
        : ((facingScale !== targetFacing || pendingLandingImpact > 0 || motionState.petting > 0 || motionState.dragging || motionState.moving) ? 16.67 : dtMs)
      facingScale = advanceFacingScale(facingScale, targetFacing, motionStepMs / 1000)

      let activePettingForStep = motionState.petting
      if (pettingHoldRemainingMs > 0) {
        if (motionStepMs <= pettingHoldRemainingMs) {
          pettingHoldRemainingMs = Math.max(0, pettingHoldRemainingMs - motionStepMs)
        } else {
          pettingHoldRemainingMs = 0
          motionState.petting = 0
          activePettingForStep = 0
        }
      } else {
        motionState.petting = 0
        activePettingForStep = 0
      }

      const stepImpact = pendingLandingImpact
      pendingLandingImpact = 0
      motionState.landingImpact = 0

      const evaluated = evaluator.step({
        timeMs: elapsed,
        dtMs,
        rawDtMs: motionStepMs,
        actionId: currentAction,
        previousActionId: prevAction,
        previousTimeMs,
        crossfadeAlpha,
        expression: currentExpression,
        previousExpression: prevExpression,
        expressionBlendAlpha,
        lookAtX: gazeX,
        lookAtY: gazeY,
        lipSync: runtimeOptions.lipSyncEnabled && lipSync > 0 ? Math.abs(Math.sin(nowTs * 0.024)) * lipSync : 0,
        vowel: lipVowel,
        impulseX: runtimeOptions.physicsEnabled ? impulseX : 0,
        impulseY: runtimeOptions.physicsEnabled ? impulseY : 0,
        facing: targetFacing,
        facingScale,
        motionState: {
          ...motionState,
          petting: activePettingForStep,
          landingImpact: stepImpact
        },
        autoBlink: runtimeOptions.autoBlink,
        physicsEnabled: runtimeOptions.physicsEnabled,
        lookAtEnabled: runtimeOptions.lookAtEnabled,
        lipSyncEnabled: runtimeOptions.lipSyncEnabled,
        autonomousMicroLife: runtimeOptions.autonomousMicroLife,
        parameterOverrides: Object.fromEntries(parameterOverrides)
      })
      impulseX *= 0.72
      impulseY *= 0.72
      if (Math.abs(impulseX) < 0.05) impulseX = 0
      if (Math.abs(impulseY) < 0.05) impulseY = 0

      ensureRenderer()?.render(evaluated, images)
      return evaluated
    }

    const loop = (nowTs) => {
      if (disposed || !evaluator) return
      const frameTs = typeof nowTs === 'number' && nowTs > 1e12 ? nowTs : Date.now()
      renderNow(frameTs)
      rafId = scheduleFrame(loop)
    }

    const load = async (config) => {
      const seq = ++loadSeq
      const model = config?.model || {}
      let loadedRig = null
      if (model.rigData && typeof model.rigData === 'object') {
        loadedRig = model.rigData
      } else {
        if (!model.entryUrl) throw new Error('OpenRigStage requires config.model.entryUrl or config.model.rigData')
        loadedRig = await fetchJson(model.entryUrl)
      }
      if (seq !== loadSeq || disposed) return
      if (
        !loadedRig ||
        !loadedRig.canvas ||
        !(Number(loadedRig.canvas.width) > 0) ||
        !(Number(loadedRig.canvas.height) > 0) ||
        !Array.isArray(loadedRig.parts)
      ) {
        throw new Error('Invalid openpet-rig-v1 document: missing canvas dimensions or parts')
      }
      const loadedImages = {}
      const uniqueImages = [...new Set((loadedRig.parts || []).map((p) => p.image))]
      await Promise.all(uniqueImages.map(async (relPath) => {
        const base = model.baseUrl || ''
        const resolvedUrl = new URL(relPath, base).toString()
        loadedImages[relPath] = await loadImage(resolvedUrl)
      }))
      if (seq !== loadSeq || disposed) return

      rig = loadedRig
      images = loadedImages
      evaluator = evaluatorApi.createRigEvaluator(rig)
      currentAction = config.defaultAction || 'idle'
      prevAction = ''
      fadeDurationMs = 0
      currentExpression = 'normal'
      prevExpression = ''
      exprFadeDurationMs = 0
      lookAtX = 0
      lookAtY = 0
      smoothLookAtX = 0
      smoothLookAtY = 0
      resetMotionAndFacing()
      parameterOverrides.clear()
      actionStartedTs = Date.now()
      lastTickTs = actionStartedTs
      if (rafId) cancelScheduledFrame(rafId)
      renderNow(actionStartedTs)
      rafId = scheduleFrame(loop)
      onDiagnostic({ event: 'rig.stage.loaded', renderer: renderer?.kind || 'none', parts: uniqueImages.length })
      return { ok: true, rig, renderer: renderer?.kind || 'none' }
    }

    const setFacing = (dir, opts = {}) => {
      const next = Number(dir) < 0 ? -1 : 1
      targetFacing = next
      if (opts && opts.immediate) {
        facingScale = next
      }
      return true
    }

    const setMotionState = (partial = {}) => {
      if (!partial || typeof partial !== 'object') return false
      if (partial.moving !== undefined) motionState.moving = Boolean(partial.moving)
      if (partial.dragging !== undefined) motionState.dragging = Boolean(partial.dragging)
      if (partial.airborne !== undefined) motionState.airborne = Boolean(partial.airborne)
      if (partial.velocityX !== undefined) {
        const vx = Number(partial.velocityX)
        if (Number.isFinite(vx)) motionState.velocityX = Math.max(-3000, Math.min(3000, vx))
      }
      if (partial.velocityY !== undefined) {
        const vy = Number(partial.velocityY)
        if (Number.isFinite(vy)) motionState.velocityY = Math.max(-3000, Math.min(3000, vy))
      }
      if (partial.petting !== undefined) {
        const pet = Number(partial.petting)
        if (Number.isFinite(pet)) {
          motionState.petting = Math.max(0, Math.min(1, pet))
          pettingHoldRemainingMs = motionState.petting > 0 ? 600 : 0
        }
      }
      if (partial.landingImpact !== undefined) {
        const impact = Number(partial.landingImpact)
        if (Number.isFinite(impact) && impact > 0) {
          const clampedImpact = Math.max(0, Math.min(2, impact))
          motionState.landingImpact = clampedImpact
          pendingLandingImpact = Math.max(pendingLandingImpact, clampedImpact)
        } else if (impact === 0) {
          motionState.landingImpact = 0
        }
      }
      return true
    }

    const setAction = (actionId, { expression, fadeInMs, facing, motionState: nextMotionState } = {}) => {
      if (!rig) return false
      const now = Date.now()
      const nextAction = actionId || currentAction
      if (nextAction !== currentAction) {
        const resolvedFade = fadeInMs ?? rig.animations?.[nextAction]?.fadeInMs ?? 180
        const clampedFade = Math.max(0, Number(resolvedFade) || 0)
        if (clampedFade > 0) {
          prevAction = currentAction
          prevActionStartedTs = actionStartedTs
          fadeStartedTs = now
          fadeDurationMs = clampedFade
        } else {
          prevAction = ''
          fadeDurationMs = 0
        }
      }
      currentAction = nextAction
      actionStartedTs = now
      if (expression) transitionExpression(expression, fadeInMs === 0 ? { fadeMs: 0 } : {}, now)
      if (facing !== undefined) setFacing(facing)
      if (nextMotionState && typeof nextMotionState === 'object') setMotionState(nextMotionState)
      return true
    }

    const setExpression = (expression, opts = {}) => {
      transitionExpression(expression, opts)
    }

    const setLookAt = (nx, ny) => {
      lookAtX = Math.max(-1, Math.min(1, Number(nx) || 0))
      lookAtY = Math.max(-1, Math.min(1, Number(ny) || 0))
    }

    const setLipSync = (level, durationMs = 1800, vowel = 'neutral') => {
      lipSync = Math.max(0, Math.min(1, Number(level) || 0))
      lipVowel = typeof vowel === 'string' && vowel ? vowel : 'neutral'
      lipDecayTs = durationMs > 0 ? Date.now() + durationMs : 0
    }

    const setPhysicsImpulse = (vx, vy) => {
      impulseX = Math.max(-30, Math.min(30, Number(vx) || 0))
      impulseY = Math.max(-30, Math.min(30, Number(vy) || 0))
    }

    const hitTest = (clientX, clientY, { notify = true } = {}) => {
      if (!evaluator || !rig) return { hit: true, areaId: '', partId: '' }
      const rect = canvas?.getBoundingClientRect?.() || { left: 0, top: 0, width: cssWidth, height: cssHeight }
      const nx = (clientX - rect.left) / Math.max(1, rect.width)
      const ny = (clientY - rect.top) / Math.max(1, rect.height)
      const result = evaluator.hitTest(nx * rig.canvas.width, ny * rig.canvas.height)
      if (notify && result?.hit) notifyHitArea(result)
      return result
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
    }

    const setParameterOverride = (id, value) => {
      if (typeof id !== 'string' || !id.trim()) return false
      const num = Number(value)
      if (!Number.isFinite(num)) return false
      parameterOverrides.set(id.trim(), num)
      return true
    }

    const clearParameterOverride = (id) => {
      if (typeof id !== 'string' || !id.trim()) return false
      parameterOverrides.delete(id.trim())
      return true
    }

    const clearParameterOverrides = () => {
      parameterOverrides.clear()
      return true
    }

    const setRuntimeOptions = (opts = {}) => {
      if (opts && typeof opts === 'object') {
        if (opts.autoBlink !== undefined) {
          runtimeOptions.autoBlink = Boolean(opts.autoBlink)
        } else if (opts.eyeBlink !== undefined) {
          runtimeOptions.autoBlink = Boolean(opts.eyeBlink)
        }
        for (const key of ['physicsEnabled', 'lookAtEnabled', 'lipSyncEnabled']) {
          if (opts[key] !== undefined) {
            runtimeOptions[key] = Boolean(opts[key])
          }
        }
        if (opts.autonomousMicroLife !== undefined) {
          runtimeOptions.autonomousMicroLife = Boolean(opts.autonomousMicroLife)
          autonomousMicroLifeExplicit = true
        }
      }
      return snapshotRuntimeOptions()
    }

    const getInspectorState = () => ({
      rigType: rig?.rigType || '',
      currentAction,
      currentExpression,
      facing: targetFacing,
      facingScale,
      motionState: snapshotMotionState(),
      parameterOverrides: Object.fromEntries(parameterOverrides),
      runtimeOptions: snapshotRuntimeOptions(),
      expressions: Object.keys(rig?.expressions || {}),
      animations: Object.keys(rig?.animations || {}),
      parameterIds: Array.isArray(rig?.parameters) ? rig.parameters.map((p) => p.id) : []
    })

    const getState = () => ({
      loaded: Boolean(rig),
      rigType: rig?.rigType || '',
      rendererKind: renderer?.kind || 'none',
      currentAction,
      currentExpression,
      lookAtX,
      lookAtY,
      lipSync,
      facing: targetFacing,
      facingScale,
      motionState: snapshotMotionState(),
      runtimeOptions: snapshotRuntimeOptions()
    })

    const dispose = () => {
      disposed = true
      loadSeq += 1
      if (rafId) {
        cancelScheduledFrame(rafId)
        rafId = 0
      }
      renderer?.dispose?.()
      renderer = null
      evaluator = null
      rig = null
      images = {}
      parameterOverrides.clear()
      resetMotionAndFacing()
    }

    return {
      load,
      renderNow,
      setAction,
      setExpression,
      setLookAt,
      setLipSync,
      setPhysicsImpulse,
      setFacing,
      setMotionState,
      setParameterOverride,
      clearParameterOverride,
      clearParameterOverrides,
      setRuntimeOptions,
      getInspectorState,
      hitTest,
      resize,
      getState,
      dispose
    }
  }

  return { createOpenRigStage }
})
