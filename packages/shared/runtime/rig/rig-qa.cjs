const sharp = require('sharp')
const { validateRigDocument } = require('./rig-schema.cjs')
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

const rasterizeDrawItem = ({ item, tex, out, width, height, scaleX, scaleY, maskAlpha = null, alphaOnlyOut = null }) => {
  const verts = item.vertices
  const uvs = item.uvs
  const tris = item.triangles
  const partOpacity = Math.max(0, Math.min(1, item.opacity ?? 1))
  const blendMode = item.blendMode || 'normal'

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
        const tx = Math.min(tex.width - 1, Math.max(0, Math.floor(u * (tex.width - 1))))
        const ty = Math.min(tex.height - 1, Math.max(0, Math.floor(v * (tex.height - 1))))
        const tIdx = (ty * tex.width + tx) * 4
        let srcA = (tex.data[tIdx + 3] / 255) * partOpacity
        if (maskAlpha) srcA *= maskAlpha[py * width + px] / 255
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

        out[pIdx] = blendChannel(tex.data[tIdx], out[pIdx], srcA, dstA, outA, blendMode)
        out[pIdx + 1] = blendChannel(tex.data[tIdx + 1], out[pIdx + 1], srcA, dstA, outA, blendMode)
        out[pIdx + 2] = blendChannel(tex.data[tIdx + 2], out[pIdx + 2], srcA, dstA, outA, blendMode)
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

const evaluateRigQa = async ({ rig, partBuffers, sampleSize = 128 } = {}) => {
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
  const motionOk = Math.max(diffLook, diffPose) >= 0.002
  gates.push({
    id: 'motion-distinctness',
    ok: motionOk,
    detail: `lookDiff=${(diffLook * 100).toFixed(2)}% poseDiff=${(diffPose * 100).toFixed(2)}%`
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

  const ok = gates.every((gate) => gate.ok)
  return {
    ok,
    gates,
    metrics: {
      coverage,
      diffLook,
      diffPose,
      maxObservedAngle,
      partsCount: normalizedRig.parts.length,
      bonesCount: normalizedRig.bones.length
    },
    contactSheetPng
  }
}

module.exports = {
  decodePartTextures,
  evaluateRigQa,
  rasterizeEvaluatedFrame
}
