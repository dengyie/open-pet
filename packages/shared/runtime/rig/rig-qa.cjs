const sharp = require('sharp')
const { validateRigDocument } = require('./rig-schema.cjs')
const { inferLandmarksFromLayers } = require('./auto-rigger.cjs')
const { createRigEvaluator } = require('../../../../apps/desktop/src/stage/rig-evaluator.js')

const decodePartTextures = async (partBuffers = {}) => {
  const decoded = {}
  for (const [imagePath, buffer] of Object.entries(partBuffers)) {
    if (!Buffer.isBuffer(buffer)) continue
    const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    decoded[imagePath] = { width: info.width, height: info.height, data }
  }
  return decoded
}

const edgeFn = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)

const blendChannel = (srcC, dstC, srcA, dstA, outA, blendMode) => {
  let blendedSrc = srcC
  if (blendMode === 'multiply') {
    blendedSrc = dstA > 0 ? (srcC * dstC) / 255 : srcC
  } else if (blendMode === 'screen') {
    blendedSrc = dstA > 0 ? 255 - ((255 - srcC) * (255 - dstC)) / 255 : srcC
  } else if (blendMode === 'add') {
    return Math.min(255, Math.round(dstC * dstA + srcC * srcA))
  }
  return Math.round((blendedSrc * srcA + dstC * dstA * (1 - srcA)) / outA)
}

const sampleTextureBilinear = (tex, u, v) => {
  const w = tex.width
  const h = tex.height
  const d = tex.data
  if (w <= 0 || h <= 0 || !d || d.length < 4) return [0, 0, 0, 0]
  const cu = Math.max(0, Math.min(1, u))
  const cv = Math.max(0, Math.min(1, v))
  const fx = cu * Math.max(0, w - 1)
  const fy = cv * Math.max(0, h - 1)
  const x0 = Math.min(w - 1, Math.max(0, Math.floor(fx)))
  const y0 = Math.min(h - 1, Math.max(0, Math.floor(fy)))
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const tx = fx - x0
  const ty = fy - y0
  const w00 = (1 - tx) * (1 - ty)
  const w10 = tx * (1 - ty)
  const w01 = (1 - tx) * ty
  const w11 = tx * ty

  const i00 = (y0 * w + x0) * 4
  const i10 = (y0 * w + x1) * 4
  const i01 = (y1 * w + x0) * 4
  const i11 = (y1 * w + x1) * 4

  const a00 = d[i00 + 3] * w00
  const a10 = d[i10 + 3] * w10
  const a01 = d[i01 + 3] * w01
  const a11 = d[i11 + 3] * w11
  const alpha = a00 + a10 + a01 + a11
  if (alpha <= 1e-3) return [0, 0, 0, 0]
  const invA = 1 / alpha
  const r = (d[i00] * a00 + d[i10] * a10 + d[i01] * a01 + d[i11] * a11) * invA
  const g = (d[i00 + 1] * a00 + d[i10 + 1] * a10 + d[i01 + 1] * a01 + d[i11 + 1] * a11) * invA
  const b = (d[i00 + 2] * a00 + d[i10 + 2] * a10 + d[i01 + 2] * a01 + d[i11 + 2] * a11) * invA
  return [r, g, b, alpha]
}

const computeDecodedAlphaBbox = (tex, partWidth, partHeight) => {
  if (!tex || !tex.data || tex.width <= 0 || tex.height <= 0) return null
  const w = tex.width
  const h = tex.height
  const d = tex.data
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y += 1) {
    const row = y * w * 4
    for (let x = 0; x < w; x += 1) {
      if (d[row + x * 4 + 3] > 16) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY) return null
  const scaleX = partWidth / w
  const scaleY = partHeight / h
  return {
    x: minX * scaleX,
    y: minY * scaleY,
    width: Math.max(1, (maxX - minX + 1) * scaleX),
    height: Math.max(1, (maxY - minY + 1) * scaleY)
  }
}

const rasterizeDrawItem = ({ item, tex, out, width, height, scaleX, scaleY, maskAlpha = null, alphaOnlyOut = null }) => {
  const verts = item.vertices
  const uvs = item.uvs
  const tris = item.triangles
  const partOpacity = Math.max(0, Math.min(1, item.opacity ?? 1))
  const blendMode = item.blendMode || 'normal'
  const invertedMask = item.invertedMask === true
  const mulColor = Array.isArray(item.multiplyColor) && item.multiplyColor.length === 4 ? item.multiplyColor : null
  const scrColor = Array.isArray(item.screenColor) && item.screenColor.length === 4 ? item.screenColor : null
  const mulR = mulColor ? mulColor[0] : 1
  const mulG = mulColor ? mulColor[1] : 1
  const mulB = mulColor ? mulColor[2] : 1
  const mulA = mulColor ? mulColor[3] : 1
  const scrR = scrColor ? scrColor[0] : 0
  const scrG = scrColor ? scrColor[1] : 0
  const scrB = scrColor ? scrColor[2] : 0

  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t]
    const i1 = tris[t + 1]
    const i2 = tris[t + 2]
    const ax = verts[i0 * 2] * scaleX
    const ay = verts[i0 * 2 + 1] * scaleY
    const bx = verts[i1 * 2] * scaleX
    const by = verts[i1 * 2 + 1] * scaleY
    const cx = verts[i2 * 2] * scaleX
    const cy = verts[i2 * 2 + 1] * scaleY

    const area = edgeFn(ax, ay, bx, by, cx, cy)
    if (!Number.isFinite(area) || Math.abs(area) < 1e-4) continue
    const invArea = 1 / area

    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
    const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)))
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
    const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)))

    const u0 = uvs[i0 * 2]
    const v0 = uvs[i0 * 2 + 1]
    const u1 = uvs[i1 * 2]
    const v1 = uvs[i1 * 2 + 1]
    const u2 = uvs[i2 * 2]
    const v2 = uvs[i2 * 2 + 1]

    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        const sx = px + 0.5
        const sy = py + 0.5
        const w0 = edgeFn(bx, by, cx, cy, sx, sy) * invArea
        const w1 = edgeFn(cx, cy, ax, ay, sx, sy) * invArea
        const w2 = edgeFn(ax, ay, bx, by, sx, sy) * invArea
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue

        const u = Math.max(0, Math.min(1, w0 * u0 + w1 * u1 + w2 * u2))
        const v = Math.max(0, Math.min(1, w0 * v0 + w1 * v1 + w2 * v2))
        const [texR, texG, texB, texA] = sampleTextureBilinear(tex, u, v)
        let srcA = (texA / 255) * partOpacity * mulA
        if (maskAlpha) {
          const mRaw = maskAlpha[py * width + px]
          srcA *= (invertedMask ? (255 - mRaw) : mRaw) / 255
        }
        if (srcA <= 0.004) continue

        if (alphaOnlyOut) {
          const mIdx = py * width + px
          alphaOnlyOut[mIdx] = Math.max(alphaOnlyOut[mIdx], Math.round(srcA * 255))
          continue
        }

        const pIdx = (py * width + px) * 4
        const dstA = out[pIdx + 3] / 255
        const outA = blendMode === 'add' ? Math.min(1, dstA + srcA) : srcA + dstA * (1 - srcA)
        if (outA <= 0) continue

        let cR = texR * mulR
        let cG = texG * mulG
        let cB = texB * mulB
        if (scrColor) {
          cR = Math.min(255, Math.max(0, cR + scrR * 255 - cR * scrR))
          cG = Math.min(255, Math.max(0, cG + scrG * 255 - cG * scrG))
          cB = Math.min(255, Math.max(0, cB + scrB * 255 - cB * scrB))
        }

        out[pIdx] = blendChannel(cR, out[pIdx], srcA, dstA, outA, blendMode)
        out[pIdx + 1] = blendChannel(cG, out[pIdx + 1], srcA, dstA, outA, blendMode)
        out[pIdx + 2] = blendChannel(cB, out[pIdx + 2], srcA, dstA, outA, blendMode)
        out[pIdx + 3] = Math.round(outA * 255)
      }
    }
  }
}

