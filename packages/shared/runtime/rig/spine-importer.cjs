const path = require('path')
const { normalizeRigDocument } = require('./rig-schema.cjs')

const parsePair = (raw) => String(raw || '')
  .split(',')
  .map((part) => Number(part.trim()))
  .filter((value) => Number.isFinite(value))

const DEG_TO_RAD = Math.PI / 180

const composeLocalMatrix = (x, y, rotationDeg, scaleX, scaleY) => {
  const rad = rotationDeg * DEG_TO_RAD
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [cos * scaleX, sin * scaleX, -sin * scaleY, cos * scaleY, x, y]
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

const computeBindWorldMatrices = (bones) => {
  const byId = new Map(bones.map((b) => [b.id, b]))
  const worldMap = new Map()
  const visit = (bone) => {
    if (worldMap.has(bone.id)) return worldMap.get(bone.id)
    const parentM = bone.parentId && byId.has(bone.parentId) ? visit(byId.get(bone.parentId)) : [1, 0, 0, 1, 0, 0]
    const local = composeLocalMatrix(bone.x, bone.y, bone.rotation, bone.scaleX, bone.scaleY)
    const world = mulMat2D(parentM, local)
    worldMap.set(bone.id, world)
    return world
  }
  for (const bone of bones) visit(bone)
  return worldMap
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

const normalizeAttachmentMap = (skins) => {
  const merged = new Map()
  const mergeSkinAttachments = (attachmentsObj) => {
    if (!attachmentsObj || typeof attachmentsObj !== 'object') return
    for (const [slotName, entries] of Object.entries(attachmentsObj)) {
      if (!entries || typeof entries !== 'object') continue
      const existing = merged.get(slotName) || {}
      merged.set(slotName, { ...existing, ...entries })
    }
  }

  if (Array.isArray(skins)) {
    const nonDefaults = skins.filter((s) => s?.name !== 'default')
    const defaultSkin = skins.find((s) => s?.name === 'default')
    for (const skin of nonDefaults) mergeSkinAttachments(skin?.attachments)
    if (defaultSkin) mergeSkinAttachments(defaultSkin.attachments)
    return { slotMap: merged, skinsCount: skins.length }
  }
  if (skins && typeof skins === 'object') {
    const entries = Object.entries(skins)
    for (const [name, skinSlots] of entries) {
      if (name !== 'default') mergeSkinAttachments(skinSlots)
    }
    if (skins.default) mergeSkinAttachments(skins.default)
    return { slotMap: merged, skinsCount: entries.length }
  }
  return { slotMap: merged, skinsCount: 0 }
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
  let isWeighted = false

  if (rawVerts.length === vertexCount * 2) {
    for (let i = 0; i < vertexCount; i += 1) {
      const lx = Number(rawVerts[i * 2] || 0)
      const ly = -Number(rawVerts[i * 2 + 1] || 0)
      const [wx, wy] = transformPoint(parentMatrix, lx, ly)
      vertices.push(wx, wy)
      boneWeights.push([{ boneId: parentBoneId, weight: 1 }])
    }
    if (attachment.type === 'weightedmesh') isWeighted = true
  } else if (rawVerts.length > vertexCount * 2) {
    isWeighted = true
    let cursor = 0
    for (let v = 0; v < vertexCount; v += 1) {
      if (cursor >= rawVerts.length) return null
      const boneCount = Math.round(Number(rawVerts[cursor++]))
      if (!Number.isInteger(boneCount) || boneCount < 1 || cursor + boneCount * 4 > rawVerts.length) {
        return null
      }
      const influences = []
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
      vertices.push(wx, wy)
      boneWeights.push(influences)
    }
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
    isWeighted
  }
}

const mapSpineBlendMode = (blend) => {
  const b = String(blend || '').toLowerCase()
  if (b === 'additive') return 'add'
  if (b === 'multiply') return 'multiply'
  if (b === 'screen') return 'screen'
  return 'normal'
}

const importSpineToOpenRig = ({ skeletonJson, atlasText, atlasDirRelative = '' } = {}) => {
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
  const canvasWidth = Math.max(256, Math.min(2048, Math.round(Number(meta.width || 512))))
  const canvasHeight = Math.max(256, Math.min(2048, Math.round(Number(meta.height || 512))))
  const originX = canvasWidth / 2
  const originY = Math.round(canvasHeight * 0.85)
  const warnings = []
  const unsupportedFeatures = []

  const rawBones = Array.isArray(skeletonJson.bones) && skeletonJson.bones.length
    ? skeletonJson.bones
    : [{ name: 'root' }]
  const bones = rawBones.map((bone, idx) => ({
    id: String(bone.name || `bone_${idx}`),
    parentId: bone.parent ? String(bone.parent) : null,
    x: idx === 0 && !bone.parent ? originX + Number(bone.x || 0) : Number(bone.x || 0),
    y: idx === 0 && !bone.parent ? originY - Number(bone.y || 0) : -Number(bone.y || 0),
    rotation: -Number(bone.rotation || 0),
    scaleX: Number(bone.scaleX ?? 1),
    scaleY: Number(bone.scaleY ?? 1),
    length: Math.max(0, Number(bone.length || 0))
  }))
  const boneSet = new Set(bones.map((b) => b.id))
  const bindWorld = computeBindWorldMatrices(bones)

  if (Array.isArray(skeletonJson.transform) && skeletonJson.transform.length) unsupportedFeatures.push('transform-constraints')
  if (Array.isArray(skeletonJson.path) && skeletonJson.path.length) unsupportedFeatures.push('path-constraints')

  const ikConstraints = (Array.isArray(skeletonJson.ik) ? skeletonJson.ik : [])
    .filter((ik) => Array.isArray(ik.bones) && ik.bones.length === 2 && boneSet.has(ik.bones[0]) && boneSet.has(ik.bones[1]))
    .map((ik, i) => ({
      id: String(ik.name || `ik_${i}`),
      bones: [ik.bones[0], ik.bones[1]],
      targetBoneId: boneSet.has(ik.target) ? ik.target : undefined,
      targetX: originX,
      targetY: originY,
      bendDirection: ik.bendPositive === false ? 1 : -1,
      mix: Number(ik.mix ?? 1)
    }))

  const { slotMap: slotAttachments, skinsCount } = normalizeAttachmentMap(skeletonJson.skins)
  const defaultPage = atlas.pages[0] || { name: 'atlas.png', width: 512, height: 512 }
  const parts = []
  const rawSlots = Array.isArray(skeletonJson.slots) ? skeletonJson.slots : []
  let importedWeightedMeshes = 0

  rawSlots.forEach((slot, idx) => {
    const slotName = String(slot.name || `slot_${idx}`)
    const attachments = slotAttachments.get(slotName) || {}
    const attachmentName = slot.attachment || Object.keys(attachments)[0]
    const attachment = (attachmentName && attachments[attachmentName]) || {}
    if (attachment.type && !['region', 'mesh', 'weightedmesh'].includes(attachment.type)) {
      warnings.push(`Slot "${slotName}" uses unsupported attachment type "${attachment.type}"; approximated as region`)
    }
    const regionKey = attachment.path || attachment.name || attachmentName || slotName
    const lookup = pageByRegion.get(regionKey)
    const page = lookup?.page || defaultPage
    const imageRel = (atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), page.name) : page.name)
    const parentBoneId = boneSet.has(slot.bone) ? slot.bone : bones[0].id
    const parentMatrix = bindWorld.get(parentBoneId) || [1, 0, 0, 1, 0, 0]

    let geom = null
    if (attachment.type === 'mesh' || attachment.type === 'weightedmesh') {
      geom = buildMeshAttachment({
        attachment,
        region: lookup?.region,
        page,
        bones,
        bindWorld,
        parentBoneId
      })
      if (geom?.isWeighted) {
        importedWeightedMeshes += 1
      } else if (!geom) {
        warnings.push(`Slot "${slotName}" mesh attachment "${attachmentName}" was incomplete; approximated as region`)
      }
    }
    if (!geom) {
      geom = buildRegionMesh({ attachment, region: lookup?.region, page, boneMatrix: parentMatrix })
    }
    const boneWeights = geom.boneWeights || Array.from(
      { length: geom.vertices.length / 2 },
      () => [{ boneId: parentBoneId, weight: 1 }]
    )
    parts.push({
      id: slotName,
      slot: slotName,
      image: imageRel,
      zIndex: idx,
      opacity: 1,
      visible: Boolean(slot.attachment),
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

  const animations = {}
  for (const [animName, animData] of Object.entries(skeletonJson.animations || {})) {
    let maxTimeSec = 0
    const boneTracks = {}
    for (const [boneName, channels] of Object.entries(animData?.bones || {})) {
      if (!boneSet.has(boneName)) continue
      const track = {}
      if (Array.isArray(channels.rotate)) {
        track.rotate = channels.rotate.map((kf) => {
          const t = Number(kf.time || 0)
          if (t > maxTimeSec) maxTimeSec = t
          return { timeMs: Math.round(t * 1000), angle: -Number(kf.value ?? kf.angle ?? 0) }
        })
      }
      if (Array.isArray(channels.translate)) {
        track.translate = channels.translate.map((kf) => {
          const t = Number(kf.time || 0)
          if (t > maxTimeSec) maxTimeSec = t
          return { timeMs: Math.round(t * 1000), x: Number(kf.x || 0), y: -Number(kf.y || 0) }
        })
      }
      if (Array.isArray(channels.scale)) {
        track.scale = channels.scale.map((kf) => {
          const t = Number(kf.time || 0)
          if (t > maxTimeSec) maxTimeSec = t
          return { timeMs: Math.round(t * 1000), x: Number(kf.x ?? 1), y: Number(kf.y ?? 1) }
        })
      }
      boneTracks[boneName] = track
    }
    animations[animName] = {
      durationMs: Math.max(500, Math.round(maxTimeSec * 1000) || 1500),
      loop: true,
      bones: boneTracks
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
    parts,
    physics: [],
    expressions: { normal: { parameters: {} } },
    animations,
    hitAreas: [{ id: 'body', x: 0, y: 0, width: canvasWidth, height: canvasHeight }]
  })

  return {
    rig,
    interopReport: {
      sourceVersion: String(meta.spine || 'unknown'),
      importedBones: bones.length,
      importedParts: parts.length,
      importedIk: ikConstraints.length,
      importedWeightedMeshes,
      rotatedRegions,
      skinsCount,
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
