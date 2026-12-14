const path = require('path')
const { normalizeRigDocument } = require('./rig-schema.cjs')

const parsePair = (raw) => String(raw || '')
  .split(',')
  .map((part) => Number(part.trim()))
  .filter((value) => Number.isFinite(value))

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
      currentRegion.rotate = val === 'true' || Number(val) === 90
    }
  }
  flushRegion()
  return { pages }
}

const normalizeAttachmentMap = (skins) => {
  const result = new Map()
  if (Array.isArray(skins)) {
    const defaultSkin = skins.find((s) => s?.name === 'default') || skins[0]
    if (defaultSkin?.attachments && typeof defaultSkin.attachments === 'object') {
      for (const [slotName, entries] of Object.entries(defaultSkin.attachments)) {
        result.set(slotName, entries || {})
      }
    }
    return result
  }
  if (skins && typeof skins === 'object') {
    const defaultSkin = skins.default || Object.values(skins)[0]
    if (defaultSkin && typeof defaultSkin === 'object') {
      for (const [slotName, entries] of Object.entries(defaultSkin)) {
        result.set(slotName, entries || {})
      }
    }
  }
  return result
}

const buildRegionMesh = ({ attachment, region, page, anchorX, anchorY }) => {
  const width = Number(attachment.width || region?.origWidth || region?.width || 64)
  const height = Number(attachment.height || region?.origHeight || region?.height || 64)
  const cx = Number(attachment.x || 0)
  const cy = -Number(attachment.y || 0)
  const halfW = (width * Number(attachment.scaleX ?? 1)) / 2
  const halfH = (height * Number(attachment.scaleY ?? 1)) / 2
  const rotRad = (-Number(attachment.rotation || 0) * Math.PI) / 180
  const cos = Math.cos(rotRad)
  const sin = Math.sin(rotRad)
  const rotatePt = (lx, ly) => [
    anchorX + cx + (lx * cos - ly * sin),
    anchorY + cy + (lx * sin + ly * cos)
  ]
  const p0 = rotatePt(-halfW, -halfH)
  const p1 = rotatePt(halfW, -halfH)
  const p2 = rotatePt(halfW, halfH)
  const p3 = rotatePt(-halfW, halfH)

  const pageW = Math.max(1, page?.width || region?.width || width)
  const pageH = Math.max(1, page?.height || region?.height || height)
  const u0 = (region?.x || 0) / pageW
  const v0 = (region?.y || 0) / pageH
  const u1 = ((region?.x || 0) + (region?.width || pageW)) / pageW
  const v1 = ((region?.y || 0) + (region?.height || pageH)) / pageH

  return {
    width,
    height,
    x: anchorX + cx,
    y: anchorY + cy,
    vertices: [...p0, ...p1, ...p2, ...p3],
    uvs: [u0, v0, u1, v0, u1, v1, u0, v1],
    triangles: [0, 1, 2, 0, 2, 3]
  }
}

const importSpineToOpenRig = ({ skeletonJson, atlasText, atlasDirRelative = '' } = {}) => {
  if (!skeletonJson || typeof skeletonJson !== 'object') {
    throw new Error('Spine skeletonJson object is required')
  }
  const atlas = parseSpineAtlas(atlasText || '')
  const pageByRegion = new Map()
  for (const page of atlas.pages) {
    for (const region of page.regions) pageByRegion.set(region.name, { page, region })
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

  const slotAttachments = normalizeAttachmentMap(skeletonJson.skins)
  const defaultPage = atlas.pages[0] || { name: 'atlas.png', width: 512, height: 512 }
  const parts = []
  const rawSlots = Array.isArray(skeletonJson.slots) ? skeletonJson.slots : []

  rawSlots.forEach((slot, idx) => {
    const slotName = String(slot.name || `slot_${idx}`)
    const attachmentName = slot.attachment || Object.keys(slotAttachments.get(slotName) || {})[0]
    const attachments = slotAttachments.get(slotName) || {}
    const attachment = (attachmentName && attachments[attachmentName]) || {}
    if (attachment.type && !['region', 'mesh', 'weightedmesh'].includes(attachment.type)) {
      warnings.push(`Slot "${slotName}" uses unsupported attachment type "${attachment.type}"; approximated as region`)
    }
    const regionKey = attachment.path || attachment.name || attachmentName || slotName
    const lookup = pageByRegion.get(regionKey)
    const page = lookup?.page || defaultPage
    const imageRel = (atlasDirRelative ? path.posix.join(atlasDirRelative.replace(/\\/g, '/'), page.name) : page.name)
    const parentBoneId = boneSet.has(slot.bone) ? slot.bone : bones[0].id
    const geom = buildRegionMesh({ attachment, region: lookup?.region, page, anchorX: 0, anchorY: 0 })
    const boneWeights = [[{ boneId: parentBoneId, weight: 1 }], [{ boneId: parentBoneId, weight: 1 }], [{ boneId: parentBoneId, weight: 1 }], [{ boneId: parentBoneId, weight: 1 }]]
    parts.push({
      id: slotName,
      slot: slotName,
      image: imageRel,
      zIndex: idx,
      opacity: 1,
      visible: Boolean(slot.attachment),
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
