const { normalizeRigDocument } = require('./rig-schema.cjs')

const STANDARD_LIVE2D_PARAMETERS = [
  { id: 'ParamAngleX', label: 'Head Yaw', min: -30, default: 0, max: 30 },
  { id: 'ParamAngleY', label: 'Head Pitch', min: -25, default: 0, max: 25 },
  { id: 'ParamAngleZ', label: 'Head Roll', min: -15, default: 0, max: 15 },
  { id: 'ParamEyeLOpen', label: 'Left Eye Open', min: 0, default: 1, max: 1 },
  { id: 'ParamEyeROpen', label: 'Right Eye Open', min: 0, default: 1, max: 1 },
  { id: 'ParamEyeBallX', label: 'Gaze X', min: -1, default: 0, max: 1 },
  { id: 'ParamEyeBallY', label: 'Gaze Y', min: -1, default: 0, max: 1 },
  { id: 'ParamBrowLY', label: 'Left Brow Y', min: -1, default: 0, max: 1 },
  { id: 'ParamBrowRY', label: 'Right Brow Y', min: -1, default: 0, max: 1 },
  { id: 'ParamMouthOpenY', label: 'Mouth Open', min: 0, default: 0, max: 1 },
  { id: 'ParamMouthForm', label: 'Mouth Smile', min: -1, default: 0, max: 1 },
  { id: 'ParamBodyAngleX', label: 'Body Turn', min: -10, default: 0, max: 10 },
  { id: 'ParamBreath', label: 'Breath', min: 0, default: 0, max: 1 }
]

const classifyLayerRole = (rawName = '') => {
  const n = String(rawName || '').toLowerCase()
  if (/back.?hair|hair.?back/.test(n)) return 'back_hair'
  if (/front.?hair|bang|ahoge/.test(n)) return 'front_hair'
  if (/tail/.test(n)) return 'tail'
  if (/ear.*(l|left)/.test(n) || /(l|left).*ear/.test(n)) return 'ear_l'
  if (/ear.*(r|right)/.test(n) || /(r|right).*ear/.test(n)) return 'ear_r'
  if (/pupil.*(l|left)/.test(n) || /(l|left).*pupil/.test(n)) return 'pupil_l'
  if (/pupil.*(r|right)/.test(n) || /(r|right).*pupil/.test(n)) return 'pupil_r'
  if (/eye.*(l|left)/.test(n) || /(l|left).*eye/.test(n)) return 'eye_l'
  if (/eye.*(r|right)/.test(n) || /(r|right).*eye/.test(n)) return 'eye_r'
  if (/brow.*(l|left)/.test(n)) return 'brow_l'
  if (/brow.*(r|right)/.test(n)) return 'brow_r'
  if (/mouth|lip/.test(n)) return 'mouth'
  if (/arm.*(l|left)|hand.*(l|left)/.test(n)) return 'arm_l'
  if (/arm.*(r|right)|hand.*(r|right)/.test(n)) return 'arm_r'
  if (/leg.*(l|left)|foot.*(l|left)/.test(n)) return 'leg_l'
  if (/leg.*(r|right)|foot.*(r|right)/.test(n)) return 'leg_r'
  if (/neck/.test(n)) return 'neck'
  if (/face|skin_face/.test(n)) return 'face'
  if (/head/.test(n)) return 'head'
  if (/body|torso|cloth|outfit|coat|dress/.test(n)) return 'body'
  return 'accessory'
}

const DEPTH_PARALLAX_BY_ROLE = {
  back_hair: -0.45,
  tail: -0.35,
  body: 0.15,
  leg_l: 0.1,
  leg_r: 0.1,
  arm_l: 0.25,
  arm_r: 0.25,
  neck: 0.2,
  head: 0.55,
  face: 0.7,
  ear_l: 0.55,
  ear_r: 0.55,
  eye_l: 0.85,
  eye_r: 0.85,
  pupil_l: 0.9,
  pupil_r: 0.9,
  brow_l: 0.9,
  brow_r: 0.9,
  mouth: 0.85,
  front_hair: 1.15,
  accessory: 0.65
}

