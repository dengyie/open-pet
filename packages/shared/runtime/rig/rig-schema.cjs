const RIG_SCHEMA_VERSION = 1
const RIG_FORMAT = 'openpet-rig-v1'
const RIG_TYPES = new Set(['live2d-open', 'skeleton-spine'])
const BLEND_MODES = new Set(['normal', 'multiply', 'screen', 'add'])
const ANIMATION_INTERPOLATIONS = new Set(['linear', 'ease-in-out', 'ease-in', 'ease-out', 'step', 'bezier'])
const ANIMATION_LAYERS = new Set(['base', 'overlay', 'additive'])
const BONE_INHERIT_MODES = new Set(['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection'])
const PATH_POSITION_MODES = new Set(['fixed', 'percent'])
const PATH_SPACING_MODES = new Set(['length', 'fixed', 'percent', 'proportional'])
const PATH_ROTATE_MODES = new Set(['tangent', 'chain', 'chainScale'])

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const normalizeColorRgba = (raw, fieldLabel) => {
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw) || raw.length !== 4) {
    throw new Error(`${fieldLabel} must be a 4-element RGBA array`)
  }
  const out = new Array(4)
  for (let i = 0; i < 4; i += 1) {
    const val = raw[i]
    if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
      throw new Error(`${fieldLabel}[${i}] must be a finite number`)
    }
    const num = Number(val)
    if (!Number.isFinite(num)) {
      throw new Error(`${fieldLabel}[${i}] must be a finite number`)
    }
    out[i] = Math.min(1, Math.max(0, num))
  }
  return out
}

/**
 * Validates, trims, and deduplicates an array of non-empty string IDs.
 * @param {unknown} rawList
 * @param {string} fieldLabel
 * @param {Set<string>|null} [allowedSet]
 * @returns {string[]|undefined}
 */
const normalizeStringIdList = (rawList, fieldLabel, allowedSet = null) => {
  if (rawList === undefined || rawList === null) return undefined
  if (!Array.isArray(rawList)) {
    throw new Error(`${fieldLabel} must be an array`)
  }
  const seen = new Set()
  const out = []
  for (let idx = 0; idx < rawList.length; idx += 1) {
    const entry = rawList[idx]
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new Error(`${fieldLabel}[${idx}] must be a non-empty string`)
    }
    const trimmed = entry.trim()
    if (allowedSet && !allowedSet.has(trimmed)) {
      throw new Error(`${fieldLabel} references missing entry "${trimmed}"`)
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
  }
  return out
}

