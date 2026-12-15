(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetLive2DCubismStage = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const coreScriptPromises = new Map()

  const VOWEL_MOUTH_PRESETS = {
    a: { openScale: 1.0, form: 0.15 },
    i: { openScale: 0.55, form: 0.85 },
    u: { openScale: 0.65, form: -0.65 },
    e: { openScale: 0.78, form: 0.45 },
    o: { openScale: 0.9, form: -0.35 }
  }

  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v)
  const lerp = (a, b, t) => a + (b - a) * t

  const defaultLoadImage = (url) => new Promise((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load Cubism image: ${url}`))
    img.src = url
  })

  const defaultFetchJson = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to fetch JSON ${url}: ${res.status}`)
    return res.json()
  }

  const defaultFetchArrayBuffer = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to fetch binary ${url}: ${res.status}`)
    return res.arrayBuffer()
  }

  const defaultLoadCoreScript = (url, timeoutMs = 8000) => {
    if (!url || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return Promise.reject(new Error('Cubism Core script URL or DOM document unavailable'))
    }
    if (coreScriptPromises.has(url)) {
      return coreScriptPromises.get(url)
    }
    const promise = new Promise((resolve, reject) => {
      const parent = document.head || document.body || document.documentElement
      if (!parent || typeof parent.appendChild !== 'function') {
        reject(new Error('DOM container unavailable for Cubism Core script injection'))
        return
      }
      const script = document.createElement('script')
      script.async = true
      script.src = url
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        coreScriptPromises.delete(url)
        reject(new Error(`Timed out loading Cubism Core script: ${url}`))
      }, Math.max(100, Number(timeoutMs) || 8000))
      script.onload = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(true)
      }
      script.onerror = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        coreScriptPromises.delete(url)
        reject(new Error(`Failed to load Cubism Core script: ${url}`))
      }
      parent.appendChild(script)
    })
    coreScriptPromises.set(url, promise)
    return promise
  }

  const evaluateMotionSegments = (segments, timeSec) => {
    if (!Array.isArray(segments) || segments.length < 2) return 0
    if (timeSec <= segments[0]) return Number(segments[1]) || 0

    let t0 = Number(segments[0]) || 0
    let v0 = Number(segments[1]) || 0
    let i = 2
    while (i < segments.length) {
      const segType = segments[i]
      if (segType === 0 && i + 2 < segments.length) {
        // Linear: [0, t1, v1]
        const t1 = Number(segments[i + 1]) || 0
        const v1 = Number(segments[i + 2]) || 0
        if (timeSec <= t1) {
          const u = clamp((timeSec - t0) / Math.max(1e-6, t1 - t0), 0, 1)
          return lerp(v0, v1, u)
        }
        t0 = t1
        v0 = v1
        i += 3
      } else if (segType === 1 && i + 6 < segments.length) {
        // Bezier: [1, c1t, c1v, c2t, c2v, t1, v1]
        const c1v = Number(segments[i + 2]) || 0
        const c2v = Number(segments[i + 4]) || 0
        const t1 = Number(segments[i + 5]) || 0
        const v1 = Number(segments[i + 6]) || 0
        if (timeSec <= t1) {
          const u = clamp((timeSec - t0) / Math.max(1e-6, t1 - t0), 0, 1)
          const inv = 1 - u
          return inv * inv * inv * v0 + 3 * inv * inv * u * c1v + 3 * inv * u * u * c2v + u * u * u * v1
        }
        t0 = t1
        v0 = v1
        i += 7
      } else if ((segType === 2 || segType === 3) && i + 2 < segments.length) {
        // Stepped (2) / InverseStepped (3): [type, t1, v1]
        const t1 = Number(segments[i + 1]) || 0
        const v1 = Number(segments[i + 2]) || 0
        if (timeSec <= t1) {
          return segType === 2 ? v0 : (timeSec >= t1 ? v1 : v0)
        }
        t0 = t1
        v0 = v1
        i += 3
      } else {
        break
      }
    }
    return v0
  }

  const createPhysicsRuntime = (physicsJson) => {
    const settings = Array.isArray(physicsJson?.PhysicsSettings) ? physicsJson.PhysicsSettings : []
    if (!settings.length) return null
    const chains = settings.map((setting) => {
      const vertices = Array.isArray(setting.Vertices) ? setting.Vertices : []
      const state = vertices.map((v) => ({
        x: Number(v?.Position?.X || 0),
        y: Number(v?.Position?.Y || 0),
        vx: 0,
        vy: 0,
        angle: 0
      }))
      return { setting, state }
    })

    const evaluate = (model, paramIndexById, dtSec, impulseX = 0, impulseY = 0) => {
      const safeDt = clamp(dtSec, 0.001, 0.033)
      const params = model?.parameters
      if (!params?.values) return

      for (const { setting, state } of chains) {
        let totalInputX = clamp(impulseX, -30, 30) * 0.25
        let totalInputAngle = 0
        for (const inp of setting.Input || []) {
          const pid = inp?.Source?.Id
          const idx = paramIndexById.get(pid)
          if (idx == null) continue
          const val = Number(params.values[idx]) || 0
          const w = (Number(inp.Weight) || 0) / 100
          const sign = inp.Reflect ? -1 : 1
          if (inp.Type === 'Angle') totalInputAngle += val * w * sign
          else totalInputX += val * w * sign
        }

        for (let vi = 1; vi < state.length; vi += 1) {
          const prev = state[vi - 1]
          const cur = state[vi]
          const vertDef = setting.Vertices?.[vi] || {}
          const delay = Math.max(0.1, Number(vertDef.Delay) || 1)
          const mobility = Math.max(0.1, Number(vertDef.Mobility) || 1)
          const accel = Math.max(0.1, Number(vertDef.Acceleration) || 1)
          const targetAngle = clamp(prev.angle * 0.8 + totalInputX * 0.6 + totalInputAngle * 0.5, -45, 45)
          const force = (targetAngle - cur.angle) * (18 * accel / delay) - cur.vx * (4.5 / mobility) + impulseY * 0.05
          cur.vx = clamp(cur.vx + force * safeDt, -500, 500)
          cur.angle = clamp(cur.angle + cur.vx * safeDt, -45, 45)
          if (!Number.isFinite(cur.angle)) { cur.angle = 0; cur.vx = 0 }
        }

        for (const out of setting.Output || []) {
          const pid = out?.Destination?.Id
          const idx = paramIndexById.get(pid)
          if (idx == null) continue
          const vIdx = clamp(Math.floor(Number(out.VertexIndex) || 1), 0, state.length - 1)
          const weight = (Number(out.Weight) || 100) / 100
          const scale = Number(out.Scale) || 1
          const sign = out.Reflect ? -1 : 1
          const delta = state[vIdx].angle * (scale / 10) * weight * sign
          const minV = params.minimumValues ? params.minimumValues[idx] : -30
          const maxV = params.maximumValues ? params.maximumValues[idx] : 30
          params.values[idx] = clamp(params.values[idx] + delta, minV, maxV)
        }
      }
    }

    return { evaluate }
  }

  const VS_SOURCE = `#version 300 es
    in vec2 a_pos;
    in vec2 a_uv;
    uniform vec4 u_canvasInfo;
    out vec2 v_uv;
    void main() {
      float cw = max(1.0, u_canvasInfo.x);
      float ch = max(1.0, u_canvasInfo.y);
      float cx = u_canvasInfo.z;
      float cy = u_canvasInfo.w;
      float px = cx + a_pos.x;
      float py = cy - a_pos.y;
      float clipX = (px / cw) * 2.0 - 1.0;
      float clipY = 1.0 - (py / ch) * 2.0;
      gl_Position = vec4(clipX, clipY, 0.0, 1.0);
      v_uv = a_uv;
    }
  `

  const FS_SOURCE = `#version 300 es
    precision mediump float;
    in vec2 v_uv;
    uniform sampler2D u_tex;
    uniform float u_opacity;
    uniform float u_alphaCutoff;
    uniform vec4 u_multiplyColor;
    uniform vec4 u_screenColor;
    out vec4 outColor;
    void main() {
      vec4 tex = texture(u_tex, v_uv);
      if (u_alphaCutoff > 0.0 && tex.a <= u_alphaCutoff) {
        discard;
      }
      vec3 rgb = tex.rgb * u_multiplyColor.rgb;
      rgb = rgb + u_screenColor.rgb - (rgb * u_screenColor.rgb);
      float alpha = tex.a * u_opacity * u_multiplyColor.a;
      outColor = vec4(rgb, alpha);
    }
  `

  const createCubismWebGl2Renderer = (canvas) => {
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

    const vs = compile(gl.VERTEX_SHADER, VS_SOURCE)
    const fs = compile(gl.FRAGMENT_SHADER, FS_SOURCE)
    if (!vs || !fs) return null
    const program = gl.createProgram()
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null

    const posLoc = gl.getAttribLocation(program, 'a_pos')
    const uvLoc = gl.getAttribLocation(program, 'a_uv')
    const canvasInfoLoc = gl.getUniformLocation(program, 'u_canvasInfo')
    const opacityLoc = gl.getUniformLocation(program, 'u_opacity')
    const alphaCutoffLoc = gl.getUniformLocation(program, 'u_alphaCutoff')
    const mulColorLoc = gl.getUniformLocation(program, 'u_multiplyColor')
    const screenColorLoc = gl.getUniformLocation(program, 'u_screenColor')
    const posBuf = gl.createBuffer()
    const uvBuf = gl.createBuffer()
    const idxBuf = gl.createBuffer()
    const glTextures = []
    let glTextureSources = []

    const ensureTextures = (images) => {
      const sameSources = glTextures.length === images.length && images.every((img, idx) => glTextureSources[idx] === img)
      if (sameSources) return
      for (const tex of glTextures) gl.deleteTexture(tex)
      glTextures.length = 0
      glTextureSources = images.slice()
      for (const img of images) {
        const tex = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        glTextures.push(tex)
      }
    }

    const drawDrawable = (drawables, idx, ppu, opacity, alphaCutoff) => {
      const texIdx = drawables.textureIndices?.[idx] ?? 0
      const tex = glTextures[texIdx]
      const verts = drawables.vertexPositions?.[idx]
      const uvs = drawables.vertexUvs?.[idx]
      const indices = drawables.indices?.[idx]
      if (!tex || !verts || !uvs || !indices || indices.length === 0) return

      const scaledVerts = new Float32Array(verts.length)
      for (let i = 0; i < verts.length; i += 1) scaledVerts[i] = verts[i] * ppu

      const mc = drawables.multiplyColors
      const sc = drawables.screenColors
      if (mc && mc.length >= (idx + 1) * 4) {
        gl.uniform4f(mulColorLoc, mc[idx * 4], mc[idx * 4 + 1], mc[idx * 4 + 2], mc[idx * 4 + 3])
      } else {
        gl.uniform4f(mulColorLoc, 1, 1, 1, 1)
      }
      if (sc && sc.length >= (idx + 1) * 4) {
        gl.uniform4f(screenColorLoc, sc[idx * 4], sc[idx * 4 + 1], sc[idx * 4 + 2], sc[idx * 4 + 3])
      } else {
        gl.uniform4f(screenColorLoc, 0, 0, 0, 0)
      }

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1f(opacityLoc, opacity)
      gl.uniform1f(alphaCutoffLoc, alphaCutoff)

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
      gl.bufferData(gl.ARRAY_BUFFER, scaledVerts, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(posLoc)
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf)
      gl.bufferData(gl.ARRAY_BUFFER, uvs instanceof Float32Array ? uvs : new Float32Array(uvs), gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(uvLoc)
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices instanceof Uint16Array ? indices : new Uint16Array(indices), gl.DYNAMIC_DRAW)
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0)
    }

    const render = (model, images) => {
      const drawables = model?.drawables
      if (!drawables || !drawables.count) return
      ensureTextures(images)

      const info = model.canvasinfo || {}
      const cw = Number(info.CanvasWidth) || 2
      const ch = Number(info.CanvasHeight) || 2
      const cx = info.CentralPosX != null ? Number(info.CentralPosX) : cw * 0.5
      const cy = info.CentralPosY != null ? Number(info.CentralPosY) : ch * 0.5
      const ppu = Number(info.PixelsPerUnit) || 1

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clearStencil(0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.disable(gl.STENCIL_TEST)
      gl.useProgram(program)
      gl.uniform4f(canvasInfoLoc, cw, ch, cx, cy)

      const order = Array.from({ length: drawables.count }, (_, i) => i)
        .sort((a, b) => (drawables.renderOrders?.[a] ?? a) - (drawables.renderOrders?.[b] ?? b))

      for (const idx of order) {
        const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
        if ((dynFlag & 1) === 0) continue
        const opacity = drawables.opacities ? drawables.opacities[idx] : 1
        if (opacity <= 0) continue

        const maskCount = drawables.maskCounts?.[idx] ?? (drawables.masks?.[idx]?.length || 0)
        const masks = maskCount > 0 ? drawables.masks?.[idx] : null
        const constFlag = drawables.constantFlags?.[idx] ?? 0
        const invertedMask = (constFlag & 0x08) !== 0

        if (masks && maskCount > 0) {
          gl.enable(gl.STENCIL_TEST)
          gl.clear(gl.STENCIL_BUFFER_BIT)
          gl.colorMask(false, false, false, false)
          gl.stencilFunc(gl.ALWAYS, 1, 0xFF)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
          for (let m = 0; m < maskCount; m += 1) {
            drawDrawable(drawables, masks[m], ppu, 1.0, 0.05)
          }
          gl.colorMask(true, true, true, true)
          gl.stencilFunc(invertedMask ? gl.NOTEQUAL : gl.EQUAL, 1, 0xFF)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
        }

        if ((constFlag & 0x01) !== 0) {
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        } else if ((constFlag & 0x02) !== 0) {
          gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        } else {
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        }

        drawDrawable(drawables, idx, ppu, opacity, 0.0)

        if (masks && maskCount > 0) {
          gl.disable(gl.STENCIL_TEST)
        }
      }
    }

    const renderPreview = (img) => {
      if (!img) return
      const cw = Math.max(1, Number(canvas.width) || 256)
      const ch = Math.max(1, Number(canvas.height) || 256)
      const iw = Math.max(1, Number(img.width) || cw)
      const ih = Math.max(1, Number(img.height) || ch)
      const scale = Math.min(cw / iw, ch / ih)
      const w = iw * scale
      const h = ih * scale
      const left = (cw - w) / 2
      const right = left + w
      const top = ch - h
      const bottom = ch

      render({
        canvasinfo: {
          CanvasWidth: cw,
          CanvasHeight: ch,
          CentralPosX: 0,
          CentralPosY: 0,
          PixelsPerUnit: 1
        },
        drawables: {
          count: 1,
          textureIndices: new Int32Array([0]),
          renderOrders: new Int32Array([0]),
          dynamicFlags: new Uint8Array([1]),
          constantFlags: new Uint8Array([0]),
          opacities: new Float32Array([1]),
          maskCounts: new Int32Array([0]),
          masks: [new Int32Array([])],
          vertexPositions: [new Float32Array([left, -top, right, -top, right, -bottom, left, -bottom])],
          vertexUvs: [new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])],
          indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
        }
      }, [img])
    }

    const dispose = () => {
      for (const tex of glTextures) gl.deleteTexture(tex)
      glTextures.length = 0
      glTextureSources = []
      gl.deleteBuffer(posBuf)
      gl.deleteBuffer(uvBuf)
      gl.deleteBuffer(idxBuf)
      gl.deleteProgram(program)
    }

    return { kind: 'webgl2', render, renderPreview, dispose }
  }

  const createCubismCanvas2DRenderer = (canvas) => {
    const ctx = canvas?.getContext?.('2d')
    if (!ctx) return null

    const render = (model, images) => {
      const drawables = model?.drawables
      if (!drawables || !drawables.count) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      const info = model.canvasinfo || {}
      const cw = Number(info.CanvasWidth) || 2
      const ch = Number(info.CanvasHeight) || 2
      const cx = info.CentralPosX != null ? Number(info.CentralPosX) : cw * 0.5
      const cy = info.CentralPosY != null ? Number(info.CentralPosY) : ch * 0.5
      const ppu = Number(info.PixelsPerUnit) || 1
      const sx = canvas.width / Math.max(1e-6, cw)
      const sy = canvas.height / Math.max(1e-6, ch)

      const order = Array.from({ length: drawables.count }, (_, i) => i)
        .sort((a, b) => (drawables.renderOrders?.[a] ?? a) - (drawables.renderOrders?.[b] ?? b))

      for (const idx of order) {
        const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
        if ((dynFlag & 1) === 0) continue
        const opacity = drawables.opacities ? drawables.opacities[idx] : 1
        if (opacity <= 0) continue
        const img = images[drawables.textureIndices?.[idx] ?? 0]
        const verts = drawables.vertexPositions?.[idx]
        const uvs = drawables.vertexUvs?.[idx]
        const indices = drawables.indices?.[idx]
        if (!img || !(img.width > 0 && img.height > 0) || !verts || !uvs || !indices) continue

        ctx.save()
        ctx.globalAlpha = clamp(opacity, 0, 1)
        const constFlag = drawables.constantFlags?.[idx] ?? 0
        if ((constFlag & 0x01) !== 0) ctx.globalCompositeOperation = 'lighter'
        else if ((constFlag & 0x02) !== 0) ctx.globalCompositeOperation = 'multiply'
        else ctx.globalCompositeOperation = 'source-over'

        for (let t = 0; t < indices.length; t += 3) {
          const i0 = indices[t]
          const i1 = indices[t + 1]
          const i2 = indices[t + 2]
          const x0 = (cx + verts[i0 * 2] * ppu) * sx
          const y0 = (cy - verts[i0 * 2 + 1] * ppu) * sy
          const x1 = (cx + verts[i1 * 2] * ppu) * sx
          const y1 = (cy - verts[i1 * 2 + 1] * ppu) * sy
          const x2 = (cx + verts[i2 * 2] * ppu) * sx
          const y2 = (cy - verts[i2 * 2 + 1] * ppu) * sy

          const u0 = uvs[i0 * 2] * img.width
          const v0 = (1 - uvs[i0 * 2 + 1]) * img.height
          const u1 = uvs[i1 * 2] * img.width
          const v1 = (1 - uvs[i1 * 2 + 1]) * img.height
          const u2 = uvs[i2 * 2] * img.width
          const v2 = (1 - uvs[i2 * 2 + 1]) * img.height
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

  const pointInTriangle = (px, py, ax, ay, bx, by, cx, cy) => {
    const v0x = cx - ax
    const v0y = cy - ay
    const v1x = bx - ax
    const v1y = by - ay
    const v2x = px - ax
    const v2y = py - ay
    const dot00 = v0x * v0x + v0y * v0y
    const dot01 = v0x * v1x + v0y * v1y
    const dot02 = v0x * v2x + v0y * v2y
    const dot11 = v1x * v1x + v1y * v1y
    const dot12 = v1x * v2x + v1y * v2y
    const denom = dot00 * dot11 - dot01 * dot01
    if (Math.abs(denom) < 1e-8) return false
    const inv = 1 / denom
    const u = (dot11 * dot02 - dot01 * dot12) * inv
    const v = (dot00 * dot12 - dot01 * dot02) * inv
    return u >= 0 && v >= 0 && u + v <= 1
  }

  const pointHitsDrawable = (mx, my, drawables, idx) => {
    const verts = drawables.vertexPositions?.[idx]
    if (!verts || verts.length < 4) return false
    const indices = drawables.indices?.[idx]
    if (indices && indices.length >= 3) {
      for (let t = 0; t < indices.length; t += 3) {
        const i0 = indices[t] * 2
        const i1 = indices[t + 1] * 2
        const i2 = indices[t + 2] * 2
        if (pointInTriangle(mx, my, verts[i0], verts[i0 + 1], verts[i1], verts[i1 + 1], verts[i2], verts[i2 + 1])) {
          return true
        }
      }
      return false
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < verts.length; i += 2) {
      if (verts[i] < minX) minX = verts[i]
      if (verts[i + 1] < minY) minY = verts[i + 1]
      if (verts[i] > maxX) maxX = verts[i]
      if (verts[i + 1] > maxY) maxY = verts[i + 1]
    }
    return mx >= minX && mx <= maxX && my >= minY && my <= maxY
  }

  const createLive2DCubismStage = ({
    canvas,
    loadImage = defaultLoadImage,
    fetchJson = defaultFetchJson,
    fetchArrayBuffer = defaultFetchArrayBuffer,
    loadCoreScript = defaultLoadCoreScript,
    coreLoadTimeoutMs = 8000,
    getCubismCore = () => (typeof window !== 'undefined' ? window.Live2DCubismCore || null : null),
    scheduleFrame = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(() => cb(Date.now()), 16)),
    cancelScheduledFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
    onActionComplete = () => {},
    onHitArea = null,
    onDiagnostic = () => {}
  } = {}) => {
    const notifyHitArea = typeof onHitArea === 'function' ? onHitArea : () => {}
    let currentConfig = null
    let previewImg = null
    let coreAvailable = false
    let currentAction = 'idle'
    let currentExpression = 'normal'
    let lookAtX = 0
    let lookAtY = 0
    let lipSync = 0
    let lipVowel = 'neutral'
    let lipDecayTs = 0
    let impulseX = 0
    let impulseY = 0
    let cssWidth = 256
    let cssHeight = 256

    let disposed = false
    let loadSeq = 0
    let rafId = 0
    let lastTickTs = 0
    let actionStartedTs = 0

    let moc = null
    let model = null
    let renderer = null
    let textures = []
    let expressions = new Map()
    let motions = new Map()
    let physicsRuntime = null
    let hitAreas = []
    let paramIndexById = new Map()

    const releaseModelResources = () => {
      if (rafId) {
        cancelScheduledFrame(rafId)
        rafId = 0
      }
      renderer?.dispose?.()
      renderer = null
      try { model?.release?.() } catch (_) {}
      try { moc?.release?.() } catch (_) {}
      model = null
      moc = null
      textures = []
      expressions = new Map()
      motions = new Map()
      physicsRuntime = null
      hitAreas = []
      paramIndexById = new Map()
    }

    const ensureRenderer = () => {
      if (renderer || !canvas) return renderer
      renderer = createCubismWebGl2Renderer(canvas) || createCubismCanvas2DRenderer(canvas)
      return renderer
    }

    const drawPreviewFallback = () => {
      if (!canvas || !previewImg) return
      const activeRenderer = ensureRenderer()
      if (activeRenderer?.renderPreview) {
        activeRenderer.renderPreview(previewImg)
        return
      }
      const ctx = canvas.getContext?.('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const scale = Math.min(canvas.width / Math.max(1, previewImg.width), canvas.height / Math.max(1, previewImg.height))
      const w = previewImg.width * scale
      const h = previewImg.height * scale
      ctx.drawImage(previewImg, (canvas.width - w) / 2, canvas.height - h, w, h)
    }

    const computeAutoBlink = (timeMs) => {
      const cycle = ((timeMs % 4200) + 4200) % 4200
      if (cycle < 3950) return 1
      const t = (cycle - 3950) / 250
      return Math.abs(Math.cos(t * Math.PI))
    }

    const resolveMotionForAction = (actionId) => {
      if (!motions.size) return null
      if (motions.has(actionId)) return motions.get(actionId)
      const lower = String(actionId || '').toLowerCase()
      for (const [k, v] of motions.entries()) {
        if (k.toLowerCase() === lower) return v
      }
      if (actionId === 'idle' && motions.has('Idle')) return motions.get('Idle')
      return null
    }

    const setParam = (id, val, mode = 'Overwrite') => {
      const idx = paramIndexById.get(id)
      const params = model?.parameters
      if (idx == null || !params?.values) return
      const minV = params.minimumValues ? params.minimumValues[idx] : -Infinity
      const maxV = params.maximumValues ? params.maximumValues[idx] : Infinity
      let next = Number(val)
      if (mode === 'Add') next = params.values[idx] + next
      else if (mode === 'Multiply') next = params.values[idx] * next
      params.values[idx] = clamp(next, minV, maxV)
    }

    const renderNow = (nowTs = Date.now()) => {
      if (disposed || !model) return false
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

      const params = model.parameters
      if (params?.values && params?.defaultValues) {
        for (let i = 0; i < params.count; i += 1) {
          params.values[i] = params.defaultValues[i]
        }
      }

      // Ambient breath & blink
      setParam('ParamBreath', 0.5 + 0.5 * Math.sin((nowTs / 1000) * 1.9))
      const blink = computeAutoBlink(nowTs)
      setParam('ParamEyeLOpen', blink)
      setParam('ParamEyeROpen', blink)

      // Motion curves (.motion3.json)
      const motionList = resolveMotionForAction(currentAction)
      const activeMotion = Array.isArray(motionList) && motionList.length > 0 ? motionList[0] : null
      const elapsedMs = Math.max(0, nowTs - actionStartedTs)
      if (activeMotion) {
        const durSec = Math.max(0.01, Number(activeMotion.Meta?.Duration) || 1)
        const loopMotion = activeMotion.Meta?.Loop !== false
        const tSec = loopMotion ? ((elapsedMs / 1000) % durSec) : clamp(elapsedMs / 1000, 0, durSec)
        if (!loopMotion && elapsedMs >= durSec * 1000) {
          onActionComplete(currentAction)
        }
        for (const curve of activeMotion.Curves || []) {
          if (curve.Target === 'Parameter' && curve.Id) {
            setParam(curve.Id, evaluateMotionSegments(curve.Segments, tSec))
          } else if (curve.Target === 'PartOpacity' && curve.Id && model.parts?.ids) {
            const pIdx = model.parts.ids.indexOf(curve.Id)
            if (pIdx >= 0 && model.parts.opacities) {
              model.parts.opacities[pIdx] = clamp(evaluateMotionSegments(curve.Segments, tSec), 0, 1)
            }
          }
        }
      }

      // Gaze & Lip-Sync
      setParam('ParamAngleX', lookAtX * 30, 'Add')
      setParam('ParamAngleY', lookAtY * 22, 'Add')
      setParam('ParamAngleZ', lookAtX * 8, 'Add')
      setParam('ParamEyeBallX', lookAtX)
      setParam('ParamEyeBallY', lookAtY)

      const activeMouth = lipSync > 0 ? Math.abs(Math.sin(nowTs * 0.024)) * lipSync : 0
      const vowelPreset = VOWEL_MOUTH_PRESETS[String(lipVowel || '').toLowerCase()] || null
      if (activeMouth > 0 || paramIndexById.has('ParamMouthOpenY')) {
        setParam('ParamMouthOpenY', vowelPreset ? clamp(activeMouth * vowelPreset.openScale, 0, 1) : activeMouth)
      }
      if (vowelPreset && activeMouth > 0) {
        const mouthFormIdx = paramIndexById.get('ParamMouthForm')
        const baseForm = mouthFormIdx != null ? (params.values[mouthFormIdx] || 0) : 0
        setParam('ParamMouthForm', lerp(baseForm, vowelPreset.form, activeMouth))
      }

      // Expression overrides (.exp3.json)
      const expr = expressions.get(currentExpression) || expressions.get(String(currentExpression).toLowerCase())
      if (expr) {
        if (Array.isArray(expr.Parameters)) {
          for (const p of expr.Parameters) {
            setParam(p.Id, p.Value, p.Blend || 'Add')
          }
        } else if (expr.parameters) {
          for (const [pid, val] of Object.entries(expr.parameters)) {
            setParam(pid, val, 'Overwrite')
          }
        }
      }

      // Physics evaluation
      physicsRuntime?.evaluate(model, paramIndexById, dtMs / 1000, impulseX, impulseY)
      impulseX *= 0.72
      impulseY *= 0.72
      if (Math.abs(impulseX) < 0.05) impulseX = 0
      if (Math.abs(impulseY) < 0.05) impulseY = 0

      model.update?.()
      ensureRenderer()?.render(model, textures)
      return true
    }

    const loop = (nowTs) => {
      if (disposed || !model) return
      renderNow(typeof nowTs === 'number' ? nowTs : Date.now())
      rafId = scheduleFrame(loop)
    }

    const load = async (config) => {
      const seq = ++loadSeq
      disposed = false
      releaseModelResources()
      currentConfig = config
      currentAction = config?.defaultAction || 'idle'
      currentExpression = 'normal'

      let core = getCubismCore()
      const coreUrl = config?.model?.cubismCoreUrl || config?.cubismCoreUrl || ''
      if (!core && coreUrl) {
        try {
          await loadCoreScript(coreUrl, coreLoadTimeoutMs)
          core = getCubismCore()
        } catch (err) {
          onDiagnostic({
            event: 'live2d.cubism.core-load-failed',
            level: 'warn',
            message: String(err?.message || err),
            cubismCoreUrl: coreUrl
          })
        }
      }
      if (seq !== loadSeq || disposed) return { ok: false, cancelled: true }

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

      const hasFullCoreApi = Boolean(core.Moc?.fromArrayBuffer && core.Model?.fromMoc)
      const modelJsonUrl = config?.model?.modelJsonUrl || ''

      if (!hasFullCoreApi || !modelJsonUrl) {
        onDiagnostic({
          event: 'live2d.cubism.core-ready',
          level: 'info',
          message: 'Live2D Cubism Core detected for Track 2 model',
          modelJsonUrl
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

      try {
        const modelJson = await fetchJson(modelJsonUrl)
        if (seq !== loadSeq || disposed) return { ok: false, cancelled: true }

        const fileRefs = modelJson?.FileReferences || {}
        const baseUrl = config?.model?.baseUrl || modelJsonUrl
        const moc3Url = config?.model?.moc3Url || (fileRefs.Moc ? new URL(fileRefs.Moc, baseUrl).toString() : '')
        if (!moc3Url) throw new Error('Cubism model3.json does not specify FileReferences.Moc')

        const mocBuffer = await fetchArrayBuffer(moc3Url)
        if (seq !== loadSeq || disposed) return { ok: false, cancelled: true }

        moc = core.Moc.fromArrayBuffer(mocBuffer)
        model = core.Model.fromMoc(moc)

        const ids = model?.parameters?.ids || []
        paramIndexById = new Map(ids.map((id, i) => [id, i]))

        const texUrls = Array.isArray(config?.model?.textureUrls) && config.model.textureUrls.length
          ? config.model.textureUrls
          : (fileRefs.Textures || []).map((rel) => new URL(rel, baseUrl).toString())
        textures = await Promise.all(texUrls.map((url) => loadImage(url)))
        if (seq !== loadSeq || disposed) {
          releaseModelResources()
          return { ok: false, cancelled: true }
        }

        // Load expressions
        const exprEntries = new Map()
        if (Array.isArray(config?.model?.expressionUrls)) {
          for (const item of config.model.expressionUrls) {
            if (item?.name && typeof item?.fileUrl === 'string' && item.fileUrl) {
              exprEntries.set(item.name, item.fileUrl)
            }
          }
        } else if (config?.model?.expressionUrls && typeof config.model.expressionUrls === 'object') {
          for (const [name, url] of Object.entries(config.model.expressionUrls)) {
            if (typeof url === 'string' && url) exprEntries.set(name, url)
          }
        }
        for (const item of fileRefs.Expressions || []) {
          if (item?.Name && item?.File && !exprEntries.has(item.Name)) {
            exprEntries.set(item.Name, new URL(item.File, baseUrl).toString())
          }
        }
        await Promise.all([...exprEntries.entries()].map(async ([name, url]) => {
          try {
            const expJson = await fetchJson(url)
            expressions.set(name, expJson)
            expressions.set(name.toLowerCase(), expJson)
          } catch (_) {}
        }))

        // Load motions
        const motionEntries = new Map()
        if (config?.model?.motionUrls && typeof config.model.motionUrls === 'object') {
          for (const [group, urls] of Object.entries(config.model.motionUrls)) {
            if (Array.isArray(urls)) motionEntries.set(group, urls)
          }
        }
        if (fileRefs.Motions && typeof fileRefs.Motions === 'object') {
          for (const [group, items] of Object.entries(fileRefs.Motions)) {
            if (!motionEntries.has(group) && Array.isArray(items)) {
              motionEntries.set(group, items.filter((m) => m?.File).map((m) => new URL(m.File, baseUrl).toString()))
            }
          }
        }
        await Promise.all([...motionEntries.entries()].map(async ([group, urls]) => {
          const loadedList = []
          for (const url of urls) {
            try {
              loadedList.push(await fetchJson(url))
            } catch (_) {}
          }
          if (loadedList.length > 0) motions.set(group, loadedList)
        }))

        // Load physics
        const physicsUrl = config?.model?.physicsUrl || (fileRefs.Physics ? new URL(fileRefs.Physics, baseUrl).toString() : '')
        if (physicsUrl) {
          try {
            const physicsJson = await fetchJson(physicsUrl)
            physicsRuntime = createPhysicsRuntime(physicsJson)
          } catch (_) {}
        }

        if (seq !== loadSeq || disposed) {
          releaseModelResources()
          return { ok: false, cancelled: true }
        }

        hitAreas = [
          ...(Array.isArray(modelJson?.HitAreas) ? modelJson.HitAreas : []),
          ...(Array.isArray(config?.model?.hitAreas) ? config.model.hitAreas.map((h) => ({ Id: h.id || h.Id, Name: h.name || h.Name || h.id })) : [])
        ]

        actionStartedTs = Date.now()
        lastTickTs = actionStartedTs
        renderNow(actionStartedTs)
        rafId = scheduleFrame(loop)

        onDiagnostic({
          event: 'live2d.cubism.core-ready',
          level: 'info',
          message: 'Live2D Cubism Core model loaded and running',
          modelJsonUrl,
          drawableCount: model?.drawables?.count || 0,
          textureCount: textures.length
        })
        return {
          ok: true,
          mode: 'cubism-core',
          coreAvailable: true,
          drawableCount: model?.drawables?.count || 0,
          renderer: renderer?.kind || 'none'
        }
      } catch (err) {
        releaseModelResources()
        onDiagnostic({
          event: 'live2d.cubism.load-failed',
          level: 'warn',
          message: String(err?.message || err),
          modelJsonUrl
        })
        if (config?.model?.previewUrl) {
          try {
            previewImg = await loadImage(config.model.previewUrl)
            drawPreviewFallback()
          } catch (_) {
            previewImg = null
          }
        }
        return { ok: true, mode: 'preview-fallback', coreAvailable: true, error: String(err?.message || err) }
      }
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
      if (model) renderNow(Date.now())
      else if (previewImg) drawPreviewFallback()
    }

    const hitTest = (clientX, clientY, { notify = true } = {}) => {
      const rect = canvas?.getBoundingClientRect?.() || { left: 0, top: 0, width: cssWidth, height: cssHeight }
      const inside = clientX >= rect.left && clientX <= rect.left + rect.width && clientY >= rect.top && clientY <= rect.top + rect.height
      if (!model || !model.drawables || !model.drawables.count) {
        const res = { hit: inside, areaId: inside ? 'body' : '', partId: '' }
        if (notify && res.hit) notifyHitArea(res)
        return res
      }
      if (!inside) return { hit: false, areaId: '', partId: '' }

      const nx = (clientX - rect.left) / Math.max(1, rect.width)
      const ny = (clientY - rect.top) / Math.max(1, rect.height)
      const info = model.canvasinfo || {}
      const cw = Number(info.CanvasWidth) || 2
      const ch = Number(info.CanvasHeight) || 2
      const cx = info.CentralPosX != null ? Number(info.CentralPosX) : cw * 0.5
      const cy = info.CentralPosY != null ? Number(info.CentralPosY) : ch * 0.5
      const ppu = Number(info.PixelsPerUnit) || 1
      const mx = (nx * cw - cx) / ppu
      const my = (cy - ny * ch) / ppu

      const drawables = model.drawables
      const drawableIds = drawables.ids || []

      for (const area of hitAreas) {
        const areaDrawableId = area.Id || area.id || ''
        const dIdx = drawableIds.indexOf(areaDrawableId)
        if (dIdx >= 0 && pointHitsDrawable(mx, my, drawables, dIdx)) {
          const res = { hit: true, areaId: area.Name || area.name || areaDrawableId, partId: areaDrawableId }
          if (notify) notifyHitArea(res)
          return res
        }
      }

      const order = Array.from({ length: drawables.count }, (_, i) => i)
        .sort((a, b) => (drawables.renderOrders?.[b] ?? b) - (drawables.renderOrders?.[a] ?? a))
      for (const idx of order) {
        const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
        if ((dynFlag & 1) === 0) continue
        if ((drawables.opacities ? drawables.opacities[idx] : 1) <= 0) continue
        if (pointHitsDrawable(mx, my, drawables, idx)) {
          const id = String(drawableIds[idx] || `drawable_${idx}`)
          const lower = id.toLowerCase()
          const res = { hit: true, areaId: lower.includes('head') || lower.includes('face') ? 'head' : 'body', partId: id }
          if (notify) notifyHitArea(res)
          return res
        }
      }

      return { hit: false, areaId: '', partId: '' }
    }

    return {
      load,
      renderNow,
      setAction(actionId, opts = {}) {
        currentAction = actionId || currentAction
        actionStartedTs = Date.now()
        if (opts.expression) currentExpression = opts.expression
        return true
      },
      setExpression(expr) {
        if (expr) currentExpression = expr
      },
      setLookAt(nx, ny) {
        lookAtX = clamp(Number(nx) || 0, -1, 1)
        lookAtY = clamp(Number(ny) || 0, -1, 1)
      },
      setLipSync(level, durationMs = 1800, vowel = 'neutral') {
        lipSync = clamp(Number(level) || 0, 0, 1)
        lipVowel = typeof vowel === 'string' && vowel ? vowel : 'neutral'
        lipDecayTs = durationMs > 0 ? Date.now() + durationMs : 0
      },
      setPhysicsImpulse(vx, vy) {
        impulseX = clamp(Number(vx) || 0, -30, 30)
        impulseY = clamp(Number(vy) || 0, -30, 30)
      },
      hitTest,
      resize,
      getState() {
        return {
          loaded: Boolean(currentConfig),
          modelLoaded: Boolean(model),
          coreAvailable,
          rendererKind: renderer?.kind || 'none',
          currentAction,
          currentExpression,
          lookAtX,
          lookAtY,
          lipSync
        }
      },
      dispose() {
        disposed = true
        loadSeq += 1
        releaseModelResources()
        currentConfig = null
        previewImg = null
      }
    }
  }

  return {
    createLive2DCubismStage,
    resetCoreScriptCache: () => coreScriptPromises.clear()
  }
})