const createSubdividedGridMesh = ({ x, y, width, height, cols = 4, rows = 4, boneWeightsFn = null }) => {
  const vertices = []
  const uvs = []
  const triangles = []
  const boneWeights = boneWeightsFn ? [] : null

  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows
    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols
      const vx = x + u * width
      const vy = y + v * height
      vertices.push(vx, vy)
      uvs.push(u, v)
      if (boneWeights) boneWeights.push(boneWeightsFn(vx, vy, u, v))
    }
  }

  const stride = cols + 1
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i0 = r * stride + c
      const i1 = i0 + 1
      const i2 = i0 + stride + 1
      const i3 = i0 + stride
      triangles.push(i0, i1, i2, i0, i2, i3)
    }
  }

  return { vertices, uvs, triangles, ...(boneWeights ? { boneWeights } : {}) }
}

const resolveDefaultLandmarks = (canvasWidth, canvasHeight, landmarks = {}) => ({
  headCenter: landmarks.headCenter || { x: canvasWidth * 0.5, y: canvasHeight * 0.34 },
  eyeL: landmarks.eyeL || { x: canvasWidth * 0.43, y: canvasHeight * 0.34 },
  eyeR: landmarks.eyeR || { x: canvasWidth * 0.57, y: canvasHeight * 0.34 },
  mouth: landmarks.mouth || { x: canvasWidth * 0.5, y: canvasHeight * 0.42 },
  neck: landmarks.neck || { x: canvasWidth * 0.5, y: canvasHeight * 0.48 },
  torsoCenter: landmarks.torsoCenter || { x: canvasWidth * 0.5, y: canvasHeight * 0.63 },
  pelvis: landmarks.pelvis || { x: canvasWidth * 0.5, y: canvasHeight * 0.72 }
})

const buildDeformersForRole = (role) => {
  const parallax = DEPTH_PARALLAX_BY_ROLE[role] ?? 0.5
  const deformers = [
    {
      parameterId: 'ParamAngleX',
      points: [
        { value: -30, offsetX: -14 * parallax, rotation: -3 * parallax },
        { value: 0, offsetX: 0, rotation: 0 },
        { value: 30, offsetX: 14 * parallax, rotation: 3 * parallax }
      ]
    },
    {
      parameterId: 'ParamAngleY',
      points: [
        { value: -25, offsetY: 10 * parallax },
        { value: 0, offsetY: 0 },
        { value: 25, offsetY: -10 * parallax }
      ]
    }
  ]

  if (['head', 'face', 'front_hair', 'back_hair', 'ear_l', 'ear_r', 'eye_l', 'eye_r', 'pupil_l', 'pupil_r', 'brow_l', 'brow_r', 'mouth'].includes(role)) {
    deformers.push({
      parameterId: 'ParamAngleZ',
      points: [
        { value: -15, rotation: -12 },
        { value: 0, rotation: 0 },
        { value: 15, rotation: 12 }
      ]
    })
  }
  if (role === 'eye_l' || role === 'pupil_l') {
    deformers.push({
      parameterId: 'ParamEyeLOpen',
      points: [
        { value: 0, scaleY: 0.08 },
        { value: 1, scaleY: 1 }
      ]
    })
  }
  if (role === 'eye_r' || role === 'pupil_r') {
    deformers.push({
      parameterId: 'ParamEyeROpen',
      points: [
        { value: 0, scaleY: 0.08 },
        { value: 1, scaleY: 1 }
      ]
    })
  }
  if (role === 'pupil_l' || role === 'pupil_r') {
    deformers.push(
      {
        parameterId: 'ParamEyeBallX',
        points: [
          { value: -1, offsetX: -5 },
          { value: 0, offsetX: 0 },
          { value: 1, offsetX: 5 }
        ]
      },
      {
        parameterId: 'ParamEyeBallY',
        points: [
          { value: -1, offsetY: 4 },
          { value: 0, offsetY: 0 },
          { value: 1, offsetY: -4 }
        ]
      }
    )
  }
  if (role === 'mouth') {
    deformers.push(
      {
        parameterId: 'ParamMouthOpenY',
        points: [
          { value: 0, scaleY: 0.72 },
          { value: 1, scaleY: 1.85, offsetY: 3 }
        ]
      },
      {
        parameterId: 'ParamMouthForm',
        points: [
          { value: -1, scaleX: 0.85, offsetY: 2 },
          { value: 0, scaleX: 1, offsetY: 0 },
          { value: 1, scaleX: 1.15, offsetY: -2 }
        ]
      }
    )
  }
  if (role === 'body' || role === 'torso') {
    deformers.push({
      parameterId: 'ParamBreath',
      points: [
        { value: 0, scaleY: 1, offsetY: 0 },
        { value: 1, scaleY: 1.03, offsetY: -2 }
      ]
    })
  }
  return deformers
}