const assertSafeRelativeAssetPath = (value, fieldName) => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${fieldName} must be a non-empty relative path`)
  }
  const normalized = value.replace(/\\/g, '/').trim()
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  ) {
    throw new Error(`${fieldName} must stay within the pack root`)
  }
  return normalized
}

const normalizeParameter = (param, index) => {
  if (!isPlainObject(param) || typeof param.id !== 'string' || !param.id.trim()) {
    throw new Error(`parameters[${index}].id must be a non-empty string`)
  }
  const min = Number(param.min ?? -1)
  const max = Number(param.max ?? 1)
  const defaultValue = Number(param.default ?? 0)
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(defaultValue) || min > max) {
    throw new Error(`parameters[${index}] range is invalid`)
  }
  const clampedDefault = Math.min(Math.max(defaultValue, min), max)
  return {
    id: param.id.trim(),
    label: typeof param.label === 'string' && param.label.trim() ? param.label.trim() : param.id.trim(),
    min,
    default: clampedDefault,
    max
  }
}

const normalizeBone = (bone, index) => {
  if (!isPlainObject(bone) || typeof bone.id !== 'string' || !bone.id.trim()) {
    throw new Error(`bones[${index}].id must be a non-empty string`)
  }
  const hasShearX = bone.shearX !== undefined && bone.shearX !== null && bone.shearX !== '' && typeof bone.shearX !== 'boolean'
  const hasShearY = bone.shearY !== undefined && bone.shearY !== null && bone.shearY !== '' && typeof bone.shearY !== 'boolean'
  const shearX = hasShearX ? Number(bone.shearX) : 0
  const shearY = hasShearY ? Number(bone.shearY) : 0
  const rawInherit = typeof bone.inherit === 'string' ? bone.inherit.trim() : ''
  const inherit = rawInherit && BONE_INHERIT_MODES.has(rawInherit) && rawInherit !== 'normal' ? rawInherit : ''
  return {
    id: bone.id.trim(),
    parentId: typeof bone.parentId === 'string' && bone.parentId.trim() ? bone.parentId.trim() : null,
    x: isFiniteNumber(Number(bone.x ?? 0)) ? Number(bone.x ?? 0) : 0,
    y: isFiniteNumber(Number(bone.y ?? 0)) ? Number(bone.y ?? 0) : 0,
    rotation: isFiniteNumber(Number(bone.rotation ?? 0)) ? Number(bone.rotation ?? 0) : 0,
    scaleX: isFiniteNumber(Number(bone.scaleX ?? 1)) ? Number(bone.scaleX ?? 1) : 1,
    scaleY: isFiniteNumber(Number(bone.scaleY ?? 1)) ? Number(bone.scaleY ?? 1) : 1,
    ...(isFiniteNumber(shearX) && shearX !== 0 ? { shearX } : {}),
    ...(isFiniteNumber(shearY) && shearY !== 0 ? { shearY } : {}),
    ...(inherit ? { inherit } : {}),
    length: Math.max(0, isFiniteNumber(Number(bone.length ?? 0)) ? Number(bone.length ?? 0) : 0)
  }
}

const assertAcyclicBones = (bones) => {
  const byId = new Map(bones.map((bone) => [bone.id, bone]))
  if (byId.size !== bones.length) throw new Error('rig bones must have unique ids')
  for (const bone of bones) {
    if (bone.parentId && !byId.has(bone.parentId)) {
      throw new Error(`bone "${bone.id}" references missing parent "${bone.parentId}"`)
    }
    const visited = new Set([bone.id])
    let cursor = bone.parentId
    while (cursor) {
      if (visited.has(cursor)) throw new Error(`bone hierarchy cycle detected at "${cursor}"`)
      visited.add(cursor)
      cursor = byId.get(cursor)?.parentId || null
    }
  }
}

const normalizeMesh = (mesh, partId, boneIds) => {
  if (mesh == null) return null
  if (!isPlainObject(mesh)) throw new Error(`part(${partId}).mesh must be an object`)
  const vertices = Array.isArray(mesh.vertices) ? mesh.vertices.map(Number) : []
  const uvs = Array.isArray(mesh.uvs) ? mesh.uvs.map(Number) : []
  const triangles = Array.isArray(mesh.triangles) ? mesh.triangles.map(Number) : []
  if (vertices.length < 6 || vertices.length % 2 !== 0 || vertices.some((n) => !Number.isFinite(n))) {
    throw new Error(`part(${partId}).mesh.vertices must contain finite xy pairs`)
  }
  const vertexCount = vertices.length / 2
  if (uvs.length !== vertices.length || uvs.some((n) => !Number.isFinite(n))) {
    throw new Error(`part(${partId}).mesh.uvs must match vertices length`)
  }
  if (triangles.length < 3 || triangles.length % 3 !== 0 || triangles.some((i) => !Number.isInteger(i) || i < 0 || i >= vertexCount)) {
    throw new Error(`part(${partId}).mesh.triangles contain out-of-range vertex index`)
  }
  let boneWeights = null
  if (Array.isArray(mesh.boneWeights)) {
    if (mesh.boneWeights.length !== vertexCount) {
      throw new Error(`part(${partId}).mesh.boneWeights must match vertex count`)
    }
    boneWeights = mesh.boneWeights.map((influences, vIdx) => {
      if (!Array.isArray(influences)) throw new Error(`part(${partId}).mesh.boneWeights[${vIdx}] must be an array`)
      return influences.map((entry) => {
        if (!boneIds.has(entry?.boneId)) {
          throw new Error(`part(${partId}) references missing bone "${entry?.boneId}"`)
        }
        const weight = Number(entry.weight)
        if (!Number.isFinite(weight) || weight < 0) {
          throw new Error(`part(${partId}) has invalid bone weight`)
        }
        return { boneId: entry.boneId, weight }
      })
    })
  }
  return { vertices, uvs, triangles, ...(boneWeights ? { boneWeights } : {}) }
}

const normalizeWarpGrid = (warpGrid, partId, deformerIdx) => {
  if (!isPlainObject(warpGrid)) {
    throw new Error(`part(${partId}).deformers[${deformerIdx}].warpGrid must be an object`)
  }
  const cols = Number(warpGrid.cols)
  const rows = Number(warpGrid.rows)
  if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1) {
    throw new Error(`part(${partId}).deformers[${deformerIdx}].warpGrid cols and rows must be integers >= 1`)
  }
  if (!isPlainObject(warpGrid.bounds)) {
    throw new Error(`part(${partId}).deformers[${deformerIdx}].warpGrid.bounds must be an object`)
  }
  const bx = Number(warpGrid.bounds.x)
  const by = Number(warpGrid.bounds.y)
  const bw = Number(warpGrid.bounds.width)
  const bh = Number(warpGrid.bounds.height)
  if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bw) || bw <= 0 || !Number.isFinite(bh) || bh <= 0) {
    throw new Error(`part(${partId}).deformers[${deformerIdx}].warpGrid.bounds is invalid`)
  }
  const expectedLength = (cols + 1) * (rows + 1) * 2
  if (!Array.isArray(warpGrid.deltas) || warpGrid.deltas.length !== expectedLength) {
    throw new Error(`part(${partId}).deformers[${deformerIdx}].warpGrid.deltas length must be ${expectedLength}`)
  }
  const deltas = warpGrid.deltas.map((rawVal, dIdx) => {
    const val = typeof rawVal === 'number' ? rawVal : Number(rawVal)
    if (rawVal === null || rawVal === '' || typeof rawVal === 'boolean' || !Number.isFinite(val)) {
      throw new Error(`part(${partId}).deformers[${deformerIdx}].warpGrid.deltas[${dIdx}] must be a finite number`)
    }
    return val
  })
  return {
    cols,
    rows,
    bounds: { x: bx, y: by, width: bw, height: bh },
    deltas
  }
}

const normalizeDeformerPayload = (pt, partId, idx, vertexCount, labelPrefix = 'point') => {
  const normalizedPoint = {
    offsetX: Number(pt.offsetX ?? 0) || 0,
    offsetY: Number(pt.offsetY ?? 0) || 0,
    scaleX: isFiniteNumber(Number(pt.scaleX ?? 1)) ? Number(pt.scaleX ?? 1) : 1,
    scaleY: isFiniteNumber(Number(pt.scaleY ?? 1)) ? Number(pt.scaleY ?? 1) : 1,
    rotation: Number(pt.rotation ?? 0) || 0
  }
  if (Array.isArray(pt.vertexDeltas)) {
    if (vertexCount && pt.vertexDeltas.length !== vertexCount * 2) {
      throw new Error(`part(${partId}).deformers[${idx}].vertexDeltas length mismatch`)
    }
    normalizedPoint.vertexDeltas = pt.vertexDeltas.map((n) => Number(n) || 0)
  }
  if (pt.warpGrid !== undefined && pt.warpGrid !== null) {
    normalizedPoint.warpGrid = normalizeWarpGrid(pt.warpGrid, partId, idx)
  }
  if (pt.opacity !== undefined && pt.opacity !== null) {
    if (pt.opacity === '' || typeof pt.opacity === 'boolean' || !Number.isFinite(Number(pt.opacity))) {
      throw new Error(`part(${partId}).deformers[${idx}] ${labelPrefix}.opacity must be a finite number`)
    }
    normalizedPoint.opacity = Math.min(1, Math.max(0, Number(pt.opacity)))
  }
  if (pt.zIndexOffset !== undefined && pt.zIndexOffset !== null) {
    if (pt.zIndexOffset === '' || typeof pt.zIndexOffset === 'boolean' || !Number.isFinite(Number(pt.zIndexOffset))) {
      throw new Error(`part(${partId}).deformers[${idx}] ${labelPrefix}.zIndexOffset must be a finite number`)
    }
    normalizedPoint.zIndexOffset = Math.min(100, Math.max(-100, Number(pt.zIndexOffset)))
  }
  const multiplyColor = normalizeColorRgba(pt.multiplyColor, `part(${partId}).deformers[${idx}] ${labelPrefix}.multiplyColor`)
  if (multiplyColor) normalizedPoint.multiplyColor = multiplyColor
  const screenColor = normalizeColorRgba(pt.screenColor, `part(${partId}).deformers[${idx}] ${labelPrefix}.screenColor`)
  if (screenColor) normalizedPoint.screenColor = screenColor
  return normalizedPoint
}

const normalizeDeformers = (deformers, partId, paramIds, vertexCount) => {
  if (!Array.isArray(deformers)) return []
  return deformers.map((deformer, idx) => {
    if (Array.isArray(deformer?.parameterIds)) {
      if (deformer.parameterIds.length !== 2) {
        throw new Error(`part(${partId}).deformers[${idx}].parameterIds must contain exactly 2 parameter ids`)
      }
      const [paramX, paramY] = deformer.parameterIds
      if (typeof paramX !== 'string' || typeof paramY !== 'string' || !paramIds.has(paramX) || !paramIds.has(paramY)) {
        throw new Error(`part(${partId}).deformers[${idx}].parameterIds references missing parameter`)
      }
      if (paramX === paramY) {
        throw new Error(`part(${partId}).deformers[${idx}].parameterIds must reference 2 distinct parameters`)
      }
      if (!Array.isArray(deformer.gridPoints) || deformer.gridPoints.length < 4) {
        throw new Error(`part(${partId}).deformers[${idx}].gridPoints must contain at least 4 points`)
      }
      const xs = new Set()
      const ys = new Set()
      const coordKeys = new Set()
      const gridPoints = deformer.gridPoints.map((pt, gIdx) => {
        if (!isPlainObject(pt)) {
          throw new Error(`part(${partId}).deformers[${idx}].gridPoints[${gIdx}] must be an object`)
        }
        if (pt.x === null || pt.x === undefined || pt.x === '' || typeof pt.x === 'boolean' ||
            pt.y === null || pt.y === undefined || pt.y === '' || typeof pt.y === 'boolean') {
          throw new Error(`part(${partId}).deformers[${idx}].gridPoints[${gIdx}] x/y must be finite numbers`)
        }
        const x = Number(pt.x)
        const y = Number(pt.y)
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          throw new Error(`part(${partId}).deformers[${idx}].gridPoints[${gIdx}] x/y must be finite numbers`)
        }
        const key = `${x},${y}`
        if (coordKeys.has(key)) {
          throw new Error(`part(${partId}).deformers[${idx}].gridPoints has duplicate coordinate (${key})`)
        }
        coordKeys.add(key)
        xs.add(x)
        ys.add(y)
        return {
          x,
          y,
          ...normalizeDeformerPayload(pt, partId, idx, vertexCount, `gridPoints[${gIdx}]`)
        }
      })
      if (xs.size < 2 || ys.size < 2) {
        throw new Error(`part(${partId}).deformers[${idx}].gridPoints must span at least 2 distinct x and 2 distinct y coordinates`)
      }
      gridPoints.sort((a, b) => (a.y - b.y) || (a.x - b.x))
      return {
        parameterIds: [paramX, paramY],
        gridPoints
      }
    }

    if (!paramIds.has(deformer?.parameterId)) {
      throw new Error(`part(${partId}).deformers[${idx}] references missing parameter "${deformer?.parameterId}"`)
    }
    const points = Array.isArray(deformer.points) ? deformer.points : []
    return {
      parameterId: deformer.parameterId,
      points: points
        .map((pt) => {
          const value = Number(pt?.value)
          if (!Number.isFinite(value)) throw new Error(`part(${partId}).deformers[${idx}] point.value must be finite`)
          return {
            value,
            ...normalizeDeformerPayload(pt, partId, idx, vertexCount, 'point')
          }
        })
        .sort((a, b) => a.value - b.value)
    }
  })
}

const normalizePart = (part, index, boneIds, paramIds) => {
  if (!isPlainObject(part) || typeof part.id !== 'string' || !part.id.trim()) {
    throw new Error(`parts[${index}].id must be a non-empty string`)
  }
  const id = part.id.trim()
  const image = assertSafeRelativeAssetPath(part.image, `parts[${index}].image`)
  const width = Number(part.width)
  const height = Number(part.height)
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error(`part(${id}) width and height must be positive numbers`)
  }
  const parentBoneId = typeof part.parentBoneId === 'string' && part.parentBoneId.trim() ? part.parentBoneId.trim() : null
  if (parentBoneId && !boneIds.has(parentBoneId)) {
    throw new Error(`part(${id}) references missing parentBoneId "${parentBoneId}"`)
  }
  let blendMode = 'normal'
  if (part.blendMode !== undefined && part.blendMode !== null) {
    if (typeof part.blendMode !== 'string' || !BLEND_MODES.has(part.blendMode.trim())) {
      throw new Error(`part(${id}).blendMode is unsupported: ${part.blendMode}`)
    }
    blendMode = part.blendMode.trim()
  }
  const clippingMask = normalizeStringIdList(part.clippingMask, `part(${id}).clippingMask`)
  const invertedMask = part.invertedMask === true
  const multiplyColor = normalizeColorRgba(part.multiplyColor, `part(${id}).multiplyColor`, [1, 1, 1, 1])
  const screenColor = normalizeColorRgba(part.screenColor, `part(${id}).screenColor`, [0, 0, 0, 0])
  const mesh = normalizeMesh(part.mesh, id, boneIds)
  const vertexCount = mesh ? mesh.vertices.length / 2 : 0
  const attachment = typeof part.attachment === 'string' && part.attachment.trim() && !FORBIDDEN_KEYS.has(part.attachment.trim())
    ? part.attachment.trim()
    : undefined
  let attachments
  if (part.attachments !== undefined && part.attachments !== null) {
    if (!isPlainObject(part.attachments)) {
      throw new Error(`part(${id}).attachments must be an object`)
    }
    const nextAtts = {}
    let attCount = 0
    for (const [attKey, attVal] of Object.entries(part.attachments)) {
      if (attCount >= 32) break
      const safeAttKey = typeof attKey === 'string' ? attKey.trim() : ''
      if (!safeAttKey || FORBIDDEN_KEYS.has(safeAttKey) || !isPlainObject(attVal)) continue
      const attImage = assertSafeRelativeAssetPath(attVal.image, `part(${id}).attachments.${safeAttKey}.image`)
      const attW = Number(attVal.width)
      const attH = Number(attVal.height)
      if (!Number.isFinite(attW) || attW <= 0 || !Number.isFinite(attH) || attH <= 0) {
        throw new Error(`part(${id}).attachments.${safeAttKey} width and height must be positive numbers`)
      }
      const attMesh = normalizeMesh(attVal.mesh, `${id}:att:${safeAttKey}`, boneIds)
      nextAtts[safeAttKey] = {
        image: attImage,
        width: attW,
        height: attH,
        ...(attMesh ? { mesh: attMesh } : {})
      }
      attCount += 1
    }
    if (attCount > 0) attachments = nextAtts
  }
  return {
    id,
    slot: typeof part.slot === 'string' && part.slot.trim() ? part.slot.trim() : id,
    ...(attachment ? { attachment } : {}),
    ...(attachments ? { attachments } : {}),
    image,
    zIndex: Number(part.zIndex ?? index) || 0,
    opacity: Math.min(1, Math.max(0, isFiniteNumber(Number(part.opacity ?? 1)) ? Number(part.opacity ?? 1) : 1)),
    visible: part.visible !== false,
    blendMode,
    ...(clippingMask && clippingMask.length > 0 ? { clippingMask } : {}),
    ...(invertedMask ? { invertedMask: true } : {}),
    ...(part.maskOnly === true ? { maskOnly: true } : {}),
    ...(multiplyColor ? { multiplyColor } : {}),
    ...(screenColor ? { screenColor } : {}),
    parentBoneId,
    x: Number(part.x ?? 0) || 0,
    y: Number(part.y ?? 0) || 0,
    pivotX: Number(part.pivotX ?? 0.5) ?? 0.5,
    pivotY: Number(part.pivotY ?? 0.5) ?? 0.5,
    width,
    height,
    ...(mesh ? { mesh } : {}),
    deformers: normalizeDeformers(part.deformers, id, paramIds, vertexCount)
  }
}

const normalizeRigDocument = (rawRig) => {
  if (!isPlainObject(rawRig)) throw new Error('rig document must be an object')
  if (Number(rawRig.schemaVersion ?? RIG_SCHEMA_VERSION) !== RIG_SCHEMA_VERSION) {
    throw new Error(`unsupported rig schemaVersion: ${rawRig.schemaVersion}`)
  }
  if ((rawRig.format || RIG_FORMAT) !== RIG_FORMAT) {
    throw new Error(`unsupported rig format: ${rawRig.format}`)
  }
  const rigType = rawRig.rigType || 'live2d-open'
  if (!RIG_TYPES.has(rigType)) {
    throw new Error(`unsupported rigType: ${rigType}`)
  }
  const canvasWidth = Number(rawRig.canvas?.width)
  const canvasHeight = Number(rawRig.canvas?.height)
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0 || canvasWidth > 4096 ||
      !Number.isFinite(canvasHeight) || canvasHeight <= 0 || canvasHeight > 4096) {
    throw new Error('rig.canvas width/height must be positive numbers <= 4096')
  }

  const parameters = (Array.isArray(rawRig.parameters) ? rawRig.parameters : []).map(normalizeParameter)
  const paramIds = new Set(parameters.map((p) => p.id))
  if (paramIds.size !== parameters.length) throw new Error('rig parameters must have unique ids')

  const bones = (Array.isArray(rawRig.bones) ? rawRig.bones : []).map(normalizeBone)
  assertAcyclicBones(bones)
  const boneIds = new Set(bones.map((b) => b.id))

  const parts = (Array.isArray(rawRig.parts) ? rawRig.parts : []).map((part, i) => normalizePart(part, i, boneIds, paramIds))
  if (!parts.length) throw new Error('rig must include at least one part')
  if (new Set(parts.map((p) => p.id)).size !== parts.length) throw new Error('rig parts must have unique ids')

  const clampSignedMix = (raw, fallback) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return fallback
    const num = Number(raw)
    return Number.isFinite(num) ? Math.min(2, Math.max(-2, num)) : fallback
  }
  const normalizeOrder = (raw) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return undefined
    const num = Number(raw)
    return Number.isFinite(num) ? Math.trunc(num) : undefined
  }
  const isOptFinite = (raw) => raw !== undefined && raw !== null && raw !== '' && typeof raw !== 'boolean' && Number.isFinite(Number(raw))

  const ikConstraints = (Array.isArray(rawRig.ikConstraints) ? rawRig.ikConstraints : []).map((ik, i) => {
    if (!isPlainObject(ik) || typeof ik.id !== 'string' || !ik.id.trim()) {
      throw new Error(`ikConstraints[${i}].id must be a non-empty string`)
    }
    if (!Array.isArray(ik.bones) || (ik.bones.length !== 1 && ik.bones.length !== 2) || !ik.bones.every((b) => boneIds.has(b))) {
      throw new Error(`ikConstraints[${i}].bones must reference 1 or 2 existing bones`)
    }
    if (ik.targetBoneId && !boneIds.has(ik.targetBoneId)) {
      throw new Error(`ikConstraints[${i}].targetBoneId references missing bone "${ik.targetBoneId}"`)
    }
    let ikSkins
    if (Array.isArray(ik.skins) && ik.skins.length > 0) {
      const normalizedIkSkins = normalizeStringIdList(ik.skins, `ikConstraints[${i}].skins`) || []
      const safeIkSkins = normalizedIkSkins.filter((s) => !FORBIDDEN_KEYS.has(s)).slice(0, 32)
      if (safeIkSkins.length > 0) ikSkins = safeIkSkins
    }
    const ikOrder = normalizeOrder(ik.order)
    return {
      id: ik.id.trim(),
      bones: ik.bones.slice(),
      targetX: Number(ik.targetX ?? 0) || 0,
      targetY: Number(ik.targetY ?? 0) || 0,
      ...(ik.targetBoneId ? { targetBoneId: ik.targetBoneId } : {}),
      bendDirection: Number(ik.bendDirection) === -1 ? -1 : 1,
      mix: Math.min(1, Math.max(0, isFiniteNumber(Number(ik.mix ?? 1)) ? Number(ik.mix ?? 1) : 1)),
      ...(ik.compress === true ? { compress: true } : {}),
      ...(ik.stretch === true ? { stretch: true } : {}),
      ...(ik.uniform === true ? { uniform: true } : {}),
      ...(isOptFinite(ik.softness) && Number(ik.softness) > 0
        ? { softness: Number(ik.softness) }
        : {}),
      ...(ikOrder !== undefined ? { order: ikOrder } : {}),
      ...(ikSkins ? { skins: ikSkins } : {})
    }
  })

  const physics = (Array.isArray(rawRig.physics) ? rawRig.physics : []).map((chain, i) => {
    if (!isPlainObject(chain) || typeof chain.id !== 'string' || !chain.id.trim()) {
      throw new Error(`physics[${i}].id must be a non-empty string`)
    }
    if (chain.boneId && !boneIds.has(chain.boneId)) {
      throw new Error(`physics[${i}].boneId references missing bone "${chain.boneId}"`)
    }
    const normalizedBoneIds = normalizeStringIdList(chain.boneIds, `physics[${i}].boneIds`, boneIds) || []
    let physicsSkins
    if (Array.isArray(chain.skins) && chain.skins.length > 0) {
      const normalizedPhysSkins = normalizeStringIdList(chain.skins, `physics[${i}].skins`) || []
      const safePhysSkins = normalizedPhysSkins.filter((s) => !FORBIDDEN_KEYS.has(s)).slice(0, 32)
      if (safePhysSkins.length > 0) physicsSkins = safePhysSkins
    }
    let segments = 1
    if (chain.segments !== undefined && chain.segments !== null) {
      const parsedSegments = Number(chain.segments)
      if (!Number.isInteger(parsedSegments) || parsedSegments < 1) {
        throw new Error(`physics[${i}].segments must be an integer >= 1`)
      }
      segments = parsedSegments
    }
    let windScale = 0
    if (chain.windScale !== undefined && chain.windScale !== null) {
      const parsedWindScale = Number(chain.windScale)
      if (chain.windScale === '' || typeof chain.windScale === 'boolean' || !Number.isFinite(parsedWindScale) || parsedWindScale < 0) {
        throw new Error(`physics[${i}].windScale must be a finite number >= 0`)
      }
      windScale = parsedWindScale
    }
    const physOrder = normalizeOrder(chain.order)
    const isSpine42Phys = chain.mode === 'spine42'
    return {
      id: chain.id.trim(),
      ...(isSpine42Phys ? { mode: 'spine42' } : {}),
      ...(physOrder !== undefined ? { order: physOrder } : {}),
      ...(chain.boneId ? { boneId: chain.boneId } : {}),
      ...(normalizedBoneIds.length > 0 ? { boneIds: normalizedBoneIds } : {}),
      ...(chain.partId ? { partId: String(chain.partId) } : {}),
      inputParams: Array.isArray(chain.inputParams) ? chain.inputParams.map((item) => ({
        id: String(item.id || ''),
        weight: Number(item.weight ?? 1) || 0
      })) : [],
      segments,
      windScale,
      stiffness: Math.max(1, Number(chain.stiffness ?? 22) || 22),
      damping: Math.max(0.05, Math.min(1, Number(chain.damping ?? 0.35) || 0.35)),
      maxAngleDeg: Math.max(1, Math.min(85, Number(chain.maxAngleDeg ?? 25) || 25)),
      gravity: Number(chain.gravity ?? 1) || 1,
      ...(isOptFinite(chain.x) ? { x: Number(chain.x) } : {}),
      ...(isOptFinite(chain.y) ? { y: Number(chain.y) } : {}),
      ...(isOptFinite(chain.rotate) ? { rotate: Number(chain.rotate) } : {}),
      ...(isOptFinite(chain.scaleX) ? { scaleX: Number(chain.scaleX) } : {}),
      ...(isOptFinite(chain.shearX) ? { shearX: Number(chain.shearX) } : {}),
      ...(isOptFinite(chain.inertia) ? { inertia: Number(chain.inertia) } : {}),
      ...(isOptFinite(chain.strength) ? { strength: Number(chain.strength) } : {}),
      ...(isOptFinite(chain.massInverse) ? { massInverse: Number(chain.massInverse) } : {}),
      ...(isOptFinite(chain.wind) ? { wind: Number(chain.wind) } : {}),
      ...(isOptFinite(chain.mix) ? { mix: Math.min(1, Math.max(0, Number(chain.mix))) } : {}),
      ...(physicsSkins ? { skins: physicsSkins } : {})
    }
  })

  const expressions = {}
  if (isPlainObject(rawRig.expressions)) {
    for (const [exprName, rawExpr] of Object.entries(rawRig.expressions)) {
      if (!isPlainObject(rawExpr)) {
        expressions[exprName] = structuredClone(rawExpr)
        continue
      }
      const nextExpr = structuredClone(rawExpr)
      if (isPlainObject(rawExpr.multiplyColor)) {
        const nextMul = {}
        for (const [partKey, col] of Object.entries(rawExpr.multiplyColor)) {
          if (FORBIDDEN_KEYS.has(partKey)) continue
          const normalizedCol = normalizeColorRgba(col, `expressions.${exprName}.multiplyColor.${partKey}`)
          if (normalizedCol) nextMul[partKey] = normalizedCol
        }
        if (Object.keys(nextMul).length > 0) nextExpr.multiplyColor = nextMul
        else delete nextExpr.multiplyColor
      }
      if (isPlainObject(rawExpr.screenColor)) {
        const nextScr = {}
        for (const [partKey, col] of Object.entries(rawExpr.screenColor)) {
          if (FORBIDDEN_KEYS.has(partKey)) continue
          const normalizedCol = normalizeColorRgba(col, `expressions.${exprName}.screenColor.${partKey}`)
          if (normalizedCol) nextScr[partKey] = normalizedCol
        }
        if (Object.keys(nextScr).length > 0) nextExpr.screenColor = nextScr
        else delete nextExpr.screenColor
      }
      expressions[exprName] = nextExpr
    }
  }
  const animations = {}
  if (isPlainObject(rawRig.animations)) {
    for (const [clipId, rawAnim] of Object.entries(rawRig.animations)) {
      if (!isPlainObject(rawAnim)) {
        throw new Error(`animations.${clipId} must be an object`)
      }
      const anim = structuredClone(rawAnim)
      if (rawAnim.fadeInMs !== undefined && rawAnim.fadeInMs !== null) {
        const fadeInMs = Number(rawAnim.fadeInMs)
        if (rawAnim.fadeInMs === '' || typeof rawAnim.fadeInMs === 'boolean' || !Number.isFinite(fadeInMs) || fadeInMs < 0) {
          throw new Error(`animations.${clipId}.fadeInMs must be a non-negative finite number`)
        }
        anim.fadeInMs = Math.round(fadeInMs)
      }
      if (rawAnim.fadeOutMs !== undefined && rawAnim.fadeOutMs !== null) {
        const fadeOutMs = Number(rawAnim.fadeOutMs)
        if (rawAnim.fadeOutMs === '' || typeof rawAnim.fadeOutMs === 'boolean' || !Number.isFinite(fadeOutMs) || fadeOutMs < 0) {
          throw new Error(`animations.${clipId}.fadeOutMs must be a non-negative finite number`)
        }
        anim.fadeOutMs = Math.round(fadeOutMs)
      }
      if (rawAnim.interpolation !== undefined && rawAnim.interpolation !== null) {
        const interpolation = typeof rawAnim.interpolation === 'string' ? rawAnim.interpolation.trim() : ''
        if (!ANIMATION_INTERPOLATIONS.has(interpolation)) {
          throw new Error(`animations.${clipId}.interpolation is unsupported: ${rawAnim.interpolation}`)
        }
        anim.interpolation = interpolation
      }
      if (rawAnim.layer !== undefined && rawAnim.layer !== null) {
        const layer = typeof rawAnim.layer === 'string' ? rawAnim.layer.trim() : ''
        if (!ANIMATION_LAYERS.has(layer)) {
          throw new Error(`animations.${clipId}.layer is unsupported: ${rawAnim.layer}`)
        }
        anim.layer = layer
      } else {
        delete anim.layer
      }
      const boneMask = normalizeStringIdList(rawAnim.boneMask, `animations.${clipId}.boneMask`, boneIds)
      if (boneMask !== undefined) {
        anim.boneMask = boneMask
      } else {
        delete anim.boneMask
      }
      const paramMask = normalizeStringIdList(rawAnim.paramMask, `animations.${clipId}.paramMask`, paramIds)
      if (paramMask !== undefined) {
        anim.paramMask = paramMask
      } else {
        delete anim.paramMask
      }
      if (rawAnim.ik !== undefined && rawAnim.ik !== null) {
        if (isPlainObject(rawAnim.ik)) {
          const safeIk = {}
          for (const [ikKey, ikTrack] of Object.entries(rawAnim.ik)) {
            const safeKey = typeof ikKey === 'string' ? ikKey.trim() : ''
            if (!safeKey || FORBIDDEN_KEYS.has(safeKey) || !Array.isArray(ikTrack)) continue
            safeIk[safeKey] = structuredClone(ikTrack)
          }
          if (Object.keys(safeIk).length > 0) anim.ik = safeIk
          else delete anim.ik
        } else {
          delete anim.ik
        }
      }
      if (rawAnim.transform !== undefined && rawAnim.transform !== null) {
        if (isPlainObject(rawAnim.transform)) {
          const safeTransform = {}
          for (const [tKey, tTrack] of Object.entries(rawAnim.transform)) {
            const safeKey = typeof tKey === 'string' ? tKey.trim() : ''
            if (!safeKey || FORBIDDEN_KEYS.has(safeKey) || !Array.isArray(tTrack)) continue
            safeTransform[safeKey] = structuredClone(tTrack)
          }
          if (Object.keys(safeTransform).length > 0) anim.transform = safeTransform
          else delete anim.transform
        } else {
          delete anim.transform
        }
      }
      if (rawAnim.path !== undefined && rawAnim.path !== null) {
        if (isPlainObject(rawAnim.path)) {
          const safePath = {}
          for (const [pKey, pChannels] of Object.entries(rawAnim.path)) {
            const safeKey = typeof pKey === 'string' ? pKey.trim() : ''
            if (!safeKey || FORBIDDEN_KEYS.has(safeKey)) continue
            if (Array.isArray(pChannels)) {
              safePath[safeKey] = structuredClone(pChannels)
            } else if (isPlainObject(pChannels)) {
              const safeChans = {}
              for (const [chKey, chArr] of Object.entries(pChannels)) {
                const safeCh = typeof chKey === 'string' ? chKey.trim() : ''
                if (!safeCh || FORBIDDEN_KEYS.has(safeCh) || !Array.isArray(chArr)) continue
                safeChans[safeCh] = structuredClone(chArr)
              }
              if (Object.keys(safeChans).length > 0) safePath[safeKey] = safeChans
            }
          }
          if (Object.keys(safePath).length > 0) anim.path = safePath
          else delete anim.path
        } else {
          delete anim.path
        }
      }
      if (rawAnim.physics !== undefined && rawAnim.physics !== null) {
        if (isPlainObject(rawAnim.physics)) {
          const safePhysics = {}
          for (const [phKey, phChannels] of Object.entries(rawAnim.physics)) {
            const safeKey = typeof phKey === 'string' ? phKey.trim() : ''
            if (!safeKey || FORBIDDEN_KEYS.has(safeKey) || !isPlainObject(phChannels)) continue
            const safeChans = {}
            for (const [chKey, chArr] of Object.entries(phChannels)) {
              const safeCh = typeof chKey === 'string' ? chKey.trim() : ''
              if (!safeCh || FORBIDDEN_KEYS.has(safeCh) || !Array.isArray(chArr)) continue
              safeChans[safeCh] = structuredClone(chArr)
            }
            if (Object.keys(safeChans).length > 0) safePhysics[safeKey] = safeChans
          }
          if (Object.keys(safePhysics).length > 0) anim.physics = safePhysics
          else delete anim.physics
        } else {
          delete anim.physics
        }
      }
      animations[clipId] = anim
    }
  }
  const hitAreas = (Array.isArray(rawRig.hitAreas) ? rawRig.hitAreas : []).map((area, i) => {
    const areaPartIds = normalizeStringIdList(area?.partIds, `hitAreas[${i}].partIds`) || []

    let areaReaction
    if (area?.reaction !== undefined && area?.reaction !== null) {
      if (!isPlainObject(area.reaction)) {
        throw new Error(`hitAreas[${i}].reaction must be an object`)
      }
      const nextReaction = {}
      if (area.reaction.actionId !== undefined && area.reaction.actionId !== null) {
        if (typeof area.reaction.actionId !== 'string' || !area.reaction.actionId.trim()) {
          throw new Error(`hitAreas[${i}].reaction.actionId must be a non-empty string`)
        }
        nextReaction.actionId = area.reaction.actionId.trim()
      }
      if (area.reaction.expression !== undefined && area.reaction.expression !== null) {
        if (typeof area.reaction.expression !== 'string' || !area.reaction.expression.trim()) {
          throw new Error(`hitAreas[${i}].reaction.expression must be a non-empty string`)
        }
        nextReaction.expression = area.reaction.expression.trim()
      }
      if (Object.keys(nextReaction).length > 0) {
        areaReaction = nextReaction
      }
    }

    let areaPolygon
    if (area?.polygon !== undefined && area?.polygon !== null) {
      if (!Array.isArray(area.polygon) || area.polygon.length < 6 || area.polygon.length % 2 !== 0) {
        throw new Error(`hitAreas[${i}].polygon must be an even-length number array with >= 6 items`)
      }
      areaPolygon = area.polygon.map((rawVal, pi) => {
        if (rawVal === null || rawVal === '' || typeof rawVal === 'boolean' || !Number.isFinite(Number(rawVal))) {
          throw new Error(`hitAreas[${i}].polygon[${pi}] must be a finite number`)
        }
        return Number(rawVal)
      })
    }

    return {
      id: String(area?.id || `area-${i}`),
      x: Number(area?.x ?? 0) || 0,
      y: Number(area?.y ?? 0) || 0,
      width: Math.max(1, Number(area?.width ?? canvasWidth) || canvasWidth),
      height: Math.max(1, Number(area?.height ?? canvasHeight) || canvasHeight),
      ...(area?.boneId && boneIds.has(area.boneId) ? { boneId: area.boneId } : {}),
      ...(areaPartIds.length > 0 ? { partIds: areaPartIds } : {}),
      ...(areaPolygon ? { polygon: areaPolygon } : {}),
      ...(areaReaction ? { reaction: areaReaction } : {})
    }
  })

  let poseGroups
  if (rawRig.poseGroups !== undefined && rawRig.poseGroups !== null) {
    if (!Array.isArray(rawRig.poseGroups)) {
      throw new Error('poseGroups must be an array')
    }
    if (rawRig.poseGroups.length > 0) {
      const partIdSet = new Set(parts.map((part) => part.id))
      const seenGroupIds = new Set()
      poseGroups = []
      for (let gi = 0; gi < rawRig.poseGroups.length; gi += 1) {
        const rawGroup = rawRig.poseGroups[gi]
        if (!isPlainObject(rawGroup)) {
          throw new Error(`poseGroups[${gi}] must be an object`)
        }
        const rawId = typeof rawGroup.id === 'string' ? rawGroup.id.trim() : ''
        if (!rawId || FORBIDDEN_KEYS.has(rawId)) {
          throw new Error(`poseGroups[${gi}].id must be a non-empty safe string`)
        }
        if (seenGroupIds.has(rawId)) {
          throw new Error(`poseGroups[${gi}].id "${rawId}" must be unique`)
        }
        seenGroupIds.add(rawId)
        const groupPartIds = normalizeStringIdList(rawGroup.partIds, `poseGroups[${gi}].partIds`, partIdSet) || []
        if (groupPartIds.length < 2) {
          throw new Error(`poseGroups[${gi}].partIds must contain at least 2 unique valid part IDs`)
        }
        if (groupPartIds.some((pid) => FORBIDDEN_KEYS.has(pid))) {
          throw new Error(`poseGroups[${gi}].partIds contains a forbidden key`)
        }
        const label = typeof rawGroup.label === 'string' && rawGroup.label.trim()
          ? rawGroup.label.trim()
          : rawId
        let fadeInMs = 220
        if (rawGroup.fadeInMs !== undefined && rawGroup.fadeInMs !== null) {
          const parsedFade = Number(rawGroup.fadeInMs)
          if (rawGroup.fadeInMs === '' || typeof rawGroup.fadeInMs === 'boolean' || !Number.isFinite(parsedFade) || parsedFade < 0) {
            throw new Error(`poseGroups[${gi}].fadeInMs must be a non-negative finite number`)
          }
          fadeInMs = Math.min(5000, Math.round(parsedFade))
        }
        poseGroups.push({
          id: rawId,
          label,
          partIds: groupPartIds,
          fadeInMs
        })
      }
    }
  }

  const clampUnit = (raw, fallback) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return fallback
    const num = Number(raw)
    return Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : fallback
  }
  const finiteOrZero = (raw) => {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return 0
    const num = Number(raw)
    return Number.isFinite(num) ? num : 0
  }
  let transformConstraints
  if (Array.isArray(rawRig.transformConstraints) && rawRig.transformConstraints.length > 0) {
    transformConstraints = []
    for (let ti = 0; ti < rawRig.transformConstraints.length; ti += 1) {
      const tc = rawRig.transformConstraints[ti]
      if (!isPlainObject(tc)) throw new Error(`transformConstraints[${ti}] must be an object`)
      const id = typeof tc.id === 'string' ? tc.id.trim() : ''
      if (!id || FORBIDDEN_KEYS.has(id)) {
        throw new Error(`transformConstraints[${ti}].id must be a non-empty safe string`)
      }
      const tcBones = normalizeStringIdList(tc.bones, `transformConstraints[${ti}].bones`, boneIds) || []
      if (tcBones.length === 0) {
        throw new Error(`transformConstraints[${ti}].bones must reference at least 1 valid bone`)
      }
      const targetBoneId = typeof tc.targetBoneId === 'string' ? tc.targetBoneId.trim() : ''
      if (!targetBoneId || !boneIds.has(targetBoneId)) {
        throw new Error(`transformConstraints[${ti}].targetBoneId references missing bone "${targetBoneId}"`)
      }
      let tcSkins
      if (Array.isArray(tc.skins) && tc.skins.length > 0) {
        const normalizedTcSkins = normalizeStringIdList(tc.skins, `transformConstraints[${ti}].skins`) || []
        const safeTcSkins = normalizedTcSkins.filter((s) => !FORBIDDEN_KEYS.has(s)).slice(0, 32)
        if (safeTcSkins.length > 0) tcSkins = safeTcSkins
      }
      const tcOrder = normalizeOrder(tc.order)
      const tMixY = isOptFinite(tc.translateMixY) ? clampSignedMix(tc.translateMixY, 1) : undefined
      const sMixY = isOptFinite(tc.scaleMixY) ? clampSignedMix(tc.scaleMixY, 1) : undefined
      transformConstraints.push({
        id,
        bones: tcBones,
        targetBoneId,
        rotateMix: clampSignedMix(tc.rotateMix, 1),
        translateMix: clampSignedMix(tc.translateMix, 1),
        ...(tMixY !== undefined ? { translateMixY: tMixY } : {}),
        scaleMix: clampSignedMix(tc.scaleMix, 1),
        ...(sMixY !== undefined ? { scaleMixY: sMixY } : {}),
        shearMix: clampSignedMix(tc.shearMix, 0),
        offsetRotation: finiteOrZero(tc.rotation ?? tc.offsetRotation),
        offsetX: finiteOrZero(tc.offsetX),
        offsetY: finiteOrZero(tc.offsetY),
        offsetScaleX: finiteOrZero(tc.offsetScaleX),
        offsetScaleY: finiteOrZero(tc.offsetScaleY),
        offsetShearY: finiteOrZero(tc.offsetShearY),
        local: Boolean(tc.local),
        relative: Boolean(tc.relative),
        ...(tcOrder !== undefined ? { order: tcOrder } : {}),
        ...(tcSkins ? { skins: tcSkins } : {})
      })
    }
  }

  let pathConstraints
  if (Array.isArray(rawRig.pathConstraints) && rawRig.pathConstraints.length > 0) {
    pathConstraints = []
    for (let pi = 0; pi < rawRig.pathConstraints.length; pi += 1) {
      const pc = rawRig.pathConstraints[pi]
      if (!isPlainObject(pc)) throw new Error(`pathConstraints[${pi}] must be an object`)
      const id = typeof pc.id === 'string' ? pc.id.trim() : ''
      if (!id || FORBIDDEN_KEYS.has(id)) {
        throw new Error(`pathConstraints[${pi}].id must be a non-empty safe string`)
      }
      const pcBones = normalizeStringIdList(pc.bones, `pathConstraints[${pi}].bones`, boneIds) || []
      if (pcBones.length === 0) {
        throw new Error(`pathConstraints[${pi}].bones must reference at least 1 valid bone`)
      }
      const targetBoneId = typeof pc.targetBoneId === 'string' && pc.targetBoneId.trim() ? pc.targetBoneId.trim() : ''
      if (targetBoneId && !boneIds.has(targetBoneId)) {
        throw new Error(`pathConstraints[${pi}].targetBoneId references missing bone "${targetBoneId}"`)
      }
      if (!Array.isArray(pc.vertices) || pc.vertices.length < 6 || pc.vertices.length % 2 !== 0) {
        throw new Error(`pathConstraints[${pi}].vertices must be an even-length number array with >= 6 items`)
      }
      const vertices = pc.vertices.map((rawVal, vi) => {
        if (rawVal === null || rawVal === '' || typeof rawVal === 'boolean' || !Number.isFinite(Number(rawVal))) {
          throw new Error(`pathConstraints[${pi}].vertices[${vi}] must be a finite number`)
        }
        return Number(rawVal)
      })
      const posMode = typeof pc.positionMode === 'string' && PATH_POSITION_MODES.has(pc.positionMode) ? pc.positionMode : 'percent'
      const spMode = typeof pc.spacingMode === 'string' && PATH_SPACING_MODES.has(pc.spacingMode) ? pc.spacingMode : 'length'
      const rotMode = typeof pc.rotateMode === 'string' && PATH_ROTATE_MODES.has(pc.rotateMode) ? pc.rotateMode : 'tangent'
      let pcSkins
      if (Array.isArray(pc.skins) && pc.skins.length > 0) {
        const normalizedPcSkins = normalizeStringIdList(pc.skins, `pathConstraints[${pi}].skins`) || []
        const safePcSkins = normalizedPcSkins.filter((s) => !FORBIDDEN_KEYS.has(s)).slice(0, 32)
        if (safePcSkins.length > 0) pcSkins = safePcSkins
      }
      const pcOrder = normalizeOrder(pc.order)
      let vertexWeights
      const expectedVertCount = vertices.length / 2
      if (Array.isArray(pc.vertexWeights) && pc.vertexWeights.length === expectedVertCount) {
        const cleaned = []
        let validAll = true
        for (let vi = 0; vi < expectedVertCount; vi += 1) {
          const entry = pc.vertexWeights[vi]
          if (!Array.isArray(entry) || entry.length === 0) {
            validAll = false
            break
          }
          const infs = []
          let sum = 0
          for (const inf of entry) {
            if (!isPlainObject(inf) || typeof inf.boneId !== 'string' || !boneIds.has(inf.boneId)) continue
            const w = Math.max(0, Number(inf.weight) || 0)
            if (w <= 0) continue
            infs.push({ boneId: inf.boneId, weight: w })
            sum += w
          }
          if (infs.length === 0 || sum <= 0) {
            validAll = false
            break
          }
          for (const inf of infs) inf.weight /= sum
          cleaned.push(infs)
        }
        if (validAll) vertexWeights = cleaned
      }
      pathConstraints.push({
        id,
        bones: pcBones,
        ...(targetBoneId ? { targetBoneId } : {}),
        vertices,
        ...(vertexWeights ? { vertexWeights } : {}),
        closed: Boolean(pc.closed),
        constantSpeed: pc.constantSpeed !== false,
        positionMode: posMode,
        spacingMode: spMode,
        rotateMode: rotMode,
        offsetRotation: finiteOrZero(pc.offsetRotation),
        position: finiteOrZero(pc.position),
        spacing: finiteOrZero(pc.spacing),
        rotateMix: clampUnit(pc.rotateMix, 1),
        translateMix: clampUnit(pc.translateMix, 1),
        ...(pcOrder !== undefined ? { order: pcOrder } : {}),
        ...(pcSkins ? { skins: pcSkins } : {})
      })
    }
  }

  let skins
  if (rawRig.skins !== undefined && rawRig.skins !== null) {
    if (!isPlainObject(rawRig.skins)) {
      throw new Error('skins must be an object')
    }
    const nextSkins = {}
    for (const [skinName, slotMap] of Object.entries(rawRig.skins)) {
      const safeSkin = typeof skinName === 'string' ? skinName.trim() : ''
      if (!safeSkin || FORBIDDEN_KEYS.has(safeSkin)) continue
      if (!isPlainObject(slotMap)) {
        throw new Error(`skins.${safeSkin} must be an object`)
      }
      const nextSlots = {}
      for (const [slotName, entry] of Object.entries(slotMap)) {
        const safeSlot = typeof slotName === 'string' ? slotName.trim() : ''
        if (!safeSlot || FORBIDDEN_KEYS.has(safeSlot)) continue
        if (!isPlainObject(entry)) {
          throw new Error(`skins.${safeSkin}.${safeSlot} must be an object`)
        }
        const image = assertSafeRelativeAssetPath(entry.image, `skins.${safeSkin}.${safeSlot}.image`)
        const width = Number(entry.width)
        const height = Number(entry.height)
        if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
          throw new Error(`skins.${safeSkin}.${safeSlot} width and height must be positive numbers`)
        }
        const mesh = normalizeMesh(entry.mesh, `skin:${safeSkin}:${safeSlot}`, boneIds)
        const attachment = typeof entry.attachment === 'string' && entry.attachment.trim() && !FORBIDDEN_KEYS.has(entry.attachment.trim())
          ? entry.attachment.trim()
          : undefined
        let skinAtts
        if (entry.attachments !== undefined && entry.attachments !== null) {
          if (!isPlainObject(entry.attachments)) {
            throw new Error(`skins.${safeSkin}.${safeSlot}.attachments must be an object`)
          }
          const nextAtts = {}
          let attCount = 0
          for (const [attKey, attVal] of Object.entries(entry.attachments)) {
            if (attCount >= 32) break
            const safeAttKey = typeof attKey === 'string' ? attKey.trim() : ''
            if (!safeAttKey || FORBIDDEN_KEYS.has(safeAttKey) || !isPlainObject(attVal)) continue
            const attImage = assertSafeRelativeAssetPath(attVal.image, `skins.${safeSkin}.${safeSlot}.attachments.${safeAttKey}.image`)
            const attW = Number(attVal.width)
            const attH = Number(attVal.height)
            if (!Number.isFinite(attW) || attW <= 0 || !Number.isFinite(attH) || attH <= 0) {
              throw new Error(`skins.${safeSkin}.${safeSlot}.attachments.${safeAttKey} width and height must be positive numbers`)
            }
            const attMesh = normalizeMesh(attVal.mesh, `skin:${safeSkin}:${safeSlot}:att:${safeAttKey}`, boneIds)
            nextAtts[safeAttKey] = {
              image: attImage,
              width: attW,
              height: attH,
              ...(attMesh ? { mesh: attMesh } : {})
            }
            attCount += 1
          }
          if (attCount > 0) skinAtts = nextAtts
        }
        nextSlots[safeSlot] = {
          image,
          width,
          height,
          visible: entry.visible !== false,
          ...(typeof entry.own === 'boolean' ? { own: entry.own } : {}),
          ...(attachment ? { attachment } : {}),
          ...(skinAtts ? { attachments: skinAtts } : {}),
          ...(mesh ? { mesh } : {})
        }
      }
      if (Object.keys(nextSlots).length > 0) {
        nextSkins[safeSkin] = nextSlots
      }
    }
    if (Object.keys(nextSkins).length > 0) skins = nextSkins
  }

  let activeSkin
  if (typeof rawRig.activeSkin === 'string') {
    const trimmedActiveSkin = rawRig.activeSkin.trim()
    if (trimmedActiveSkin && !FORBIDDEN_KEYS.has(trimmedActiveSkin)) {
      activeSkin = trimmedActiveSkin
    }
  }

  let activeSkins
  if (Array.isArray(rawRig.activeSkins) && rawRig.activeSkins.length > 0) {
    const seen = new Set()
    const list = []
    for (const rawName of rawRig.activeSkins) {
      if (list.length >= 32) break
      const trimmed = typeof rawName === 'string' ? rawName.trim() : ''
      if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || seen.has(trimmed)) continue
      seen.add(trimmed)
      list.push(trimmed)
    }
    if (list.length > 0) activeSkins = list
  }

  return {
    schemaVersion: RIG_SCHEMA_VERSION,
    format: RIG_FORMAT,
    rigType,
    canvas: { width: Math.round(canvasWidth), height: Math.round(canvasHeight) },
    parameters,
    bones,
    ikConstraints,
    ...(transformConstraints && transformConstraints.length > 0 ? { transformConstraints } : {}),
    ...(pathConstraints && pathConstraints.length > 0 ? { pathConstraints } : {}),
    parts,
    physics,
    expressions,
    animations,
    hitAreas,
    ...(poseGroups && poseGroups.length > 0 ? { poseGroups } : {}),
    ...(skins ? { skins } : {}),
    ...(activeSkin ? { activeSkin } : {}),
    ...(activeSkins ? { activeSkins } : {})
  }
}

const validateRigDocument = (rawRig) => {
  try {
    const rig = normalizeRigDocument(rawRig)
    return { ok: true, errors: [], rig }
  } catch (error) {
    return { ok: false, errors: [error.message || 'Invalid rig document'], rig: null }
  }
}

module.exports = {
  RIG_FORMAT,
  RIG_SCHEMA_VERSION,
  RIG_TYPES,
  assertSafeRelativeAssetPath,
  normalizeRigDocument,
  validateRigDocument
}
