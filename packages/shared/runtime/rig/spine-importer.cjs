const path = require('path')
const { normalizeRigDocument } = require('./rig-schema.cjs')

const parsePair = (raw) => String(raw || '')
  .split(',')
  .map((part) => Number(part.trim()))
  .filter((value) => Number.isFinite(value))

const DEG_TO_RAD = Math.PI / 180

const composeLocalMatrix = (x, y, rotationDeg, scaleX, scaleY, shearXDeg = 0, shearYDeg = 0) => {
  const rx = (rotationDeg + shearXDeg) * DEG_TO_RAD
  const ry = (rotationDeg + shearYDeg) * DEG_TO_RAD
  return [Math.cos(rx) * scaleX, Math.sin(rx) * scaleX, -Math.sin(ry) * scaleY, Math.cos(ry) * scaleY, x, y]
}

const mulMat2D = (p, c) => [
  p[0] * c[0] + p[2] * c[1],
  p[1] * c[0] + p[3] * c[1],
  p[0] * c[2] + p[2] * c[3],
  p[1] * c[2] + p[3] * c[3],
  p[0] * c[4] + p[2] * c[5] + p[4],
  p[1] * c[4] + p[3] * c[5] + p[5]
]

const transformPoint = (m, x, y) => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5]
]

const composeBoneWorldMatrix = (parentM, pose, inheritMode = '') => {
  if (!inheritMode || inheritMode === 'normal') {
    const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
    return mulMat2D(parentM, local)
  }
  if (inheritMode === 'onlyTranslation') {
    const [wx, wy] = transformPoint(parentM, pose.x, pose.y)
    return composeLocalMatrix(wx, wy, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
  }
  if (inheritMode === 'noRotationOrReflection') {
    const [wx, wy] = transformPoint(parentM, pose.x, pose.y)
    const pSx = Math.hypot(parentM[0], parentM[1])
    const pSy = Math.hypot(parentM[2], parentM[3])
    return composeLocalMatrix(wx, wy, pose.rotation, pose.scaleX * pSx, pose.scaleY * pSy, pose.shearX || 0, pose.shearY || 0)
  }
  if (inheritMode === 'noScale' || inheritMode === 'noScaleOrReflection') {
    const pSx = Math.max(1e-6, Math.hypot(parentM[0], parentM[1]))
    const pSy = Math.max(1e-6, Math.hypot(parentM[2], parentM[3]))
    let m2 = parentM[2] / pSy
    let m3 = parentM[3] / pSy
    const m0 = parentM[0] / pSx
    const m1 = parentM[1] / pSx
    if (inheritMode === 'noScaleOrReflection' && (m0 * m3 - m1 * m2) < 0) {
      m2 = -m2
      m3 = -m3
    }
    const normParent = [m0, m1, m2, m3, parentM[4], parentM[5]]
    const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
    return mulMat2D(normParent, local)
  }
  const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
  return mulMat2D(parentM, local)
}

const computeBindWorldMatrices = (bones) => {
  const byId = new Map(bones.map((b) => [b.id, b]))
  const worldMap = new Map()
  const visit = (bone) => {
    if (worldMap.has(bone.id)) return worldMap.get(bone.id)
    const parentM = bone.parentId && byId.has(bone.parentId) ? visit(byId.get(bone.parentId)) : [1, 0, 0, 1, 0, 0]
    const world = composeBoneWorldMatrix(parentM, bone, bone.inherit)
    worldMap.set(bone.id, world)
    return world
  }
  for (const bone of bones) visit(bone)
  return worldMap
}

const clampUnitLocal = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
const lerpLocal = (a, b, t) => a + (b - a) * t
const shortestAngleLerp = (fromDeg, toDeg, t) => {
  const delta = ((((toDeg - fromDeg) % 360) + 540) % 360) - 180
  return fromDeg + delta * t
}

const buildPathArcTable = (verts, closed, stepsPerSeg = 16) => {
  const knotCount = Math.floor(verts.length / 6)
  if (knotCount < 2) return null
  const segCount = closed ? knotCount : knotCount - 1
  const pts = []
  let totalLen = 0
  for (let s = 0; s < segCount; s += 1) {
    const j = (s + 1) % knotCount
    const p0x = verts[s * 6 + 2]
    const p0y = verts[s * 6 + 3]
    const c1x = verts[s * 6 + 4]
    const c1y = verts[s * 6 + 5]
    const c2x = verts[j * 6]
    const c2y = verts[j * 6 + 1]
    const p3x = verts[j * 6 + 2]
    const p3y = verts[j * 6 + 3]
    const startK = s === 0 ? 0 : 1
    for (let k = startK; k <= stepsPerSeg; k += 1) {
      const t = k / stepsPerSeg
      const u = 1 - t
      const x = u * u * u * p0x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p3x
      const y = u * u * u * p0y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p3y
      const tx = 3 * u * u * (c1x - p0x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (p3x - c2x)
      const ty = 3 * u * u * (c1y - p0y) + 6 * u * t * (c2y - c1y) + 3 * t * t * (p3y - c2y)
      if (pts.length > 0) {
        const prev = pts[pts.length - 1]
        totalLen += Math.hypot(x - prev.x, y - prev.y)
      }
      pts.push({ x, y, tx, ty, s: totalLen })
    }
  }
  return pts.length >= 2 && totalLen > 1e-6 ? { pts, totalLen } : null
}

const samplePathAtDistance = (table, rawDist, closed) => {
  const { pts, totalLen } = table
  const radToDeg = 180 / Math.PI
  let d = Number(rawDist) || 0
  if (closed) {
    d = ((d % totalLen) + totalLen) % totalLen
  } else {
    d = d < 0 ? 0 : d > totalLen ? totalLen : d
  }
  if (d <= 0) return { x: pts[0].x, y: pts[0].y, tangentDeg: Math.atan2(pts[0].ty, pts[0].tx) * radToDeg }
  if (d >= totalLen) {
    const last = pts[pts.length - 1]
    return { x: last.x, y: last.y, tangentDeg: Math.atan2(last.ty, last.tx) * radToDeg }
  }
  let lo = 0
  let hi = pts.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (pts[mid].s <= d) lo = mid
    else hi = mid
  }
  const a = pts[lo]
  const b = pts[hi]
  const segLen = Math.max(1e-6, b.s - a.s)
  const frac = Math.min(1, Math.max(0, (d - a.s) / segLen))
  const tx = lerpLocal(a.tx, b.tx, frac)
  const ty = lerpLocal(a.ty, b.ty, frac)
  return {
    x: lerpLocal(a.x, b.x, frac),
    y: lerpLocal(a.y, b.y, frac),
    tangentDeg: Math.atan2(ty, tx) * radToDeg
  }
}

const applyPathConstraintsToWorldMatrices = (worldMatrices, pathConstraints, bones) => {
  if (!Array.isArray(pathConstraints) || pathConstraints.length === 0) return
  const radToDeg = 180 / Math.PI
  const boneById = new Map(bones.map((b) => [b.id, b]))
  const boneOrder = []
  const visited = new Set()
  const visit = (b) => {
    if (!b || visited.has(b.id)) return
    if (b.parentId && boneById.has(b.parentId)) visit(boneById.get(b.parentId))
    visited.add(b.id)
    boneOrder.push(b)
  }
  for (const b of bones) visit(b)

  const constrainedBones = new Set()
  const dirtyBones = new Set()

  for (const pc of pathConstraints) {
    if (!pc || !Array.isArray(pc.vertices) || pc.vertices.length < 6 || !Array.isArray(pc.bones) || pc.bones.length === 0) continue
    const table = buildPathArcTable(pc.vertices, Boolean(pc.closed), 16)
    if (!table) continue
    const rMix = clampUnitLocal(Number(pc.rotateMix ?? 1))
    const tMix = clampUnitLocal(Number(pc.translateMix ?? 1))
    const offRot = Number(pc.offsetRotation) || 0
    const isChain = pc.rotateMode === 'chain' || pc.rotateMode === 'chainScale'
    let cursorDist = pc.positionMode === 'fixed' ? (Number(pc.position) || 0) : (Number(pc.position) || 0) * table.totalLen

    const stepLen = (bone) => {
      if (pc.spacingMode === 'percent') return (Number(pc.spacing) || 0) * table.totalLen
      if (pc.spacingMode === 'proportional') return table.totalLen / Math.max(1, pc.bones.length)
      if (pc.spacingMode === 'fixed') return Number(pc.spacing) || 0
      return (Number(bone?.length) || 20) + (Number(pc.spacing) || 0)
    }

    const sampleCount = isChain ? pc.bones.length + 1 : pc.bones.length
    const pts = new Array(sampleCount)
    for (let i = 0; i < sampleCount; i += 1) {
      pts[i] = samplePathAtDistance(table, cursorDist, Boolean(pc.closed))
      if (i < pc.bones.length) {
        cursorDist += stepLen(boneById.get(pc.bones[i]))
      }
    }

    for (let bi = 0; bi < pc.bones.length; bi += 1) {
      const bId = pc.bones[bi]
      const bone = boneById.get(bId)
      const m = worldMatrices.get(bId)
      if (!bone || !m) continue
      const sx = Math.hypot(m[0], m[1]) || 1
      const syMag = Math.hypot(m[2], m[3]) || 1
      const det = m[0] * m[3] - m[1] * m[2]
      const sy = det < 0 ? -syMag : syMag
      const oldDeg = Math.atan2(m[1], m[0]) * radToDeg
      const p0 = pts[bi]
      let targetDeg = p0.tangentDeg + offRot
      let nextSx = sx
      if (isChain) {
        const p1 = pts[bi + 1]
        const dx = p1.x - p0.x
        const dy = p1.y - p0.y
        const segDist = Math.hypot(dx, dy)
        if (segDist > 1e-5) {
          targetDeg = Math.atan2(dy, dx) * radToDeg + offRot
          if (pc.rotateMode === 'chainScale' && bone.length > 1e-4) {
            nextSx = sx + ((segDist / bone.length) - sx) * rMix
          }
        }
      }
      const finalDeg = shortestAngleLerp(oldDeg, targetDeg, rMix)
      const rad = finalDeg * DEG_TO_RAD
      const wx = m[4] + (p0.x - m[4]) * tMix
      const wy = m[5] + (p0.y - m[5]) * tMix
      worldMatrices.set(bId, [Math.cos(rad) * nextSx, Math.sin(rad) * nextSx, -Math.sin(rad) * sy, Math.cos(rad) * sy, wx, wy])
      constrainedBones.add(bId)
      dirtyBones.add(bId)
    }
  }

  for (const b of boneOrder) {
    if (constrainedBones.has(b.id) || !b.parentId || !dirtyBones.has(b.parentId)) continue
    const parentM = worldMatrices.get(b.parentId)
    if (!parentM) continue
    worldMatrices.set(b.id, composeBoneWorldMatrix(parentM, b, b.inherit))
    dirtyBones.add(b.id)
  }
}

const parseRotateValue = (rawVal) => {
  const val = String(rawVal || '').trim().toLowerCase()
  if (val === 'true') return 90
  if (val === 'false' || val === '0' || val === '') return false
  const deg = Number(val)
  if (deg === 90 || deg === 180 || deg === 270) return deg
  return false
}

const parseSpineAtlas = (atlasText) => {
  const lines = String(atlasText || '').replace(/\r\n/g, '\n').split('\n')
  const pages = []
  let currentPage = null
  let currentRegion = null

  const flushRegion = () => {
    if (currentPage && currentRegion) {
      currentPage.regions.push(currentRegion)
      currentRegion = null
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    if (!line.trim()) {
      flushRegion()
      currentPage = null
      continue
    }
    if (!currentPage) {
      currentPage = { name: line.trim(), width: 0, height: 0, regions: [] }
      pages.push(currentPage)
      continue
    }
    const isIndented = rawLine.startsWith(' ') || rawLine.startsWith('\t')
    const colonIdx = line.indexOf(':')
    if (!isIndented && colonIdx === -1) {
      flushRegion()
      currentRegion = { name: line.trim(), x: 0, y: 0, width: 0, height: 0, origWidth: 0, origHeight: 0, offsetX: 0, offsetY: 0, rotate: false }
      continue
    }
    if (colonIdx === -1) continue
    const key = line.slice(0, colonIdx).trim().toLowerCase()
    const val = line.slice(colonIdx + 1).trim()
    if (!currentRegion) {
      if (key === 'size') {
        const [w, h] = parsePair(val)
        currentPage.width = w || 0
        currentPage.height = h || 0
      }
      continue
    }
    if (key === 'bounds') {
      const [x, y, w, h] = parsePair(val)
      currentRegion.x = x || 0
      currentRegion.y = y || 0
      currentRegion.width = w || 0
      currentRegion.height = h || 0
    } else if (key === 'xy') {
      const [x, y] = parsePair(val)
      currentRegion.x = x || 0
      currentRegion.y = y || 0
    } else if (key === 'size') {
      const [w, h] = parsePair(val)
      currentRegion.width = w || 0
      currentRegion.height = h || 0
    } else if (key === 'orig') {
      const [w, h] = parsePair(val)
      currentRegion.origWidth = w || 0
      currentRegion.origHeight = h || 0
    } else if (key === 'offset' || key === 'offsets') {
      const [ox, oy] = parsePair(val)
      currentRegion.offsetX = ox || 0
      currentRegion.offsetY = oy || 0
    } else if (key === 'rotate') {
      currentRegion.rotate = parseRotateValue(val)
    }
  }
  flushRegion()
  return { pages }
}

const extractAvailableSkins = (skins) => {
  if (Array.isArray(skins)) {
    return skins
      .map((s) => (typeof s?.name === 'string' ? s.name.trim() : ''))
      .filter(Boolean)
  }
  if (skins && typeof skins === 'object') {
    return Object.keys(skins).filter(Boolean)
  }
  return []
}

const getSkinAttachmentsByName = (skins, targetName) => {
  if (!targetName) return null
  if (Array.isArray(skins)) {
    const found = skins.find((s) => typeof s?.name === 'string' && s.name.trim() === targetName)
    return found?.attachments && typeof found.attachments === 'object' ? found.attachments : null
  }
  if (skins && typeof skins === 'object') {
    const found = skins[targetName]
    return found && typeof found === 'object' ? found : null
  }
  return null
}

const NON_VISUAL_ATTACHMENT_TYPES = new Set(['path', 'boundingbox', 'point', 'clipping'])

const countVisualSkinSlots = (attachmentsObj) => {
  if (!attachmentsObj || typeof attachmentsObj !== 'object') return 0
  let count = 0
  for (const entries of Object.values(attachmentsObj)) {
    if (!entries || typeof entries !== 'object') continue
    if (Object.values(entries).some((att) => att && typeof att === 'object' && !NON_VISUAL_ATTACHMENT_TYPES.has(att.type))) {
      count += 1
    }
  }
  return count
}

const normalizeAttachmentMap = (skins, skinName, warnings = []) => {
  const merged = new Map()
  const selectedOnly = new Map()
  const mergeSkinAttachments = (attachmentsObj, targetMap = merged) => {
    if (!attachmentsObj || typeof attachmentsObj !== 'object') return
    for (const [slotName, entries] of Object.entries(attachmentsObj)) {
      if (!entries || typeof entries !== 'object') continue
      const existing = targetMap.get(slotName) || {}
      targetMap.set(slotName, { ...existing, ...entries })
    }
  }

  const availableSkins = extractAvailableSkins(skins)
  const skinsCount = availableSkins.length
  const requested = typeof skinName === 'string' ? skinName.trim() : ''

  if (requested) {
    if (availableSkins.includes(requested)) {
      if (requested !== 'default') {
        mergeSkinAttachments(getSkinAttachmentsByName(skins, 'default'), merged)
      }
      const chosenAttachments = getSkinAttachmentsByName(skins, requested)
      mergeSkinAttachments(chosenAttachments, merged)
      mergeSkinAttachments(chosenAttachments, selectedOnly)
      return {
        slotMap: merged,
        selectedSlotMap: selectedOnly,
        skinsCount,
        availableSkins,
        selectedSkin: requested,
        autoSelectedSkin: false
      }
    }
    warnings.push(`Requested skin "${requested}" was not found; falling back to default skin`)
  }

  const defaultVisualCount = availableSkins.includes('default')
    ? countVisualSkinSlots(getSkinAttachmentsByName(skins, 'default'))
    : 0
  if (defaultVisualCount === 0 && availableSkins.length > 1) {
    let bestSkin = ''
    let bestScore = 0
    const nonDefaults = availableSkins.filter((s) => s !== 'default')
    for (const sName of nonDefaults) {
      const score = countVisualSkinSlots(getSkinAttachmentsByName(skins, sName))
      if (score <= 0) continue
      if (sName.startsWith('full-skins/')) {
        bestSkin = sName
        bestScore = score
        break
      }
      if (score > bestScore) {
        bestSkin = sName
        bestScore = score
      }
    }
    if (bestSkin && bestScore > 0) {
      mergeSkinAttachments(getSkinAttachmentsByName(skins, 'default'), merged)
      const chosenAttachments = getSkinAttachmentsByName(skins, bestSkin)
      mergeSkinAttachments(chosenAttachments, merged)
      mergeSkinAttachments(chosenAttachments, selectedOnly)
      return {
        slotMap: merged,
        selectedSlotMap: selectedOnly,
        skinsCount,
        availableSkins,
        selectedSkin: bestSkin,
        autoSelectedSkin: true
      }
    }
  }

  if (Array.isArray(skins)) {
    const nonDefaults = skins.filter((s) => s?.name !== 'default')
    const defaultSkin = skins.find((s) => s?.name === 'default')
    for (const skin of nonDefaults) mergeSkinAttachments(skin?.attachments)
    if (defaultSkin) mergeSkinAttachments(defaultSkin.attachments)
  } else if (skins && typeof skins === 'object') {
    const entries = Object.entries(skins)
    for (const [name, skinSlots] of entries) {
      if (name !== 'default') mergeSkinAttachments(skinSlots)
    }
    if (skins.default) mergeSkinAttachments(skins.default)
  }

  const fallbackSelectedSkin = availableSkins.includes('default') ? 'default' : (availableSkins[0] || null)
  return {
    slotMap: merged,
    selectedSlotMap: null,
    skinsCount,
    availableSkins,
    selectedSkin: fallbackSelectedSkin,
    autoSelectedSkin: false
  }
}

const mapRegionUv = (lu, lv, region, page) => {
  const pageW = Math.max(1, page?.width || region?.width || 1)
  const pageH = Math.max(1, page?.height || region?.height || 1)
  const rx = region?.x || 0
  const ry = region?.y || 0
  const rw = region?.width || pageW
  const rh = region?.height || pageH
  const rot = region?.rotate

  if (rot === 90 || rot === true) {
    const u0 = rx / pageW
    const v0 = ry / pageH
    const u1 = Math.min(1, (rx + rh) / pageW)
    const v1 = Math.min(1, (ry + rw) / pageH)
    return [u0 + lv * (u1 - u0), v0 + (1 - lu) * (v1 - v0)]
  }
  if (rot === 270) {
    const u0 = rx / pageW
    const v0 = ry / pageH
    const u1 = Math.min(1, (rx + rh) / pageW)
    const v1 = Math.min(1, (ry + rw) / pageH)
    return [u0 + (1 - lv) * (u1 - u0), v0 + lu * (v1 - v0)]
  }
  if (rot === 180) {
    const u0 = rx / pageW
    const v0 = ry / pageH
    const u1 = Math.min(1, (rx + rw) / pageW)
    const v1 = Math.min(1, (ry + rh) / pageH)
    return [u0 + (1 - lu) * (u1 - u0), v0 + (1 - lv) * (v1 - v0)]
  }
  const u0 = rx / pageW
  const v0 = ry / pageH
  const u1 = Math.min(1, (rx + rw) / pageW)
  const v1 = Math.min(1, (ry + rh) / pageH)
  return [u0 + lu * (u1 - u0), v0 + lv * (v1 - v0)]
}

const buildRegionMesh = ({ attachment, region, page, boneMatrix }) => {
  const width = Number(attachment.width || region?.origWidth || region?.width || 64)
  const height = Number(attachment.height || region?.origHeight || region?.height || 64)
  const cx = Number(attachment.x || 0)
  const cy = -Number(attachment.y || 0)
  const halfW = (width * Number(attachment.scaleX ?? 1)) / 2
  const halfH = (height * Number(attachment.scaleY ?? 1)) / 2
  const rotRad = (-Number(attachment.rotation || 0) * Math.PI) / 180
  const cos = Math.cos(rotRad)
  const sin = Math.sin(rotRad)
  const m = boneMatrix || [1, 0, 0, 1, 0, 0]
  const rotateAndTransformPt = (lx, ly) => {
    const localX = cx + (lx * cos - ly * sin)
    const localY = cy + (lx * sin + ly * cos)
    return transformPoint(m, localX, localY)
  }
  const p0 = rotateAndTransformPt(-halfW, -halfH)
  const p1 = rotateAndTransformPt(halfW, -halfH)
  const p2 = rotateAndTransformPt(halfW, halfH)
  const p3 = rotateAndTransformPt(-halfW, halfH)

  const uv0 = mapRegionUv(0, 0, region, page)
  const uv1 = mapRegionUv(1, 0, region, page)
  const uv2 = mapRegionUv(1, 1, region, page)
  const uv3 = mapRegionUv(0, 1, region, page)

  return {
    width,
    height,
    vertices: [...p0, ...p1, ...p2, ...p3],
    uvs: [...uv0, ...uv1, ...uv2, ...uv3],
    triangles: [0, 1, 2, 0, 2, 3]
  }
}

const buildMeshAttachment = ({ attachment, region, page, bones, bindWorld, parentBoneId }) => {
  const rawUvs = Array.isArray(attachment.uvs) ? attachment.uvs : []
  const rawTris = Array.isArray(attachment.triangles) ? attachment.triangles : []
  const rawVerts = Array.isArray(attachment.vertices) ? attachment.vertices : []
  const vertexCount = Math.floor(rawUvs.length / 2)
  if (vertexCount < 3 || rawTris.length < 3 || rawTris.length % 3 !== 0) {
    return null
  }

  const uvs = []
  for (let i = 0; i < vertexCount; i += 1) {
    const lu = Number(rawUvs[i * 2] ?? 0)
    const lv = Number(rawUvs[i * 2 + 1] ?? 0)
    const [u, v] = mapRegionUv(lu, lv, region, page)
    uvs.push(u, v)
  }

  const parentMatrix = bindWorld.get(parentBoneId) || [1, 0, 0, 1, 0, 0]
  const vertices = []
  const boneWeights = []
  let deformMeta = null
  let isWeighted = false

  if (rawVerts.length === vertexCount * 2) {
    for (let i = 0; i < vertexCount; i += 1) {
      const lx = Number(rawVerts[i * 2] || 0)
      const ly = -Number(rawVerts[i * 2 + 1] || 0)
      const [wx, wy] = transformPoint(parentMatrix, lx, ly)
      vertices.push(wx, wy)
      boneWeights.push([{ boneId: parentBoneId, weight: 1 }])
    }
    deformMeta = { isWeighted: false, vertexCount, parentMatrix }
    if (attachment.type === 'weightedmesh') isWeighted = true
  } else if (rawVerts.length > vertexCount * 2) {
    isWeighted = true
    const influencesByVertex = []
    let cursor = 0
    for (let v = 0; v < vertexCount; v += 1) {
      if (cursor >= rawVerts.length) return null
      const boneCount = Math.round(Number(rawVerts[cursor++]))
      if (!Number.isInteger(boneCount) || boneCount < 1 || cursor + boneCount * 4 > rawVerts.length) {
        return null
      }
      const influences = []
      const metaInfluences = []
      let wx = 0
      let wy = 0
      let wSum = 0
      for (let b = 0; b < boneCount; b += 1) {
        const boneIdx = Math.round(Number(rawVerts[cursor++]))
        const lx = Number(rawVerts[cursor++])
        const ly = -Number(rawVerts[cursor++])
        const weight = Math.max(0, Number(rawVerts[cursor++]))
        if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(weight)) {
          return null
        }
        const bone = bones[boneIdx]
        if (bone && weight > 0) {
          const m = bindWorld.get(bone.id) || parentMatrix
          const [twx, twy] = transformPoint(m, lx, ly)
          wx += twx * weight
          wy += twy * weight
          wSum += weight
          influences.push({ boneId: bone.id, weight })
          metaInfluences.push({ boneMatrix: m, weight })
        } else {
          metaInfluences.push({ boneMatrix: parentMatrix, weight: 0 })
        }
      }
      if (wSum > 1e-6) {
        wx /= wSum
        wy /= wSum
        for (const inf of influences) inf.weight /= wSum
        for (const mi of metaInfluences) mi.weight /= wSum
      } else {
        const [fx, fy] = transformPoint(parentMatrix, 0, 0)
        wx = fx
        wy = fy
        influences.push({ boneId: parentBoneId, weight: 1 })
      }
      vertices.push(wx, wy)
      boneWeights.push(influences)
      influencesByVertex.push(metaInfluences)
    }
    deformMeta = { isWeighted: true, vertexCount, influencesByVertex }
  } else {
    return null
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < vertices.length; i += 2) {
    minX = Math.min(minX, vertices[i])
    maxX = Math.max(maxX, vertices[i])
    minY = Math.min(minY, vertices[i + 1])
    maxY = Math.max(maxY, vertices[i + 1])
  }
  const width = Math.max(1, Number(attachment.width || region?.origWidth || region?.width || (maxX - minX) || 64))
  const height = Math.max(1, Number(attachment.height || region?.origHeight || region?.height || (maxY - minY) || 64))

  return {
    width,
    height,
    vertices,
    uvs,
    triangles: rawTris.map((i) => Math.trunc(Number(i))),
    boneWeights,
    isWeighted,
    deformMeta
  }
}

const parseSpineCurve = (kf, { isSpine4 = false, t0 = 0, t1 = null, negateVal = false, negateSecondHalf = false } = {}) => {
  if (!kf || typeof kf !== 'object') return {}
  const { curve } = kf
  if (curve === undefined || curve === null) return {}

  if (typeof curve === 'string') {
    const mode = curve.trim().toLowerCase()
    if (mode === 'stepped' || mode === 'step') return { interpolation: 'step' }
    if (mode === 'linear') return { interpolation: 'linear' }
    return {}
  }

  if (typeof curve === 'number' && Number.isFinite(curve)) {
    const handles = [curve, Number(kf.c2 ?? 0), Number(kf.c3 ?? 1), Number(kf.c4 ?? 1)]
      .filter((n) => Number.isFinite(n))
    return {
      interpolation: 'ease-in-out',
      ...(handles.length >= 4 ? { curveHandles: handles } : {})
    }
  }

  if (Array.isArray(curve)) {
    const handles = curve.map((v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN))
      .filter((n) => Number.isFinite(n))
    if (handles.length >= 4) {
      if (!isSpine4) {
        return { interpolation: 'ease-in-out', curveHandles: handles }
      }
      const outHandles = handles.slice()
      let curveAbsolute = false
      if (t1 !== null && Number.isFinite(t1) && t1 > t0) {
        let anyOutsideUnit = false
        let allWithinSpan = true
        for (let i = 0; i + 3 < outHandles.length; i += 4) {
          const cx1 = outHandles[i]
          const cy1 = outHandles[i + 1]
          const cx2 = outHandles[i + 2]
          const cy2 = outHandles[i + 3]
          if (cx1 < 0 || cx1 > 1 || cx2 < 0 || cx2 > 1 || cy1 < -1.5 || cy1 > 2.5 || cy2 < -1.5 || cy2 > 2.5) {
            anyOutsideUnit = true
          }
          if (!(cx1 >= t0 - 1e-3 && cx1 <= t1 + 1e-3 && cx2 >= t0 - 1e-3 && cx2 <= t1 + 1e-3)) {
            allWithinSpan = false
          }
        }
        if (anyOutsideUnit || allWithinSpan) curveAbsolute = true
      }
      if (curveAbsolute) {
        const neg = (v) => (v === 0 ? 0 : -v)
        if (negateVal) {
          outHandles[1] = neg(outHandles[1])
          outHandles[3] = neg(outHandles[3])
        }
        if (negateSecondHalf && outHandles.length >= 8) {
          outHandles[5] = neg(outHandles[5])
          outHandles[7] = neg(outHandles[7])
        }
      }
      return {
        interpolation: 'ease-in-out',
        curveHandles: outHandles,
        ...(curveAbsolute ? { curveAbsolute: true } : {})
      }
    }
    if (curve.some((entry) => String(entry).trim().toLowerCase() === 'stepped')) {
      return { interpolation: 'step' }
    }
    return {}
  }

  if (typeof curve === 'object') {
    const type = String(curve.type || curve.mode || '').trim().toLowerCase()
    if (type === 'stepped' || type === 'step') return { interpolation: 'step' }
    if (type === 'linear') return { interpolation: 'linear' }

    let handles = []
    if (Array.isArray(curve.handles)) {
      handles = curve.handles.map(Number).filter((n) => Number.isFinite(n))
    } else if (Array.isArray(curve.values)) {
      handles = curve.values.map(Number).filter((n) => Number.isFinite(n))
    } else {
      const candidates = [
        [curve.cx1, curve.cy1, curve.cx2, curve.cy2],
        [curve.x1, curve.y1, curve.x2, curve.y2],
        [curve.c1, curve.c2, curve.c3, curve.c4]
      ]
      for (const candidate of candidates) {
        if (candidate.every((n) => n !== undefined && n !== null && n !== '' && Number.isFinite(Number(n)))) {
          handles = candidate.map(Number)
          break
        }
      }
    }

    if (type === 'bezier' || handles.length >= 4) {
      return {
        interpolation: 'ease-in-out',
        ...(handles.length >= 4 ? { curveHandles: handles } : {})
      }
    }
  }

  return {}
}

const parseHexColorAlpha = (rawColor) => {
  if (typeof rawColor !== 'string') return { ok: false, alpha: 1, hex: null, rgba: [1, 1, 1, 1] }
  const cleaned = rawColor.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) {
    const r = Number((parseInt(cleaned.slice(0, 2), 16) / 255).toFixed(4))
    const g = Number((parseInt(cleaned.slice(2, 4), 16) / 255).toFixed(4))
    const b = Number((parseInt(cleaned.slice(4, 6), 16) / 255).toFixed(4))
    const alpha = Number((parseInt(cleaned.slice(6, 8), 16) / 255).toFixed(4))
    return {
      ok: true,
      alpha,
      hex: cleaned.toLowerCase(),
      rgba: [r, g, b, alpha]
    }
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = Number((parseInt(cleaned.slice(0, 2), 16) / 255).toFixed(4))
    const g = Number((parseInt(cleaned.slice(2, 4), 16) / 255).toFixed(4))
    const b = Number((parseInt(cleaned.slice(4, 6), 16) / 255).toFixed(4))
    return { ok: true, alpha: 1, hex: `${cleaned.toLowerCase()}ff`, rgba: [r, g, b, 1] }
  }
  return { ok: false, alpha: 1, hex: null, rgba: [1, 1, 1, 1] }
}