const buildLive2DOpenRig = ({ layers = [], landmarks = {}, canvas = { width: 512, height: 512 } } = {}) => {
  if (!Array.isArray(layers) || !layers.length) {
    throw new Error('buildLive2DOpenRig requires at least one semantic layer')
  }
  const width = Math.max(128, Math.round(canvas.width || 512))
  const height = Math.max(128, Math.round(canvas.height || 512))
  const lm = resolveDefaultLandmarks(width, height, landmarks)

  const bones = [
    { id: 'root', parentId: null, x: width * 0.5, y: height * 0.9, rotation: 0, scaleX: 1, scaleY: 1, length: 40 },
    { id: 'torso', parentId: 'root', x: 0, y: -(height * 0.9 - lm.torsoCenter.y), rotation: 0, scaleX: 1, scaleY: 1, length: Math.max(20, lm.torsoCenter.y - lm.neck.y) },
    { id: 'head', parentId: 'torso', x: lm.headCenter.x - lm.torsoCenter.x, y: lm.headCenter.y - lm.torsoCenter.y, rotation: 0, scaleX: 1, scaleY: 1, length: 60 }
  ]

  const parts = layers.map((layer, index) => {
    const role = layer.role || classifyLayerRole(layer.id || layer.name)
    const lx = Number(layer.x ?? 0)
    const ly = Number(layer.y ?? 0)
    const lw = Math.max(4, Number(layer.width ?? width))
    const lh = Math.max(4, Number(layer.height ?? height))
    const cols = ['face', 'head', 'front_hair', 'back_hair', 'body'].includes(role) ? 4 : 2
    const rows = cols
    const parentBoneId = ['back_hair', 'front_hair', 'head', 'face', 'ear_l', 'ear_r', 'eye_l', 'eye_r', 'pupil_l', 'pupil_r', 'brow_l', 'brow_r', 'mouth'].includes(role)
      ? 'head'
      : 'torso'

    return {
      id: layer.id || `layer_${index}`,
      slot: layer.id || `layer_${index}`,
      image: layer.image,
      zIndex: Number(layer.zIndex ?? index),
      opacity: layer.opacity ?? 1,
      visible: layer.visible !== false,
      parentBoneId,
      x: lx + lw / 2,
      y: ly + lh / 2,
      pivotX: 0.5,
      pivotY: 0.5,
      width: lw,
      height: lh,
      mesh: createSubdividedGridMesh({
        x: lx,
        y: ly,
        width: lw,
        height: lh,
        cols,
        rows,
        boneWeightsFn: () => [{ boneId: parentBoneId, weight: 1 }]
      }),
      deformers: buildDeformersForRole(role)
    }
  })

  const physics = []
  for (const part of parts) {
    const role = classifyLayerRole(part.id)
    if (['front_hair', 'back_hair', 'ear_l', 'ear_r', 'tail'].includes(role)) {
      physics.push({
        id: `physics_${part.id}`,
        partId: part.id,
        inputParams: [
          { id: 'ParamAngleX', weight: role === 'back_hair' ? 0.55 : 0.4 },
          { id: 'ParamAngleZ', weight: 0.7 }
        ],
        stiffness: role === 'front_hair' ? 28 : 20,
        damping: 0.32,
        maxAngleDeg: 22,
        gravity: 1
      })
    }
  }

  const expressions = {
    normal: { parameters: { ParamMouthForm: 0.15, ParamBrowLY: 0, ParamBrowRY: 0 } },
    happy: { parameters: { ParamMouthForm: 0.9, ParamMouthOpenY: 0.35, ParamBrowLY: 0.4, ParamBrowRY: 0.4, ParamEyeLOpen: 0.65, ParamEyeROpen: 0.65 } },
    focused: { parameters: { ParamAngleY: -4, ParamBrowLY: -0.25, ParamBrowRY: -0.25, ParamMouthForm: 0 } },
    busy: { parameters: { ParamAngleX: 5, ParamAngleY: -6, ParamBrowLY: -0.15, ParamBrowRY: -0.15 } },
    question: { parameters: { ParamAngleZ: 10, ParamBrowLY: 0.5, ParamBrowRY: -0.15, ParamMouthForm: -0.15 } },
    concerned: { parameters: { ParamAngleY: -8, ParamBrowLY: -0.5, ParamBrowRY: -0.5, ParamMouthForm: -0.7 } }
  }

  const animations = {
    idle: {
      durationMs: 3200,
      loop: true,
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: -2 }, { timeMs: 1600, value: 2 }, { timeMs: 3200, value: -2 }]
      }
    },
    thinking: {
      durationMs: 2200,
      loop: true,
      parameters: {
        ParamAngleZ: [{ timeMs: 0, value: 8 }, { timeMs: 1100, value: 12 }, { timeMs: 2200, value: 8 }],
        ParamEyeBallY: [{ timeMs: 0, value: 0.6 }, { timeMs: 2200, value: 0.6 }]
      }
    },
    working: {
      durationMs: 1400,
      loop: true,
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -6 }, { timeMs: 700, value: 2 }, { timeMs: 1400, value: -6 }]
      }
    },
    waiting: {
      durationMs: 2600,
      loop: true,
      parameters: {
        ParamAngleX: [{ timeMs: 0, value: -10 }, { timeMs: 1300, value: 10 }, { timeMs: 2600, value: -10 }]
      }
    },
    waving: {
      durationMs: 1200,
      loop: false,
      parameters: {
        ParamAngleZ: [{ timeMs: 0, value: 0 }, { timeMs: 300, value: -10 }, { timeMs: 700, value: 10 }, { timeMs: 1200, value: 0 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.8 }, { timeMs: 1200, value: 0.8 }]
      }
    },
    happy: {
      durationMs: 1200,
      loop: false,
      parameters: {
        ParamMouthForm: [{ timeMs: 0, value: 1 }, { timeMs: 1200, value: 0.9 }],
        ParamAngleY: [{ timeMs: 0, value: 8 }, { timeMs: 600, value: 14 }, { timeMs: 1200, value: 0 }]
      }
    },
    concerned: {
      durationMs: 1400,
      loop: false,
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -8 }, { timeMs: 1400, value: -8 }],
        ParamMouthForm: [{ timeMs: 0, value: -0.7 }, { timeMs: 1400, value: -0.7 }]
      }
    },
    failed: {
      durationMs: 1500,
      loop: false,
      parameters: {
        ParamAngleX: [{ timeMs: 0, value: -18 }, { timeMs: 500, value: 18 }, { timeMs: 1000, value: -12 }, { timeMs: 1500, value: 0 }],
        ParamMouthForm: [{ timeMs: 0, value: -0.9 }, { timeMs: 1500, value: -0.9 }]
      }
    }
  }

  return normalizeRigDocument({
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'live2d-open',
    canvas: { width, height },
    parameters: STANDARD_LIVE2D_PARAMETERS,
    bones,
    ikConstraints: [],
    parts,
    physics,
    expressions,
    animations,
    hitAreas: [
      { id: 'head', x: Math.round(lm.headCenter.x - width * 0.22), y: Math.round(lm.headCenter.y - height * 0.22), width: Math.round(width * 0.44), height: Math.round(height * 0.42), boneId: 'head' },
      { id: 'body', x: Math.round(lm.torsoCenter.x - width * 0.24), y: Math.round(lm.neck.y), width: Math.round(width * 0.48), height: Math.round(height * 0.42), boneId: 'torso' }
    ]
  })
}

