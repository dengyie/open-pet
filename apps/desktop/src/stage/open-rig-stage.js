(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetOpenRigStage = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const MOTION_PRIORITY = Object.freeze({
    NONE: 0,
    IDLE: 1,
    NORMAL: 2,
    FORCE: 3
  })

  const resolveMotionPriority = (raw) => {
    if (raw === undefined || raw === null || raw === '') return MOTION_PRIORITY.FORCE
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase()
      if (normalized === 'none') return MOTION_PRIORITY.NONE
      if (normalized === 'idle') return MOTION_PRIORITY.IDLE
      if (normalized === 'normal') return MOTION_PRIORITY.NORMAL
      if (normalized === 'force') return MOTION_PRIORITY.FORCE
    }
    const n = Number(raw)
    if (!Number.isFinite(n)) return MOTION_PRIORITY.FORCE
    return Math.max(MOTION_PRIORITY.NONE, Math.min(MOTION_PRIORITY.FORCE, Math.round(n)))
  }

  const VS_SOURCE = `#version 300 es
    in vec2 a_pos;
    in vec2 a_uv;
    uniform vec2 u_res;
    uniform vec3 u_camera;
    out vec2 v_uv;
    void main() {
      vec2 centered = (a_pos / u_res) * 2.0 - 1.0;
      vec2 clip = vec2(centered.x * u_camera.x + u_camera.y, -centered.y * u_camera.x + u_camera.z);
      gl_Position = vec4(clip, 0.0, 1.0);
      v_uv = a_uv;
    }
  `

  const FS_SOURCE = `#version 300 es
    precision mediump float;
    in vec2 v_uv;
    uniform sampler2D u_tex;
    uniform sampler2D u_maskTex;
    uniform vec2 u_viewportSize;
    uniform float u_useMaskTex;
    uniform float u_solidMask;
    uniform float u_opacity;
    uniform float u_alphaCutoff;
    uniform float u_premultiply;
    uniform vec4 u_multiplyColor;
    uniform vec4 u_screenColor;
    out vec4 outColor;
    void main() {
      if (u_solidMask > 0.5) {
        outColor = vec4(1.0, 1.0, 1.0, 1.0);
        return;
      }
      vec4 c = texture(u_tex, v_uv);
      float a = c.a * u_opacity * u_multiplyColor.a;
      if (u_alphaCutoff > 0.0 && c.a <= u_alphaCutoff) {
        discard;
      }
      if (u_useMaskTex > 0.5) {
        vec2 maskUv = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
        float maskAlpha = texture(u_maskTex, maskUv).a;
        a *= (u_useMaskTex > 1.5) ? (1.0 - maskAlpha) : maskAlpha;
      }
      vec3 rgb = c.rgb * u_multiplyColor.rgb;
      rgb = rgb + u_screenColor.rgb - rgb * u_screenColor.rgb;
      outColor = u_premultiply > 0.5 ? vec4(rgb * a, a) : vec4(rgb, a);
    }
  `

  const LINE_VS_SOURCE = `#version 300 es
    in vec2 a_pos;
    uniform vec2 u_res;
    uniform vec3 u_camera;
    void main() {
      vec2 centered = (a_pos / u_res) * 2.0 - 1.0;
      vec2 clip = vec2(centered.x * u_camera.x + u_camera.y, -centered.y * u_camera.x + u_camera.z);
      gl_Position = vec4(clip, 0.0, 1.0);
    }
  `

  const LINE_FS_SOURCE = `#version 300 es
    precision mediump float;
    uniform vec4 u_color;
    out vec4 outColor;
    void main() {
      outColor = u_color;
    }
  `

  const buildDebugOverlayLines = (evaluated) => {
    const boneLines = []
    const jointCrosshairs = []
    const jointPoints = []
    const hitAreaBoxes = []
    const physicsLines = []
    const boundsBoxLines = []
    let boundsBox = null
    const rawBounds = evaluated?.bounds
    if (
      rawBounds &&
      [rawBounds.left, rawBounds.top, rawBounds.right, rawBounds.bottom].every(Number.isFinite) &&
      rawBounds.right > rawBounds.left &&
      rawBounds.bottom > rawBounds.top
    ) {
      boundsBox = {
        x: rawBounds.left,
        y: rawBounds.top,
        width: rawBounds.right - rawBounds.left,
        height: rawBounds.bottom - rawBounds.top
      }
      boundsBoxLines.push(
        rawBounds.left, rawBounds.top, rawBounds.right, rawBounds.top,
        rawBounds.right, rawBounds.top, rawBounds.right, rawBounds.bottom,
        rawBounds.right, rawBounds.bottom, rawBounds.left, rawBounds.bottom,
        rawBounds.left, rawBounds.bottom, rawBounds.left, rawBounds.top
      )
    }
    const bonesWorld = evaluated?.bonesWorld || {}
    for (const bone of Object.values(bonesWorld)) {
      if (!bone) continue
      const sx = Number(bone.stageX ?? bone.x)
      const sy = Number(bone.stageY ?? bone.y)
      const ex = Number(bone.stageEndX ?? sx)
      const ey = Number(bone.stageEndY ?? sy)
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue
      jointPoints.push([sx, sy])
      jointCrosshairs.push(sx - 4, sy, sx + 4, sy, sx, sy - 4, sx, sy + 4)
      if (Number.isFinite(ex) && Number.isFinite(ey) && (Math.abs(ex - sx) > 0.25 || Math.abs(ey - sy) > 0.25)) {
        boneLines.push(sx, sy, ex, ey)
      }
      if (bone.parentId && bonesWorld[bone.parentId]) {
        const parent = bonesWorld[bone.parentId]
        const px = Number(parent.stageX ?? parent.x)
        const py = Number(parent.stageY ?? parent.y)
        if (Number.isFinite(px) && Number.isFinite(py) && (Math.abs(sx - px) > 0.25 || Math.abs(sy - py) > 0.25)) {
          boneLines.push(px, py, sx, sy)
        }
      }
    }
    for (const vec of evaluated?.physicsVectors || []) {
      if (!vec) continue
      if (Array.isArray(vec.segments) && vec.segments.length > 0) {
        for (const seg of vec.segments) {
          if ([seg.x1, seg.y1, seg.x2, seg.y2].every(Number.isFinite)) {
            physicsLines.push(seg.x1, seg.y1, seg.x2, seg.y2)
          }
        }
      } else if ([vec.x, vec.y, vec.tipX, vec.tipY].every(Number.isFinite)) {
        physicsLines.push(vec.x, vec.y, vec.tipX, vec.tipY)
      }
    }
    for (const area of evaluated?.hitAreasWorld || []) {
      if (!area) continue
      const x = Number(area.x) || 0
      const y = Number(area.y) || 0
      const w = Math.max(0, Number(area.width) || 0)
      const h = Math.max(0, Number(area.height) || 0)
      if (Array.isArray(area.polygon) && area.polygon.length >= 6) {
        const lines = []
        const count = Math.floor(area.polygon.length / 2)
        for (let i = 0; i < count; i += 1) {
          const j = (i + 1) % count
          lines.push(
            Number(area.polygon[i * 2]) || 0,
            Number(area.polygon[i * 2 + 1]) || 0,
            Number(area.polygon[j * 2]) || 0,
            Number(area.polygon[j * 2 + 1]) || 0
          )
        }
        hitAreaBoxes.push({ x, y, width: w, height: h, lines })
        continue
      }
      if (w <= 0 || h <= 0) continue
      hitAreaBoxes.push({
        x,
        y,
        width: w,
        height: h,
        lines: [
          x, y, x + w, y,
          x + w, y, x + w, y + h,
          x + w, y + h, x, y + h,
          x, y + h, x, y
        ]
      })
    }
    return { boneLines, jointCrosshairs, jointPoints, hitAreaBoxes, physicsLines, boundsBox, boundsBoxLines }
  }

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
      if (!sh) return null
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader?.(sh)
        return null
      }
      return sh
    }

    const compileProgram = (vsSrc, fsSrc) => {
      const vs = compile(gl.VERTEX_SHADER, vsSrc)
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc)
      if (!vs || !fs) {
        if (vs) gl.deleteShader?.(vs)
        if (fs) gl.deleteShader?.(fs)
        return null
      }
      const nextProgram = gl.createProgram()
      if (!nextProgram) {
        gl.deleteShader?.(vs)
        gl.deleteShader?.(fs)
        return null
      }
      gl.attachShader(nextProgram, vs)
      gl.attachShader(nextProgram, fs)
      gl.linkProgram(nextProgram)
      gl.deleteShader?.(vs)
      gl.deleteShader?.(fs)
      if (!gl.getProgramParameter(nextProgram, gl.LINK_STATUS)) {
        gl.deleteProgram?.(nextProgram)
        return null
      }
      return nextProgram
    }

    let program = null
    let posLoc = -1
    let uvLoc = -1
    let resLoc = null
    let cameraLoc = null
    let opacityLoc = null
    let alphaCutoffLoc = null
    let premultiplyLoc = null
    let multiplyColorLoc = null
    let screenColorLoc = null
    let maskTexLoc = null
    let viewportSizeLoc = null
    let useMaskTexLoc = null
    let solidMaskLoc = null
    let posBuf = null
    let uvBuf = null
    let idxBuf = null
    let maskFbo = null
    let maskTex = null
    let maskWidth = 0
    let maskHeight = 0
    let lastFboMaskKey = ''
    let lastMaskFboDraws = 0
    let lastMaskFboSkips = 0
    let lastDrawableCount = 0
    let lastVisibleDrawables = 0
    let lastMaskedDrawables = 0
    const anisoExt = typeof gl.getExtension === 'function'
      ? (gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_TEXTURE_FILTER_ANISOTROPIC') || null)
      : null
    const maxAniso = anisoExt && typeof gl.getParameter === 'function' && anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT != null
      ? Math.min(4, Math.max(1, Number(gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1))
      : 1
    let maskFboSupported = (
      typeof gl.createFramebuffer === 'function' &&
      typeof gl.bindFramebuffer === 'function' &&
      typeof gl.framebufferTexture2D === 'function' &&
      typeof gl.checkFramebufferStatus === 'function' &&
      gl.FRAMEBUFFER !== undefined &&
      gl.COLOR_ATTACHMENT0 !== undefined &&
      gl.FRAMEBUFFER_COMPLETE !== undefined &&
      gl.TEXTURE1 !== undefined &&
      typeof gl.activeTexture === 'function'
    )
    let debugProgram = null
    let debugPosLoc = -1
    let debugResLoc = null
    let debugCameraLoc = null
    let debugColorLoc = null
    let debugBuf = null
    let debugResourcesWanted = false
    let contextLost = Boolean(gl.isContextLost?.())
    const textures = new Map()
    const uvCache = new WeakMap()
    const idxCache = new WeakMap()

    const toCachedFloat32 = (arr) => {
      if (arr instanceof Float32Array) return arr
      if (arr && typeof arr === 'object') {
        const cached = uvCache.get(arr)
        if (cached && cached.length === arr.length) return cached
        const next = new Float32Array(arr)
        uvCache.set(arr, next)
        return next
      }
      return new Float32Array(arr || [])
    }

    const toCachedUint16 = (arr) => {
      if (arr instanceof Uint16Array) return arr
      if (arr && typeof arr === 'object') {
        const cached = idxCache.get(arr)
        if (cached && cached.length === arr.length) return cached
        const next = new Uint16Array(arr)
        idxCache.set(arr, next)
        return next
      }
      return new Uint16Array(arr || [])
    }

    const initDebugResources = () => {
      if (debugProgram && debugBuf) return true
      const nextDebugProgram = compileProgram(LINE_VS_SOURCE, LINE_FS_SOURCE)
      if (!nextDebugProgram) {
        debugProgram = null
        debugPosLoc = -1
        debugResLoc = null
        debugColorLoc = null
        debugBuf = null
        return false
      }
      debugProgram = nextDebugProgram
      debugPosLoc = gl.getAttribLocation(debugProgram, 'a_pos')
      debugResLoc = gl.getUniformLocation(debugProgram, 'u_res')
      debugCameraLoc = gl.getUniformLocation(debugProgram, 'u_camera')
      debugColorLoc = gl.getUniformLocation(debugProgram, 'u_color')
      debugBuf = gl.createBuffer()
      return Boolean(debugBuf)
    }

    const initResources = () => {
      const nextProgram = compileProgram(VS_SOURCE, FS_SOURCE)
      if (!nextProgram) return false
      program = nextProgram
      posLoc = gl.getAttribLocation(program, 'a_pos')
      uvLoc = gl.getAttribLocation(program, 'a_uv')
      resLoc = gl.getUniformLocation(program, 'u_res')
      cameraLoc = gl.getUniformLocation(program, 'u_camera')
      opacityLoc = gl.getUniformLocation(program, 'u_opacity')
      alphaCutoffLoc = gl.getUniformLocation(program, 'u_alphaCutoff')
      premultiplyLoc = gl.getUniformLocation(program, 'u_premultiply')
      multiplyColorLoc = gl.getUniformLocation(program, 'u_multiplyColor')
      screenColorLoc = gl.getUniformLocation(program, 'u_screenColor')
      maskTexLoc = gl.getUniformLocation(program, 'u_maskTex')
      viewportSizeLoc = gl.getUniformLocation(program, 'u_viewportSize')
      useMaskTexLoc = gl.getUniformLocation(program, 'u_useMaskTex')
      solidMaskLoc = gl.getUniformLocation(program, 'u_solidMask')
      posBuf = gl.createBuffer()
      uvBuf = gl.createBuffer()
      idxBuf = gl.createBuffer()
      if (debugResourcesWanted) {
        initDebugResources()
      }
      return true
    }

    const destroyMaskFbo = () => {
      if (maskFbo && !gl.isContextLost?.()) {
        gl.deleteFramebuffer?.(maskFbo)
      }
      if (maskTex && !gl.isContextLost?.()) {
        gl.deleteTexture?.(maskTex)
      }
      maskFbo = null
      maskTex = null
      maskWidth = 0
      maskHeight = 0
      lastFboMaskKey = ''
    }

    const ensureMaskFbo = (w, h) => {
      if (!maskFboSupported) return false
      const targetW = Math.max(1, Math.round(w))
      const targetH = Math.max(1, Math.round(h))
      if (maskFbo && maskTex && maskWidth === targetW && maskHeight === targetH) return true
      destroyMaskFbo()
      const nextTex = gl.createTexture()
      const nextFbo = gl.createFramebuffer()
      if (!nextTex || !nextFbo) {
        if (nextTex) gl.deleteTexture?.(nextTex)
        if (nextFbo) gl.deleteFramebuffer?.(nextFbo)
        maskFboSupported = false
        return false
      }
      gl.bindTexture(gl.TEXTURE_2D, nextTex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, targetW, targetH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, nextFbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, nextTex, 0)
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      if (!complete) {
        gl.deleteFramebuffer?.(nextFbo)
        gl.deleteTexture?.(nextTex)
        maskFboSupported = false
        return false
      }
      maskFbo = nextFbo
      maskTex = nextTex
      maskWidth = targetW
      maskHeight = targetH
      lastFboMaskKey = ''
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
      maskFbo = null
      maskTex = null
      maskWidth = 0
      maskHeight = 0
      lastFboMaskKey = ''
      if (debugBuf) gl.deleteBuffer?.(debugBuf)
      if (debugProgram) gl.deleteProgram?.(debugProgram)
      debugProgram = null
      debugPosLoc = -1
      debugResLoc = null
      debugCameraLoc = null
      debugColorLoc = null
      debugBuf = null
      notifyContextLost?.()
    }

    const handleContextRestored = () => {
      contextLost = false
      textures.clear()
      maskFboSupported = (
        typeof gl.createFramebuffer === 'function' &&
        typeof gl.bindFramebuffer === 'function' &&
        typeof gl.framebufferTexture2D === 'function' &&
        typeof gl.checkFramebufferStatus === 'function' &&
        gl.FRAMEBUFFER !== undefined &&
        gl.COLOR_ATTACHMENT0 !== undefined &&
        gl.FRAMEBUFFER_COMPLETE !== undefined &&
        gl.TEXTURE1 !== undefined &&
        typeof gl.activeTexture === 'function'
      )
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
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
      if (typeof gl.generateMipmap === 'function' && gl.LINEAR_MIPMAP_LINEAR !== undefined && (img?.width || 0) > 0 && (img?.height || 0) > 0) {
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        if (anisoExt && maxAniso > 1 && typeof gl.texParameterf === 'function' && anisoExt.TEXTURE_MAX_ANISOTROPY_EXT != null) {
          gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso)
        }
      } else {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      }
      textures.set(key, tex)
      return tex
    }

    const applyBlendMode = (blendMode) => {
      gl.blendEquation(gl.FUNC_ADD)
      if (blendMode === 'add') {
        gl.uniform1f(premultiplyLoc, 0.0)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else if (blendMode === 'screen') {
        gl.uniform1f(premultiplyLoc, 1.0)
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else if (blendMode === 'multiply') {
        gl.uniform1f(premultiplyLoc, 1.0)
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else {
        gl.uniform1f(premultiplyLoc, 0.0)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }
    }

    const IDENTITY_MUL_COLOR = [1, 1, 1, 1]
    const IDENTITY_SCR_COLOR = [0, 0, 0, 0]
    const scratchMul = [1, 1, 1, 1]
    const scratchScr = [0, 0, 0, 0]

    const drawGeometry = (item, tex, opacity, alphaCutoff, useColors = true, tintMul = null, tintScr = null) => {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1f(opacityLoc, opacity)
      gl.uniform1f(alphaCutoffLoc, alphaCutoff)
      const mc = useColors && Array.isArray(item.multiplyColor) && item.multiplyColor.length === 4 ? item.multiplyColor : IDENTITY_MUL_COLOR
      const sc = useColors && Array.isArray(item.screenColor) && item.screenColor.length === 4 ? item.screenColor : IDENTITY_SCR_COLOR
      if (useColors && tintMul) {
        scratchMul[0] = mc[0] * tintMul[0]
        scratchMul[1] = mc[1] * tintMul[1]
        scratchMul[2] = mc[2] * tintMul[2]
        scratchMul[3] = mc[3]
        if (multiplyColorLoc != null) gl.uniform4f?.(multiplyColorLoc, scratchMul[0], scratchMul[1], scratchMul[2], scratchMul[3])
      } else if (multiplyColorLoc != null) {
        gl.uniform4f?.(multiplyColorLoc, mc[0], mc[1], mc[2], mc[3])
      }
      if (useColors && tintScr) {
        scratchScr[0] = sc[0] + tintScr[0] - sc[0] * tintScr[0]
        scratchScr[1] = sc[1] + tintScr[1] - sc[1] * tintScr[1]
        scratchScr[2] = sc[2] + tintScr[2] - sc[2] * tintScr[2]
        scratchScr[3] = sc[3]
        if (screenColorLoc != null) gl.uniform4f?.(screenColorLoc, scratchScr[0], scratchScr[1], scratchScr[2], scratchScr[3])
      } else if (screenColorLoc != null) {
        gl.uniform4f?.(screenColorLoc, sc[0], sc[1], sc[2], sc[3])
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
      gl.bufferData(gl.ARRAY_BUFFER, item.vertices, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(posLoc)
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf)
      gl.bufferData(gl.ARRAY_BUFFER, toCachedFloat32(item.uvs), gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(uvLoc)
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf)
      const tris = toCachedUint16(item.triangles)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tris, gl.DYNAMIC_DRAW)
      gl.drawElements(gl.TRIANGLES, tris.length, gl.UNSIGNED_SHORT, 0)
    }

    const render = (evaluated, imagesByRelPath, renderOpts = {}) => {
      if (contextLost || gl.isContextLost?.() || !program) return
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clearStencil(0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.disable(gl.STENCIL_TEST)
      if (gl.CULL_FACE !== undefined) gl.disable?.(gl.CULL_FACE)
      const camZoom = Number.isFinite(Number(renderOpts?.camera?.zoom)) ? Math.max(0.5, Math.min(2.5, Number(renderOpts.camera.zoom))) : 1
      const camOffX = Number.isFinite(Number(renderOpts?.camera?.offsetX)) ? Math.max(-1, Math.min(1, Number(renderOpts.camera.offsetX))) : 0
      const camOffY = Number.isFinite(Number(renderOpts?.camera?.offsetY)) ? Math.max(-1, Math.min(1, Number(renderOpts.camera.offsetY))) : 0
      const rawTint = renderOpts?.stageTint
      const tintOpacity = rawTint && Number.isFinite(Number(rawTint.opacity))
        ? Math.max(0.1, Math.min(1, Number(rawTint.opacity)))
        : 1
      const tintMul = rawTint && Array.isArray(rawTint.multiplyColor) && rawTint.multiplyColor.length === 3
        ? rawTint.multiplyColor
        : null
      const tintScr = rawTint && Array.isArray(rawTint.screenColor) && rawTint.screenColor.length === 3
        ? rawTint.screenColor
        : null
      gl.useProgram(program)
      gl.uniform2f(resLoc, evaluated.canvas.width, evaluated.canvas.height)
      if (cameraLoc != null) gl.uniform3f?.(cameraLoc, camZoom, camOffX, camOffY)
      if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, 0.0)
      if (solidMaskLoc != null) gl.uniform1f(solidMaskLoc, 0.0)
      if (maskTexLoc != null && typeof gl.uniform1i === 'function') gl.uniform1i(maskTexLoc, 1)
      if (viewportSizeLoc != null && typeof gl.uniform2f === 'function') {
        gl.uniform2f(viewportSizeLoc, Math.max(1, canvas.width), Math.max(1, canvas.height))
      }

      const drawablesById = new Map(evaluated.drawList.map((d) => [d.id, d]))
      lastFboMaskKey = ''
      lastMaskFboDraws = 0
      lastMaskFboSkips = 0
      lastDrawableCount = evaluated.drawList.length
      lastVisibleDrawables = 0
      lastMaskedDrawables = 0

      for (const item of evaluated.drawList) {
        if (item.maskOnly === true) continue
        const img = imagesByRelPath[item.image]
        if (!img) continue
        const tex = getTexture(item.image, img)
        const maskItems = Array.isArray(item.clippingMask) && item.clippingMask.length > 0
          ? item.clippingMask.map((id) => drawablesById.get(id)).filter((m) => m && (m.maskOnly === true || imagesByRelPath[m.image]))
          : []
        const effectiveOpacity = (item.opacity ?? 1) * tintOpacity
        lastVisibleDrawables += 1
        if (maskItems.length > 0) lastMaskedDrawables += 1

        if (maskItems.length > 0) {
          if (ensureMaskFbo(canvas.width, canvas.height)) {
            const maskKey = maskItems.map((m) => m.id).join('\0')
            gl.disable(gl.STENCIL_TEST)
            if (maskKey !== lastFboMaskKey) {
              gl.activeTexture(gl.TEXTURE1)
              gl.bindTexture(gl.TEXTURE_2D, null)
              gl.activeTexture(gl.TEXTURE0)
              gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo)
              gl.clearColor(0, 0, 0, 0)
              gl.clear(gl.COLOR_BUFFER_BIT)
              gl.blendEquation(gl.FUNC_ADD)
              gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
              if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, 0.0)
              gl.uniform1f(premultiplyLoc, 1.0)
              for (const maskItem of maskItems) {
                const isSolidMask = maskItem.maskOnly === true
                const maskTexObj = imagesByRelPath[maskItem.image]
                  ? getTexture(maskItem.image, imagesByRelPath[maskItem.image])
                  : tex
                if (solidMaskLoc != null) gl.uniform1f(solidMaskLoc, isSolidMask ? 1.0 : 0.0)
                drawGeometry(maskItem, maskTexObj, 1.0, 0.0, false)
              }
              if (solidMaskLoc != null) gl.uniform1f(solidMaskLoc, 0.0)
              gl.bindFramebuffer(gl.FRAMEBUFFER, null)
              lastFboMaskKey = maskKey
              lastMaskFboDraws += 1
            } else {
              lastMaskFboSkips += 1
            }
            gl.activeTexture(gl.TEXTURE1)
            gl.bindTexture(gl.TEXTURE_2D, maskTex)
            if (maskTexLoc != null && typeof gl.uniform1i === 'function') gl.uniform1i(maskTexLoc, 1)
            if (viewportSizeLoc != null && typeof gl.uniform2f === 'function') {
              gl.uniform2f(viewportSizeLoc, Math.max(1, canvas.width), Math.max(1, canvas.height))
            }
            if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, item.invertedMask ? 2.0 : 1.0)
            gl.activeTexture(gl.TEXTURE0)
            applyBlendMode(item.blendMode)
            drawGeometry(item, tex, effectiveOpacity, 0.0, true, tintMul, tintScr)
            if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, 0.0)
            gl.activeTexture(gl.TEXTURE1)
            gl.bindTexture(gl.TEXTURE_2D, null)
            gl.activeTexture(gl.TEXTURE0)
          } else {
            gl.enable(gl.STENCIL_TEST)
            gl.clear(gl.STENCIL_BUFFER_BIT)
            gl.colorMask(false, false, false, false)
            gl.stencilFunc(gl.ALWAYS, 1, 0xFF)
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
            gl.uniform1f(premultiplyLoc, 0.0)
            for (const maskItem of maskItems) {
              const isSolidMask = maskItem.maskOnly === true
              const maskTexObj = imagesByRelPath[maskItem.image]
                ? getTexture(maskItem.image, imagesByRelPath[maskItem.image])
                : tex
              drawGeometry(maskItem, maskTexObj, 1.0, isSolidMask ? 0.0 : 0.05, false)
            }
            gl.colorMask(true, true, true, true)
            gl.stencilFunc(item.invertedMask ? (gl.NOTEQUAL ?? 0x0205) : gl.EQUAL, 1, 0xFF)
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
            applyBlendMode(item.blendMode)
            drawGeometry(item, tex, effectiveOpacity, 0.0, true, tintMul, tintScr)
            gl.disable(gl.STENCIL_TEST)
          }
        } else {
          applyBlendMode(item.blendMode)
          drawGeometry(item, tex, effectiveOpacity, 0.0, true, tintMul, tintScr)
        }
      }

      if (renderOpts?.debugOverlay === true) {
        debugResourcesWanted = true
        if (initDebugResources() && debugProgram && debugBuf && debugPosLoc >= 0) {
          const { boneLines, jointCrosshairs, hitAreaBoxes, physicsLines, boundsBoxLines } = buildDebugOverlayLines(evaluated)
          const hitLines = []
          for (const box of hitAreaBoxes) hitLines.push(...box.lines)
          const glLines = gl.LINES !== undefined ? gl.LINES : 0x0001
          const drawLineBatch = (coords, r, g, b, a) => {
            if (!coords.length || typeof gl.drawArrays !== 'function') return
            if (debugColorLoc != null) gl.uniform4f?.(debugColorLoc, r, g, b, a)
            gl.bindBuffer(gl.ARRAY_BUFFER, debugBuf)
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coords), gl.DYNAMIC_DRAW)
            gl.enableVertexAttribArray(debugPosLoc)
            gl.vertexAttribPointer(debugPosLoc, 2, gl.FLOAT, false, 0, 0)
            gl.drawArrays(glLines, 0, coords.length / 2)
          }
          if (uvLoc >= 0 && uvLoc !== debugPosLoc) {
            gl.disableVertexAttribArray?.(uvLoc)
          }
          gl.disable(gl.STENCIL_TEST)
          gl.useProgram(debugProgram)
          if (debugResLoc != null) gl.uniform2f?.(debugResLoc, evaluated.canvas.width, evaluated.canvas.height)
          if (debugCameraLoc != null) gl.uniform3f?.(debugCameraLoc, camZoom, camOffX, camOffY)
          gl.blendEquation?.(gl.FUNC_ADD)
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
          drawLineBatch(boundsBoxLines, 0.35, 0.72, 1.0, 0.75)
          drawLineBatch(boneLines, 0.0, 0.9, 1.0, 0.95)
          drawLineBatch(jointCrosshairs, 1.0, 0.72, 0.0, 0.95)
          drawLineBatch(physicsLines, 0.88, 0.3, 0.95, 0.95)
          drawLineBatch(hitLines, 0.15, 0.9, 0.45, 0.95)
          gl.useProgram(program)
          gl.blendEquation?.(gl.FUNC_ADD)
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        }
      }
    }

    const dispose = () => {
      canvas?.removeEventListener?.('webglcontextlost', handleContextLost)
      canvas?.removeEventListener?.('webglcontextrestored', handleContextRestored)
      if (!contextLost && !gl.isContextLost?.()) {
        destroyMaskFbo()
        for (const tex of textures.values()) gl.deleteTexture(tex)
        if (posBuf) gl.deleteBuffer(posBuf)
        if (uvBuf) gl.deleteBuffer(uvBuf)
        if (idxBuf) gl.deleteBuffer(idxBuf)
        if (program) gl.deleteProgram(program)
        if (debugBuf) gl.deleteBuffer?.(debugBuf)
        if (debugProgram) gl.deleteProgram?.(debugProgram)
      }
      textures.clear()
      program = null
      posBuf = null
      uvBuf = null
      idxBuf = null
      maskTexLoc = null
      viewportSizeLoc = null
      useMaskTexLoc = null
      solidMaskLoc = null
      maskFbo = null
      maskTex = null
      maskWidth = 0
      maskHeight = 0
      lastFboMaskKey = ''
      debugProgram = null
      debugPosLoc = -1
      debugResLoc = null
      debugCameraLoc = null
      debugColorLoc = null
      debugBuf = null
      debugResourcesWanted = false
    }

    return {
      kind: 'webgl2',
      render,
      getRenderStats: () => ({
        maskFboDraws: lastMaskFboDraws,
        maskFboSkips: lastMaskFboSkips,
        drawableCount: lastDrawableCount,
        visibleDrawables: lastVisibleDrawables,
        maskedDrawables: lastMaskedDrawables,
        anisotropy: maxAniso
      }),
      dispose
    }
  }

  const createCanvas2DRenderer = (canvas) => {
    const ctx = canvas?.getContext?.('2d')
    if (!ctx) return null
    let lastDrawableCount = 0
    let lastVisibleDrawables = 0
    let lastMaskedDrawables = 0

    const render = (evaluated, imagesByRelPath, renderOpts = {}) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      lastDrawableCount = evaluated.drawList.length
      lastVisibleDrawables = 0
      lastMaskedDrawables = 0
      const sx = canvas.width / Math.max(1, evaluated.canvas.width)
      const sy = canvas.height / Math.max(1, evaluated.canvas.height)
      const camZoom = Number.isFinite(Number(renderOpts?.camera?.zoom)) ? Math.max(0.5, Math.min(2.5, Number(renderOpts.camera.zoom))) : 1
      const camOffX = Number.isFinite(Number(renderOpts?.camera?.offsetX)) ? Math.max(-1, Math.min(1, Number(renderOpts.camera.offsetX))) : 0
      const camOffY = Number.isFinite(Number(renderOpts?.camera?.offsetY)) ? Math.max(-1, Math.min(1, Number(renderOpts.camera.offsetY))) : 0
      const rawTint = renderOpts?.stageTint
      const tintOpacity = rawTint && Number.isFinite(Number(rawTint.opacity))
        ? Math.max(0.1, Math.min(1, Number(rawTint.opacity)))
        : 1
      const drawablesById = new Map(evaluated.drawList.map((d) => [d.id, d]))
      ctx.save()
      ctx.translate?.(canvas.width * (0.5 + camOffX * 0.5), canvas.height * (0.5 - camOffY * 0.5))
      ctx.scale?.(camZoom, camZoom)
      ctx.translate?.(-canvas.width * 0.5, -canvas.height * 0.5)

      for (const item of evaluated.drawList) {
        if (item.maskOnly === true) continue
        const img = imagesByRelPath[item.image]
        if (!img || !(img.width > 0 && img.height > 0)) continue
        lastVisibleDrawables += 1
        const verts = item.vertices
        const uvs = item.uvs
        const tris = item.triangles
        ctx.save()
        ctx.globalCompositeOperation = mapBlendModeToCompositeOp(item.blendMode)
        const mulAlpha = Array.isArray(item.multiplyColor) && item.multiplyColor.length === 4
          ? Math.max(0, Math.min(1, Number(item.multiplyColor[3] ?? 1)))
          : 1
        ctx.globalAlpha = Math.max(0, Math.min(1, (item.opacity ?? 1) * mulAlpha * tintOpacity))

        const maskItems = Array.isArray(item.clippingMask) && item.clippingMask.length > 0
          ? item.clippingMask.map((id) => drawablesById.get(id)).filter(Boolean)
          : []
        if (maskItems.length > 0) {
          lastMaskedDrawables += 1
          ctx.beginPath()
          if (item.invertedMask) {
            ctx.moveTo(0, 0)
            ctx.lineTo(canvas.width, 0)
            ctx.lineTo(canvas.width, canvas.height)
            ctx.lineTo(0, canvas.height)
            ctx.closePath()
          }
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
          if (item.invertedMask) ctx.clip('evenodd')
          else ctx.clip()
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

      if (renderOpts?.debugOverlay === true) {
        const { boneLines, jointPoints, hitAreaBoxes, physicsLines, boundsBox } = buildDebugOverlayLines(evaluated)
        ctx.save()
        ctx.globalCompositeOperation = 'source-over'
        ctx.globalAlpha = 1
        ctx.lineWidth = 1.5
        if (boundsBox) {
          ctx.strokeStyle = 'rgba(90, 184, 255, 0.75)'
          ctx.beginPath()
          if (typeof ctx.strokeRect === 'function') {
            ctx.strokeRect(boundsBox.x * sx, boundsBox.y * sy, boundsBox.width * sx, boundsBox.height * sy)
          } else {
            ctx.moveTo(boundsBox.x * sx, boundsBox.y * sy)
            ctx.lineTo((boundsBox.x + boundsBox.width) * sx, boundsBox.y * sy)
            ctx.lineTo((boundsBox.x + boundsBox.width) * sx, (boundsBox.y + boundsBox.height) * sy)
            ctx.lineTo(boundsBox.x * sx, (boundsBox.y + boundsBox.height) * sy)
            ctx.closePath()
            ctx.stroke?.()
          }
        }
        if (boneLines.length >= 4) {
          ctx.strokeStyle = 'rgba(0, 230, 255, 0.95)'
          ctx.beginPath()
          for (let i = 0; i < boneLines.length; i += 4) {
            ctx.moveTo(boneLines[i] * sx, boneLines[i + 1] * sy)
            ctx.lineTo(boneLines[i + 2] * sx, boneLines[i + 3] * sy)
          }
          ctx.stroke?.()
        }
        if (jointPoints.length > 0) {
          ctx.strokeStyle = 'rgba(255, 184, 0, 0.95)'
          for (const [jx, jy] of jointPoints) {
            ctx.beginPath()
            ctx.arc?.(jx * sx, jy * sy, 3.5, 0, Math.PI * 2)
            ctx.stroke?.()
          }
        }
        if (physicsLines.length >= 4) {
          ctx.strokeStyle = 'rgba(225, 76, 242, 0.95)'
          ctx.beginPath()
          for (let i = 0; i < physicsLines.length; i += 4) {
            ctx.moveTo(physicsLines[i] * sx, physicsLines[i + 1] * sy)
            ctx.lineTo(physicsLines[i + 2] * sx, physicsLines[i + 3] * sy)
          }
          ctx.stroke?.()
        }
        if (hitAreaBoxes.length > 0) {
          ctx.strokeStyle = 'rgba(38, 230, 115, 0.95)'
          ctx.setLineDash?.([4, 3])
          for (const box of hitAreaBoxes) {
            ctx.beginPath()
            if (typeof ctx.strokeRect === 'function') {
              ctx.strokeRect(box.x * sx, box.y * sy, box.width * sx, box.height * sy)
            } else {
              ctx.moveTo(box.x * sx, box.y * sy)
              ctx.lineTo((box.x + box.width) * sx, box.y * sy)
              ctx.lineTo((box.x + box.width) * sx, (box.y + box.height) * sy)
              ctx.lineTo(box.x * sx, (box.y + box.height) * sy)
              ctx.closePath()
              ctx.stroke?.()
            }
          }
          ctx.setLineDash?.([])
        }
        ctx.restore()
      }
      ctx.restore()
    }

    return {
      kind: 'canvas2d',
      render,
      getRenderStats: () => ({
        maskFboDraws: 0,
        maskFboSkips: 0,
        drawableCount: lastDrawableCount,
        visibleDrawables: lastVisibleDrawables,
        maskedDrawables: lastMaskedDrawables,
        anisotropy: 1
      }),
      dispose() {}
    }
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
    onMotionEvent = null,
    onDiagnostic = () => {}
  } = {}) => {
    const notifyHitArea = typeof onHitArea === 'function' ? onHitArea : () => {}
    const notifyMotionEvent = typeof onMotionEvent === 'function' ? onMotionEvent : () => {}
    let rig = null
    let evaluator = null
    let lastEvaluated = null
    let images = {}
    let renderer = null
    let rafId = 0
    let disposed = false
    let loadSeq = 0
    let lastTickTs = 0
    let actionStartedTs = 0
    let currentAction = 'idle'
    let currentMotionPriority = MOTION_PRIORITY.NONE
    let currentMotionFinished = false
    let pendingMotion = null
    let timeScale = 1
    let paused = false
    let motionElapsedMs = 0
    let motionClockLastTs = 0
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
    let smoothHeadLookAtX = 0
    let smoothHeadLookAtY = 0
    let smoothBodyLookAtX = 0
    let lipSync = 0
    let lipVowel = 'neutral'
    let lipDecayTs = 0
    let visemeTimeline = null
    let impulseX = 0
    let impulseY = 0
    let targetFacing = 1
    let facingScale = 1
    const VALID_POSTURES = new Set(['standing', 'sitting', 'sleeping', 'peeking'])
    const VALID_EDGE_SIDES = new Set(['left', 'right', 'bottom', ''])
    const isValidFinite = (val) => val !== null && val !== undefined && val !== '' && typeof val !== 'boolean' && Number.isFinite(Number(val))
    const clampVal = (v, min, max) => (v < min ? min : v > max ? max : v)
    const motionState = {
      moving: false,
      velocityX: 0,
      velocityY: 0,
      dragging: false,
      airborne: false,
      petting: 0,
      dizzy: 0,
      landingImpact: 0,
      posture: 'standing',
      edgeSide: '',
      moodEnergy: 0
    }
    const overlayActions = new Map()
    const physicsTuning = {
      stiffnessScale: 1,
      dampingScale: 1,
      gravityScale: 1,
      windStrength: 0
    }
    let pettingHoldRemainingMs = 0
    let dizzyHoldRemainingMs = 0
    let pendingLandingImpact = 0
    let cssWidth = 256
    let cssHeight = 256
    const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
    const parameterOverrides = new Map()
    const poseSelections = new Map()
    const partOpacityOverrides = new Map()
    let currentSkin = ''
    let currentSkins = []
    let overlayExpressions = []
    let soundVolume = 0.85
    let expressionIntensity = 1
    const camera = { zoom: 1, offsetX: 0, offsetY: 0 }
    const parseRgb3 = (raw) => {
      if (typeof raw === 'string') {
        const cleaned = raw.trim().replace(/^#/, '')
        if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
          return [
            parseInt(cleaned.slice(0, 2), 16) / 255,
            parseInt(cleaned.slice(2, 4), 16) / 255,
            parseInt(cleaned.slice(4, 6), 16) / 255
          ]
        }
        return null
      }
      if (!Array.isArray(raw) || raw.length !== 3) return null
      const out = new Array(3)
      for (let i = 0; i < 3; i += 1) {
        if (!isValidFinite(raw[i])) return null
        out[i] = clampVal(Number(raw[i]), 0, 1)
      }
      return out
    }
    const stageTint = {
      opacity: 1,
      multiplyColor: [1, 1, 1],
      screenColor: [0, 0, 0]
    }
    const snapshotStageTint = () => ({
      opacity: stageTint.opacity,
      multiplyColor: stageTint.multiplyColor.slice(),
      screenColor: stageTint.screenColor.slice()
    })
    const resetStageTint = () => {
      stageTint.opacity = 1
      stageTint.multiplyColor[0] = 1
      stageTint.multiplyColor[1] = 1
      stageTint.multiplyColor[2] = 1
      stageTint.screenColor[0] = 0
      stageTint.screenColor[1] = 0
      stageTint.screenColor[2] = 0
      return snapshotStageTint()
    }
    const setStageTint = (partial = {}) => {
      if (partial && typeof partial === 'object') {
        if (partial.reset === true) return resetStageTint()
        if (isValidFinite(partial.opacity)) stageTint.opacity = clampVal(Number(partial.opacity), 0.1, 1)
        const mul = parseRgb3(partial.multiplyColor)
        if (mul) {
          stageTint.multiplyColor[0] = mul[0]
          stageTint.multiplyColor[1] = mul[1]
          stageTint.multiplyColor[2] = mul[2]
        }
        const scr = parseRgb3(partial.screenColor)
        if (scr) {
          stageTint.screenColor[0] = scr[0]
          stageTint.screenColor[1] = scr[1]
          stageTint.screenColor[2] = scr[2]
        }
      }
      return snapshotStageTint()
    }
    const snapshotCamera = () => ({ zoom: camera.zoom, offsetX: camera.offsetX, offsetY: camera.offsetY })
    const resetCamera = () => {
      camera.zoom = 1
      camera.offsetX = 0
      camera.offsetY = 0
      return snapshotCamera()
    }
    const setCamera = (opts = {}) => {
      if (opts && typeof opts === 'object') {
        if (opts.reset === true) return resetCamera()
        if (opts.autoFrame === 'full' || opts.autoFrame === 'portrait') {
          return autoFrameCamera(opts.autoFrame)
        }
        if (isValidFinite(opts.zoom)) camera.zoom = clampVal(Number(opts.zoom), 0.5, 2.5)
        if (isValidFinite(opts.offsetX)) camera.offsetX = clampVal(Number(opts.offsetX), -1, 1)
        if (isValidFinite(opts.offsetY)) camera.offsetY = clampVal(Number(opts.offsetY), -1, 1)
      }
      return snapshotCamera()
    }
    const autoFrameCamera = (mode = 'full') => {
      if (!rig || !rig.canvas) return snapshotCamera()
      const cw = Math.max(1, Number(rig.canvas.width) || 512)
      const ch = Math.max(1, Number(rig.canvas.height) || 512)
      const rawBounds = lastEvaluated?.bounds
      const hasBounds = Boolean(
        rawBounds &&
        [rawBounds.left, rawBounds.top, rawBounds.right, rawBounds.bottom].every(Number.isFinite) &&
        rawBounds.right > rawBounds.left &&
        rawBounds.bottom > rawBounds.top
      )
      const bounds = hasBounds
        ? { left: rawBounds.left, top: rawBounds.top, right: rawBounds.right, bottom: rawBounds.bottom }
        : { left: 0, top: 0, right: cw, bottom: ch }
      let box = bounds
      const isPortrait = mode === 'portrait'
      if (isPortrait) {
        const hitList = Array.isArray(lastEvaluated?.hitAreasWorld) && lastEvaluated.hitAreasWorld.length > 0
          ? lastEvaluated.hitAreasWorld
          : (Array.isArray(rig.hitAreas) ? rig.hitAreas : [])
        const headArea = hitList.find((a) => (
          a &&
          /head|face/i.test(String(a.id || '')) &&
          Number.isFinite(Number(a.x)) &&
          Number.isFinite(Number(a.y)) &&
          Number(a.width) > 0 &&
          Number(a.height) > 0
        ))
        if (headArea) {
          const ax = Number(headArea.x)
          const ay = Number(headArea.y)
          const aw = Number(headArea.width)
          const ah = Number(headArea.height)
          box = {
            left: ax - aw * 0.175,
            top: ay - ah * 0.225,
            right: ax + aw * 1.175,
            bottom: ay + ah * 1.225
          }
        } else {
          const bh = bounds.bottom - bounds.top
          box = {
            left: bounds.left,
            top: bounds.top,
            right: bounds.right,
            bottom: bounds.top + bh * 0.45
          }
        }
      }
      const boxW = Math.max(1, box.right - box.left)
      const boxH = Math.max(1, box.bottom - box.top)
      const targetFill = isPortrait ? 0.78 : 0.84
      const nextZoom = clampVal(Math.min(cw / boxW, ch / boxH) * targetFill, 0.5, 2.5)
      const cxNorm = ((box.left + box.right) * 0.5) / cw
      const cyNorm = ((box.top + box.bottom) * 0.5) / ch
      camera.zoom = Number(nextZoom.toFixed(4))
      camera.offsetX = Number(clampVal(-(cxNorm - 0.5) * 2 * camera.zoom, -1, 1).toFixed(4))
      camera.offsetY = Number(clampVal((cyNorm - 0.5) * 2 * camera.zoom, -1, 1).toFixed(4))
      return snapshotCamera()
    }
    let autonomousMicroLifeExplicit = false
    let debugOverlayExplicit = false
    let soundEnabledExplicit = false
    const runtimeOptions = {
      autoBlink: true,
      physicsEnabled: true,
      lookAtEnabled: true,
      lipSyncEnabled: true,
      autonomousMicroLife: true,
      debugOverlay: false,
      soundEnabled: true
    }

    const snapshotPhysicsTuning = () => ({ ...physicsTuning })

    const resetPhysicsTuning = () => {
      physicsTuning.stiffnessScale = 1
      physicsTuning.dampingScale = 1
      physicsTuning.gravityScale = 1
      physicsTuning.windStrength = 0
      return snapshotPhysicsTuning()
    }

    const setPhysicsTuning = (partial = {}) => {
      if (partial && typeof partial === 'object') {
        if (isValidFinite(partial.stiffnessScale)) {
          physicsTuning.stiffnessScale = clampVal(Number(partial.stiffnessScale), 0.25, 3)
        }
        if (isValidFinite(partial.dampingScale)) {
          physicsTuning.dampingScale = clampVal(Number(partial.dampingScale), 0.25, 3)
        }
        if (isValidFinite(partial.gravityScale)) {
          physicsTuning.gravityScale = clampVal(Number(partial.gravityScale), 0, 2.5)
        }
        if (isValidFinite(partial.windStrength)) {
          physicsTuning.windStrength = clampVal(Number(partial.windStrength), -2, 2)
        }
      }
      return snapshotPhysicsTuning()
    }

    const snapshotOverlayActions = () => Array.from(overlayActions.values()).map((entry) => ({
      actionId: entry.actionId,
      weight: entry.hasEvaluated ? entry.currentWeight : entry.targetWeight,
      blendMode: entry.blendMode,
      boneMask: entry.boneMask ? entry.boneMask.slice() : null,
      paramMask: entry.paramMask ? entry.paramMask.slice() : null
    }))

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
      if (debugOverlayExplicit) {
        snap.debugOverlay = runtimeOptions.debugOverlay
      } else {
        Object.defineProperty(snap, 'debugOverlay', {
          value: runtimeOptions.debugOverlay,
          enumerable: false,
          configurable: true,
          writable: true
        })
      }
      if (soundEnabledExplicit) {
        snap.soundEnabled = runtimeOptions.soundEnabled
      } else {
        Object.defineProperty(snap, 'soundEnabled', {
          value: runtimeOptions.soundEnabled,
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
      motionState.dizzy = 0
      motionState.landingImpact = 0
      motionState.posture = 'standing'
      motionState.edgeSide = ''
      motionState.moodEnergy = 0
      pettingHoldRemainingMs = 0
      dizzyHoldRemainingMs = 0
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
      if (!motionClockLastTs) {
        const initialDelta = Math.max(0, nowTs - actionStartedTs)
        motionClockLastTs = nowTs
        if (!paused) motionElapsedMs += initialDelta * timeScale
      } else if (nowTs >= motionClockLastTs) {
        const rawClockDelta = nowTs - motionClockLastTs
        motionClockLastTs = nowTs
        if (!paused) motionElapsedMs += rawClockDelta * timeScale
      }
      const effectiveRawDtMs = paused ? 0 : rawDtMs * timeScale
      const effectiveDtMs = paused ? 0 : dtMs * timeScale

      if (visemeTimeline) {
        const tMs = Math.max(0, nowTs - visemeTimeline.startedTs)
        const alpha = rawDtMs > 0 ? 1 - Math.exp(-(rawDtMs / 1000) * 28) : 1
        if (tMs >= visemeTimeline.durationMs) {
          lipSync = lipSync + (0 - lipSync) * alpha
          lipVowel = 'neutral'
          if (lipSync < 0.015) {
            visemeTimeline = null
            lipSync = 0
            lipVowel = 'neutral'
            lipDecayTs = 0
          }
        } else {
          const frames = visemeTimeline.frames
          let cursor = visemeTimeline.cursor || 0
          if (cursor >= frames.length || tMs < frames[cursor].startMs) cursor = 0
          while (cursor < frames.length && tMs >= frames[cursor].endMs) cursor += 1
          visemeTimeline.cursor = cursor
          const activeFrame = (cursor < frames.length && tMs >= frames[cursor].startMs) ? frames[cursor] : null
          const targetLevel = activeFrame ? clampVal(activeFrame.level * visemeTimeline.baseLevel, 0, 1) : 0
          lipSync = lipSync + (targetLevel - lipSync) * alpha
          lipVowel = activeFrame ? activeFrame.vowel : 'neutral'
        }
      } else if (lipSync > 0 && lipDecayTs > 0 && nowTs > lipDecayTs) {
        lipSync = Math.max(0, lipSync * 0.85)
        if (lipSync < 0.02) {
          lipSync = 0
          lipVowel = 'neutral'
          lipDecayTs = 0
        }
      }

      const clip = rig.animations?.[currentAction]
      const elapsed = motionElapsedMs
      if (clip && !clip.loop && elapsed >= clip.durationMs && !currentMotionFinished) {
        currentMotionFinished = true
        currentMotionPriority = MOTION_PRIORITY.NONE
        if (pendingMotion) {
          const next = pendingMotion
          pendingMotion = null
          applyActionInternal(next.actionId, next.opts, next.priority)
        } else {
          onActionComplete(currentAction)
        }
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

      // Hierarchical exponential look-at damping (eye fast 22, head medium 11, body gentle 5) + subtle idle micro-saccade
      const lookDtSec = rawDtMs / 1000
      const eyeAlpha = rawDtMs > 0 ? 1 - Math.exp(-lookDtSec * 22) : 0
      const headAlpha = rawDtMs > 0 ? 1 - Math.exp(-lookDtSec * 11) : 0
      const bodyAlpha = rawDtMs > 0 ? 1 - Math.exp(-lookDtSec * 5) : 0
      smoothLookAtX += (lookAtX - smoothLookAtX) * eyeAlpha
      smoothLookAtY += (lookAtY - smoothLookAtY) * eyeAlpha
      smoothHeadLookAtX += (lookAtX - smoothHeadLookAtX) * headAlpha
      smoothHeadLookAtY += (lookAtY - smoothHeadLookAtY) * headAlpha
      smoothBodyLookAtX += (lookAtX - smoothBodyLookAtX) * bodyAlpha
      if (Math.abs(lookAtX - smoothLookAtX) < 0.005) smoothLookAtX = lookAtX
      if (Math.abs(lookAtY - smoothLookAtY) < 0.005) smoothLookAtY = lookAtY
      if (Math.abs(lookAtX - smoothHeadLookAtX) < 0.005) smoothHeadLookAtX = lookAtX
      if (Math.abs(lookAtY - smoothHeadLookAtY) < 0.005) smoothHeadLookAtY = lookAtY
      if (Math.abs(lookAtX - smoothBodyLookAtX) < 0.005) smoothBodyLookAtX = lookAtX

      const isUnsteered =
        runtimeOptions.lookAtEnabled &&
        runtimeOptions.autonomousMicroLife &&
        lookAtX === 0 &&
        lookAtY === 0 &&
        Math.abs(smoothLookAtX) < 0.01 &&
        Math.abs(smoothLookAtY) < 0.01 &&
        Math.abs(smoothHeadLookAtX) < 0.01 &&
        Math.abs(smoothHeadLookAtY) < 0.01
      const tSec = nowTs / 1000
      const saccadeX = isUnsteered ? (0.032 * Math.sin(tSec * 1.15) + 0.014 * Math.sin(tSec * 2.9)) : 0
      const saccadeY = isUnsteered ? (0.022 * Math.sin(tSec * 0.78) + 0.01 * Math.cos(tSec * 2.1)) : 0
      const gazeX = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothLookAtX + saccadeX)) : 0
      const gazeY = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothLookAtY + saccadeY)) : 0
      const headGazeX = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothHeadLookAtX + saccadeX)) : 0
      const headGazeY = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothHeadLookAtY + saccadeY)) : 0
      const bodyGazeX = runtimeOptions.lookAtEnabled ? Math.max(-1, Math.min(1, smoothBodyLookAtX)) : 0

      // Evaluate layered overlay actions (fade-in, one-shot expiry/fade-out)
      const evaluatedOverlayTracks = []
      for (const [ovKey, entry] of overlayActions.entries()) {
        const ovElapsed = Math.max(0, nowTs - entry.startedTs)
        if (entry.resolvedDurationMs != null && ovElapsed >= entry.resolvedDurationMs) {
          overlayActions.delete(ovKey)
          continue
        }
        const fadeInGain = entry.fadeInMs > 0 ? clampVal(ovElapsed / entry.fadeInMs, 0, 1) : 1
        let fadeOutGain = 1
        if (entry.resolvedDurationMs != null && entry.fadeOutMs > 0 && ovElapsed >= entry.resolvedDurationMs - entry.fadeOutMs) {
          fadeOutGain = clampVal((entry.resolvedDurationMs - ovElapsed) / entry.fadeOutMs, 0, 1)
        }
        const effectiveWeight = clampVal(entry.targetWeight * fadeInGain * fadeOutGain, 0, 1)
        entry.currentWeight = effectiveWeight
        entry.hasEvaluated = true
        evaluatedOverlayTracks.push({
          actionId: entry.actionId,
          timeMs: ovElapsed,
          weight: effectiveWeight,
          blendMode: entry.blendMode,
          ...(entry.boneMask ? { boneMask: entry.boneMask } : {}),
          ...(entry.paramMask ? { paramMask: entry.paramMask } : {})
        })
      }

      const motionStepMs = paused
        ? 0
        : (effectiveRawDtMs > 0
            ? Math.min(effectiveRawDtMs, 2000)
            : ((facingScale !== targetFacing || pendingLandingImpact > 0 || motionState.petting > 0 || motionState.dizzy > 0 || motionState.dragging || motionState.moving) ? 16.67 : effectiveDtMs))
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

      let activeDizzyForStep = motionState.dizzy
      if (dizzyHoldRemainingMs > 0) {
        if (motionStepMs <= dizzyHoldRemainingMs) {
          dizzyHoldRemainingMs = Math.max(0, dizzyHoldRemainingMs - motionStepMs)
        } else {
          dizzyHoldRemainingMs = 0
          motionState.dizzy = 0
          activeDizzyForStep = 0
        }
      } else {
        motionState.dizzy = 0
        activeDizzyForStep = 0
      }

      const stepImpact = pendingLandingImpact
      pendingLandingImpact = 0
      motionState.landingImpact = 0

      const evaluated = evaluator.step({
        timeMs: elapsed,
        dtMs: effectiveDtMs,
        rawDtMs: motionStepMs,
        actionId: currentAction,
        previousActionId: prevAction,
        previousTimeMs,
        crossfadeAlpha,
        expression: currentExpression,
        previousExpression: prevExpression,
        expressionBlendAlpha,
        overlayExpressions,
        lookAtX: gazeX,
        lookAtY: gazeY,
        headLookAtX: headGazeX,
        headLookAtY: headGazeY,
        bodyLookAtX: bodyGazeX,
        lipSync: runtimeOptions.lipSyncEnabled && lipSync > 0
          ? (visemeTimeline ? lipSync : Math.abs(Math.sin(nowTs * 0.024)) * lipSync)
          : 0,
        vowel: lipVowel,
        impulseX: runtimeOptions.physicsEnabled ? impulseX : 0,
        impulseY: runtimeOptions.physicsEnabled ? impulseY : 0,
        facing: targetFacing,
        facingScale,
        motionState: {
          ...motionState,
          petting: activePettingForStep,
          dizzy: activeDizzyForStep,
          landingImpact: stepImpact
        },
        overlayTracks: evaluatedOverlayTracks,
        physicsTuning: snapshotPhysicsTuning(),
        autoBlink: runtimeOptions.autoBlink,
        physicsEnabled: runtimeOptions.physicsEnabled,
        lookAtEnabled: runtimeOptions.lookAtEnabled,
        lipSyncEnabled: runtimeOptions.lipSyncEnabled,
        autonomousMicroLife: runtimeOptions.autonomousMicroLife,
        parameterOverrides: Object.fromEntries(parameterOverrides),
        poseSelections,
        partOpacityOverrides,
        skin: currentSkin,
        skins: currentSkins,
        expressionIntensity
      })
      impulseX *= 0.72
      impulseY *= 0.72
      if (Math.abs(impulseX) < 0.05) impulseX = 0
      if (Math.abs(impulseY) < 0.05) impulseY = 0

      lastEvaluated = evaluated
      if (Array.isArray(evaluated?.firedEvents)) {
        for (const ev of evaluated.firedEvents) {
          notifyMotionEvent(ev)
        }
      }

      ensureRenderer()?.render(evaluated, images, {
        debugOverlay: runtimeOptions.debugOverlay,
        camera: snapshotCamera(),
        stageTint: snapshotStageTint()
      })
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
      const imageSet = new Set()
      for (const p of (loadedRig.parts || [])) {
        if (p?.image) imageSet.add(p.image)
        if (p?.attachments && typeof p.attachments === 'object' && !Array.isArray(p.attachments)) {
          for (const [attKey, attVal] of Object.entries(p.attachments)) {
            if (FORBIDDEN_KEYS.has(attKey) || !attVal || typeof attVal !== 'object') continue
            if (typeof attVal.image === 'string' && attVal.image) imageSet.add(attVal.image)
          }
        }
      }
      if (loadedRig.skins && typeof loadedRig.skins === 'object' && !Array.isArray(loadedRig.skins)) {
        for (const [skinName, skinSlots] of Object.entries(loadedRig.skins)) {
          if (FORBIDDEN_KEYS.has(skinName) || !skinSlots || typeof skinSlots !== 'object' || Array.isArray(skinSlots)) continue
          for (const [slotId, slotDef] of Object.entries(skinSlots)) {
            if (FORBIDDEN_KEYS.has(slotId) || !slotDef || typeof slotDef !== 'object') continue
            if (typeof slotDef.image === 'string' && slotDef.image) imageSet.add(slotDef.image)
            if (slotDef.attachments && typeof slotDef.attachments === 'object' && !Array.isArray(slotDef.attachments)) {
              for (const [attKey, attVal] of Object.entries(slotDef.attachments)) {
                if (FORBIDDEN_KEYS.has(attKey) || !attVal || typeof attVal !== 'object') continue
                if (typeof attVal.image === 'string' && attVal.image) imageSet.add(attVal.image)
              }
            }
          }
        }
      }
      const uniqueImages = [...imageSet]
      await Promise.all(uniqueImages.map(async (relPath) => {
        const base = model.baseUrl || ''
        const resolvedUrl = new URL(relPath, base).toString()
        loadedImages[relPath] = await loadImage(resolvedUrl)
      }))
      if (seq !== loadSeq || disposed) return

      rig = loadedRig
      images = loadedImages
      lastEvaluated = null
      evaluator = evaluatorApi.createRigEvaluator(rig)
      currentAction = config.defaultAction || 'idle'
      currentMotionPriority = MOTION_PRIORITY.NONE
      currentMotionFinished = false
      pendingMotion = null
      prevAction = ''
      fadeDurationMs = 0
      currentExpression = 'normal'
      prevExpression = ''
      exprFadeDurationMs = 0
      lookAtX = 0
      lookAtY = 0
      smoothLookAtX = 0
      smoothLookAtY = 0
      smoothHeadLookAtX = 0
      smoothHeadLookAtY = 0
      smoothBodyLookAtX = 0
      overlayActions.clear()
      visemeTimeline = null
      lipSync = 0
      lipVowel = 'neutral'
      lipDecayTs = 0
      resetPhysicsTuning()
      resetMotionAndFacing()
      parameterOverrides.clear()
      poseSelections.clear()
      partOpacityOverrides.clear()
      currentSkin = (
        typeof rig.activeSkin === 'string' &&
        rig.activeSkin &&
        !FORBIDDEN_KEYS.has(rig.activeSkin) &&
        rig.skins &&
        Object.prototype.hasOwnProperty.call(rig.skins, rig.activeSkin)
      ) ? rig.activeSkin : ''
      overlayExpressions = []
      if (Array.isArray(rig.activeSkins) && rig.activeSkins.length > 0 && rig.skins && typeof rig.skins === 'object') {
        const seen = new Set()
        const valid = []
        for (const rawName of rig.activeSkins) {
          if (valid.length >= 16) break
          const trimmed = typeof rawName === 'string' ? rawName.trim() : ''
          if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || seen.has(trimmed) || !Object.prototype.hasOwnProperty.call(rig.skins, trimmed)) continue
          seen.add(trimmed)
          valid.push(trimmed)
        }
        currentSkins = valid
        if (valid.length > 0 && !currentSkin) currentSkin = valid[0]
      } else {
        currentSkins = currentSkin ? [currentSkin] : []
      }
      soundVolume = 0.85
      expressionIntensity = 1
      resetCamera()
      resetStageTint()
      timeScale = 1
      paused = false
      actionStartedTs = Date.now()
      motionElapsedMs = 0
      motionClockLastTs = actionStartedTs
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
      if (partial.dizzy !== undefined) {
        const diz = Number(partial.dizzy)
        if (Number.isFinite(diz)) {
          motionState.dizzy = Math.max(0, Math.min(1, diz))
          dizzyHoldRemainingMs = motionState.dizzy > 0 ? 1800 : 0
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
      if (partial.posture !== undefined) {
        const rawPosture = typeof partial.posture === 'string' ? partial.posture.trim().toLowerCase() : ''
        if (VALID_POSTURES.has(rawPosture)) motionState.posture = rawPosture
      }
      if (partial.edgeSide !== undefined) {
        if (partial.edgeSide === null || partial.edgeSide === '') {
          motionState.edgeSide = ''
        } else if (typeof partial.edgeSide === 'string') {
          const rawEdge = partial.edgeSide.trim().toLowerCase()
          if (VALID_EDGE_SIDES.has(rawEdge)) motionState.edgeSide = rawEdge
        }
      }
      if (partial.moodEnergy !== undefined && isValidFinite(partial.moodEnergy)) {
        motionState.moodEnergy = clampVal(Number(partial.moodEnergy), -1, 1)
      }
      return true
    }

    const setOverlayAction = (actionId, {
      weight = 1,
      blendMode = 'override',
      fadeInMs = 140,
      fadeOutMs = 180,
      durationMs = null,
      boneMask = null,
      paramMask = null
    } = {}) => {
      if (!rig || typeof actionId !== 'string') return false
      const id = actionId.trim()
      const anim = id ? rig.animations?.[id] : null
      if (!id || !anim) return false
      const rawWeight = weight === undefined || weight === null ? 1 : Number(weight)
      if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
        overlayActions.delete(id)
        return true
      }
      const targetWeight = clampVal(rawWeight, 0, 1)
      const resolvedBlendMode = blendMode === 'additive' ? 'additive' : 'override'
      const resolvedFadeIn = isValidFinite(fadeInMs) ? Math.max(0, Number(fadeInMs)) : 140
      const resolvedFadeOut = isValidFinite(fadeOutMs) ? Math.max(0, Number(fadeOutMs)) : 180
      let resolvedDurationMs = null
      if (isValidFinite(durationMs) && Number(durationMs) > 0) {
        resolvedDurationMs = Number(durationMs)
      } else if (!anim.loop) {
        resolvedDurationMs = Math.max(1, Number(anim.durationMs) || 1)
      }
      const resolvedBoneMask = Array.isArray(boneMask) && boneMask.length > 0
        ? boneMask.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
        : null
      const resolvedParamMask = Array.isArray(paramMask) && paramMask.length > 0
        ? paramMask.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
        : null
      overlayActions.set(id, {
        actionId: id,
        targetWeight,
        currentWeight: targetWeight,
        hasEvaluated: false,
        blendMode: resolvedBlendMode,
        fadeInMs: resolvedFadeIn,
        fadeOutMs: resolvedFadeOut,
        resolvedDurationMs,
        boneMask: resolvedBoneMask && resolvedBoneMask.length > 0 ? resolvedBoneMask : null,
        paramMask: resolvedParamMask && resolvedParamMask.length > 0 ? resolvedParamMask : null,
        startedTs: Date.now()
      })
      return true
    }

    const clearOverlayAction = (actionId) => {
      if (actionId === undefined || actionId === null || actionId === '') {
        overlayActions.clear()
        return true
      }
      if (typeof actionId !== 'string') return false
      const id = actionId.trim()
      if (!id) {
        overlayActions.clear()
        return true
      }
      overlayActions.delete(id)
      return true
    }

    const applyActionInternal = (actionId, { expression, fadeInMs, facing, motionState: nextMotionState } = {}, resolvedPriority = MOTION_PRIORITY.FORCE) => {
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
      currentMotionPriority = resolvedPriority
      currentMotionFinished = false
      actionStartedTs = now
      motionElapsedMs = 0
      motionClockLastTs = now
      if (expression) transitionExpression(expression, fadeInMs === 0 ? { fadeMs: 0 } : {}, now)
      if (facing !== undefined) setFacing(facing)
      if (nextMotionState && typeof nextMotionState === 'object') setMotionState(nextMotionState)
      return true
    }

    const setAction = (actionId, opts = {}) => {
      if (!rig) return false
      const resolvedPriority = resolveMotionPriority(opts?.priority)
      if (resolvedPriority === MOTION_PRIORITY.FORCE) {
        pendingMotion = null
      } else if (
        currentMotionPriority > MOTION_PRIORITY.NONE &&
        !currentMotionFinished &&
        resolvedPriority < currentMotionPriority
      ) {
        if (opts?.queueIfBusy === true) {
          if (!pendingMotion || resolvedPriority >= pendingMotion.priority) {
            pendingMotion = {
              actionId,
              opts: { ...opts },
              priority: resolvedPriority
            }
          }
        }
        return false
      }
      return applyActionInternal(actionId, opts, resolvedPriority)
    }

    const setExpression = (expression, opts = {}) => {
      if (opts && typeof opts === 'object' && isValidFinite(opts.intensity)) {
        expressionIntensity = clampVal(Number(opts.intensity), 0, 1)
      }
      transitionExpression(expression, opts)
    }

    const setExpressionIntensity = (value) => {
      if (!isValidFinite(value)) return expressionIntensity
      expressionIntensity = clampVal(Number(value), 0, 1)
      return expressionIntensity
    }

    const setOverlayExpressions = (list) => {
      if (!Array.isArray(list)) return overlayExpressions.slice()
      const seen = new Set()
      const next = []
      for (const rawName of list) {
        if (next.length >= 8) break
        if (typeof rawName !== 'string') continue
        const trimmed = rawName.trim()
        if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || seen.has(trimmed)) continue
        seen.add(trimmed)
        next.push(trimmed)
      }
      overlayExpressions = next
      return overlayExpressions.slice()
    }

    const setPosePart = (partIdOrOpts, maybeGroupId = '') => {
      if (!rig || !Array.isArray(rig.poseGroups) || rig.poseGroups.length === 0) return false
      const isObj = Boolean(partIdOrOpts && typeof partIdOrOpts === 'object')
      const rawPartId = isObj ? partIdOrOpts.partId : partIdOrOpts
      const rawGroupId = isObj ? (partIdOrOpts.groupId || '') : maybeGroupId
      const partId = typeof rawPartId === 'string' ? rawPartId.trim() : ''
      const groupId = typeof rawGroupId === 'string' ? rawGroupId.trim() : ''
      if (!partId || FORBIDDEN_KEYS.has(partId) || (groupId && FORBIDDEN_KEYS.has(groupId))) return false
      const candidateGroups = groupId
        ? rig.poseGroups.filter((g) => g.id === groupId)
        : rig.poseGroups
      const matchedGroup = candidateGroups.find((g) => Array.isArray(g.partIds) && g.partIds.includes(partId))
      if (!matchedGroup) return false
      poseSelections.set(matchedGroup.id, partId)
      return true
    }

    const setPartOpacity = (partId, opacity) => {
      if (typeof partId !== 'string') return false
      const id = partId.trim()
      if (!id || FORBIDDEN_KEYS.has(id) || !isValidFinite(opacity)) return false
      partOpacityOverrides.set(id, clampVal(Number(opacity), 0, 1))
      return true
    }

    const clearPartOpacityOverrides = () => {
      partOpacityOverrides.clear()
      return true
    }

    const setSkin = (skinName) => {
      if (!rig || !rig.skins || typeof rig.skins !== 'object' || Array.isArray(rig.skins)) return false
      if (typeof skinName !== 'string') return false
      const name = skinName.trim()
      if (!name || FORBIDDEN_KEYS.has(name) || !Object.prototype.hasOwnProperty.call(rig.skins, name)) return false
      currentSkin = name
      currentSkins = [name]
      return true
    }

    const setSkins = (skinNames) => {
      if (!rig || !rig.skins || typeof rig.skins !== 'object' || Array.isArray(rig.skins)) return false
      if (!Array.isArray(skinNames)) return false
      if (skinNames.length === 0) {
        const fallback = (
          typeof rig.activeSkin === 'string' &&
          rig.activeSkin &&
          !FORBIDDEN_KEYS.has(rig.activeSkin) &&
          Object.prototype.hasOwnProperty.call(rig.skins, rig.activeSkin)
        ) ? rig.activeSkin : (Object.keys(rig.skins)[0] || '')
        currentSkin = fallback
        currentSkins = fallback ? [fallback] : []
        return true
      }
      const seen = new Set()
      const valid = []
      for (const rawName of skinNames) {
        if (valid.length >= 16) break
        if (typeof rawName !== 'string') continue
        const name = rawName.trim()
        if (!name || FORBIDDEN_KEYS.has(name) || seen.has(name) || !Object.prototype.hasOwnProperty.call(rig.skins, name)) continue
        seen.add(name)
        valid.push(name)
      }
      if (valid.length === 0) return false
      currentSkins = valid
      currentSkin = valid[0]
      return true
    }

    const setSoundVolume = (value) => {
      if (!isValidFinite(value)) return soundVolume
      soundVolume = clampVal(Number(value), 0, 1)
      return soundVolume
    }

    const setTimeScale = (scale) => {
      if (!isValidFinite(scale)) return timeScale
      timeScale = clampVal(Number(scale), 0.1, 4)
      return timeScale
    }

    const setPaused = (nextPaused) => {
      const next = Boolean(nextPaused)
      if (paused && !next) {
        const now = Date.now()
        motionClockLastTs = now
        lastTickTs = now
      }
      paused = next
      return paused
    }

    const seekMotion = (timeMs) => {
      if (!rig || !isValidFinite(timeMs)) return motionElapsedMs
      const clip = rig.animations?.[currentAction]
      const dur = Math.max(1, Number(clip?.durationMs) || 1000)
      const raw = Math.max(0, Number(timeMs))
      motionElapsedMs = clip?.loop ? (raw % dur) : clampVal(raw, 0, dur)
      motionClockLastTs = Date.now()
      lastTickTs = motionClockLastTs
      currentMotionFinished = false
      renderNow(motionClockLastTs)
      return motionElapsedMs
    }

    const triggerHitArea = (areaId, { notify = true } = {}) => {
      if (!rig || typeof areaId !== 'string') return { hit: false, areaId: '', partId: '' }
      const target = areaId.trim().toLowerCase()
      if (!target) return { hit: false, areaId: '', partId: '' }
      const area = (rig.hitAreas || []).find((a) => String(a?.id || '').trim().toLowerCase() === target)
      if (!area) return { hit: false, areaId: '', partId: '' }
      const result = {
        hit: true,
        areaId: area.id,
        partId: Array.isArray(area.partIds) && area.partIds[0] ? area.partIds[0] : '',
        ...(area.reaction ? { reaction: area.reaction } : {})
      }
      if (notify) notifyHitArea(result)
      return result
    }

    const setLookAt = (nx, ny) => {
      lookAtX = Math.max(-1, Math.min(1, Number(nx) || 0))
      lookAtY = Math.max(-1, Math.min(1, Number(ny) || 0))
    }

    const setLipSync = (level, durationMs = 1800, vowel = 'neutral') => {
      visemeTimeline = null
      lipSync = Math.max(0, Math.min(1, Number(level) || 0))
      lipVowel = typeof vowel === 'string' && vowel ? vowel : 'neutral'
      lipDecayTs = durationMs > 0 ? Date.now() + durationMs : 0
    }

    const playVisemeTimeline = (timeline, { baseLevel = 1, startedTs = null } = {}) => {
      const rawFrames = Array.isArray(timeline) ? timeline : (Array.isArray(timeline?.frames) ? timeline.frames : [])
      const frames = []
      let maxEndMs = 0
      for (const item of rawFrames) {
        const startMs = Number(item?.startMs)
        const endMs = Number(item?.endMs)
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue
        const s = Math.max(0, startMs)
        const e = Math.max(s + 1, endMs)
        const level = clampVal(Number(item?.level ?? 0), 0, 1)
        const vowel = typeof item?.vowel === 'string' && item.vowel ? item.vowel : 'neutral'
        frames.push({ startMs: s, endMs: e, level, vowel })
        if (e > maxEndMs) maxEndMs = e
      }
      if (!frames.length) {
        visemeTimeline = null
        lipSync = 0
        lipVowel = 'neutral'
        lipDecayTs = 0
        return false
      }
      frames.sort((a, b) => a.startMs - b.startMs)
      visemeTimeline = {
        frames,
        cursor: 0,
        startedTs: startedTs != null && Number.isFinite(Number(startedTs)) ? Number(startedTs) : Date.now(),
        baseLevel: clampVal(Number(baseLevel) || 1, 0, 1),
        durationMs: maxEndMs
      }
      lipDecayTs = 0
      return true
    }

    const clearVisemeTimeline = () => {
      visemeTimeline = null
      lipSync = 0
      lipVowel = 'neutral'
      lipDecayTs = 0
      return true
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
      const rigNx = ((nx - 0.5 - camera.offsetX * 0.5) / camera.zoom) + 0.5
      const rigNy = ((ny - 0.5 + camera.offsetY * 0.5) / camera.zoom) + 0.5
      const result = evaluator.hitTest(rigNx * rig.canvas.width, rigNy * rig.canvas.height)
      if (notify && result?.hit) notifyHitArea(result)
      return result
    }

    const resize = (width, height, dpr = 1) => {
      const safeDpr = clampVal(Number(dpr) || 1, 1, 2)
      cssWidth = Math.max(1, Math.round(width))
      cssHeight = Math.max(1, Math.round(height))
      if (canvas) {
        canvas.width = Math.max(1, Math.round(cssWidth * safeDpr))
        canvas.height = Math.max(1, Math.round(cssHeight * safeDpr))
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
        if (opts.debugOverlay !== undefined) {
          runtimeOptions.debugOverlay = Boolean(opts.debugOverlay)
          debugOverlayExplicit = true
        }
        if (opts.soundEnabled !== undefined) {
          runtimeOptions.soundEnabled = Boolean(opts.soundEnabled)
          soundEnabledExplicit = true
        }
      }
      return snapshotRuntimeOptions()
    }

    const getInspectorState = () => ({
      rigType: rig?.rigType || '',
      currentAction,
      currentMotionPriority,
      motionFinished: currentMotionFinished,
      hasPendingMotion: Boolean(pendingMotion),
      currentExpression,
      overlayExpressions: overlayExpressions.slice(),
      expressionIntensity,
      currentSkin,
      currentSkins: currentSkins.slice(),
      availableSkins: rig?.skins && typeof rig.skins === 'object' && !Array.isArray(rig.skins) ? Object.keys(rig.skins) : [],
      soundVolume,
      timeScale,
      paused,
      motionElapsedMs,
      motionDurationMs: Number(rig?.animations?.[currentAction]?.durationMs) || 0,
      camera: snapshotCamera(),
      stageTint: snapshotStageTint(),
      facing: targetFacing,
      facingScale,
      motionState: snapshotMotionState(),
      overlayActions: snapshotOverlayActions(),
      physicsTuning: snapshotPhysicsTuning(),
      parameterOverrides: Object.fromEntries(parameterOverrides),
      partOpacityOverrides: Object.fromEntries(partOpacityOverrides),
      poseGroups: Array.isArray(lastEvaluated?.poseGroups)
        ? lastEvaluated.poseGroups.map((g) => ({
            id: g.id,
            label: g.label,
            activeIndex: g.activeIndex,
            activePartId: g.activePartId,
            partIds: g.partIds.slice(),
            opacities: Array.from(g.opacities || [])
          }))
        : (Array.isArray(rig?.poseGroups)
          ? rig.poseGroups.map((g) => ({
              id: g.id,
              label: g.label || g.id,
              activeIndex: 0,
              activePartId: g.partIds?.[0] || '',
              partIds: Array.isArray(g.partIds) ? g.partIds.slice() : [],
              opacities: (g.partIds || []).map((_, idx) => (idx === 0 ? 1 : 0))
            }))
          : []),
      parts: Array.isArray(rig?.parts)
        ? rig.parts.slice(0, 64).map((p) => {
            const evalItem = lastEvaluated?.drawList?.find?.((d) => d.id === p.id)
            return {
              id: p.id,
              label: p.slot || p.id,
              opacity: evalItem ? Number(evalItem.opacity ?? 1) : (partOpacityOverrides.has(p.id) ? partOpacityOverrides.get(p.id) : Number(p.opacity ?? 1))
            }
          })
        : [],
      runtimeOptions: snapshotRuntimeOptions(),
      expressions: Object.keys(rig?.expressions || {}),
      animations: Object.keys(rig?.animations || {}),
      parameterIds: Array.isArray(rig?.parameters) ? rig.parameters.map((p) => p.id) : [],
      parameters: Array.isArray(rig?.parameters)
        ? rig.parameters.slice(0, 64).map((p) => ({
            id: p.id,
            label: p.label || p.id,
            min: Number(p.min ?? -1),
            default: Number(p.default ?? 0),
            max: Number(p.max ?? 1),
            value: Number(lastEvaluated?.parameters?.[p.id] ?? p.default ?? 0)
          }))
        : [],
      bonesWorld: lastEvaluated?.bonesWorld ? { ...lastEvaluated.bonesWorld } : {},
      hitAreasWorld: Array.isArray(lastEvaluated?.hitAreasWorld) ? lastEvaluated.hitAreasWorld.map((a) => ({ ...a })) : [],
      renderStats: renderer?.getRenderStats ? renderer.getRenderStats() : { maskFboDraws: 0, maskFboSkips: 0, drawableCount: 0, visibleDrawables: 0, maskedDrawables: 0, anisotropy: 1 }
    })

    const getState = () => ({
      loaded: Boolean(rig),
      rigType: rig?.rigType || '',
      rendererKind: renderer?.kind || 'none',
      currentAction,
      currentMotionPriority,
      motionFinished: currentMotionFinished,
      hasPendingMotion: Boolean(pendingMotion),
      currentExpression,
      overlayExpressions: overlayExpressions.slice(),
      expressionIntensity,
      currentSkin,
      currentSkins: currentSkins.slice(),
      availableSkins: rig?.skins && typeof rig.skins === 'object' && !Array.isArray(rig.skins) ? Object.keys(rig.skins) : [],
      soundVolume,
      timeScale,
      paused,
      motionElapsedMs,
      motionDurationMs: Number(rig?.animations?.[currentAction]?.durationMs) || 0,
      camera: snapshotCamera(),
      stageTint: snapshotStageTint(),
      lookAtX,
      lookAtY,
      lipSync,
      facing: targetFacing,
      facingScale,
      motionState: snapshotMotionState(),
      overlayActions: snapshotOverlayActions(),
      physicsTuning: snapshotPhysicsTuning(),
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
      lastEvaluated = null
      evaluator = null
      rig = null
      images = {}
      smoothLookAtX = 0
      smoothLookAtY = 0
      smoothHeadLookAtX = 0
      smoothHeadLookAtY = 0
      smoothBodyLookAtX = 0
      overlayActions.clear()
      visemeTimeline = null
      lipSync = 0
      lipVowel = 'neutral'
      lipDecayTs = 0
      resetPhysicsTuning()
      parameterOverrides.clear()
      poseSelections.clear()
      partOpacityOverrides.clear()
      currentSkin = ''
      currentSkins = []
      overlayExpressions = []
      soundVolume = 0.85
      timeScale = 1
      paused = false
      motionElapsedMs = 0
      motionClockLastTs = 0
      expressionIntensity = 1
      resetCamera()
      resetStageTint()
      currentMotionPriority = MOTION_PRIORITY.NONE
      currentMotionFinished = false
      pendingMotion = null
      resetMotionAndFacing()
    }

    return {
      load,
      renderNow,
      setAction,
      setOverlayAction,
      clearOverlayAction,
      setExpression,
      setOverlayExpressions,
      setExpressionIntensity,
      setCamera,
      resetCamera,
      autoFrameCamera,
      setStageTint,
      resetStageTint,
      setPosePart,
      setPartOpacity,
      clearPartOpacityOverrides,
      setSkin,
      setSkins,
      setSoundVolume,
      setTimeScale,
      setPaused,
      seekMotion,
      triggerHitArea,
      setLookAt,
      setLipSync,
      playVisemeTimeline,
      clearVisemeTimeline,
      setPhysicsImpulse,
      setPhysicsTuning,
      resetPhysicsTuning,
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

  return { createOpenRigStage, buildDebugOverlayLines, MOTION_PRIORITY, resolveMotionPriority }
})