const mapSpineBlendMode = (blend) => {
  const b = String(blend || '').toLowerCase()
  if (b === 'additive') return 'add'
  if (b === 'multiply') return 'multiply'
  if (b === 'screen') return 'screen'
  return 'normal'
}

const importSpineToOpenRig = ({ skeletonJson, atlasText, atlasDirRelative = '', skinName } = {}) => {
  if (!skeletonJson || typeof skeletonJson !== 'object') {
    throw new Error('Spine skeletonJson object is required')
  }
  const atlas = parseSpineAtlas(atlasText || '')
  const pageByRegion = new Map()
  let rotatedRegions = 0
  for (const page of atlas.pages) {
    for (const region of page.regions) {
      pageByRegion.set(region.name, { page, region })
      if (region.rotate) rotatedRegions += 1
    }
  }

  const meta = skeletonJson.skeleton || {}
  const isSpine4 = /^([4-9]|\d{2,})\./.test(String(meta.spine || '').trim())
  const nextKfTime = (arr, idx) => {
    if (!Array.isArray(arr) || idx + 1 >= arr.length) return null
    const raw = Number(arr[idx + 1]?.time ?? 0)
    return Number.isFinite(raw) ? raw : null
  }
  const sortKfsByTime = (arr) => arr.slice().sort((a, b) => {
    const ta = Number(a?.time || 0)
    const tb = Number(b?.time || 0)
    return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0)
  })
  const hasExplicitBounds = (
    meta.x !== undefined && meta.x !== null && meta.x !== '' && typeof meta.x !== 'boolean' && Number.isFinite(Number(meta.x)) &&
    meta.y !== undefined && meta.y !== null && meta.y !== '' && typeof meta.y !== 'boolean' && Number.isFinite(Number(meta.y)) &&
    meta.width !== undefined && meta.width !== null && meta.width !== '' && typeof meta.width !== 'boolean' && Number.isFinite(Number(meta.width)) && Number(meta.width) > 0 &&
    meta.height !== undefined && meta.height !== null && meta.height !== '' && typeof meta.height !== 'boolean' && Number.isFinite(Number(meta.height)) && Number(meta.height) > 0
  )
  let canvasWidth
  let canvasHeight
  let originX
  let originY
  if (hasExplicitBounds) {
    const rawX = Number(meta.x)
    const rawY = Number(meta.y)
    const rawW = Number(meta.width)
    const rawH = Number(meta.height)
    const padX = Math.max(16, Math.round(rawW * 0.08))
    const padY = Math.max(16, Math.round(rawH * 0.08))
    const paddedW = rawW + padX * 2
    const paddedH = rawH + padY * 2
    canvasWidth = Math.max(256, Math.min(4096, Math.round(paddedW)))
    canvasHeight = Math.max(256, Math.min(4096, Math.round(paddedH)))
    originX = Math.round((-rawX + padX + (canvasWidth - paddedW) * 0.5) * 100) / 100
    originY = Math.round((rawY + rawH + padY + (canvasHeight - paddedH) * 0.5) * 100) / 100
  } else {
    canvasWidth = Math.max(256, Math.min(2048, Math.round(Number(meta.width || 512))))
    canvasHeight = Math.max(256, Math.min(2048, Math.round(Number(meta.height || 512))))
    originX = canvasWidth / 2
    originY = Math.round(canvasHeight * 0.85)
  }
  const warnings = []
  const unsupportedFeatures = []

  const rawBones = Array.isArray(skeletonJson.bones) && skeletonJson.bones.length
    ? skeletonJson.bones
    : [{ name: 'root' }]
  const normalizeSpineBoneInherit = (raw) => {
    if (typeof raw !== 'string') return ''
    const lower = raw.trim().toLowerCase()
    if (lower === 'onlytranslation') return 'onlyTranslation'
    if (lower === 'norotationorreflection') return 'noRotationOrReflection'
    if (lower === 'noscale') return 'noScale'
    if (lower === 'noscaleorreflection') return 'noScaleOrReflection'
    return ''
  }
  const bones = rawBones.map((bone, idx) => {
    const hasShearX = bone.shearX !== undefined && bone.shearX !== null && bone.shearX !== '' && typeof bone.shearX !== 'boolean'
    const hasShearY = bone.shearY !== undefined && bone.shearY !== null && bone.shearY !== '' && typeof bone.shearY !== 'boolean'
    const shearX = hasShearX ? Number(bone.shearX) : 0
    const shearY = hasShearY ? Number(bone.shearY) : 0
    const inherit = normalizeSpineBoneInherit(bone.inherit ?? bone.transform)
    return {
      id: String(bone.name || `bone_${idx}`),
      parentId: bone.parent ? String(bone.parent) : null,
      x: idx === 0 && !bone.parent ? originX + Number(bone.x || 0) : Number(bone.x || 0),
      y: idx === 0 && !bone.parent ? originY - Number(bone.y || 0) : -Number(bone.y || 0),
      rotation: -Number(bone.rotation || 0),
      scaleX: Number(bone.scaleX ?? 1),
      scaleY: Number(bone.scaleY ?? 1),
      ...(Number.isFinite(shearX) && shearX !== 0 ? { shearX } : {}),
      ...(Number.isFinite(shearY) && shearY !== 0 ? { shearY } : {}),
      ...(inherit ? { inherit } : {}),
      length: Math.max(0, Number(bone.length || 0))
    }
  })
  const boneSet = new Set(bones.map((b) => b.id))
  const bindWorld = computeBindWorldMatrices(bones)

  const rawTransforms = Array.isArray(skeletonJson.transform) ? skeletonJson.transform : []
  const clampMix = (raw, fallback) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return fallback
    const n = Number(raw)
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback
  }
  const clampSignedMix = (raw, fallback) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return fallback
    const n = Number(raw)
    return Number.isFinite(n) ? Math.min(2, Math.max(-2, n)) : fallback
  }
  const finiteOrZero = (raw) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return 0
    const n = Number(raw)
    return Number.isFinite(n) ? n : 0
  }
  const hasFiniteScalar = (raw) => (
    raw !== undefined && raw !== null && raw !== '' && typeof raw !== 'boolean' && Number.isFinite(Number(raw))
  )
  const FORBIDDEN_SKIN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
  const addOwner = (map, rawName, skinName) => {
    if (typeof rawName !== 'string' || !rawName.trim() || FORBIDDEN_SKIN_KEYS.has(rawName.trim())) return
    const key = rawName.trim()
    let list = map.get(key)
    if (!list) {
      list = []
      map.set(key, list)
    }
    if (!list.includes(skinName)) list.push(skinName)
  }
  const skinTransformOwners = new Map()
  const skinIkOwners = new Map()
  const skinPathOwners = new Map()
  const skinPhysicsOwners = new Map()
  if (Array.isArray(skeletonJson.skins)) {
    for (const skinObj of skeletonJson.skins) {
      const sName = typeof skinObj?.name === 'string' ? skinObj.name.trim() : ''
      if (!sName || FORBIDDEN_SKIN_KEYS.has(sName)) continue
      if (Array.isArray(skinObj.transform)) skinObj.transform.forEach((n) => addOwner(skinTransformOwners, n, sName))
      if (Array.isArray(skinObj.ik)) skinObj.ik.forEach((n) => addOwner(skinIkOwners, n, sName))
      if (Array.isArray(skinObj.path)) skinObj.path.forEach((n) => addOwner(skinPathOwners, n, sName))
      if (Array.isArray(skinObj.physics)) skinObj.physics.forEach((n) => addOwner(skinPhysicsOwners, n, sName))
    }
  }
  const rawIk = Array.isArray(skeletonJson.ik) ? skeletonJson.ik : []
  const rawPaths = Array.isArray(skeletonJson.path) ? skeletonJson.path : []
  const rawPhysics = Array.isArray(skeletonJson.physics) ? skeletonJson.physics : []
  const hasAnySpineOrder = [rawTransforms, rawIk, rawPaths, rawPhysics].some(
    (arr) => arr.some((c) => c && typeof c === 'object' && hasFiniteScalar(c.order))
  )
  const resolveSpineOrder = (c) => (hasFiniteScalar(c?.order) ? Math.trunc(Number(c.order)) : (hasAnySpineOrder ? 0 : undefined))
  const transformConstraints = []
  for (let i = 0; i < rawTransforms.length; i += 1) {
    const tc = rawTransforms[i]
    if (!tc || typeof tc !== 'object') continue
    const rawName = typeof tc.name === 'string' && tc.name.trim() ? tc.name.trim() : `transform_${i}`
    if (rawName === '__proto__' || rawName === 'constructor' || rawName === 'prototype') continue
    const validBones = Array.isArray(tc.bones)
      ? tc.bones.filter((b) => typeof b === 'string' && boneSet.has(b))
      : []
    const targetBoneId = typeof tc.target === 'string' && boneSet.has(tc.target) ? tc.target : ''
    if (validBones.length === 0 || !targetBoneId) continue
    const tcOwners = skinTransformOwners.get(rawName) || []
    const mixRotate = clampSignedMix(tc.mixRotate ?? tc.rotateMix, 1)
    const mixX = clampSignedMix(tc.mixX ?? tc.translateMix, 1)
    const mixY = hasFiniteScalar(tc.mixY) ? clampSignedMix(tc.mixY, mixX) : mixX
    const mixScaleX = clampSignedMix(tc.mixScaleX ?? tc.scaleMix, 1)
    const mixScaleY = hasFiniteScalar(tc.mixScaleY) ? clampSignedMix(tc.mixScaleY, mixScaleX) : mixScaleX
    const mixShearY = clampSignedMix(tc.mixShearY ?? tc.shearMix, 0)
    transformConstraints.push({
      id: rawName,
      bones: validBones,
      targetBoneId,
      rotateMix: mixRotate,
      translateMix: mixX,
      ...(mixY !== mixX ? { translateMixY: mixY } : {}),
      scaleMix: mixScaleX,
      ...(mixScaleY !== mixScaleX ? { scaleMixY: mixScaleY } : {}),
      shearMix: mixShearY,
      offsetRotation: -finiteOrZero(tc.rotation),
      offsetX: finiteOrZero(tc.x),
      offsetY: -finiteOrZero(tc.y),
      offsetScaleX: finiteOrZero(tc.scaleX),
      offsetScaleY: finiteOrZero(tc.scaleY),
      offsetShearY: finiteOrZero(tc.shearY),
      local: Boolean(tc.local),
      relative: Boolean(tc.relative),
      ...(resolveSpineOrder(tc) !== undefined ? { order: resolveSpineOrder(tc) } : {}),
      ...(tcOwners.length > 0 ? { skins: tcOwners.slice(0, 32) } : {})
    })
  }
  if (rawTransforms.length > 0 && transformConstraints.length === 0) {
    unsupportedFeatures.push('transform-constraints')
  }
  const importedPhysics = []
  for (let i = 0; i < rawPhysics.length; i += 1) {
    const p = rawPhysics[i]
    if (!p || typeof p !== 'object') continue
    const rawName = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : `physics_${i}`
    if (FORBIDDEN_SKIN_KEYS.has(rawName)) continue
    const boneId = typeof p.bone === 'string' && boneSet.has(p.bone) ? p.bone : ''
    if (!boneId) continue
    const pOwners = skinPhysicsOwners.get(rawName) || []
    importedPhysics.push({
      id: rawName,
      mode: 'spine42',
      ...(resolveSpineOrder(p) !== undefined ? { order: resolveSpineOrder(p) } : {}),
      boneId,
      stiffness: hasFiniteScalar(p.strength) ? Math.max(1, Math.min(120, Math.round(Number(p.strength) * 0.55))) : 28,
      damping: hasFiniteScalar(p.damping) ? Math.min(1, Math.max(0.05, Number(p.damping))) : 0.5,
      gravity: hasFiniteScalar(p.gravity) ? Number(p.gravity) : 1,
      windScale: hasFiniteScalar(p.wind) ? Math.max(0, Math.abs(Number(p.wind))) : 0,
      maxAngleDeg: Math.max(5, Math.min(85, Math.round(Math.max(Math.abs(finiteOrZero(p.rotate)) * 25, Math.abs(finiteOrZero(p.x)) * 0.5, 20)))),
      inputParams: [{ id: 'ParamAngleX', weight: hasFiniteScalar(p.inertia) ? Number(p.inertia) * 0.5 : 0.5 }],
      ...(hasFiniteScalar(p.x) ? { x: Number(p.x) } : {}),
      ...(hasFiniteScalar(p.y) ? { y: Number(p.y) } : {}),
      ...(hasFiniteScalar(p.rotate) ? { rotate: Number(p.rotate) } : {}),
      ...(hasFiniteScalar(p.scaleX) ? { scaleX: Number(p.scaleX) } : {}),
      ...(hasFiniteScalar(p.shearX) ? { shearX: Number(p.shearX) } : {}),
      ...(hasFiniteScalar(p.inertia) ? { inertia: Number(p.inertia) } : {}),
      ...(hasFiniteScalar(p.strength) ? { strength: Number(p.strength) } : {}),
      ...(hasFiniteScalar(p.massInverse) ? { massInverse: Number(p.massInverse) } : {}),
      ...(hasFiniteScalar(p.wind) ? { wind: Number(p.wind) } : {}),
      ...(hasFiniteScalar(p.mix) ? { mix: clampMix(p.mix, 1) } : {}),
      ...(pOwners.length > 0 ? { skins: pOwners.slice(0, 32) } : {})
    })
  }

  const ikConstraints = rawIk
    .filter((ik) => Array.isArray(ik.bones) && (ik.bones.length === 1 || ik.bones.length === 2) && ik.bones.every((b) => boneSet.has(b)))
    .map((ik, i) => {
      const ikId = String(ik.name || `ik_${i}`)
      const ikOwners = skinIkOwners.get(ikId) || []
      return {
        id: ikId,
        bones: ik.bones.slice(),
        targetBoneId: boneSet.has(ik.target) ? ik.target : undefined,
        targetX: originX,
        targetY: originY,
        bendDirection: ik.bendPositive === false ? -1 : 1,
        mix: Number(ik.mix ?? 1),
        ...(ik.compress === true ? { compress: true } : {}),
        ...(ik.stretch === true ? { stretch: true } : {}),
        ...(ik.uniform === true ? { uniform: true } : {}),
        ...(hasFiniteScalar(ik.softness) && Number(ik.softness) > 0 ? { softness: Number(ik.softness) } : {}),
        ...(resolveSpineOrder(ik) !== undefined ? { order: resolveSpineOrder(ik) } : {}),
        ...(ikOwners.length > 0 ? { skins: ikOwners.slice(0, 32) } : {})
      }
    })
  const importedOneBoneIk = ikConstraints.filter((ik) => ik.bones.length === 1).length

  const {
    slotMap: slotAttachments,
    selectedSlotMap,
    skinsCount,
    availableSkins,
    selectedSkin,
    autoSelectedSkin
  } = normalizeAttachmentMap(skeletonJson.skins, skinName, warnings)
  const defaultPage = atlas.pages[0] || { name: 'atlas.png', width: 512, height: 512 }
  const parts = []
  const rawSlots = Array.isArray(skeletonJson.slots) ? skeletonJson.slots : []
  const slotSet = new Set()
  let importedWeightedMeshes = 0
  let importedTintedSlots = 0
  let importedTwoColorSlots = 0
  let importedLinkedMeshes = 0
  let importedBoundingBoxes = 0
  let importedClippingMasks = 0
  let importedSlotAttachments = 0
  const importedHitAreas = []
  let activeClip = null
  const pathAttachmentBySlot = new Map()
  const meshDeformMetaByKey = new Map()
  const recordMeshDeformMeta = (skinKey, slotName, attName, meta) => {
    if (!meta || !slotName || !attName) return
    if (skinKey) meshDeformMetaByKey.set(`${skinKey}\0${slotName}\0${attName}`, meta)
    if (!meshDeformMetaByKey.has(`${slotName}\0${attName}`)) {
      meshDeformMetaByKey.set(`${slotName}\0${attName}`, meta)
    }
  }
  const convertSpineDeformKeyframe = (kf, meta, fromAttachmentsTimeline) => {
    const rawOffset = Number.isFinite(Number(kf?.offset)) ? Math.max(0, Math.trunc(Number(kf.offset))) : 0
    const rawVerts = Array.isArray(kf?.vertices) ? kf.vertices.map((n) => Number(n) || 0) : []
    if (!rawVerts.length) {
      return { offset: 0, vertices: [] }
    }
    if (meta && meta.isWeighted && Array.isArray(meta.influencesByVertex)) {
      const vCount = meta.vertexCount
      const out = new Array(vCount * 2).fill(0)
      let flatCursor = 0
      for (let v = 0; v < vCount; v += 1) {
        const influences = meta.influencesByVertex[v] || []
        let dwx = 0
        let dwy = 0
        for (let b = 0; b < influences.length; b += 1) {
          const idxX = flatCursor - rawOffset
          const idxY = idxX + 1
          const dlx = idxX >= 0 && idxX < rawVerts.length ? rawVerts[idxX] : 0
          const dly = idxY >= 0 && idxY < rawVerts.length ? -rawVerts[idxY] : 0
          flatCursor += 2
          if (dlx === 0 && dly === 0) continue
          const inf = influences[b]
          if (!inf || !(inf.weight > 0) || !inf.boneMatrix) continue
          const m = inf.boneMatrix
          dwx += (m[0] * dlx + m[2] * dly) * inf.weight
          dwy += (m[1] * dlx + m[3] * dly) * inf.weight
        }
        out[v * 2] = Number.isFinite(dwx) ? dwx : 0
        out[v * 2 + 1] = Number.isFinite(dwy) ? dwy : 0
      }
      return { offset: 0, vertices: out }
    }
    if (fromAttachmentsTimeline && meta && !meta.isWeighted && meta.parentMatrix) {
      const m = meta.parentMatrix
      const out = new Array(rawVerts.length)
      for (let i = 0; i < rawVerts.length; i += 2) {
        const dlx = rawVerts[i] || 0
        const dly = i + 1 < rawVerts.length ? -(rawVerts[i + 1] || 0) : 0
        out[i] = Number.isFinite(m[0] * dlx + m[2] * dly) ? (m[0] * dlx + m[2] * dly) : 0
        if (i + 1 < rawVerts.length) {
          out[i + 1] = Number.isFinite(m[1] * dlx + m[3] * dly) ? (m[1] * dlx + m[3] * dly) : 0
        }
      }
      return { offset: rawOffset, vertices: out }
    }
    return { offset: rawOffset, vertices: rawVerts }
  }
  const defaultPageRel = atlasDirRelative
    ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), defaultPage.name)
    : defaultPage.name

  const buildPolygonAttachmentVertices = ({ attachment, parentBoneId }) => {
    const rawVerts = Array.isArray(attachment?.vertices) ? attachment.vertices : []
    const vertexCount = Math.floor(Number(attachment?.vertexCount) || 0)
    const parentMatrix = bindWorld.get(parentBoneId) || [1, 0, 0, 1, 0, 0]
    const vertices = []
    const boneWeights = []
    if (vertexCount > 0 && rawVerts.length === vertexCount * 2) {
      for (let i = 0; i < vertexCount; i += 1) {
        const lx = Number(rawVerts[i * 2] || 0)
        const ly = -Number(rawVerts[i * 2 + 1] || 0)
        const [wx, wy] = transformPoint(parentMatrix, lx, ly)
        vertices.push(Number.isFinite(wx) ? wx : 0, Number.isFinite(wy) ? wy : 0)
        boneWeights.push([{ boneId: parentBoneId, weight: 1 }])
      }
      return { vertices, boneWeights }
    }
    if (rawVerts.length >= 6 && vertexCount > 0 && rawVerts.length > vertexCount * 2) {
      let ptr = 0
      while (ptr < rawVerts.length) {
        const count = Math.floor(Number(rawVerts[ptr]) || 0)
        ptr += 1
        if (count <= 0) break
        let wx = 0
        let wy = 0
        let wSum = 0
        const influences = []
        for (let b = 0; b < count && ptr + 3 < rawVerts.length; b += 1) {
          const boneIdx = Math.floor(Number(rawVerts[ptr]) || 0)
          const lx = Number(rawVerts[ptr + 1] || 0)
          const ly = -Number(rawVerts[ptr + 2] || 0)
          const w = Math.max(0, Number(rawVerts[ptr + 3] || 0))
          ptr += 4
          const bone = bones[boneIdx]
          if (bone && w > 0) {
            const m = bindWorld.get(bone.id) || parentMatrix
            const [twx, twy] = transformPoint(m, lx, ly)
            wx += twx * w
            wy += twy * w
            wSum += w
            influences.push({ boneId: bone.id, weight: w })
          }
        }
        if (wSum > 1e-6) {
          wx /= wSum
          wy /= wSum
          for (const inf of influences) inf.weight /= wSum
        } else {
          const [fx, fy] = transformPoint(parentMatrix, 0, 0)
          wx = fx
          wy = fy
          influences.push({ boneId: parentBoneId, weight: 1 })
        }
        vertices.push(Number.isFinite(wx) ? wx : 0, Number.isFinite(wy) ? wy : 0)
        boneWeights.push(influences)
      }
      return { vertices, boneWeights }
    }
    for (let i = 0; i + 1 < rawVerts.length; i += 2) {
      const lx = Number(rawVerts[i] || 0)
      const ly = -Number(rawVerts[i + 1] || 0)
      const [wx, wy] = transformPoint(parentMatrix, lx, ly)
      vertices.push(Number.isFinite(wx) ? wx : 0, Number.isFinite(wy) ? wy : 0)
      boneWeights.push([{ boneId: parentBoneId, weight: 1 }])
    }
    return { vertices, boneWeights }
  }

  const resolveLinkedMeshAttachment = (attachment, attachmentName, slotName, skins, fallbackSlotMap, currentSkinName = '') => {
    const parentName = typeof attachment?.parent === 'string' ? attachment.parent.trim() : ''
    if (!parentName || FORBIDDEN_SKIN_KEYS.has(parentName)) return null
    const requestedSkin = typeof attachment?.skin === 'string' && attachment.skin.trim()
      ? attachment.skin.trim()
      : 'default'
    if (parentName === attachmentName && requestedSkin === (currentSkinName || 'default')) return null
    const candidateMaps = []
    const reqSkinAtts = getSkinAttachmentsByName(skins, requestedSkin)
    if (reqSkinAtts && Object.hasOwn(reqSkinAtts, slotName)) candidateMaps.push(reqSkinAtts[slotName])
    if (requestedSkin !== 'default') {
      const defSkinAtts = getSkinAttachmentsByName(skins, 'default')
      if (defSkinAtts && Object.hasOwn(defSkinAtts, slotName)) candidateMaps.push(defSkinAtts[slotName])
    }
    const fallbackEntries = fallbackSlotMap?.get(slotName)
    if (fallbackEntries) candidateMaps.push(fallbackEntries)
    if (Array.isArray(skins)) {
      for (const skinEntry of skins) {
        if (skinEntry?.attachments && Object.hasOwn(skinEntry.attachments, slotName)) {
          candidateMaps.push(skinEntry.attachments[slotName])
        }
      }
    } else if (skins && typeof skins === 'object') {
      for (const skinEntry of Object.values(skins)) {
        if (skinEntry && typeof skinEntry === 'object' && Object.hasOwn(skinEntry, slotName)) {
          candidateMaps.push(skinEntry[slotName])
        }
      }
    }
    for (const entries of candidateMaps) {
      if (!entries || typeof entries !== 'object' || !Object.hasOwn(entries, parentName)) continue
      const parentAtt = entries[parentName]
      if (parentAtt === attachment) continue
      if (
        parentAtt &&
        typeof parentAtt === 'object' &&
        parentAtt.type !== 'linkedmesh' &&
        Array.isArray(parentAtt.uvs) &&
        Array.isArray(parentAtt.triangles) &&
        Array.isArray(parentAtt.vertices)
      ) {
        return {
          ...parentAtt,
          type: parentAtt.type || 'mesh',
          name: attachment.name || attachmentName || parentAtt.name,
          path: attachment.path || attachment.name || attachmentName || parentAtt.path
        }
      }
    }
    return null
  }

  const buildPathVertices = ({ attachment, parentBoneId }) => {
    const rawVerts = Array.isArray(attachment?.vertices) ? attachment.vertices : []
    const vertexCount = Math.floor(Number(attachment?.vertexCount) || 0)
    const parentMatrix = bindWorld.get(parentBoneId) || [1, 0, 0, 1, 0, 0]
    const out = []
    if (vertexCount > 0 && rawVerts.length === vertexCount * 2) {
      for (let i = 0; i < vertexCount; i += 1) {
        const lx = Number(rawVerts[i * 2] || 0)
        const ly = -Number(rawVerts[i * 2 + 1] || 0)
        const [wx, wy] = transformPoint(parentMatrix, lx, ly)
        out.push(Number.isFinite(wx) ? wx : 0, Number.isFinite(wy) ? wy : 0)
      }
      return { vertices: out, vertexWeights: null }
    }
    if (rawVerts.length >= 6 && vertexCount > 0 && rawVerts.length > vertexCount * 2) {
      const vertexWeights = []
      let ptr = 0
      while (ptr < rawVerts.length) {
        const count = Math.floor(Number(rawVerts[ptr]) || 0)
        ptr += 1
        if (count <= 0) break
        let wx = 0
        let wy = 0
        let wSum = 0
        const infs = []
        for (let b = 0; b < count && ptr + 3 < rawVerts.length; b += 1) {
          const boneIdx = Math.floor(Number(rawVerts[ptr]) || 0)
          const lx = Number(rawVerts[ptr + 1] || 0)
          const ly = -Number(rawVerts[ptr + 2] || 0)
          const w = Math.max(0, Number(rawVerts[ptr + 3] || 0))
          ptr += 4
          const bone = bones[boneIdx]
          const m = (bone && bindWorld.get(bone.id)) || parentMatrix
          const [twx, twy] = transformPoint(m, lx, ly)
          wx += twx * w
          wy += twy * w
          wSum += w
          if (bone && w > 0) infs.push({ boneId: bone.id, weight: w })
        }
        if (wSum > 0 && Math.abs(wSum - 1) > 1e-4) {
          wx /= wSum
          wy /= wSum
        }
        if (wSum > 0 && infs.length > 0) {
          for (const inf of infs) inf.weight /= wSum
          vertexWeights.push(infs)
        } else {
          vertexWeights.push([{ boneId: parentBoneId, weight: 1 }])
        }
        out.push(Number.isFinite(wx) ? wx : 0, Number.isFinite(wy) ? wy : 0)
      }
      return {
        vertices: out,
        vertexWeights: vertexWeights.length === out.length / 2 ? vertexWeights : null
      }
    }
    for (let i = 0; i + 1 < rawVerts.length; i += 2) {
      const lx = Number(rawVerts[i] || 0)
      const ly = -Number(rawVerts[i + 1] || 0)
      const [wx, wy] = transformPoint(parentMatrix, lx, ly)
      out.push(Number.isFinite(wx) ? wx : 0, Number.isFinite(wy) ? wy : 0)
    }
    return { vertices: out, vertexWeights: null }
  }

  rawSlots.forEach((slot, idx) => {
    const slotName = String(slot.name || `slot_${idx}`)
    const attachments = slotAttachments.get(slotName) || {}
    const selectedOnlyEntries = selectedSlotMap?.get(slotName) || null
    let attachmentName = slot.attachment || Object.keys(attachments)[0]
    if (selectedOnlyEntries && Object.keys(selectedOnlyEntries).length > 0) {
      if (slot.attachment && Object.hasOwn(selectedOnlyEntries, slot.attachment)) {
        attachmentName = slot.attachment
      } else {
        attachmentName = Object.keys(selectedOnlyEntries)[0]
      }
    }
    const attachment = (attachmentName && attachments[attachmentName]) || {}
    if (attachment.type !== 'path') return
    const parentBoneId = boneSet.has(slot.bone) ? slot.bone : bones[0].id
    const { vertices, vertexWeights } = buildPathVertices({ attachment, parentBoneId })
    if (vertices.length >= 6) {
      pathAttachmentBySlot.set(slotName, {
        vertices,
        vertexWeights,
        closed: Boolean(attachment.closed),
        constantSpeed: attachment.constantSpeed !== false,
        boneId: parentBoneId
      })
    }
  })

  const pathConstraints = []
  for (let i = 0; i < rawPaths.length; i += 1) {
    const pc = rawPaths[i]
    if (!pc || typeof pc !== 'object') continue
    const rawName = typeof pc.name === 'string' && pc.name.trim() ? pc.name.trim() : `path_${i}`
    if (rawName === '__proto__' || rawName === 'constructor' || rawName === 'prototype') continue
    const targetSlot = typeof pc.target === 'string' ? pc.target.trim() : ''
    const pathInfo = targetSlot ? pathAttachmentBySlot.get(targetSlot) : null
    if (!pathInfo) continue
    const validBones = Array.isArray(pc.bones)
      ? pc.bones.filter((b) => typeof b === 'string' && boneSet.has(b))
      : []
    if (validBones.length === 0) continue
    const rawPosMode = typeof pc.positionMode === 'string' ? pc.positionMode.trim().toLowerCase() : 'percent'
    const rawSpMode = typeof pc.spacingMode === 'string' ? pc.spacingMode.trim().toLowerCase() : 'length'
    const rawRotMode = typeof pc.rotateMode === 'string' ? pc.rotateMode.trim().toLowerCase() : 'tangent'
    const pcOwners = skinPathOwners.get(rawName) || []
    pathConstraints.push({
      id: rawName,
      bones: validBones,
      targetBoneId: pathInfo.boneId,
      vertices: pathInfo.vertices,
      ...(pathInfo.vertexWeights ? { vertexWeights: pathInfo.vertexWeights } : {}),
      closed: pathInfo.closed,
      constantSpeed: pathInfo.constantSpeed,
      positionMode: rawPosMode === 'fixed' ? 'fixed' : 'percent',
      spacingMode: ['length', 'fixed', 'percent', 'proportional'].includes(rawSpMode) ? rawSpMode : 'length',
      rotateMode: rawRotMode === 'chain' ? 'chain' : (rawRotMode === 'chainscale' ? 'chainScale' : 'tangent'),
      offsetRotation: -finiteOrZero(pc.rotation),
      position: finiteOrZero(pc.position),
      spacing: finiteOrZero(pc.spacing),
      rotateMix: clampMix(pc.mixRotate ?? pc.rotateMix, 1),
      translateMix: clampMix(pc.mixX ?? pc.mixY ?? pc.translateMix, 1),
      ...(resolveSpineOrder(pc) !== undefined ? { order: resolveSpineOrder(pc) } : {}),
      ...(pcOwners.length > 0 ? { skins: pcOwners.slice(0, 32) } : {})
    })
  }
  const importedWeightedPaths = pathConstraints.filter((pc) => Array.isArray(pc.vertexWeights) && pc.vertexWeights.length > 0).length
  if (rawPaths.length > 0 && pathConstraints.length === 0) {
    unsupportedFeatures.push('path-constraints')
  }
  if (pathConstraints.length > 0) {
    applyPathConstraintsToWorldMatrices(bindWorld, pathConstraints, bones)
  }

  rawSlots.forEach((slot, idx) => {
    const slotName = String(slot.name || `slot_${idx}`)
    slotSet.add(slotName)
    const attachments = slotAttachments.get(slotName) || {}
    const selectedOnlyEntries = selectedSlotMap?.get(slotName) || null
    let attachmentName = slot.attachment || Object.keys(attachments)[0]
    if (selectedOnlyEntries && Object.keys(selectedOnlyEntries).length > 0) {
      if (slot.attachment && Object.hasOwn(selectedOnlyEntries, slot.attachment)) {
        attachmentName = slot.attachment
      } else {
        attachmentName = Object.keys(selectedOnlyEntries)[0]
      }
    }
    const attachment = (attachmentName && attachments[attachmentName]) || {}
    const parentBoneId = boneSet.has(slot.bone) ? slot.bone : bones[0].id
    const closeClipIfEnded = () => {
      if (activeClip && activeClip.endSlot && activeClip.endSlot === slotName) {
        activeClip = null
      }
    }
    if (attachment.type === 'point' || attachment.type === 'path') {
      closeClipIfEnded()
      return
    }
    if (attachment.type === 'boundingbox') {
      const { vertices } = buildPolygonAttachmentVertices({ attachment, parentBoneId })
      if (vertices.length >= 6) {
        let minX = Infinity
        let minY = Infinity
        let maxX = -Infinity
        let maxY = -Infinity
        for (let i = 0; i < vertices.length; i += 2) {
          minX = Math.min(minX, vertices[i])
          maxX = Math.max(maxX, vertices[i])
          minY = Math.min(minY, vertices[i + 1])
          maxY = Math.max(maxY, vertices[i + 1])
        }
        const rawAreaId = String(attachmentName || slotName)
        const areaId = FORBIDDEN_SKIN_KEYS.has(rawAreaId) ? `area_${idx}` : rawAreaId
        importedHitAreas.push({
          id: areaId,
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
          boneId: parentBoneId,
          polygon: vertices
        })
        importedBoundingBoxes += 1
      }
      closeClipIfEnded()
      return
    }
    if (attachment.type === 'clipping') {
      const { vertices, boneWeights } = buildPolygonAttachmentVertices({ attachment, parentBoneId })
      const vCount = Math.floor(vertices.length / 2)
      if (vCount >= 3) {
        let minX = Infinity
        let minY = Infinity
        let maxX = -Infinity
        let maxY = -Infinity
        for (let i = 0; i < vertices.length; i += 2) {
          minX = Math.min(minX, vertices[i])
          maxX = Math.max(maxX, vertices[i])
          minY = Math.min(minY, vertices[i + 1])
          maxY = Math.max(maxY, vertices[i + 1])
        }
        const triangles = []
        for (let i = 1; i + 1 < vCount; i += 1) {
          triangles.push(0, i, i + 1)
        }
        const uvs = []
        for (let i = 0; i < vCount; i += 1) uvs.push(0.5, 0.5)
        const maskPartId = `__clip_${slotName}`
        parts.push({
          id: maskPartId,
          slot: slotName,
          ...(attachmentName && !FORBIDDEN_SKIN_KEYS.has(attachmentName) ? { attachment: attachmentName } : {}),
          image: defaultPageRel,
          zIndex: idx,
          opacity: 1,
          visible: Boolean(slot.attachment),
          blendMode: 'normal',
          maskOnly: true,
          parentBoneId,
          x: 0,
          y: 0,
          pivotX: 0.5,
          pivotY: 0.5,
          width: Math.max(1, Math.round(maxX - minX)),
          height: Math.max(1, Math.round(maxY - minY)),
          mesh: {
            vertices,
            uvs,
            triangles,
            boneWeights
          }
        })
        activeClip = {
          maskPartId,
          endSlot: typeof attachment.end === 'string' ? attachment.end.trim() : ''
        }
        importedClippingMasks += 1
      }
      return
    }
    let effectiveAttachment = attachment
    let isLinkedMeshResolved = false
    const hasAttachment = Boolean(attachmentName && Object.hasOwn(attachments, attachmentName))
    if (attachment.type === 'linkedmesh') {
      const resolvedLinked = resolveLinkedMeshAttachment(attachment, attachmentName, slotName, skeletonJson.skins, slotAttachments, selectedSkin)
      if (resolvedLinked) {
        effectiveAttachment = resolvedLinked
        isLinkedMeshResolved = true
        importedLinkedMeshes += 1
      } else {
        warnings.push(`Slot "${slotName}" linkedmesh attachment "${attachmentName}" parent could not be resolved; approximated as region`)
      }
    } else if (attachment.type && !['region', 'mesh', 'weightedmesh'].includes(attachment.type)) {
      warnings.push(`Slot "${slotName}" uses unsupported attachment type "${attachment.type}"; approximated as region`)
    }
    const regionKey = effectiveAttachment.path || effectiveAttachment.name || attachmentName || slotName
    const lookup = pageByRegion.get(regionKey)
    const page = lookup?.page || defaultPage
    const imageRel = (atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), page.name) : page.name)
    const parentMatrix = bindWorld.get(parentBoneId) || [1, 0, 0, 1, 0, 0]
    const parsedSlotColor = slot.color !== undefined ? parseHexColorAlpha(slot.color) : null
    const initialOpacity = parsedSlotColor ? parsedSlotColor.alpha : 1
    const hasRgbTint = Boolean(
      parsedSlotColor?.ok &&
      (parsedSlotColor.rgba[0] < 0.999 || parsedSlotColor.rgba[1] < 0.999 || parsedSlotColor.rgba[2] < 0.999)
    )
    if (hasRgbTint) importedTintedSlots += 1
    const parsedSlotDark = slot.dark !== undefined ? parseHexColorAlpha(slot.dark) : null
    const hasDarkTint = Boolean(
      parsedSlotDark?.ok &&
      (parsedSlotDark.rgba[0] > 0.001 || parsedSlotDark.rgba[1] > 0.001 || parsedSlotDark.rgba[2] > 0.001)
    )
    if (hasDarkTint) importedTwoColorSlots += 1

    let geom = null
    if (effectiveAttachment.type === 'mesh' || effectiveAttachment.type === 'weightedmesh') {
      geom = buildMeshAttachment({
        attachment: effectiveAttachment,
        region: lookup?.region,
        page,
        bones,
        bindWorld,
        parentBoneId
      })
      if (geom?.isWeighted) {
        importedWeightedMeshes += 1
      } else if (!geom && !isLinkedMeshResolved) {
        warnings.push(`Slot "${slotName}" mesh attachment "${attachmentName}" was incomplete; approximated as region`)
      }
      if (geom?.deformMeta) {
        recordMeshDeformMeta(selectedSkin || 'default', slotName, attachmentName, geom.deformMeta)
      }
    }
    if (!geom) {
      geom = buildRegionMesh({ attachment: effectiveAttachment, region: lookup?.region, page, boneMatrix: parentMatrix })
    }
    const boneWeights = geom.boneWeights || Array.from(
      { length: geom.vertices.length / 2 },
      () => [{ boneId: parentBoneId, weight: 1 }]
    )
    const slotVisible = autoSelectedSkin
      ? (hasAttachment && Boolean(slot.attachment || (selectedOnlyEntries && Object.hasOwn(selectedOnlyEntries, attachmentName))))
      : Boolean(slot.attachment)
    const safeDefaultAttName = typeof attachmentName === 'string' && attachmentName.trim() && !FORBIDDEN_SKIN_KEYS.has(attachmentName.trim())
      ? attachmentName.trim()
      : ''
    const renderableAttEntries = Object.entries(attachments).filter(([k, v]) => (
      k && !FORBIDDEN_SKIN_KEYS.has(k) && v && typeof v === 'object' &&
      (!v.type || ['region', 'mesh', 'weightedmesh', 'linkedmesh'].includes(v.type))
    ))
    let altAttachments
    if (renderableAttEntries.length >= 2 || (!slot.attachment && renderableAttEntries.length >= 1)) {
      const builtAlt = {}
      let altCount = 0
      for (const [altName, altRaw] of renderableAttEntries) {
        if (altCount >= 32) break
        if (altName === safeDefaultAttName && hasAttachment) {
          builtAlt[altName] = {
            image: imageRel,
            width: Math.max(1, Math.round(geom.width)),
            height: Math.max(1, Math.round(geom.height)),
            mesh: {
              vertices: geom.vertices,
              uvs: geom.uvs,
              triangles: geom.triangles,
              boneWeights
            }
          }
          altCount += 1
          continue
        }
        let altEff = altRaw
        if (altRaw.type === 'linkedmesh') {
          const resolvedAlt = resolveLinkedMeshAttachment(altRaw, altName, slotName, skeletonJson.skins, slotAttachments, selectedSkin)
          if (resolvedAlt) altEff = resolvedAlt
        }
        const altRegionKey = altEff.path || altEff.name || altName || slotName
        const altLookup = pageByRegion.get(altRegionKey)
        const altPage = altLookup?.page || defaultPage
        const altImageRel = atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), altPage.name) : altPage.name
        let altGeom = null
        if (altEff.type === 'mesh' || altEff.type === 'weightedmesh') {
          altGeom = buildMeshAttachment({ attachment: altEff, region: altLookup?.region, page: altPage, bones, bindWorld, parentBoneId })
          if (altGeom?.deformMeta) {
            recordMeshDeformMeta(selectedSkin || 'default', slotName, altName, altGeom.deformMeta)
          }
        }
        if (!altGeom) {
          altGeom = buildRegionMesh({ attachment: altEff, region: altLookup?.region, page: altPage, boneMatrix: parentMatrix })
        }
        const altWeights = altGeom.boneWeights || Array.from(
          { length: altGeom.vertices.length / 2 },
          () => [{ boneId: parentBoneId, weight: 1 }]
        )
        builtAlt[altName] = {
          image: altImageRel,
          width: Math.max(1, Math.round(altGeom.width)),
          height: Math.max(1, Math.round(altGeom.height)),
          mesh: {
            vertices: altGeom.vertices,
            uvs: altGeom.uvs,
            triangles: altGeom.triangles,
            boneWeights: altWeights
          }
        }
        importedSlotAttachments += 1
        altCount += 1
      }
      if (altCount > 0) altAttachments = builtAlt
    }
    parts.push({
      id: slotName,
      slot: slotName,
      ...(safeDefaultAttName ? { attachment: safeDefaultAttName } : {}),
      ...(altAttachments ? { attachments: altAttachments } : {}),
      image: imageRel,
      zIndex: idx,
      opacity: initialOpacity,
      ...(hasRgbTint ? { multiplyColor: [parsedSlotColor.rgba[0], parsedSlotColor.rgba[1], parsedSlotColor.rgba[2], 1] } : {}),
      ...(hasDarkTint ? { screenColor: [parsedSlotDark.rgba[0], parsedSlotDark.rgba[1], parsedSlotDark.rgba[2], 1] } : {}),
      ...(activeClip ? { clippingMask: [activeClip.maskPartId] } : {}),
      visible: slotVisible,
      blendMode: mapSpineBlendMode(slot.blend),
      parentBoneId,
      x: 0,
      y: 0,
      pivotX: 0.5,
      pivotY: 0.5,
      width: Math.max(1, Math.round(geom.width)),
      height: Math.max(1, Math.round(geom.height)),
      mesh: {
        vertices: geom.vertices,
        uvs: geom.uvs,
        triangles: geom.triangles,
        boneWeights
      }
    })
    closeClipIfEnded()
  })

  if (!parts.length) {
    parts.push({
      id: 'root_placeholder',
      slot: 'root_placeholder',
      image: (atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), defaultPage.name) : defaultPage.name),
      zIndex: 0,
      parentBoneId: bones[0].id,
      x: 0,
      y: 0,
      width: 64,
      height: 64
    })
  }

  const partBySlot = new Map(parts.filter((p) => !p.maskOnly).map((p) => [p.slot, p]))
  let rigSkins
  if (availableSkins.length > 1) {
    const defaultSkinAttachments = getSkinAttachmentsByName(skeletonJson.skins, 'default') || {}
    rigSkins = {}
    for (const sName of availableSkins) {
      if (!sName || FORBIDDEN_SKIN_KEYS.has(sName)) continue
      const chosenAttachments = sName === 'default'
        ? defaultSkinAttachments
        : (getSkinAttachmentsByName(skeletonJson.skins, sName) || {})
      const mergedBySlot = new Map()
      for (const [sn, entries] of Object.entries(defaultSkinAttachments)) {
        if (entries && typeof entries === 'object') mergedBySlot.set(sn, { ...entries })
      }
      const chosenOnlyBySlot = new Map()
      for (const [sn, entries] of Object.entries(chosenAttachments)) {
        if (!entries || typeof entries !== 'object') continue
        chosenOnlyBySlot.set(sn, { ...entries })
        mergedBySlot.set(sn, { ...(mergedBySlot.get(sn) || {}), ...entries })
      }
      const slotEntries = {}
      rawSlots.forEach((slot, idx) => {
        const slotName = String(slot.name || `slot_${idx}`)
        if (FORBIDDEN_SKIN_KEYS.has(slotName)) return
        const attachments = mergedBySlot.get(slotName) || {}
        const chosenOnly = chosenOnlyBySlot.get(slotName) || null
        let attachmentName = slot.attachment || Object.keys(attachments)[0]
        if (sName !== 'default' && chosenOnly && Object.keys(chosenOnly).length > 0) {
          attachmentName = (slot.attachment && Object.hasOwn(chosenOnly, slot.attachment))
            ? slot.attachment
            : Object.keys(chosenOnly)[0]
        }
        const attachment = (attachmentName && attachments[attachmentName]) || {}
        if (['path', 'boundingbox', 'point', 'clipping'].includes(attachment.type)) return
        const basePart = partBySlot.get(slotName)
        const hasAttachment = Boolean(attachmentName && Object.hasOwn(attachments, attachmentName))
        if (!hasAttachment) {
          if (basePart && basePart.mesh) {
            slotEntries[slotName] = {
              image: basePart.image,
              width: basePart.width,
              height: basePart.height,
              visible: false,
              own: false,
              mesh: basePart.mesh
            }
          }
          return
        }
        const isOwnSlotEntry = sName === 'default'
          ? Boolean(Object.hasOwn(defaultSkinAttachments, slotName) && Object.hasOwn(defaultSkinAttachments[slotName] || {}, attachmentName))
          : Boolean(chosenOnly && Object.hasOwn(chosenOnly, attachmentName))
        let effectiveAttachment = attachment
        if (attachment.type === 'linkedmesh') {
          const resolvedLinked = resolveLinkedMeshAttachment(attachment, attachmentName, slotName, skeletonJson.skins, mergedBySlot, sName)
          if (resolvedLinked) effectiveAttachment = resolvedLinked
        }
        const regionKey = effectiveAttachment.path || effectiveAttachment.name || attachmentName || slotName
        const lookup = pageByRegion.get(regionKey)
        const page = lookup?.page || defaultPage
        const imageRel = (atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), page.name) : page.name)
        const parentBoneId = boneSet.has(slot.bone) ? slot.bone : bones[0].id
        const parentMatrix = bindWorld.get(parentBoneId) || [1, 0, 0, 1, 0, 0]
        let geom = null
        if (effectiveAttachment.type === 'mesh' || effectiveAttachment.type === 'weightedmesh') {
          geom = buildMeshAttachment({ attachment: effectiveAttachment, region: lookup?.region, page, bones, bindWorld, parentBoneId })
          if (geom?.deformMeta) {
            recordMeshDeformMeta(sName, slotName, attachmentName, geom.deformMeta)
          }
        }
        if (!geom) {
          geom = buildRegionMesh({ attachment: effectiveAttachment, region: lookup?.region, page, boneMatrix: parentMatrix })
        }
        const boneWeights = geom.boneWeights || Array.from(
          { length: geom.vertices.length / 2 },
          () => [{ boneId: parentBoneId, weight: 1 }]
        )
        const skinRenderableEntries = Object.entries(attachments).filter(([k, v]) => (
          k && !FORBIDDEN_SKIN_KEYS.has(k) && v && typeof v === 'object' &&
          (!v.type || ['region', 'mesh', 'weightedmesh', 'linkedmesh'].includes(v.type))
        ))
        let skinAltAttachments
        if (skinRenderableEntries.length >= 2) {
          const builtSkinAlt = {}
          let sAltCount = 0
          for (const [altName, altRaw] of skinRenderableEntries) {
            if (sAltCount >= 32) break
            if (altName === attachmentName) {
              builtSkinAlt[altName] = {
                image: imageRel,
                width: Math.max(1, Math.round(geom.width)),
                height: Math.max(1, Math.round(geom.height)),
                mesh: {
                  vertices: geom.vertices,
                  uvs: geom.uvs,
                  triangles: geom.triangles,
                  boneWeights
                }
              }
              sAltCount += 1
              continue
            }
            let altEff = altRaw
            if (altRaw.type === 'linkedmesh') {
              const resolvedAlt = resolveLinkedMeshAttachment(altRaw, altName, slotName, skeletonJson.skins, mergedBySlot, sName)
              if (resolvedAlt) altEff = resolvedAlt
            }
            const altRegionKey = altEff.path || altEff.name || altName || slotName
            const altLookup = pageByRegion.get(altRegionKey)
            const altPage = altLookup?.page || defaultPage
            const altImageRel = atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), altPage.name) : altPage.name
            let altGeom = null
            if (altEff.type === 'mesh' || altEff.type === 'weightedmesh') {
              altGeom = buildMeshAttachment({ attachment: altEff, region: altLookup?.region, page: altPage, bones, bindWorld, parentBoneId })
              if (altGeom?.deformMeta) {
                recordMeshDeformMeta(sName, slotName, altName, altGeom.deformMeta)
              }
            }
            if (!altGeom) {
              altGeom = buildRegionMesh({ attachment: altEff, region: altLookup?.region, page: altPage, boneMatrix: parentMatrix })
            }
            const altWeights = altGeom.boneWeights || Array.from(
              { length: altGeom.vertices.length / 2 },
              () => [{ boneId: parentBoneId, weight: 1 }]
            )
            builtSkinAlt[altName] = {
              image: altImageRel,
              width: Math.max(1, Math.round(altGeom.width)),
              height: Math.max(1, Math.round(altGeom.height)),
              mesh: {
                vertices: altGeom.vertices,
                uvs: altGeom.uvs,
                triangles: altGeom.triangles,
                boneWeights: altWeights
              }
            }
            sAltCount += 1
          }
          if (sAltCount > 0) skinAltAttachments = builtSkinAlt
        }
        slotEntries[slotName] = {
          image: imageRel,
          width: Math.max(1, Math.round(geom.width)),
          height: Math.max(1, Math.round(geom.height)),
          visible: Boolean(slot.attachment || (sName !== 'default' && chosenOnly && Object.hasOwn(chosenOnly, attachmentName))),
          own: isOwnSlotEntry,
          ...(attachmentName ? { attachment: attachmentName } : {}),
          ...(skinAltAttachments ? { attachments: skinAltAttachments } : {}),
          mesh: {
            vertices: geom.vertices,
            uvs: geom.uvs,
            triangles: geom.triangles,
            boneWeights
          }
        }
      })
      if (Object.keys(slotEntries).length > 0) rigSkins[sName] = slotEntries
    }
  }

  const animations = {}
  let slotTimelinesCount = 0
  let shearTimelinesCount = 0
  let eventsCount = 0
  let drawOrderTimelinesCount = 0
  let deformTimelinesCount = 0
  let importedIkTimelines = 0
  let importedTransformTimelines = 0
  let importedPathTimelines = 0
  let importedPhysicsTimelines = 0
  const ikIdSet = new Set(ikConstraints.map((ik) => ik.id))
  const transformIdSet = new Set(transformConstraints.map((tc) => tc.id))
  const pathIdSet = new Set(pathConstraints.map((pc) => pc.id))
  const physicsIdSet = new Set(importedPhysics.map((p) => p.id))
  for (const [animName, animData] of Object.entries(skeletonJson.animations || {})) {
    let maxTimeSec = 0
    const boneTracks = {}
    for (const [boneName, channels] of Object.entries(animData?.bones || {})) {
      if (!boneSet.has(boneName) || !channels || typeof channels !== 'object') continue
      const track = {}
      if (Array.isArray(channels.rotate)) {
        const kfs = sortKfsByTime(channels.rotate)
        track.rotate = kfs.map((kf, idx) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          return {
            timeMs: Math.round(safeT * 1000),
            angle: -Number(kf?.value ?? kf?.angle ?? 0),
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(kfs, idx), negateVal: true })
          }
        })
      }
      if (Array.isArray(channels.translate)) {
        const kfs = sortKfsByTime(channels.translate)
        track.translate = kfs.map((kf, idx) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          return {
            timeMs: Math.round(safeT * 1000),
            x: Number(kf?.x || 0),
            y: -Number(kf?.y || 0),
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(kfs, idx), negateSecondHalf: true })
          }
        })
      }
      if (Array.isArray(channels.scale)) {
        const kfs = sortKfsByTime(channels.scale)
        track.scale = kfs.map((kf, idx) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          return {
            timeMs: Math.round(safeT * 1000),
            x: Number(kf?.x ?? 1),
            y: Number(kf?.y ?? 1),
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(kfs, idx) })
          }
        })
      }
      if (Array.isArray(channels.shear) && channels.shear.length > 0) {
        shearTimelinesCount += 1
        const kfs = sortKfsByTime(channels.shear)
        track.shear = kfs.map((kf, idx) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          return {
            timeMs: Math.round(safeT * 1000),
            x: Number(kf?.x || 0),
            y: Number(kf?.y || 0),
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(kfs, idx) })
          }
        })
      }
      const splitAxisSpecs = [
        ['translatex', 'translateX', 0, 1],
        ['translatey', 'translateY', 0, -1],
        ['scalex', 'scaleX', 1, 1],
        ['scaley', 'scaleY', 1, 1],
        ['shearx', 'shearX', 0, 1],
        ['sheary', 'shearY', 0, 1]
      ]
      for (const [srcKey, dstKey, defVal, sign] of splitAxisSpecs) {
        const axisKfs = Array.isArray(channels[srcKey]) ? channels[srcKey] : (Array.isArray(channels[dstKey]) ? channels[dstKey] : null)
        if (!axisKfs || axisKfs.length === 0) continue
        if (srcKey === 'shearx' || srcKey === 'sheary') shearTimelinesCount += 1
        const sortedAxis = sortKfsByTime(axisKfs)
        track[dstKey] = sortedAxis.map((kf, idx) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const rawVal = kf?.value
          const numVal = hasFiniteScalar(rawVal) ? Number(rawVal) : defVal
          return {
            timeMs: Math.round(safeT * 1000),
            value: numVal * sign,
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedAxis, idx), negateVal: sign === -1 })
          }
        })
      }
      boneTracks[boneName] = track
    }

    const partOpacity = {}
    const slotTracks = {}
    for (const [slotName, channels] of Object.entries(animData?.slots || {})) {
      if (!channels || typeof channels !== 'object') continue
      if (slotSet.size > 0 && !slotSet.has(slotName)) {
        warnings.push(`Animation "${animName}" references unknown slot "${slotName}"; skipped`)
        continue
      }
      const slotTrack = {}
      const alphaKeyframes = []

      for (const colorKey of ['rgba', 'color']) {
        if (!Array.isArray(channels[colorKey]) || channels[colorKey].length === 0) continue
        slotTimelinesCount += 1
        const colorFrames = []
        const sortedColorKfs = sortKfsByTime(channels[colorKey])
        for (let idx = 0; idx < sortedColorKfs.length; idx += 1) {
          const kf = sortedColorKfs[idx]
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const rawColor = kf?.color ?? kf?.rgba ?? (kf?.color === undefined ? 'ffffffff' : null)
          const parsedColor = parseHexColorAlpha(rawColor)
          if (!parsedColor.ok) {
            warnings.push(`Animation "${animName}" slot "${slotName}" ${colorKey} keyframe has invalid color "${rawColor}"`)
          }
          const curveMeta = parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedColorKfs, idx) })
          const timeMs = Math.round(safeT * 1000)
          colorFrames.push({
            timeMs,
            color: parsedColor.hex || 'ffffffff',
            alpha: parsedColor.alpha,
            ...curveMeta
          })
          const alphaCurveMeta = Array.isArray(curveMeta.curveHandles) && curveMeta.curveHandles.length >= 16
            ? {
                ...curveMeta,
                curveHandles: curveMeta.curveHandles.slice(12, 16)
              }
            : curveMeta
          alphaKeyframes.push({
            timeMs,
            value: parsedColor.alpha,
            ...alphaCurveMeta
          })
        }
        slotTrack[colorKey] = colorFrames
      }

      if (Array.isArray(channels.alpha) && channels.alpha.length > 0) {
        slotTimelinesCount += 1
        const sortedAlphaKfs = sortKfsByTime(channels.alpha)
        for (let idx = 0; idx < sortedAlphaKfs.length; idx += 1) {
          const kf = sortedAlphaKfs[idx]
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const rawAlpha = kf?.value ?? kf?.alpha
          const parsedAlpha = rawAlpha === undefined || rawAlpha === null ? 0 : Number(rawAlpha)
          const alpha = Number.isFinite(parsedAlpha) ? Math.min(1, Math.max(0, parsedAlpha)) : 1
          alphaKeyframes.push({
            timeMs: Math.round(safeT * 1000),
            value: alpha,
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedAlphaKfs, idx) })
          })
        }
      }

      if (Array.isArray(channels.rgb) && channels.rgb.length > 0) {
        slotTimelinesCount += 1
        const sortedRgbKfs = sortKfsByTime(channels.rgb)
        slotTrack.rgb = sortedRgbKfs.map((kf, idx) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const rawColor = kf?.color ?? kf?.rgb ?? 'ffffff'
          const parsed = parseHexColorAlpha(rawColor)
          return {
            timeMs: Math.round(safeT * 1000),
            color: parsed.hex ? parsed.hex.slice(0, 6) : 'ffffff',
            ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedRgbKfs, idx) })
          }
        })
      }

      for (const twoColorKey of ['rgba2', 'rgb2']) {
        if (!Array.isArray(channels[twoColorKey]) || channels[twoColorKey].length === 0) continue
        slotTimelinesCount += 1
        const darkKeyframes = []
        const lightRgbKeyframes = []
        const sortedTwoKfs = sortKfsByTime(channels[twoColorKey])
        for (let idx = 0; idx < sortedTwoKfs.length; idx += 1) {
          const kf = sortedTwoKfs[idx]
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const timeMs = Math.round(safeT * 1000)
          const curveMeta = parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedTwoKfs, idx) })
          if (kf?.light !== undefined) {
            const parsedLight = parseHexColorAlpha(kf.light)
            if (parsedLight.ok) {
              if (twoColorKey === 'rgba2') {
                alphaKeyframes.push({ timeMs, value: parsedLight.alpha, ...curveMeta })
              }
              lightRgbKeyframes.push({
                timeMs,
                color: parsedLight.hex ? parsedLight.hex.slice(0, 6) : 'ffffff',
                ...curveMeta
              })
            }
          }
          if (kf?.dark !== undefined) {
            const parsedDark = parseHexColorAlpha(kf.dark)
            if (parsedDark.ok) {
              darkKeyframes.push({
                timeMs,
                color: parsedDark.hex ? parsedDark.hex.slice(0, 6) : '000000',
                ...curveMeta
              })
            }
          }
        }
        if (lightRgbKeyframes.length > 0 && !slotTrack.rgb) {
          lightRgbKeyframes.sort((a, b) => a.timeMs - b.timeMs)
          slotTrack.rgb = lightRgbKeyframes
        }
        if (darkKeyframes.length > 0) {
          darkKeyframes.sort((a, b) => a.timeMs - b.timeMs)
          slotTrack.dark = darkKeyframes
        }
      }

      if (Array.isArray(channels.attachment) && channels.attachment.length > 0) {
        slotTimelinesCount += 1
        slotTrack.attachment = channels.attachment.map((kf) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          return {
            timeMs: Math.round(safeT * 1000),
            name: typeof kf?.name === 'string' && kf.name ? kf.name : null,
            interpolation: 'step'
          }
        })
      }

      if (alphaKeyframes.length > 0) {
        alphaKeyframes.sort((a, b) => a.timeMs - b.timeMs)
        partOpacity[slotName] = alphaKeyframes
        slotTrack.alpha = alphaKeyframes
      }
      if (Object.keys(slotTrack).length > 0) {
        slotTracks[slotName] = slotTrack
      }
    }

    let events = null
    if (Array.isArray(animData?.events) && animData.events.length > 0) {
      events = animData.events
        .map((ev) => {
          const t = Number(ev?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const out = {
            timeMs: Math.round(safeT * 1000),
            name: typeof ev?.name === 'string' ? ev.name : String(ev?.name || '')
          }
          if (ev?.int !== undefined && Number.isFinite(Number(ev.int))) out.int = Math.trunc(Number(ev.int))
          if (ev?.float !== undefined && Number.isFinite(Number(ev.float))) out.float = Number(ev.float)
          if (typeof ev?.string === 'string') out.string = ev.string
          if (ev?.volume !== undefined && Number.isFinite(Number(ev.volume))) out.volume = Number(ev.volume)
          if (ev?.balance !== undefined && Number.isFinite(Number(ev.balance))) out.balance = Number(ev.balance)
          return out
        })
        .sort((a, b) => a.timeMs - b.timeMs)
      eventsCount += events.length
    }

    const rawDrawOrder = Array.isArray(animData?.drawOrder)
      ? animData.drawOrder
      : (Array.isArray(animData?.draworder) ? animData.draworder : null)
    let drawOrder = null
    if (rawDrawOrder && rawDrawOrder.length > 0) {
      drawOrderTimelinesCount += 1
      drawOrder = rawDrawOrder
        .map((kf) => {
          const t = Number(kf?.time || 0)
          const safeT = Number.isFinite(t) ? t : 0
          if (safeT > maxTimeSec) maxTimeSec = safeT
          const offsets = Array.isArray(kf?.offsets)
            ? kf.offsets
                .filter((off) => off && typeof off.slot === 'string' && Number.isFinite(Number(off.offset)))
                .map((off) => ({ slot: off.slot, offset: Math.trunc(Number(off.offset)) }))
            : []
          return {
            timeMs: Math.round(safeT * 1000),
            offsets,
            interpolation: 'step'
          }
        })
        .sort((a, b) => a.timeMs - b.timeMs)
    }

    let deform = null
    const appendDeformMap = (rawDeformSource, fromAttachmentsTimeline) => {
      if (!rawDeformSource || typeof rawDeformSource !== 'object' || Array.isArray(rawDeformSource)) return
      const parsedDeform = deform || {}
      for (const [dSkin, skinSlots] of Object.entries(rawDeformSource)) {
        if (!skinSlots || typeof skinSlots !== 'object' || FORBIDDEN_SKIN_KEYS.has(dSkin)) continue
        const skinOut = parsedDeform[dSkin] || {}
        for (const [slotName, attMap] of Object.entries(skinSlots)) {
          if (!attMap || typeof attMap !== 'object' || FORBIDDEN_SKIN_KEYS.has(slotName)) continue
          if (slotSet.size > 0 && !slotSet.has(slotName)) {
            warnings.push(`Animation "${animName}" deform references unknown slot "${slotName}"; skipped`)
            continue
          }
          const attOut = skinOut[slotName] || {}
          for (const [attName, attPayload] of Object.entries(attMap)) {
            if (!attName || FORBIDDEN_SKIN_KEYS.has(attName)) continue
            const keyframes = fromAttachmentsTimeline
              ? (Array.isArray(attPayload?.deform) ? attPayload.deform : null)
              : (Array.isArray(attPayload) ? attPayload : null)
            if (!Array.isArray(keyframes) || keyframes.length === 0) continue
            const meta = meshDeformMetaByKey.get(`${dSkin}\0${slotName}\0${attName}`) || meshDeformMetaByKey.get(`${slotName}\0${attName}`) || null
            deformTimelinesCount += 1
            const sortedDeform = sortKfsByTime(keyframes)
            attOut[attName] = sortedDeform
              .map((kf, idx) => {
                const t = Number(kf?.time || 0)
                const safeT = Number.isFinite(t) ? t : 0
                if (safeT > maxTimeSec) maxTimeSec = safeT
                const converted = convertSpineDeformKeyframe(kf, meta, fromAttachmentsTimeline)
                return {
                  timeMs: Math.round(safeT * 1000),
                  offset: converted.offset,
                  vertices: converted.vertices,
                  ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedDeform, idx) })
                }
              })
          }
          if (Object.keys(attOut).length > 0) skinOut[slotName] = attOut
        }
        if (Object.keys(skinOut).length > 0) parsedDeform[dSkin] = skinOut
      }
      if (Object.keys(parsedDeform).length > 0) deform = parsedDeform
    }
    appendDeformMap(animData?.deform, false)
    appendDeformMap(animData?.attachments, true)

    let ikTracks = null
    if (animData?.ik && typeof animData.ik === 'object' && !Array.isArray(animData.ik)) {
      const parsedIk = {}
      for (const [ikName, keyframes] of Object.entries(animData.ik)) {
        if (!ikName || FORBIDDEN_SKIN_KEYS.has(ikName) || !ikIdSet.has(ikName) || !Array.isArray(keyframes) || keyframes.length === 0) continue
        importedIkTimelines += 1
        const sortedIk = sortKfsByTime(keyframes)
        parsedIk[ikName] = sortedIk
          .map((kf, idx) => {
            const t = Number(kf?.time || 0)
            const safeT = Number.isFinite(t) ? t : 0
            if (safeT > maxTimeSec) maxTimeSec = safeT
            const entry = {
              timeMs: Math.round(safeT * 1000),
              ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedIk, idx) })
            }
            if (hasFiniteScalar(kf?.mix)) entry.mix = Math.min(1, Math.max(0, Number(kf.mix)))
            if (hasFiniteScalar(kf?.softness)) entry.softness = Math.max(0, Number(kf.softness))
            if (typeof kf?.bendPositive === 'boolean') entry.bendDirection = kf.bendPositive === false ? -1 : 1
            if (typeof kf?.compress === 'boolean') entry.compress = kf.compress
            if (typeof kf?.stretch === 'boolean') entry.stretch = kf.stretch
            return entry
          })
      }
      if (Object.keys(parsedIk).length > 0) ikTracks = parsedIk
    }

    let transformTracks = null
    if (animData?.transform && typeof animData.transform === 'object' && !Array.isArray(animData.transform)) {
      const parsedTransform = {}
      for (const [tcName, keyframes] of Object.entries(animData.transform)) {
        if (!tcName || FORBIDDEN_SKIN_KEYS.has(tcName) || !transformIdSet.has(tcName) || !Array.isArray(keyframes) || keyframes.length === 0) continue
        importedTransformTimelines += 1
        const sortedTc = sortKfsByTime(keyframes)
        parsedTransform[tcName] = sortedTc
          .map((kf, idx) => {
            const t = Number(kf?.time || 0)
            const safeT = Number.isFinite(t) ? t : 0
            if (safeT > maxTimeSec) maxTimeSec = safeT
            const hasExplicitMix = (
              hasFiniteScalar(kf?.mixRotate ?? kf?.rotateMix) ||
              hasFiniteScalar(kf?.mixX ?? kf?.mixY ?? kf?.translateMix) ||
              hasFiniteScalar(kf?.mixScaleX ?? kf?.mixScaleY ?? kf?.scaleMix) ||
              hasFiniteScalar(kf?.mixShearY ?? kf?.shearMix)
            )
            const kfMixX = clampSignedMix(kf?.mixX ?? kf?.translateMix, 1)
            const kfMixY = hasFiniteScalar(kf?.mixY) ? clampSignedMix(kf.mixY, kfMixX) : kfMixX
            const kfScaleX = clampSignedMix(kf?.mixScaleX ?? kf?.scaleMix, 1)
            const kfScaleY = hasFiniteScalar(kf?.mixScaleY) ? clampSignedMix(kf.mixScaleY, kfScaleX) : kfScaleX
            return {
              timeMs: Math.round(safeT * 1000),
              ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedTc, idx) }),
              rotateMix: clampSignedMix(kf?.mixRotate ?? kf?.rotateMix, 1),
              translateMix: kfMixX,
              ...(kfMixY !== kfMixX ? { translateMixY: kfMixY } : {}),
              scaleMix: kfScaleX,
              ...(kfScaleY !== kfScaleX ? { scaleMixY: kfScaleY } : {}),
              shearMix: clampSignedMix(kf?.mixShearY ?? kf?.shearMix, hasExplicitMix ? 0 : 1)
            }
          })
      }
      if (Object.keys(parsedTransform).length > 0) transformTracks = parsedTransform
    }

    let pathTracks = null
    if (animData?.path && typeof animData.path === 'object' && !Array.isArray(animData.path)) {
      const parsedPath = {}
      for (const [pcName, channels] of Object.entries(animData.path)) {
        if (!pcName || FORBIDDEN_SKIN_KEYS.has(pcName) || !pathIdSet.has(pcName) || !channels || typeof channels !== 'object') continue
        const outChans = {}
        let hasAny = false
        for (const chKey of ['position', 'spacing']) {
          if (!Array.isArray(channels[chKey]) || channels[chKey].length === 0) continue
          const sortedPathCh = sortKfsByTime(channels[chKey])
          outChans[chKey] = sortedPathCh
            .map((kf, idx) => {
              const t = Number(kf?.time || 0)
              const safeT = Number.isFinite(t) ? t : 0
              if (safeT > maxTimeSec) maxTimeSec = safeT
              const val = hasFiniteScalar(kf?.value ?? kf?.[chKey]) ? Number(kf?.value ?? kf?.[chKey]) : 0
              return { timeMs: Math.round(safeT * 1000), value: val, ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedPathCh, idx) }) }
            })
          hasAny = true
        }
        if (Array.isArray(channels.mix) && channels.mix.length > 0) {
          const sortedPathMix = sortKfsByTime(channels.mix)
          outChans.mix = sortedPathMix
            .map((kf, idx) => {
              const t = Number(kf?.time || 0)
              const safeT = Number.isFinite(t) ? t : 0
              if (safeT > maxTimeSec) maxTimeSec = safeT
              return {
                timeMs: Math.round(safeT * 1000),
                ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedPathMix, idx) }),
                rotateMix: clampMix(kf?.mixRotate ?? kf?.rotateMix, 1),
                translateMix: clampMix(kf?.mixX ?? kf?.mixY ?? kf?.translateMix, 1)
              }
            })
          hasAny = true
        }
        if (hasAny) {
          importedPathTimelines += 1
          parsedPath[pcName] = outChans
        }
      }
      if (Object.keys(parsedPath).length > 0) pathTracks = parsedPath
    }

    let physicsTracks = null
    if (animData?.physics && typeof animData.physics === 'object' && !Array.isArray(animData.physics)) {
      const parsedPhysics = {}
      const propDefaults = { wind: 0, gravity: 0, strength: 0, damping: 0, inertia: 0, mix: 1 }
      for (const [phName, channels] of Object.entries(animData.physics)) {
        if (!phName || FORBIDDEN_SKIN_KEYS.has(phName) || !physicsIdSet.has(phName) || !channels || typeof channels !== 'object' || Array.isArray(channels)) continue
        const outChans = {}
        let hasAny = false
        for (const [propKey, defVal] of Object.entries(propDefaults)) {
          if (!Array.isArray(channels[propKey]) || channels[propKey].length === 0) continue
          const sortedPhCh = sortKfsByTime(channels[propKey])
          outChans[propKey] = sortedPhCh
            .map((kf, idx) => {
              const t = Number(kf?.time || 0)
              const safeT = Number.isFinite(t) ? t : 0
              if (safeT > maxTimeSec) maxTimeSec = safeT
              const val = hasFiniteScalar(kf?.value) ? Number(kf.value) : defVal
              return { timeMs: Math.round(safeT * 1000), value: val, ...parseSpineCurve(kf, { isSpine4, t0: safeT, t1: nextKfTime(sortedPhCh, idx) }) }
            })
          hasAny = true
        }
        if (hasAny) {
          importedPhysicsTimelines += 1
          parsedPhysics[phName] = outChans
        }
      }
      if (Object.keys(parsedPhysics).length > 0) physicsTracks = parsedPhysics
    }

    animations[animName] = {
      durationMs: Math.max(500, Math.round(maxTimeSec * 1000) || 1500),
      loop: true,
      bones: boneTracks,
      ...(Object.keys(partOpacity).length > 0 ? { partOpacity } : {}),
      ...(Object.keys(slotTracks).length > 0 ? { slots: slotTracks } : {}),
      ...(ikTracks ? { ik: ikTracks } : {}),
      ...(transformTracks ? { transform: transformTracks } : {}),
      ...(pathTracks ? { path: pathTracks } : {}),
      ...(physicsTracks ? { physics: physicsTracks } : {}),
      ...(events ? { events } : {}),
      ...(drawOrder ? { drawOrder } : {}),
      ...(deform ? { deform } : {})
    }
  }

  const rig = normalizeRigDocument({
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'skeleton-spine',
    canvas: { width: canvasWidth, height: canvasHeight },
    parameters: [
      { id: 'ParamBreath', min: 0, default: 0, max: 1 },
      { id: 'ParamAngleX', min: -30, default: 0, max: 30 },
      { id: 'ParamAngleY', min: -30, default: 0, max: 30 }
    ],
    bones,
    ikConstraints,
    ...(transformConstraints.length > 0 ? { transformConstraints } : {}),
    ...(pathConstraints.length > 0 ? { pathConstraints } : {}),
    parts,
    physics: importedPhysics,
    expressions: { normal: { parameters: {} } },
    animations,
    hitAreas: importedHitAreas.length > 0
      ? importedHitAreas
      : [{ id: 'body', x: 0, y: 0, width: canvasWidth, height: canvasHeight }],
    ...(rigSkins && Object.keys(rigSkins).length > 1 ? { skins: rigSkins } : {}),
    ...(selectedSkin ? { activeSkin: selectedSkin } : {})
  })

  return {
    rig,
    interopReport: {
      sourceVersion: String(meta.spine || 'unknown'),
      importedBones: bones.length,
      importedParts: parts.length,
      importedIk: ikConstraints.length,
      importedOneBoneIk,
      importedIkTimelines,
      importedTransformConstraints: transformConstraints.length,
      importedTransformTimelines,
      importedPathConstraints: pathConstraints.length,
      importedWeightedPaths,
      importedPathTimelines,
      importedPhysicsConstraints: importedPhysics.length,
      importedPhysicsTimelines,
      importedWeightedMeshes,
      importedLinkedMeshes,
      importedBoundingBoxes,
      importedClippingMasks,
      importedSlotAttachments,
      importedTintedSlots,
      importedTwoColorSlots,
      rotatedRegions,
      skinsCount,
      availableSkins,
      selectedSkin,
      slotTimelinesCount,
      shearTimelinesCount,
      eventsCount,
      drawOrderTimelinesCount,
      deformTimelinesCount,
      importedAnimations: Object.keys(animations),
      warnings,
      unsupportedFeatures
    }
  }
}

module.exports = {
  importSpineToOpenRig,
  parseSpineAtlas
}