const pickSpineBonesForRole = (role) => {
  if (role === 'arm_l') return ['arm_l', 'forearm_l']
  if (role === 'arm_r') return ['arm_r', 'forearm_r']
  if (role === 'leg_l') return ['thigh_l', 'shin_l']
  if (role === 'leg_r') return ['thigh_r', 'shin_r']
  if (role === 'tail') return ['tail_0', 'tail_1']
  if (['head', 'face', 'front_hair', 'back_hair', 'ear_l', 'ear_r', 'eye_l', 'eye_r', 'pupil_l', 'pupil_r', 'brow_l', 'brow_r', 'mouth'].includes(role)) {
    return ['head', 'neck']
  }
  return ['torso', 'pelvis']
}

const buildSkeletonSpineRig = ({ layers = [], landmarks = {}, canvas = { width: 512, height: 512 } } = {}) => {
  if (!Array.isArray(layers) || !layers.length) {
    throw new Error('buildSkeletonSpineRig requires at least one semantic layer')
  }
  const width = Math.max(128, Math.round(canvas.width || 512))
  const height = Math.max(128, Math.round(canvas.height || 512))
  const lm = resolveDefaultLandmarks(width, height, landmarks)
  const shoulderY = lm.neck.y + (lm.torsoCenter.y - lm.neck.y) * 0.3

  const bones = [
    { id: 'root', parentId: null, x: width * 0.5, y: height * 0.92, rotation: 0, scaleX: 1, scaleY: 1, length: 0 },
    { id: 'pelvis', parentId: 'root', x: 0, y: lm.pelvis.y - height * 0.92, rotation: -90, scaleX: 1, scaleY: 1, length: Math.max(24, lm.pelvis.y - lm.torsoCenter.y) },
    { id: 'torso', parentId: 'pelvis', x: Math.max(20, lm.pelvis.y - lm.neck.y) * 0.45, y: 0, rotation: 0, scaleX: 1, scaleY: 1, length: Math.max(24, lm.torsoCenter.y - lm.neck.y) },
    { id: 'neck', parentId: 'torso', x: Math.max(18, lm.torsoCenter.y - lm.neck.y), y: 0, rotation: 0, scaleX: 1, scaleY: 1, length: Math.max(12, lm.neck.y - lm.headCenter.y) },
    { id: 'head', parentId: 'neck', x: Math.max(12, lm.neck.y - lm.headCenter.y), y: 0, rotation: 0, scaleX: 1, scaleY: 1, length: 56 },
    { id: 'arm_l', parentId: 'torso', x: 16, y: -34, rotation: 165, scaleX: 1, scaleY: 1, length: 42 },
    { id: 'forearm_l', parentId: 'arm_l', x: 42, y: 0, rotation: 10, scaleX: 1, scaleY: 1, length: 38 },
    { id: 'arm_r', parentId: 'torso', x: 16, y: 34, rotation: -165, scaleX: 1, scaleY: 1, length: 42 },
    { id: 'forearm_r', parentId: 'arm_r', x: 42, y: 0, rotation: -10, scaleX: 1, scaleY: 1, length: 38 },
    { id: 'thigh_l', parentId: 'pelvis', x: 0, y: -18, rotation: 185, scaleX: 1, scaleY: 1, length: 46 },
    { id: 'shin_l', parentId: 'thigh_l', x: 46, y: 0, rotation: -5, scaleX: 1, scaleY: 1, length: 44 },
    { id: 'thigh_r', parentId: 'pelvis', x: 0, y: 18, rotation: 175, scaleX: 1, scaleY: 1, length: 46 },
    { id: 'shin_r', parentId: 'thigh_r', x: 46, y: 0, rotation: 5, scaleX: 1, scaleY: 1, length: 44 },
    { id: 'tail_0', parentId: 'pelvis', x: -4, y: -22, rotation: 150, scaleX: 1, scaleY: 1, length: 36 },
    { id: 'tail_1', parentId: 'tail_0', x: 36, y: 0, rotation: -20, scaleX: 1, scaleY: 1, length: 32 }
  ]

  const boneAnchorGuess = {
    pelvis: { x: lm.pelvis.x, y: lm.pelvis.y },
    torso: { x: lm.torsoCenter.x, y: lm.torsoCenter.y },
    neck: { x: lm.neck.x, y: lm.neck.y },
    head: { x: lm.headCenter.x, y: lm.headCenter.y },
    arm_l: { x: lm.torsoCenter.x - 36, y: shoulderY + 12 },
    forearm_l: { x: lm.torsoCenter.x - 52, y: shoulderY + 52 },
    arm_r: { x: lm.torsoCenter.x + 36, y: shoulderY + 12 },
    forearm_r: { x: lm.torsoCenter.x + 52, y: shoulderY + 52 },
    thigh_l: { x: lm.pelvis.x - 18, y: lm.pelvis.y + 20 },
    shin_l: { x: lm.pelvis.x - 20, y: lm.pelvis.y + 62 },
    thigh_r: { x: lm.pelvis.x + 18, y: lm.pelvis.y + 20 },
    shin_r: { x: lm.pelvis.x + 20, y: lm.pelvis.y + 62 },
    tail_0: { x: lm.pelvis.x - 26, y: lm.pelvis.y - 6 },
    tail_1: { x: lm.pelvis.x - 54, y: lm.pelvis.y - 24 }
  }

  const parts = layers.map((layer, index) => {
    const role = layer.role || classifyLayerRole(layer.id || layer.name)
    const lx = Number(layer.x ?? 0)
    const ly = Number(layer.y ?? 0)
    const lw = Math.max(4, Number(layer.width ?? width))
    const lh = Math.max(4, Number(layer.height ?? height))
    const [bA, bB] = pickSpineBonesForRole(role)
    const anchorA = boneAnchorGuess[bA] || lm.torsoCenter
    const anchorB = boneAnchorGuess[bB] || lm.pelvis

    const cols = ['body', 'face', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'tail'].includes(role) ? 4 : 2
    const rows = cols
    return {
      id: layer.id || `layer_${index}`,
      slot: layer.id || `layer_${index}`,
      image: layer.image,
      zIndex: Number(layer.zIndex ?? index),
      opacity: layer.opacity ?? 1,
      visible: layer.visible !== false,
      parentBoneId: bA,
      x: lx + lw / 2,
      y: ly + lh / 2,
      pivotX: 0.5,
      pivotY: 0.5,
      width: lw,
      height: lh,
      mesh: createSubdividedGridMesh({
        x: lx,
        y: ly,
        width: lw,
        height: lh,
        cols,
        rows,
        boneWeightsFn: (vx, vy) => {
          const wA = 1 / (Math.hypot(vx - anchorA.x, vy - anchorA.y) + 12)
          const wB = 1 / (Math.hypot(vx - anchorB.x, vy - anchorB.y) + 12)
          const sum = wA + wB
          return [{ boneId: bA, weight: wA / sum }, { boneId: bB, weight: wB / sum }]
        }
      }),
      deformers: role === 'eye_l' || role === 'pupil_l' || role === 'eye_r' || role === 'pupil_r' || role === 'mouth'
        ? buildDeformersForRole(role)
        : []
    }
  })

  const ikConstraints = [
    { id: 'leg_l_ik', bones: ['thigh_l', 'shin_l'], targetX: lm.pelvis.x - 20, targetY: height * 0.9, bendDirection: 1, mix: 0 },
    { id: 'leg_r_ik', bones: ['thigh_r', 'shin_r'], targetX: lm.pelvis.x + 20, targetY: height * 0.9, bendDirection: -1, mix: 0 }
  ]

  const physics = [
    { id: 'tail_spring', boneId: 'tail_0', inputParams: [{ id: 'ParamAngleX', weight: 0.35 }], stiffness: 20, damping: 0.3, maxAngleDeg: 28, gravity: 1 }
  ]

  const animations = {
    idle: {
      durationMs: 2400,
      loop: true,
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 1200, x: 0, y: -4 }, { timeMs: 2400, x: 0, y: 0 }] },
        torso: { rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 1200, angle: 2 }, { timeMs: 2400, angle: -2 }] },
        head: { rotate: [{ timeMs: 0, angle: 3 }, { timeMs: 1200, angle: -3 }, { timeMs: 2400, angle: 3 }] }
      }
    },
    walking: {
      durationMs: 900,
      loop: true,
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 225, x: 0, y: -7 }, { timeMs: 450, x: 0, y: 0 }, { timeMs: 675, x: 0, y: -7 }, { timeMs: 900, x: 0, y: 0 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: 24 }, { timeMs: 450, angle: -24 }, { timeMs: 900, angle: 24 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: -24 }, { timeMs: 450, angle: 24 }, { timeMs: 900, angle: -24 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: -20 }, { timeMs: 450, angle: 20 }, { timeMs: 900, angle: -20 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 20 }, { timeMs: 450, angle: -20 }, { timeMs: 900, angle: 20 }] }
      }
    },
    'running-right': {
      durationMs: 640,
      loop: true,
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: 10 }, { timeMs: 320, angle: 14 }, { timeMs: 640, angle: 10 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: 38 }, { timeMs: 320, angle: -38 }, { timeMs: 640, angle: 38 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: -38 }, { timeMs: 320, angle: 38 }, { timeMs: 640, angle: -38 }] }
      }
    },
    'running-left': {
      durationMs: 640,
      loop: true,
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: -10 }, { timeMs: 320, angle: -14 }, { timeMs: 640, angle: -10 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: -38 }, { timeMs: 320, angle: 38 }, { timeMs: 640, angle: -38 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: 38 }, { timeMs: 320, angle: -38 }, { timeMs: 640, angle: 38 }] }
      }
    },
    jumping: {
      durationMs: 950,
      loop: false,
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 180, x: 0, y: 14 }, { timeMs: 520, x: 0, y: -48 }, { timeMs: 950, x: 0, y: 0 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 520, angle: -55 }, { timeMs: 950, angle: 0 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 520, angle: 55 }, { timeMs: 950, angle: 0 }] }
      }
    },
    waving: {
      durationMs: 1100,
      loop: false,
      bones: {
        arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 250, angle: -95 }, { timeMs: 550, angle: -70 }, { timeMs: 850, angle: -95 }, { timeMs: 1100, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 550, angle: 8 }, { timeMs: 1100, angle: 0 }] }
      }
    },
    thinking: {
      durationMs: 1800,
      loop: true,
      bones: {
        head: { rotate: [{ timeMs: 0, angle: 10 }, { timeMs: 900, angle: 14 }, { timeMs: 1800, angle: 10 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: -42 }, { timeMs: 1800, angle: -42 }] }
      }
    },
    working: {
      durationMs: 900,
      loop: true,
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: 6 }, { timeMs: 450, angle: 10 }, { timeMs: 900, angle: 6 }] },
        forearm_l: { rotate: [{ timeMs: 0, angle: -18 }, { timeMs: 450, angle: 12 }, { timeMs: 900, angle: -18 }] },
        forearm_r: { rotate: [{ timeMs: 0, angle: 18 }, { timeMs: 450, angle: -12 }, { timeMs: 900, angle: 18 }] }
      }
    },
    waiting: {
      durationMs: 2200,
      loop: true,
      bones: {
        head: { rotate: [{ timeMs: 0, angle: -8 }, { timeMs: 1100, angle: 8 }, { timeMs: 2200, angle: -8 }] }
      }
    },
    failed: {
      durationMs: 1200,
      loop: false,
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 600, angle: -12 }, { timeMs: 1200, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 400, angle: -15 }, { timeMs: 800, angle: 15 }, { timeMs: 1200, angle: 0 }] }
      }
    },
    success: {
      durationMs: 1000,
      loop: false,
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 400, x: 0, y: -18 }, { timeMs: 1000, x: 0, y: 0 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 500, angle: -80 }, { timeMs: 1000, angle: 0 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 500, angle: 80 }, { timeMs: 1000, angle: 0 }] }
      }
    }
  }

  return normalizeRigDocument({
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'skeleton-spine',
    canvas: { width, height },
    parameters: STANDARD_LIVE2D_PARAMETERS,
    bones,
    ikConstraints,
    parts,
    physics,
    expressions: {
      normal: { parameters: { ParamMouthForm: 0.1 } },
      happy: { parameters: { ParamMouthForm: 0.9, ParamMouthOpenY: 0.4 } },
      focused: { parameters: { ParamBrowLY: -0.25, ParamBrowRY: -0.25 } },
      busy: { parameters: { ParamBrowLY: -0.15, ParamBrowRY: -0.15 } },
      question: { parameters: { ParamAngleZ: 8, ParamBrowLY: 0.45 } },
      concerned: { parameters: { ParamMouthForm: -0.7, ParamBrowLY: -0.45, ParamBrowRY: -0.45 } }
    },
    animations,
    hitAreas: [
      { id: 'head', x: Math.round(lm.headCenter.x - width * 0.2), y: Math.round(lm.headCenter.y - height * 0.2), width: Math.round(width * 0.4), height: Math.round(height * 0.36), boneId: 'head' },
      { id: 'body', x: Math.round(lm.torsoCenter.x - width * 0.24), y: Math.round(lm.neck.y), width: Math.round(width * 0.48), height: Math.round(height * 0.52), boneId: 'torso' }
    ]
  })
}

module.exports = {
  STANDARD_LIVE2D_PARAMETERS,
  buildLive2DOpenRig,
  buildSkeletonSpineRig,
  classifyLayerRole,
  createSubdividedGridMesh
}