const rasterizeEvaluatedFrame = ({ evaluated, decodedParts, width, height }) => {
  const out = new Uint8ClampedArray(width * height * 4)
  const scaleX = width / Math.max(1, evaluated.canvas.width)
  const scaleY = height / Math.max(1, evaluated.canvas.height)
  const itemById = new Map(evaluated.drawList.map((entry) => [entry.id, entry]))

  for (const item of evaluated.drawList) {
    const tex = decodedParts[item.image]
    if (!tex) continue
    let maskAlpha = null
    if (Array.isArray(item.clippingMask) && item.clippingMask.length > 0) {
      const maskItems = item.clippingMask.map((id) => itemById.get(id)).filter((m) => m && decodedParts[m.image])
      if (maskItems.length > 0) {
        maskAlpha = new Uint8Array(width * height)
        for (const maskItem of maskItems) {
          rasterizeDrawItem({
            item: maskItem,
            tex: decodedParts[maskItem.image],
            out: null,
            width,
            height,
            scaleX,
            scaleY,
            alphaOnlyOut: maskAlpha
          })
        }
      }
    }
    rasterizeDrawItem({ item, tex, out, width, height, scaleX, scaleY, maskAlpha })
  }
  return out
}

const computeAlphaCoverage = (rgba) => {
  let opaque = 0
  const total = rgba.length / 4
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] > 16) opaque += 1
  }
  return total > 0 ? opaque / total : 0
}

const computeNormalizedPixelDiff = (a, b) => {
  if (a.length !== b.length) return 1
  let sum = 0
  const pixels = a.length / 4
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3])
    sum += dr / (255 * 4)
  }
  return pixels > 0 ? sum / pixels : 0
}

const computeHorizontalFlipDiff = (rgba, width, height) => {
  let sum = 0
  const pixels = width * height
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const mx = width - 1 - x
      const i0 = (y * width + x) * 4
      const i1 = (y * width + mx) * 4
      const dr = Math.abs(rgba[i0] - rgba[i1]) + Math.abs(rgba[i0 + 1] - rgba[i1 + 1]) + Math.abs(rgba[i0 + 2] - rgba[i1 + 2]) + Math.abs(rgba[i0 + 3] - rgba[i1 + 3])
      sum += dr / (255 * 4)
    }
  }
  return pixels > 0 ? sum / pixels : 0
}

const computeAlphaCentroidX = (rgba, width, height) => {
  let weightedX = 0
  let totalAlpha = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = rgba[(y * width + x) * 4 + 3]
      if (a > 16) {
        weightedX += (x + 0.5) * a
        totalAlpha += a
      }
    }
  }
  return totalAlpha > 0 ? weightedX / totalAlpha : width * 0.5
}

const computeEvaluatedCentroid = (evaluated) => {
  let sumX = 0
  let sumY = 0
  let count = 0
  let finite = true
  for (const item of evaluated?.drawList || []) {
    const verts = item.vertices || []
    for (let i = 0; i < verts.length; i += 2) {
      const vx = verts[i]
      const vy = verts[i + 1]
      if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
        finite = false
      } else {
        sumX += vx
        sumY += vy
        count += 1
      }
    }
  }
  if (count > 0) {
    return { finite, x: sumX / count, y: sumY / count }
  }
  const b = evaluated?.bounds || {}
  const cx = (Number(b.left) + Number(b.right)) / 2
  const cy = (Number(b.top) + Number(b.bottom)) / 2
  return { finite: finite && Number.isFinite(cx) && Number.isFinite(cy), x: cx, y: cy }
}

