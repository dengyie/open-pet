const RIG_SCHEMA_VERSION = 1
const RIG_FORMAT = 'openpet-rig-v1'
const RIG_TYPES = new Set(['live2d-open', 'skeleton-spine'])

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)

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
  return {
    id: bone.id.trim(),
    parentId: typeof bone.parentId === 'string' && bone.parentId.trim() ? bone.parentId.trim() : null,
    x: isFiniteNumber(Number(bone.x ?? 0)) ? Number(bone.x ?? 0) : 0,
    y: isFiniteNumber(Number(bone.y ?? 0)) ? Number(bone.y ?? 0) : 0,
    rotation: isFiniteNumber(Number(bone.rotation ?? 0)) ? Number(bone.rotation ?? 0) : 0,
    scaleX: isFiniteNumber(Number(bone.scaleX ?? 1)) ? Number(bone.scaleX ?? 1) : 1,
    scaleY: isFiniteNumber(Number(bone.scaleY ?? 1)) ? Number(bone.scaleY ?? 1) : 1,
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

const normalizeDeformers = (deformers, partId, paramIds, vertexCount) => {
  if (!Array.isArray(deformers)) return []
  return deformers.map((deformer, idx) => {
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
          const normalizedPoint = {
            value,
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
          return normalizedPoint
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
  const mesh = normalizeMesh(part.mesh, id, boneIds)
  const vertexCount = mesh ? mesh.vertices.length / 2 : 0
  return {
    id,
    slot: typeof part.slot === 'string' && part.slot.trim() ? part.slot.trim() : id,
    image,
    zIndex: Number(part.zIndex ?? index) || 0,
    opacity: Math.min(1, Math.max(0, isFiniteNumber(Number(part.opacity ?? 1)) ? Number(part.opacity ?? 1) : 1)),
    visible: part.visible !== false,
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

  const ikConstraints = (Array.isArray(rawRig.ikConstraints) ? rawRig.ikConstraints : []).map((ik, i) => {
    if (!isPlainObject(ik) || typeof ik.id !== 'string' || !ik.id.trim()) {
      throw new Error(`ikConstraints[${i}].id must be a non-empty string`)
    }
    if (!Array.isArray(ik.bones) || ik.bones.length !== 2 || !boneIds.has(ik.bones[0]) || !boneIds.has(ik.bones[1])) {
      throw new Error(`ikConstraints[${i}].bones must reference 2 existing bones`)
    }
    if (ik.targetBoneId && !boneIds.has(ik.targetBoneId)) {
      throw new Error(`ikConstraints[${i}].targetBoneId references missing bone "${ik.targetBoneId}"`)
    }
    return {
      id: ik.id.trim(),
      bones: [ik.bones[0], ik.bones[1]],
      targetX: Number(ik.targetX ?? 0) || 0,
      targetY: Number(ik.targetY ?? 0) || 0,
      ...(ik.targetBoneId ? { targetBoneId: ik.targetBoneId } : {}),
      bendDirection: Number(ik.bendDirection) === -1 ? -1 : 1,
      mix: Math.min(1, Math.max(0, isFiniteNumber(Number(ik.mix ?? 1)) ? Number(ik.mix ?? 1) : 1))
    }
  })

  const physics = (Array.isArray(rawRig.physics) ? rawRig.physics : []).map((chain, i) => {
    if (!isPlainObject(chain) || typeof chain.id !== 'string' || !chain.id.trim()) {
      throw new Error(`physics[${i}].id must be a non-empty string`)
    }
    if (chain.boneId && !boneIds.has(chain.boneId)) {
      throw new Error(`physics[${i}].boneId references missing bone "${chain.boneId}"`)
    }
    return {
      id: chain.id.trim(),
      ...(chain.boneId ? { boneId: chain.boneId } : {}),
      ...(chain.partId ? { partId: String(chain.partId) } : {}),
      inputParams: Array.isArray(chain.inputParams) ? chain.inputParams.map((item) => ({
        id: String(item.id || ''),
        weight: Number(item.weight ?? 1) || 0
      })) : [],
      stiffness: Math.max(1, Number(chain.stiffness ?? 22) || 22),
      damping: Math.max(0.05, Math.min(1, Number(chain.damping ?? 0.35) || 0.35)),
      maxAngleDeg: Math.max(1, Math.min(85, Number(chain.maxAngleDeg ?? 25) || 25)),
      gravity: Number(chain.gravity ?? 1) || 1
    }
  })

  const expressions = isPlainObject(rawRig.expressions) ? structuredClone(rawRig.expressions) : {}
  const animations = isPlainObject(rawRig.animations) ? structuredClone(rawRig.animations) : {}
  const hitAreas = (Array.isArray(rawRig.hitAreas) ? rawRig.hitAreas : []).map((area, i) => ({
    id: String(area?.id || `area-${i}`),
    x: Number(area?.x ?? 0) || 0,
    y: Number(area?.y ?? 0) || 0,
    width: Math.max(1, Number(area?.width ?? canvasWidth) || canvasWidth),
    height: Math.max(1, Number(area?.height ?? canvasHeight) || canvasHeight),
    ...(area?.boneId && boneIds.has(area.boneId) ? { boneId: area.boneId } : {})
  }))

  return {
    schemaVersion: RIG_SCHEMA_VERSION,
    format: RIG_FORMAT,
    rigType,
    canvas: { width: Math.round(canvasWidth), height: Math.round(canvasHeight) },
    parameters,
    bones,
    ikConstraints,
    parts,
    physics,
    expressions,
    animations,
    hitAreas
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