const evaluateRigQa = async ({ rig, partBuffers, sampleSize = 128, layers = null } = {}) => {
  const validation = validateRigDocument(rig)
  const gates = []
  gates.push({
    id: 'schema-valid',
    ok: validation.ok,
    detail: validation.ok ? 'openpet-rig-v1 valid' : validation.errors.join('; ')
  })
  if (!validation.ok) {
    return { ok: false, gates, metrics: {}, contactSheetPng: null }
  }

  const normalizedRig = validation.rig
  const decodedParts = await decodePartTextures(partBuffers)
  const missingImages = normalizedRig.parts.filter((p) => !decodedParts[p.image]).map((p) => p.image)
  const meshIntegrityOk = missingImages.length === 0 && normalizedRig.parts.every((p) => !p.mesh || p.mesh.triangles.length >= 3)
  gates.push({
    id: 'mesh-integrity',
    ok: meshIntegrityOk,
    detail: meshIntegrityOk ? `${normalizedRig.parts.length} parts loaded` : `missing images: ${missingImages.join(', ')}`
  })

  const evaluator = createRigEvaluator(normalizedRig)
  const poses = [
    { label: 'neutral', input: { timeMs: 0, actionId: 'idle', expression: 'normal' } },
    { label: 'look-left', input: { timeMs: 300, actionId: 'idle', lookAtX: -1, lookAtY: 0.3 } },
    { label: 'look-right', input: { timeMs: 600, actionId: 'idle', lookAtX: 1, lookAtY: -0.2 } },
    { label: 'blink-talk', input: { timeMs: 900, actionId: 'idle', lipSync: 0.85, parameterOverrides: { ParamEyeLOpen: 0, ParamEyeROpen: 0 } } },
    {
      label: normalizedRig.rigType === 'skeleton-spine' ? 'walking' : 'working',
      input: {
        timeMs: 420,
        actionId: normalizedRig.animations.walking ? 'walking' : (normalizedRig.animations.working ? 'working' : 'idle'),
        expression: 'focused'
      }
    },
    {
      label: normalizedRig.rigType === 'skeleton-spine' ? 'jumping' : 'happy',
      input: {
        timeMs: 500,
        actionId: normalizedRig.animations.jumping ? 'jumping' : (normalizedRig.animations.happy ? 'happy' : 'idle'),
        expression: 'happy'
      }
    }
  ]

  const frames = []
  let nanFound = false
  let ikFinite = true
  for (const pose of poses) {
    evaluator.reset()
    const evaluated = evaluator.step({ ...pose.input, dtMs: 16.67 })
    for (const item of evaluated.drawList) {
      for (let i = 0; i < item.vertices.length; i += 1) {
        if (!Number.isFinite(item.vertices[i])) nanFound = true
      }
    }
    for (const bw of Object.values(evaluated.bonesWorld || {})) {
      if (!Number.isFinite(bw.x) || !Number.isFinite(bw.y)) ikFinite = false
    }
    const rgba = rasterizeEvaluatedFrame({ evaluated, decodedParts, width: sampleSize, height: sampleSize })
    frames.push({ label: pose.label, rgba, evaluated })
  }

  const coverage = computeAlphaCoverage(frames[0].rgba)
  const alphaOk = !nanFound && coverage >= 0.02 && coverage <= 0.98
  gates.push({
    id: 'alpha-coverage',
    ok: alphaOk,
    detail: `coverage=${(coverage * 100).toFixed(2)}% nan=${nanFound}`
  })

  const diffLook = computeNormalizedPixelDiff(frames[1].rgba, frames[2].rgba)
  const diffPose = computeNormalizedPixelDiff(frames[0].rgba, frames[5].rgba)
  const locomotionDiff = computeNormalizedPixelDiff(frames[0].rgba, frames[4].rgba)
  const motionOk = Math.max(diffLook, diffPose, locomotionDiff) >= 0.002
  gates.push({
    id: 'motion-distinctness',
    ok: motionOk,
    detail: `lookDiff=${(diffLook * 100).toFixed(2)}% poseDiff=${(diffPose * 100).toFixed(2)}% locoDiff=${(locomotionDiff * 100).toFixed(2)}%`
  })

  // Physics 180-tick stress test
  evaluator.reset()
  let physicsOk = true
  let maxObservedAngle = 0
  for (let tick = 0; tick < 180; tick += 1) {
    const res = evaluator.step({
      timeMs: tick * 16.67,
      dtMs: 16.67,
      actionId: 'idle',
      lookAtX: Math.sin(tick * 0.12),
      impulseX: tick < 20 ? 18 : 0
    })
    for (const pState of Object.values(res.physicsState || {})) {
      if (!Number.isFinite(pState.angle)) physicsOk = false
      maxObservedAngle = Math.max(maxObservedAngle, Math.abs(pState.angle || 0))
    }
  }
  gates.push({
    id: 'physics-stability',
    ok: physicsOk,
    detail: `maxAngleDeg=${maxObservedAngle.toFixed(2)}`
  })

  gates.push({
    id: 'ik-validity',
    ok: ikFinite,
    detail: ikFinite ? `${Object.keys(frames[0].evaluated.bonesWorld || {}).length} bones finite` : 'non-finite bone coordinates'
  })

  // Hit-test check on neutral pose center
  evaluator.reset()
  const neutralEval = evaluator.step({ timeMs: 0, actionId: 'idle' })
  const cx = (neutralEval.bounds.left + neutralEval.bounds.right) / 2
  const cy = (neutralEval.bounds.top + neutralEval.bounds.bottom) / 2
  const centerHit = evaluator.hitTest(cx, cy)
  const cornerHit = evaluator.hitTest(-999, -999)
  const hitAreasOk = Boolean(centerHit.hit) && !cornerHit.hit
  gates.push({
    id: 'hit-areas-valid',
    ok: hitAreasOk,
    detail: `centerHit=${centerHit.hit}(${centerHit.partId || 'none'}) outsideHit=${cornerHit.hit}`
  })

  // Gate 8: Facing mirror symmetry
  evaluator.reset()
  const mirroredEval = evaluator.step({
    timeMs: 0,
    actionId: 'idle',
    facing: -1,
    facingScale: -1
  })
  const mirrorBounds = mirroredEval?.bounds
  const mirrorBoundsFinite = Boolean(mirrorBounds) &&
    Number.isFinite(mirrorBounds.left) &&
    Number.isFinite(mirrorBounds.right) &&
    Number.isFinite(mirrorBounds.top) &&
    Number.isFinite(mirrorBounds.bottom) &&
    mirrorBounds.right > mirrorBounds.left &&
    mirrorBounds.bottom > mirrorBounds.top
  let mirrorVertsFinite = Array.isArray(mirroredEval?.drawList) && mirroredEval.drawList.length > 0
  for (const item of mirroredEval?.drawList || []) {
    for (let i = 0; i < item.vertices.length; i += 1) {
      if (!Number.isFinite(item.vertices[i])) mirrorVertsFinite = false
    }
  }
  const mirrorRgba = rasterizeEvaluatedFrame({
    evaluated: mirroredEval,
    decodedParts,
    width: sampleSize,
    height: sampleSize
  })
  const mirrorCoverage = computeAlphaCoverage(mirrorRgba)
  const mirrorCoverageOk = mirrorCoverage >= 0.02 && mirrorCoverage <= 0.98
  const neutralSelfFlipDiff = computeHorizontalFlipDiff(frames[0].rgba, sampleSize, sampleSize)
  const mirrorDiff = computeNormalizedPixelDiff(frames[0].rgba, mirrorRgba)
  const neutralAlphaCx = computeAlphaCentroidX(frames[0].rgba, sampleSize, sampleSize)
  const mirrorAlphaCx = computeAlphaCentroidX(mirrorRgba, sampleSize, sampleSize)
  const centroidMirrorDelta = Math.abs(mirrorAlphaCx - (sampleSize - neutralAlphaCx))
  const silhouetteMirrorOk = neutralSelfFlipDiff > 0.004
    ? mirrorDiff > 0.0005
    : centroidMirrorDelta <= Math.max(4, sampleSize * 0.08)
  const mcx = mirrorBoundsFinite ? (mirrorBounds.left + mirrorBounds.right) / 2 : 0
  const mcy = mirrorBoundsFinite ? (mirrorBounds.top + mirrorBounds.bottom) / 2 : 0
  const mirrorHit = mirrorBoundsFinite ? evaluator.hitTest(mcx, mcy) : { hit: false }
  const facingMirrorOk = Boolean(
    mirrorBoundsFinite &&
    mirrorVertsFinite &&
    mirrorCoverageOk &&
    silhouetteMirrorOk &&
    mirrorHit.hit
  )
  gates.push({
    id: 'facing-mirror-symmetry',
    ok: facingMirrorOk,
    detail: `mirrorCov=${(mirrorCoverage * 100).toFixed(2)}% mirrorDiff=${(mirrorDiff * 100).toFixed(2)}% mirrorHit=${Boolean(mirrorHit.hit)}`
  })

  // Gate 9: Curve transition smoothness across crossfade
  evaluator.reset()
  const transitionTarget = normalizedRig.animations.jumping
    ? 'jumping'
    : (normalizedRig.animations.happy
      ? 'happy'
      : (normalizedRig.animations.walking ? 'walking' : Object.keys(normalizedRig.animations)[0] || 'idle'))
  evaluator.step({ timeMs: 340, dtMs: 16.67, actionId: 'idle', autoBlink: false })
  const crossfadeAlphas = [0, 0.25, 0.5, 0.75, 1.0]
  let transitionFinite = true
  let transitionMaxCentroidJump = 0
  let prevCentroid = null
  for (let i = 0; i < crossfadeAlphas.length; i += 1) {
    const stepRes = evaluator.step({
      timeMs: 360 + i * 16.67,
      dtMs: 16.67,
      actionId: transitionTarget,
      previousActionId: 'idle',
      fromActionId: 'idle',
      crossfadeAlpha: crossfadeAlphas[i],
      autoBlink: false
    })
    const centroid = computeEvaluatedCentroid(stepRes)
    if (!centroid.finite) {
      transitionFinite = false
    } else if (prevCentroid) {
      const jump = Math.hypot(centroid.x - prevCentroid.x, centroid.y - prevCentroid.y)
      if (Number.isFinite(jump)) {
        transitionMaxCentroidJump = Math.max(transitionMaxCentroidJump, jump)
      } else {
        transitionFinite = false
      }
    }
    prevCentroid = centroid
  }
  const maxAllowedCentroidJump = 0.35 * Math.max(normalizedRig.canvas.width, normalizedRig.canvas.height)
  const transitionSmoothOk = transitionFinite && transitionMaxCentroidJump <= maxAllowedCentroidJump
  gates.push({
    id: 'curve-transition-smoothness',
    ok: transitionSmoothOk,
    detail: `target=${transitionTarget} maxJump=${transitionMaxCentroidJump.toFixed(2)} limit=${maxAllowedCentroidJump.toFixed(2)}`
  })

  // Gate 10: Secondary motion impulse & settle response
  let impulsePeakAngle = 0
  let impulseSettleRatio = 0
  if (normalizedRig.physics.length === 0) {
    gates.push({
      id: 'secondary-motion-response',
      ok: true,
      detail: 'no physics chains (skipped)'
    })
  } else {
    evaluator.reset()
    let secondaryFinite = true
    let settledMax = 0
    for (let tick = 0; tick < 15; tick += 1) {
      const res = evaluator.step({ timeMs: tick * 16.67, dtMs: 16.67, actionId: 'idle', lookAtX: 0, impulseX: 0 })
      for (const pState of Object.values(res.physicsState || {})) {
        if (!Number.isFinite(pState.angle)) secondaryFinite = false
      }
    }
    for (let tick = 0; tick < 10; tick += 1) {
      const res = evaluator.step({ timeMs: (15 + tick) * 16.67, dtMs: 16.67, actionId: 'idle', lookAtX: 0, impulseX: 20 })
      for (const pState of Object.values(res.physicsState || {})) {
        if (!Number.isFinite(pState.angle)) secondaryFinite = false
        impulsePeakAngle = Math.max(impulsePeakAngle, Math.abs(pState.angle || 0))
      }
    }
    for (let tick = 0; tick < 60; tick += 1) {
      const res = evaluator.step({ timeMs: (25 + tick) * 16.67, dtMs: 16.67, actionId: 'idle', lookAtX: 0, impulseX: 0 })
      for (const pState of Object.values(res.physicsState || {})) {
        if (!Number.isFinite(pState.angle)) secondaryFinite = false
        const absAngle = Math.abs(pState.angle || 0)
        impulsePeakAngle = Math.max(impulsePeakAngle, absAngle)
        if (tick >= 50) {
          settledMax = Math.max(settledMax, absAngle)
        }
      }
    }
    impulseSettleRatio = impulsePeakAngle > 1e-6 ? settledMax / impulsePeakAngle : 0
    const secondaryResponseOk = Boolean(
      secondaryFinite &&
      Number.isFinite(impulsePeakAngle) &&
      Number.isFinite(impulseSettleRatio) &&
      impulsePeakAngle > 0.05 &&
      (settledMax < impulsePeakAngle * 0.95 || settledMax <= 3)
    )
    gates.push({
      id: 'secondary-motion-response',
      ok: secondaryResponseOk,
      detail: `peak=${impulsePeakAngle.toFixed(2)} settledMax=${settledMax.toFixed(2)} ratio=${impulseSettleRatio.toFixed(3)}`
    })
  }

  // Gate 11: Mesh contour efficiency (finite coords, bounded UVs, non-degenerate triangles, utilization)
  const visibleParts = normalizedRig.parts.filter((p) => p.visible !== false)
  let totalMeshArea = 0
  let totalQuadArea = 0
  const contourBadParts = []
  for (const part of visibleParts) {
    const quadArea = Math.max(1, Number(part.width) * Number(part.height))
    totalQuadArea += quadArea
    const mesh = part.mesh
    if (!mesh) {
      totalMeshArea += quadArea
      continue
    }
    const verts = mesh.vertices || []
    const uvs = mesh.uvs || []
    const tris = mesh.triangles || []
    const coordsFinite = verts.every(Number.isFinite) && uvs.every(Number.isFinite)
    const uvsBounded = uvs.every((val) => val >= -1e-4 && val <= 1 + 1e-4)
    let partMeshArea = 0
    let trisValid = tris.length >= 3 && tris.length % 3 === 0
    for (let t = 0; t < tris.length; t += 3) {
      const i0 = tris[t]
      const i1 = tris[t + 1]
      const i2 = tris[t + 2]
      const ax = verts[i0 * 2]
      const ay = verts[i0 * 2 + 1]
      const bx = verts[i1 * 2]
      const by = verts[i1 * 2 + 1]
      const cx = verts[i2 * 2]
      const cy = verts[i2 * 2 + 1]
      const triArea = 0.5 * Math.abs(edgeFn(ax, ay, bx, by, cx, cy))
      if (!Number.isFinite(triArea) || triArea <= 1e-4) {
        trisValid = false
        break
      }
      partMeshArea += triArea
    }
    if (!coordsFinite || !uvsBounded || !trisValid || partMeshArea <= 0) {
      contourBadParts.push(part.id)
    }
    totalMeshArea += partMeshArea
  }
  const contourUtilization = totalQuadArea > 0 ? totalMeshArea / totalQuadArea : 0
  const meshContourOk = Boolean(
    visibleParts.length > 0 &&
    contourBadParts.length === 0 &&
    Number.isFinite(contourUtilization) &&
    contourUtilization > 0 &&
    contourUtilization <= 1.05
  )
  gates.push({
    id: 'mesh-contour-efficiency',
    ok: meshContourOk,
    detail: `utilization=${(contourUtilization * 100).toFixed(1)}% badParts=${contourBadParts.length}`
  })

  // Gate 12: Layered overlayTracks + physicsTuning blend stability
  const animKeys = Object.keys(normalizedRig.animations || {})
  const baseClip = normalizedRig.animations.walking
    ? 'walking'
    : (normalizedRig.animations.idle ? 'idle' : (animKeys[0] || 'idle'))
  const overlayClip = normalizedRig.animations.waving
    ? 'waving'
    : (normalizedRig.animations.nod ? 'nod' : (animKeys.find((k) => k !== baseClip) || animKeys[0] || ''))
  const layeredEvaluator = createRigEvaluator(normalizedRig)
  const baseLayeredEval = layeredEvaluator.step({
    timeMs: 250,
    dtMs: 16.67,
    actionId: baseClip,
    autoBlink: false
  })
  layeredEvaluator.reset()
  const layeredEval = layeredEvaluator.step({
    timeMs: 250,
    dtMs: 16.67,
    actionId: baseClip,
    overlayTracks: overlayClip
      ? [{ actionId: overlayClip, timeMs: 250, weight: 0.85, blendMode: 'override' }]
      : [],
    physicsTuning: { stiffnessScale: 1.2, dampingScale: 0.8, gravityScale: 1, windStrength: 0.5 },
    impulseX: 12,
    impulseY: -4,
    autoBlink: false
  })
  let layeredBlendFinite = Array.isArray(layeredEval?.drawList) && layeredEval.drawList.length > 0
  for (const item of layeredEval?.drawList || []) {
    for (let i = 0; i < item.vertices.length; i += 1) {
      if (!Number.isFinite(item.vertices[i])) layeredBlendFinite = false
    }
  }
  for (const bw of Object.values(layeredEval?.bonesWorld || {})) {
    if (!Number.isFinite(bw.x) || !Number.isFinite(bw.y) || !Array.isArray(bw.matrix) || bw.matrix.some((v) => !Number.isFinite(v))) {
      layeredBlendFinite = false
    }
  }
  for (const pState of Object.values(layeredEval?.physicsState || {})) {
    if (!Number.isFinite(pState.angle)) layeredBlendFinite = false
  }
  const baseLayeredRgba = rasterizeEvaluatedFrame({ evaluated: baseLayeredEval, decodedParts, width: sampleSize, height: sampleSize })
  const layeredRgba = rasterizeEvaluatedFrame({ evaluated: layeredEval, decodedParts, width: sampleSize, height: sampleSize })
  const layeredPixelDiff = computeNormalizedPixelDiff(baseLayeredRgba, layeredRgba)
  let layeredMaxVertDelta = 0
  const baseDrawById = new Map((baseLayeredEval?.drawList || []).map((entry) => [entry.id, entry]))
  for (const item of layeredEval?.drawList || []) {
    const baseItem = baseDrawById.get(item.id)
    if (!baseItem || baseItem.vertices.length !== item.vertices.length) continue
    for (let i = 0; i < item.vertices.length; i += 2) {
      const delta = Math.hypot(item.vertices[i] - baseItem.vertices[i], item.vertices[i + 1] - baseItem.vertices[i + 1])
      if (Number.isFinite(delta)) layeredMaxVertDelta = Math.max(layeredMaxVertDelta, delta)
    }
  }
  const layeredDiff = Math.max(
    layeredPixelDiff,
    layeredMaxVertDelta / Math.max(1, normalizedRig.canvas.width)
  )
  const hasDistinctOverlay = Boolean(overlayClip && overlayClip !== baseClip)
  const layeredObservableOk = !hasDistinctOverlay || layeredPixelDiff >= 0.0005 || layeredMaxVertDelta >= 0.25
  const layeredBlendOk = Boolean(layeredBlendFinite && Number.isFinite(layeredDiff) && layeredObservableOk)
  gates.push({
    id: 'layered-blend-stability',
    ok: layeredBlendOk,
    detail: `base=${baseClip} overlay=${overlayClip || 'none'} diff=${(layeredDiff * 100).toFixed(2)}% maxVertPx=${layeredMaxVertDelta.toFixed(2)} finite=${layeredBlendFinite}`
  })

  // Gate 13: 2D keyform grid continuity across head XY corners (and mouth open/form extremes)
  const rigParamIds = new Set((normalizedRig.parameters || []).map((p) => p.id))
  const hasHeadXY = rigParamIds.has('ParamAngleX') && rigParamIds.has('ParamAngleY')
  const hasMouthPair = rigParamIds.has('ParamMouthOpenY') && rigParamIds.has('ParamMouthForm')
  let keyform2dMaxDelta = 0
  if (!hasHeadXY) {
    gates.push({
      id: 'keyform-2d-continuity',
      ok: true,
      detail: 'no-xy-params'
    })
  } else {
    const kfEval = createRigEvaluator(normalizedRig)
    const sampleCorner = (overrides) => {
      kfEval.reset()
      return kfEval.step({
        timeMs: 0,
        dtMs: 16.67,
        actionId: 'idle',
        autoBlink: false,
        physicsEnabled: false,
        autonomousMicroLife: false,
        parameterOverrides: overrides
      })
    }
    const neutralCorner = sampleCorner({ ParamAngleX: 0, ParamAngleY: 0 })
    const cornerOverrides = [
      { ParamAngleX: -30, ParamAngleY: -25 },
      { ParamAngleX: 30, ParamAngleY: -25 },
      { ParamAngleX: -30, ParamAngleY: 25 },
      { ParamAngleX: 30, ParamAngleY: 25 }
    ]
    if (hasMouthPair) {
      cornerOverrides.push({ ParamMouthOpenY: 0.85, ParamMouthForm: 0.9 })
      cornerOverrides.push({ ParamMouthOpenY: 0.85, ParamMouthForm: -0.9 })
    }
    let kfFinite = Array.isArray(neutralCorner?.drawList) && neutralCorner.drawList.length > 0
    const neutralById = new Map((neutralCorner?.drawList || []).map((entry) => [entry.id, entry]))
    for (const ov of cornerOverrides) {
      const sample = sampleCorner(ov)
      const b = sample?.bounds
      if (!b || !Number.isFinite(b.left) || !Number.isFinite(b.right) || !Number.isFinite(b.top) || !Number.isFinite(b.bottom) || (b.right - b.left) * (b.bottom - b.top) <= 0) {
        kfFinite = false
      }
      for (const bw of Object.values(sample?.bonesWorld || {})) {
        if (!Number.isFinite(bw.x) || !Number.isFinite(bw.y) || !Array.isArray(bw.matrix) || bw.matrix.some((v) => !Number.isFinite(v))) {
          kfFinite = false
        }
      }
      for (const item of sample?.drawList || []) {
        for (let i = 0; i < item.vertices.length; i += 1) {
          if (!Number.isFinite(item.vertices[i])) kfFinite = false
        }
        const baseItem = neutralById.get(item.id)
        if (baseItem && baseItem.vertices.length === item.vertices.length) {
          for (let i = 0; i < item.vertices.length; i += 2) {
            const d = Math.hypot(item.vertices[i] - baseItem.vertices[i], item.vertices[i + 1] - baseItem.vertices[i + 1])
            if (Number.isFinite(d)) keyform2dMaxDelta = Math.max(keyform2dMaxDelta, d)
          }
        }
      }
    }
    const keyform2dOk = Boolean(kfFinite && keyform2dMaxDelta >= 0.25)
    gates.push({
      id: 'keyform-2d-continuity',
      ok: keyform2dOk,
      detail: `corners=${cornerOverrides.length} maxVertPx=${keyform2dMaxDelta.toFixed(2)} finite=${kfFinite}`
    })
  }

  // Gate 14: Viseme lip-sync articulation (closed vs a/i/u/e/o, distinguishing i vs u)
  let visemeArticulationOk = true
  const hasMouthDeformer = (normalizedRig.parts || []).some((part) => (
    part.role === 'mouth' ||
    part.id === 'mouth' ||
    (Array.isArray(part.deformers) && part.deformers.some((d) => {
      const pids = Array.isArray(d.parameterIds) ? d.parameterIds : [d.parameterId]
      return pids.includes('ParamMouthOpenY') || pids.includes('ParamMouthForm')
    }))
  ))
  if (!rigParamIds.has('ParamMouthOpenY')) {
    gates.push({
      id: 'viseme-lip-sync-articulation',
      ok: true,
      detail: 'no-mouth-param'
    })
  } else {
    const vEval = createRigEvaluator(normalizedRig)
    const sampleViseme = (lipSync, vowel) => {
      vEval.reset()
      return vEval.step({
        timeMs: 0,
        dtMs: 16.67,
        actionId: 'idle',
        lipSync,
        vowel,
        autoBlink: false,
        physicsEnabled: false,
        autonomousMicroLife: false
      })
    }
    const closed = sampleViseme(0, 'neutral')
    const visemes = ['a', 'i', 'u', 'e', 'o']
    const sampled = {}
    let visemeFinite = true
    let maxOpenVertDelta = 0
    const closedById = new Map((closed?.drawList || []).map((entry) => [entry.id, entry]))
    for (const v of visemes) {
      const res = sampleViseme(0.9, v)
      sampled[v] = res
      for (const item of res?.drawList || []) {
        for (let i = 0; i < item.vertices.length; i += 1) {
          if (!Number.isFinite(item.vertices[i])) visemeFinite = false
        }
        const baseItem = closedById.get(item.id)
        if (baseItem && baseItem.vertices.length === item.vertices.length) {
          for (let i = 0; i < item.vertices.length; i += 2) {
            const d = Math.hypot(item.vertices[i] - baseItem.vertices[i], item.vertices[i + 1] - baseItem.vertices[i + 1])
            if (Number.isFinite(d)) maxOpenVertDelta = Math.max(maxOpenVertDelta, d)
          }
        }
      }
    }
    const iForm = Number(sampled.i?.parameters?.ParamMouthForm ?? 0)
    const uForm = Number(sampled.u?.parameters?.ParamMouthForm ?? 0)
    let iuVertDiff = 0
    const iById = new Map((sampled.i?.drawList || []).map((entry) => [entry.id, entry]))
    for (const item of sampled.u?.drawList || []) {
      const iItem = iById.get(item.id)
      if (iItem && iItem.vertices.length === item.vertices.length) {
        for (let i = 0; i < item.vertices.length; i += 2) {
          const d = Math.hypot(item.vertices[i] - iItem.vertices[i], item.vertices[i + 1] - iItem.vertices[i + 1])
          if (Number.isFinite(d)) iuVertDiff = Math.max(iuVertDiff, d)
        }
      }
    }
    const iuDistinct = Math.abs(iForm - uForm) >= 0.05 || iuVertDiff >= 0.1
    if (!hasMouthDeformer) {
      visemeArticulationOk = Boolean(visemeFinite && iuDistinct)
      gates.push({
        id: 'viseme-lip-sync-articulation',
        ok: visemeArticulationOk,
        detail: `no-mouth-part iuFormDelta=${Math.abs(iForm - uForm).toFixed(2)} finite=${visemeFinite}`
      })
    } else {
      const closedRgba = rasterizeEvaluatedFrame({ evaluated: closed, decodedParts, width: sampleSize, height: sampleSize })
      const aRgba = rasterizeEvaluatedFrame({ evaluated: sampled.a, decodedParts, width: sampleSize, height: sampleSize })
      const openPixelDiff = computeNormalizedPixelDiff(closedRgba, aRgba)
      visemeArticulationOk = Boolean(visemeFinite && (maxOpenVertDelta >= 0.25 || openPixelDiff >= 0.0005) && iuDistinct)
      gates.push({
        id: 'viseme-lip-sync-articulation',
        ok: visemeArticulationOk,
        detail: `openVertPx=${maxOpenVertDelta.toFixed(2)} openDiff=${(openPixelDiff * 100).toFixed(2)}% iuFormDelta=${Math.abs(iForm - uForm).toFixed(2)} iuVertPx=${iuVertDiff.toFixed(2)}`
      })
    }
  }

  // Gate 15: Part opacity overrides & mutual-exclusion pose group switching
  let poseSwitchOk = true
  const pEval = createRigEvaluator(normalizedRig)
  if (Array.isArray(normalizedRig.poseGroups) && normalizedRig.poseGroups.length > 0) {
    const group = normalizedRig.poseGroups[0]
    const settleSteps = Math.max(4, Math.min(60, Math.ceil((Number(group.fadeInMs) || 220) / 16.67) + 2))
    const stepPoseSelection = (targetPartId) => {
      let lastRes = null
      for (let s = 0; s < settleSteps; s += 1) {
        lastRes = pEval.step({
          timeMs: s * 16.67,
          dtMs: 16.67,
          actionId: 'idle',
          autoBlink: false,
          physicsEnabled: false,
          autonomousMicroLife: false,
          poseSelections: { [group.id]: targetPartId }
        })
      }
      return lastRes
    }
    const firstId = group.partIds[0]
    const secondId = group.partIds[1]
    const res0 = stepPoseSelection(firstId)
    const res1 = stepPoseSelection(secondId)
    let poseFinite = true
    for (const res of [res0, res1]) {
      for (const item of res?.drawList || []) {
        for (let i = 0; i < item.vertices.length; i += 1) {
          if (!Number.isFinite(item.vertices[i])) poseFinite = false
        }
      }
    }
    const snap0 = (res0?.poseGroups || []).find((g) => g.id === group.id)
    const snap1 = (res1?.poseGroups || []).find((g) => g.id === group.id)
    const opacityExclusive0 = Boolean(snap0 && (snap0.opacities?.[0] ?? 0) >= 0.9 && (snap0.opacities?.[1] ?? 1) <= 0.1)
    const opacityExclusive1 = Boolean(snap1 && (snap1.opacities?.[1] ?? 0) >= 0.9 && (snap1.opacities?.[0] ?? 1) <= 0.1)
    const rgba0 = rasterizeEvaluatedFrame({ evaluated: res0, decodedParts, width: sampleSize, height: sampleSize })
    const rgba1 = rasterizeEvaluatedFrame({ evaluated: res1, decodedParts, width: sampleSize, height: sampleSize })
    const poseDiff = computeNormalizedPixelDiff(rgba0, rgba1)
    const drawIdsChanged = (res0?.drawList || []).map((d) => d.id).join(',') !== (res1?.drawList || []).map((d) => d.id).join(',')
    poseSwitchOk = Boolean(poseFinite && opacityExclusive0 && opacityExclusive1 && (poseDiff > 0 || drawIdsChanged))
    gates.push({
      id: 'part-opacity-and-pose-switching',
      ok: poseSwitchOk,
      detail: `mode=poseGroup id=${group.id} excl=${opacityExclusive0 && opacityExclusive1} diff=${(poseDiff * 100).toFixed(2)}% finite=${poseFinite}`
    })
  } else {
    const maskIds = new Set()
    for (const part of normalizedRig.parts || []) {
      if (Array.isArray(part.clippingMask)) {
        for (const mid of part.clippingMask) maskIds.add(mid)
      }
    }
    const visibleCandidates = (normalizedRig.parts || []).filter((part) => (
      part.visible !== false && (part.opacity ?? 1) > 0 && !maskIds.has(part.id)
    ))
    const targetPart = visibleCandidates.find((p) => /^(head|face|hair|body|torso)$/i.test(String(p.role || p.id || '')))
      || visibleCandidates.slice().sort((a, b) => (b.width * b.height) - (a.width * a.height))[0]
      || (normalizedRig.parts || []).find((p) => p.visible !== false)
    if (!targetPart) {
      poseSwitchOk = false
      gates.push({
        id: 'part-opacity-and-pose-switching',
        ok: false,
        detail: 'no-visible-part'
      })
    } else {
      pEval.reset()
      const hiddenEval = pEval.step({
        timeMs: 0,
        dtMs: 16.67,
        actionId: 'idle',
        autoBlink: false,
        physicsEnabled: false,
        autonomousMicroLife: false,
        partOpacityOverrides: { [targetPart.id]: 0 }
      })
      pEval.reset()
      const shownEval = pEval.step({
        timeMs: 0,
        dtMs: 16.67,
        actionId: 'idle',
        autoBlink: false,
        physicsEnabled: false,
        autonomousMicroLife: false,
        partOpacityOverrides: { [targetPart.id]: 1 }
      })
      let opacityFinite = true
      for (const res of [hiddenEval, shownEval]) {
        for (const item of res?.drawList || []) {
          for (let i = 0; i < item.vertices.length; i += 1) {
            if (!Number.isFinite(item.vertices[i])) opacityFinite = false
          }
        }
      }
      const hiddenHasPart = (hiddenEval?.drawList || []).some((d) => d.id === targetPart.id)
      const shownHasPart = (shownEval?.drawList || []).some((d) => d.id === targetPart.id)
      const hiddenRgba = rasterizeEvaluatedFrame({ evaluated: hiddenEval, decodedParts, width: sampleSize, height: sampleSize })
      const shownRgba = rasterizeEvaluatedFrame({ evaluated: shownEval, decodedParts, width: sampleSize, height: sampleSize })
      const partDiff = computeNormalizedPixelDiff(hiddenRgba, shownRgba)
      poseSwitchOk = Boolean(opacityFinite && !hiddenHasPart && shownHasPart && partDiff > 0)
      gates.push({
        id: 'part-opacity-and-pose-switching',
        ok: poseSwitchOk,
        detail: `mode=partOpacity part=${targetPart.id} culled=${!hiddenHasPart} restored=${shownHasPart} diff=${(partDiff * 100).toFixed(2)}% finite=${opacityFinite}`
      })
    }
  }

  // Gate 16: Camera framing bounds integrity & forward/inverse hitTest consistency
  const cwCam = Math.max(1, Number(normalizedRig.canvas.width) || 1)
  const chCam = Math.max(1, Number(normalizedRig.canvas.height) || 1)
  const camB = neutralEval?.bounds
  const camBoundsFinite = Boolean(camB) &&
    [camB.left, camB.top, camB.right, camB.bottom].every(Number.isFinite) &&
    camB.right > camB.left &&
    camB.bottom > camB.top
  const camBoundsInRange = camBoundsFinite &&
    camB.left >= -0.5 * cwCam &&
    camB.right <= 1.5 * cwCam &&
    camB.top >= -0.5 * chCam &&
    camB.bottom <= 1.5 * chCam
  const camAreaRatio = camBoundsFinite ? ((camB.right - camB.left) * (camB.bottom - camB.top)) / (cwCam * chCam) : 0
  const camTestPresets = [
    { zoom: 1.5, offsetX: 0.15, offsetY: -0.15 },
    { zoom: 0.75, offsetX: -0.1, offsetY: 0.1 }
  ]
  let maxCamRoundTripErr = 0
  for (const cam of camTestPresets) {
    const nx = cx / cwCam
    const ny = cy / chCam
    const screenNx = (nx - 0.5) * cam.zoom + 0.5 + cam.offsetX * 0.5
    const screenNy = (ny - 0.5) * cam.zoom + 0.5 - cam.offsetY * 0.5
    const rigNx = ((screenNx - 0.5 - cam.offsetX * 0.5) / cam.zoom) + 0.5
    const rigNy = ((screenNy - 0.5 + cam.offsetY * 0.5) / cam.zoom) + 0.5
    const errPx = Math.hypot(rigNx * cwCam - cx, rigNy * chCam - cy)
    maxCamRoundTripErr = Math.max(maxCamRoundTripErr, errPx)
  }
  const cameraFramingOk = Boolean(
    camBoundsInRange &&
    camAreaRatio >= 0.01 &&
    maxCamRoundTripErr <= 1e-3 &&
    centerHit.hit
  )
  gates.push({
    id: 'camera-framing-bounds-integrity',
    ok: cameraFramingOk,
    detail: `area=${(camAreaRatio * 100).toFixed(2)}% inRange=${camBoundsInRange} rtErrPx=${maxCamRoundTripErr.toFixed(6)} centerHit=${Boolean(centerHit.hit)}`
  })

  // Build 3x2 contact sheet PNG
  const cols = 3
  const rows = 2
  const tileComposites = []
  for (let i = 0; i < frames.length; i += 1) {
    const pngTile = await sharp(Buffer.from(frames[i].rgba), {
      raw: { width: sampleSize, height: sampleSize, channels: 4 }
    }).png().toBuffer()
    tileComposites.push({
      input: pngTile,
      left: (i % cols) * sampleSize,
      top: Math.floor(i / cols) * sampleSize
    })
  }
  const contactSheetPng = await sharp({
    create: {
      width: cols * sampleSize,
      height: rows * sampleSize,
      channels: 4,
      background: { r: 24, g: 28, b: 36, alpha: 1 }
    }
  }).composite(tileComposites).png().toBuffer()

  const landmarkSourceLayers = Array.isArray(layers) && layers.length > 0
    ? layers
    : normalizedRig.parts.map((p) => {
        const tex = decodedParts[p.image]
        const alphaBbox = computeDecodedAlphaBbox(tex, p.width, p.height)
        return {
          id: p.id,
          name: p.slot || p.id,
          x: p.x - (p.pivotX ?? 0.5) * p.width,
          y: p.y - (p.pivotY ?? 0.5) * p.height,
          width: p.width,
          height: p.height,
          visible: p.visible,
          ...(alphaBbox ? { alphaBbox } : {})
        }
      })
  const { proportionClass } = inferLandmarksFromLayers(landmarkSourceLayers, normalizedRig.canvas)
  const pivotsConfigured = normalizedRig.parts.filter(
    (p) => Math.abs((p.pivotX ?? 0.5) - 0.5) > 1e-4 || Math.abs((p.pivotY ?? 0.5) - 0.5) > 1e-4
  ).length

  const ok = gates.every((gate) => gate.ok)
  return {
    ok,
    gates,
    metrics: {
      coverage,
      diffLook,
      diffPose,
      locomotionDiff,
      maxObservedAngle,
      partsCount: normalizedRig.parts.length,
      bonesCount: normalizedRig.bones.length,
      proportionClass,
      pivotsConfigured,
      facingMirrorOk,
      transitionMaxCentroidJump,
      impulsePeakAngle,
      impulseSettleRatio,
      contourUtilization,
      layeredBlendFinite,
      layeredDiff,
      keyform2dMaxDelta,
      visemeArticulationOk,
      poseSwitchOk,
      cameraFramingOk
    },
    contactSheetPng
  }
}

module.exports = {
  decodePartTextures,
  evaluateRigQa,
  rasterizeEvaluatedFrame
}
