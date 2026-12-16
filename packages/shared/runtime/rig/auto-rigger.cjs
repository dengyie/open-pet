const { normalizeRigDocument } = require('./rig-schema.cjs')

const STANDARD_LIVE2D_PARAMETERS = [
  { id: 'ParamAngleX', label: 'Head Yaw', min: -30, default: 0, max: 30 },
  { id: 'ParamAngleY', label: 'Head Pitch', min: -25, default: 0, max: 25 },
  { id: 'ParamAngleZ', label: 'Head Roll', min: -15, default: 0, max: 15 },
  { id: 'ParamEyeLOpen', label: 'Left Eye Open', min: 0, default: 1, max: 1 },
  { id: 'ParamEyeROpen', label: 'Right Eye Open', min: 0, default: 1, max: 1 },
  { id: 'ParamEyeLSmile', label: 'Left Eye Smile', min: 0, default: 0, max: 1 },
  { id: 'ParamEyeRSmile', label: 'Right Eye Smile', min: 0, default: 0, max: 1 },
  { id: 'ParamEyeBallX', label: 'Gaze X', min: -1, default: 0, max: 1 },
  { id: 'ParamEyeBallY', label: 'Gaze Y', min: -1, default: 0, max: 1 },
  { id: 'ParamBrowLY', label: 'Left Brow Y', min: -1, default: 0, max: 1 },
  { id: 'ParamBrowRY', label: 'Right Brow Y', min: -1, default: 0, max: 1 },
  { id: 'ParamMouthOpenY', label: 'Mouth Open', min: 0, default: 0, max: 1 },
  { id: 'ParamMouthForm', label: 'Mouth Smile', min: -1, default: 0, max: 1 },
  { id: 'ParamCheek', label: 'Cheek Blush', min: 0, default: 0, max: 1 },
  { id: 'ParamHairFront', label: 'Front Hair Sway', min: -1, default: 0, max: 1 },
  { id: 'ParamHairBack', label: 'Back Hair Sway', min: -1, default: 0, max: 1 },
  { id: 'ParamBodyAngleX', label: 'Body Turn', min: -10, default: 0, max: 10 },
  { id: 'ParamBodyAngleZ', label: 'Body Roll', min: -10, default: 0, max: 10 },
  { id: 'ParamBreath', label: 'Breath', min: 0, default: 0, max: 1 }
]

const detectLayerSide = (rawName = '', lowerName = '') => {
  if (/左/.test(lowerName) || /(?:^|[^a-z])left(?:$|[^a-z])/.test(lowerName)) return 'l'
  if (/右/.test(lowerName) || /(?:^|[^a-z])right(?:$|[^a-z])/.test(lowerName)) return 'r'
  if (/(?:^|[^a-zA-Z])L(?:$|[^a-z])|[a-z]L(?:$|[^a-zA-Z])/.test(rawName)) return 'l'
  if (/(?:^|[^a-zA-Z])R(?:$|[^a-z])|[a-z]R(?:$|[^a-zA-Z])/.test(rawName)) return 'r'
  if (/(?:^|[_\-\s\u3000-\u9fff\u30a0-\u30ff])l(?:$|[_\-\s\d])/.test(lowerName)) return 'l'
  if (/(?:^|[_\-\s\u3000-\u9fff\u30a0-\u30ff])r(?:$|[_\-\s\d])/.test(lowerName)) return 'r'
  return ''
}

const classifyLayerRole = (rawName = '') => {
  const raw = String(rawName || '')
  const n = raw.toLowerCase()
  const side = detectLayerSide(raw, n)

  if (/side.?hair|hair.?side|sidelock|side.?lock|鬓角|鬢角|鬓发|側髪|侧发|横髪|もみあげ/.test(n)) {
    if (side) return `hair_side_${side}`
  }
  if (/back.?hair|hair.?back|后发|后脑|後髪|後ろ髪|後腦/.test(n)) return 'back_hair'
  if (/front.?hair|bang|ahoge|前发|刘海|瀏海|呆毛|前髪|前髮|アホ毛/.test(n)) return 'front_hair'
  if (/blush|cheek|shy|腮红|腮紅|脸红|臉紅|红晕|紅暈|チーク|頬/.test(n)) return 'blush'
  if (/glasses|eyeglass|spectacles|goggles|monocle|眼镜|眼鏡|めがね|メガネ/.test(n)) return 'glasses'
  if (/(?:highlight|高光|ハイライト)/.test(n) && side) return `eye_highlight_${side}`
  if (/(?:eyelash|lash|睫毛|まつ毛|まつげ)/.test(n) && side) return `eyelash_${side}`
  if (/(?:eyelid|眼睑|眼瞼|眼皮|まぶた)/.test(n) && side) return `eyelid_${side}`
  if (/tail|尾巴|尻尾|しっぽ/.test(n)) return 'tail'
  if (/(?:^|[^a-zA-Z])wings?(?:$|[^a-z]|[LR](?:$|[^a-zA-Z]))|feather|翅膀|羽翼|羽毛|翼|はね/.test(raw) || /feather|翅膀|羽翼|羽毛|翼|はね/.test(n)) return 'wing'
  if (/ribbon|bowtie|蝴蝶结|蝴蝶結|丝带|絲帶|缎带|緞帶|リボン/.test(n) || /(?:^|[^a-z])bow(?:$|[^a-z])/.test(n)) return 'ribbon'
  if (/(?:^|[^a-z])(?:hats?|cap|beret|crown|headwear)(?:$|[^a-z])|帽子|头饰|頭飾|髪飾|発飾|ぼうし|ハット/.test(n)) return 'hat'
  if (/ear.*(l|left)/.test(n) || /(l|left).*ear/.test(n)) return 'ear_l'
  if (/ear.*(r|right)/.test(n) || /(r|right).*ear/.test(n)) return 'ear_r'
  if (/耳|みみ/.test(n) && side) return `ear_${side}`
  if (/pupil.*(l|left)/.test(n) || /(l|left).*pupil/.test(n)) return 'pupil_l'
  if (/pupil.*(r|right)/.test(n) || /(r|right).*pupil/.test(n)) return 'pupil_r'
  if (/瞳|眼球|黒目|黑眼珠/.test(n) && side) return `pupil_${side}`
  if (/eye.*(l|left)/.test(n) || /(l|left).*eye/.test(n)) return 'eye_l'
  if (/eye.*(r|right)/.test(n) || /(r|right).*eye/.test(n)) return 'eye_r'
  if (/眼|目|白目/.test(n) && side) return `eye_${side}`
  if (/brow.*(l|left)/.test(n) || /(l|left).*brow/.test(n)) return 'brow_l'
  if (/brow.*(r|right)/.test(n) || /(r|right).*brow/.test(n)) return 'brow_r'
  if (/眉|まゆ/.test(n) && side) return `brow_${side}`
  if (/tongue|teeth|tooth|oral|inside.?mouth|mouth.?inside|舌头|舌頭|舌|牙齿|牙齒|牙|口内|口內|口腔/.test(n)) return 'mouth_inside'
  if (/mouth|lip|嘴巴|嘴唇|嘴|唇|くち|口元|(?<![袖领領襟])口/.test(n)) return 'mouth'
  if (/arm.*(l|left)|hand.*(l|left)/.test(n)) return 'arm_l'
  if (/arm.*(r|right)|hand.*(r|right)/.test(n)) return 'arm_r'
  if (/手|臂|腕|袖/.test(n) && side) return `arm_${side}`
  if (/leg.*(l|left)|foot.*(l|left)/.test(n)) return 'leg_l'
  if (/leg.*(r|right)|foot.*(r|right)/.test(n)) return 'leg_r'
  if (/脚|腳|腿|足/.test(n) && side) return `leg_${side}`
  if (/neck|脖子|颈|頸|(?<![手足])首/.test(n)) return 'neck'
  if (/face|skin_face|脸部|脸|臉部|臉|顔/.test(n)) return 'face'
  if (/head|头部|头|頭部|頭/.test(n)) return 'head'
  if (/body|torso|cloth|outfit|coat|dress|身体|身體|躯干|軀幹|衣服|体|胴|服|上衣|裙/.test(n)) return 'body'
  return 'accessory'
}

const resolveLayerRole = (layer) => {
  if (layer?.role) return layer.role
  if (layer?.name) {
    const byName = classifyLayerRole(layer.name)
    if (byName !== 'accessory' || !layer?.id) return byName
  }
  return classifyLayerRole(layer?.id || layer?.name)
}

const VALID_PART_BLEND_MODES = new Set(['normal', 'multiply', 'screen', 'add'])

const normalizePartBlendMode = (blendMode) => {
  const normalized = typeof blendMode === 'string' ? blendMode.trim().toLowerCase() : ''
  return VALID_PART_BLEND_MODES.has(normalized) ? normalized : 'normal'
}

const DEPTH_PARALLAX_BY_ROLE = {
  back_hair: -0.45,
  tail: -0.35,
  wing: -0.3,
  body: 0.15,
  leg_l: 0.1,
  leg_r: 0.1,
  arm_l: 0.25,
  arm_r: 0.25,
  neck: 0.2,
  ribbon: 1.12,
  head: 0.55,
  face: 0.7,
  blush: 0.74,
  ear_l: 0.55,
  ear_r: 0.55,
  eye_l: 0.85,
  eye_r: 0.85,
  eyelid_l: 0.88,
  eyelid_r: 0.88,
  pupil_l: 0.9,
  pupil_r: 0.9,
  eyelash_l: 0.92,
  eyelash_r: 0.92,
  eye_highlight_l: 0.93,
  eye_highlight_r: 0.93,
  brow_l: 0.9,
  brow_r: 0.9,
  mouth_inside: 0.82,
  mouth: 0.85,
  hair_side_l: 1.05,
  hair_side_r: 1.05,
  glasses: 1.08,
  front_hair: 1.15,
  hat: 1.2,
  accessory: 0.65
}

const HEAD_ATTACHED_ROLES = new Set([
  'back_hair',
  'front_hair',
  'hair_side_l',
  'hair_side_r',
  'head',
  'face',
  'blush',
  'ear_l',
  'ear_r',
  'eye_l',
  'eye_r',
  'eyelid_l',
  'eyelid_r',
  'eyelash_l',
  'eyelash_r',
  'eye_highlight_l',
  'eye_highlight_r',
  'pupil_l',
  'pupil_r',
  'brow_l',
  'brow_r',
  'mouth',
  'mouth_inside',
  'glasses',
  'hat'
])

const PRIMARY_LIVE2D_MESH_ROLES = new Set([
  'face',
  'front_hair',
  'back_hair',
  'hair_side_l',
  'hair_side_r',
  'body'
])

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

const WARP_GRID_ROLES = new Set(['face', 'front_hair', 'back_hair', 'hair_side_l', 'hair_side_r', 'body'])

const createWarpGrid = ({ cols = 3, rows = 3, bounds, dxFn = () => 0, dyFn = () => 0 }) => {
  const deltas = []
  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows
    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols
      deltas.push(Number(dxFn(u, v).toFixed(3)), Number(dyFn(u, v).toFixed(3)))
    }
  }
  return {
    cols,
    rows,
    bounds: {
      x: Number(bounds.x),
      y: Number(bounds.y),
      width: Math.max(1, Number(bounds.width)),
      height: Math.max(1, Number(bounds.height))
    },
    deltas
  }
}

const buildWarpGridForRoleParam = (role, paramId, sign, bounds) => {
  if (!bounds || !WARP_GRID_ROLES.has(role)) return undefined
  if (sign === 0) {
    return createWarpGrid({ cols: 3, rows: 3, bounds })
  }
  if (role === 'face') {
    if (paramId === 'ParamAngleX') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => sign * ((u - 0.5) * -4 + Math.sin(v * Math.PI) * 3.5),
        dyFn: (u) => sign * (u - 0.5) * 2.5
      })
    }
    if (paramId === 'ParamAngleY') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => sign * (u - 0.5) * (v - 0.5) * 3,
        dyFn: (_u, v) => sign * (-4 + (1 - v) * 2.5)
      })
    }
  }
  if (role === 'front_hair') {
    if (paramId === 'ParamAngleX') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * (2 + v * 5),
        dyFn: (u) => sign * (u - 0.5) * 2
      })
    }
    if (paramId === 'ParamAngleY') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => sign * (u - 0.5) * v * 2.5,
        dyFn: (_u, v) => sign * (-3 - v * 2)
      })
    }
    if (paramId === 'ParamHairFront') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * v * v * 11,
        dyFn: (_u, v) => -Math.abs(sign) * v * 1.5
      })
    }
  }
  if (role === 'back_hair') {
    if (paramId === 'ParamAngleX') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * (-1.5 - v * 4.5),
        dyFn: (u, v) => sign * (u - 0.5) * v * 2
      })
    }
    if (paramId === 'ParamAngleY') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => sign * (u - 0.5) * v * -3,
        dyFn: (_u, v) => sign * (2 + v * 4)
      })
    }
    if (paramId === 'ParamHairBack') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * v * v * 14,
        dyFn: (_u, v) => -Math.abs(sign) * v * 2
      })
    }
  }
  if (role === 'hair_side_l' || role === 'hair_side_r') {
    const dir = role === 'hair_side_l' ? -1 : 1
    if (paramId === 'ParamAngleX') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * (1.5 + v * 4.5),
        dyFn: (u) => sign * (u - 0.5) * 1.8
      })
    }
    if (paramId === 'ParamAngleY') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * dir * v * 2.5,
        dyFn: (_u, v) => sign * (-2.5 - v * 2)
      })
    }
    if (paramId === 'ParamHairFront') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * v * v * 10,
        dyFn: (_u, v) => -Math.abs(sign) * v * 1.5
      })
    }
  }
  if (role === 'body') {
    if (paramId === 'ParamAngleX') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (_u, v) => sign * (1 - v) * 4.5,
        dyFn: (u, v) => sign * (u - 0.5) * (1 - v) * 1.5
      })
    }
    if (paramId === 'ParamAngleY') {
      return createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => sign * (u - 0.5) * (1 - v) * 2,
        dyFn: (_u, v) => sign * (1 - v) * -3.5
      })
    }
  }
  return undefined
}

const buildDeformersForRole = (role, bounds = null) => {
  const parallax = DEPTH_PARALLAX_BY_ROLE[role] ?? 0.5
  const angleXWarpNeg = buildWarpGridForRoleParam(role, 'ParamAngleX', -1, bounds)
  const angleXWarpZero = buildWarpGridForRoleParam(role, 'ParamAngleX', 0, bounds)
  const angleXWarpPos = buildWarpGridForRoleParam(role, 'ParamAngleX', 1, bounds)
  const angleYWarpNeg = buildWarpGridForRoleParam(role, 'ParamAngleY', -1, bounds)
  const angleYWarpZero = buildWarpGridForRoleParam(role, 'ParamAngleY', 0, bounds)
  const angleYWarpPos = buildWarpGridForRoleParam(role, 'ParamAngleY', 1, bounds)

  const deformers = [
    {
      parameterId: 'ParamAngleX',
      points: [
        { value: -30, offsetX: -14 * parallax, rotation: -3 * parallax, ...(angleXWarpNeg ? { warpGrid: angleXWarpNeg } : {}) },
        { value: 0, offsetX: 0, rotation: 0, ...(angleXWarpZero ? { warpGrid: angleXWarpZero } : {}) },
        { value: 30, offsetX: 14 * parallax, rotation: 3 * parallax, ...(angleXWarpPos ? { warpGrid: angleXWarpPos } : {}) }
      ]
    },
    {
      parameterId: 'ParamAngleY',
      points: [
        { value: -25, offsetY: 10 * parallax, ...(angleYWarpNeg ? { warpGrid: angleYWarpNeg } : {}) },
        { value: 0, offsetY: 0, ...(angleYWarpZero ? { warpGrid: angleYWarpZero } : {}) },
        { value: 25, offsetY: -10 * parallax, ...(angleYWarpPos ? { warpGrid: angleYWarpPos } : {}) }
      ]
    }
  ]

  if (role === 'front_hair' || role === 'hair_side_l' || role === 'hair_side_r') {
    const hairFrontNeg = buildWarpGridForRoleParam(role, 'ParamHairFront', -1, bounds)
    const hairFrontZero = buildWarpGridForRoleParam(role, 'ParamHairFront', 0, bounds)
    const hairFrontPos = buildWarpGridForRoleParam(role, 'ParamHairFront', 1, bounds)
    const sway = role === 'front_hair' ? 4 : 3.5
    const rot = role === 'front_hair' ? 3 : 3.5
    deformers.push({
      parameterId: 'ParamHairFront',
      points: [
        { value: -1, offsetX: -sway, rotation: -rot, ...(hairFrontNeg ? { warpGrid: hairFrontNeg } : {}) },
        { value: 0, offsetX: 0, rotation: 0, ...(hairFrontZero ? { warpGrid: hairFrontZero } : {}) },
        { value: 1, offsetX: sway, rotation: rot, ...(hairFrontPos ? { warpGrid: hairFrontPos } : {}) }
      ]
    })
  }
  if (role === 'back_hair') {
    const hairBackNeg = buildWarpGridForRoleParam(role, 'ParamHairBack', -1, bounds)
    const hairBackZero = buildWarpGridForRoleParam(role, 'ParamHairBack', 0, bounds)
    const hairBackPos = buildWarpGridForRoleParam(role, 'ParamHairBack', 1, bounds)
    deformers.push({
      parameterId: 'ParamHairBack',
      points: [
        { value: -1, offsetX: -6, rotation: -4, ...(hairBackNeg ? { warpGrid: hairBackNeg } : {}) },
        { value: 0, offsetX: 0, rotation: 0, ...(hairBackZero ? { warpGrid: hairBackZero } : {}) },
        { value: 1, offsetX: 6, rotation: 4, ...(hairBackPos ? { warpGrid: hairBackPos } : {}) }
      ]
    })
  }

  if (HEAD_ATTACHED_ROLES.has(role)) {
    deformers.push({
      parameterId: 'ParamAngleZ',
      points: [
        { value: -15, rotation: -12 },
        { value: 0, rotation: 0 },
        { value: 15, rotation: 12 }
      ]
    })
  }
  if (role === 'eye_l' || role === 'pupil_l' || role === 'eye_highlight_l') {
    deformers.push({
      parameterId: 'ParamEyeLOpen',
      points: [
        { value: 0, scaleY: 0.08 },
        { value: 1, scaleY: 1 }
      ]
    })
  }
  if (role === 'eye_r' || role === 'pupil_r' || role === 'eye_highlight_r') {
    deformers.push({
      parameterId: 'ParamEyeROpen',
      points: [
        { value: 0, scaleY: 0.08 },
        { value: 1, scaleY: 1 }
      ]
    })
  }
  if (role === 'eye_l' || role === 'eye_highlight_l') {
    deformers.push({
      parameterId: 'ParamEyeLSmile',
      points: [
        { value: 0, scaleY: 1, offsetY: 0 },
        { value: 1, scaleY: 0.65, offsetY: 1.5 }
      ]
    })
  }
  if (role === 'eye_r' || role === 'eye_highlight_r') {
    deformers.push({
      parameterId: 'ParamEyeRSmile',
      points: [
        { value: 0, scaleY: 1, offsetY: 0 },
        { value: 1, scaleY: 0.65, offsetY: 1.5 }
      ]
    })
  }
  if (role === 'eyelid_l' || role === 'eyelash_l') {
    const closeOffset = role === 'eyelash_l' ? 7 : 6
    const closeScaleY = role === 'eyelash_l' ? 0.25 : 0.35
    deformers.push(
      {
        parameterId: 'ParamEyeLOpen',
        points: [
          { value: 0, offsetY: closeOffset, scaleY: closeScaleY },
          { value: 1, offsetY: 0, scaleY: 1 }
        ]
      },
      {
        parameterId: 'ParamEyeLSmile',
        points: [
          { value: 0, offsetY: 0, scaleY: 1, rotation: 0 },
          { value: 1, offsetY: 2, scaleY: 0.45, rotation: -6 }
        ]
      }
    )
  }
  if (role === 'eyelid_r' || role === 'eyelash_r') {
    const closeOffset = role === 'eyelash_r' ? 7 : 6
    const closeScaleY = role === 'eyelash_r' ? 0.25 : 0.35
    deformers.push(
      {
        parameterId: 'ParamEyeROpen',
        points: [
          { value: 0, offsetY: closeOffset, scaleY: closeScaleY },
          { value: 1, offsetY: 0, scaleY: 1 }
        ]
      },
      {
        parameterId: 'ParamEyeRSmile',
        points: [
          { value: 0, offsetY: 0, scaleY: 1, rotation: 0 },
          { value: 1, offsetY: 2, scaleY: 0.45, rotation: 6 }
        ]
      }
    )
  }
  if (role === 'pupil_l' || role === 'pupil_r' || role === 'eye_highlight_l' || role === 'eye_highlight_r') {
    const gx = role.startsWith('eye_highlight') ? 3 : 5
    const gy = role.startsWith('eye_highlight') ? 2.5 : 4
    deformers.push(
      {
        parameterId: 'ParamEyeBallX',
        points: [
          { value: -1, offsetX: -gx },
          { value: 0, offsetX: 0 },
          { value: 1, offsetX: gx }
        ]
      },
      {
        parameterId: 'ParamEyeBallY',
        points: [
          { value: -1, offsetY: gy },
          { value: 0, offsetY: 0 },
          { value: 1, offsetY: -gy }
        ]
      }
    )
  }
  if (role === 'brow_l') {
    deformers.push({
      parameterId: 'ParamBrowLY',
      points: [
        { value: -1, offsetY: 4, rotation: 6 },
        { value: 0, offsetY: 0, rotation: 0 },
        { value: 1, offsetY: -4, rotation: -5 }
      ]
    })
  }
  if (role === 'brow_r') {
    deformers.push({
      parameterId: 'ParamBrowRY',
      points: [
        { value: -1, offsetY: 4, rotation: -6 },
        { value: 0, offsetY: 0, rotation: 0 },
        { value: 1, offsetY: -4, rotation: 5 }
      ]
    })
  }
  if (role === 'blush') {
    deformers.push({
      parameterId: 'ParamCheek',
      points: [
        { value: 0, scaleX: 0.88, scaleY: 0.85, offsetY: 1 },
        { value: 1, scaleX: 1.12, scaleY: 1.08, offsetY: -1 }
      ]
    })
  }
  if (role === 'mouth_inside') {
    deformers.push(
      {
        parameterId: 'ParamMouthOpenY',
        points: [
          { value: 0, scaleX: 0.85, scaleY: 0.1, offsetY: 0 },
          { value: 0.5, scaleX: 0.96, scaleY: 0.7, offsetY: 1 },
          { value: 1, scaleX: 1.04, scaleY: 1.15, offsetY: 2.2 }
        ]
      },
      {
        parameterId: 'ParamMouthForm',
        points: [
          { value: -1, scaleX: 0.78, scaleY: 1.05 },
          { value: 0, scaleX: 1, scaleY: 1 },
          { value: 1, scaleX: 1.16, scaleY: 0.94 }
        ]
      }
    )
  }
  if (role === 'mouth') {
    // 5-vowel morph points (closed / I / U / E / O / A shapes) across ParamMouthOpenY & ParamMouthForm
    deformers.push(
      {
        parameterId: 'ParamMouthOpenY',
        points: [
          { value: 0, scaleX: 1, scaleY: 0.55, offsetY: 0 },
          { value: 0.25, scaleX: 0.96, scaleY: 0.88, offsetY: 0.5 },
          { value: 0.5, scaleX: 0.92, scaleY: 1.22, offsetY: 1.2 },
          { value: 0.75, scaleX: 1.04, scaleY: 1.56, offsetY: 2.1 },
          { value: 1, scaleX: 1.08, scaleY: 1.9, offsetY: 3 }
        ]
      },
      {
        parameterId: 'ParamMouthForm',
        points: [
          { value: -1, scaleX: 0.72, scaleY: 1.15, offsetY: 2 },
          { value: -0.5, scaleX: 0.86, scaleY: 1.06, offsetY: 1 },
          { value: 0, scaleX: 1, scaleY: 1, offsetY: 0 },
          { value: 0.5, scaleX: 1.12, scaleY: 0.96, offsetY: -1 },
          { value: 1, scaleX: 1.24, scaleY: 0.9, offsetY: -2 }
        ]
      }
    )
  }
  if (role === 'body' || role === 'torso') {
    deformers.push(
      {
        parameterId: 'ParamBreath',
        points: [
          { value: 0, scaleY: 1, offsetY: 0 },
          { value: 1, scaleY: 1.03, offsetY: -2 }
        ]
      },
      {
        parameterId: 'ParamBodyAngleX',
        points: [
          { value: -10, offsetX: -5, rotation: -3 },
          { value: 0, offsetX: 0, rotation: 0 },
          { value: 10, offsetX: 5, rotation: 3 }
        ]
      },
      {
        parameterId: 'ParamBodyAngleZ',
        points: [
          { value: -10, offsetX: -4, rotation: -8 },
          { value: 0, offsetX: 0, rotation: 0 },
          { value: 10, offsetX: 4, rotation: 8 }
        ]
      }
    )
  }
  if (role === 'wing') {
    deformers.push(
      {
        parameterId: 'ParamBreath',
        points: [
          { value: 0, offsetY: 0, rotation: 0 },
          { value: 1, offsetY: -1.5, rotation: -2 }
        ]
      },
      {
        parameterId: 'ParamBodyAngleZ',
        points: [
          { value: -10, rotation: -7 },
          { value: 0, rotation: 0 },
          { value: 10, rotation: 7 }
        ]
      }
    )
  }
  if (role === 'ribbon') {
    deformers.push(
      {
        parameterId: 'ParamBodyAngleZ',
        points: [
          { value: -10, rotation: -6 },
          { value: 0, rotation: 0 },
          { value: 10, rotation: 6 }
        ]
      }
    )
  }
  return deformers
}

const resolveRoleMaskTargets = (layers = []) => {
  const masks = {}
  layers.forEach((layer, index) => {
    const id = layer.id || `layer_${index}`
    const role = resolveLayerRole(layer)
    if (role === 'eye_l' && !masks.eye_l) masks.eye_l = id
    if (role === 'eye_r' && !masks.eye_r) masks.eye_r = id
    if (role === 'mouth' && !masks.mouth) masks.mouth = id
  })
  return masks
}

const resolveClippingMaskForRole = (role, roleMasks) => {
  if ((role === 'pupil_l' || role === 'eye_highlight_l') && roleMasks.eye_l) return [roleMasks.eye_l]
  if ((role === 'pupil_r' || role === 'eye_highlight_r') && roleMasks.eye_r) return [roleMasks.eye_r]
  if (role === 'mouth_inside' && roleMasks.mouth) return [roleMasks.mouth]
  return undefined
}

const buildPartIdLookup = (layers = []) => {
  const lookup = new Map()
  const validPartIds = new Set()
  layers.forEach((layer, index) => {
    const id = layer.id || `layer_${index}`
    validPartIds.add(id)
    lookup.set(id, id)
    if (typeof layer.name === 'string' && layer.name.trim() && !lookup.has(layer.name.trim())) {
      lookup.set(layer.name.trim(), id)
    }
  })
  return { lookup, validPartIds }
}

const resolveLayerClippingMask = ({ layer, id, role, eyeMasks, lookup, validPartIds }) => {
  const candidates = []
  const roleDefault = resolveClippingMaskForRole(role, eyeMasks)
  if (Array.isArray(roleDefault)) candidates.push(...roleDefault)

  if (typeof layer.clippingBaseName === 'string' && layer.clippingBaseName.trim()) {
    const key = layer.clippingBaseName.trim()
    const resolved = lookup.get(key) || (validPartIds.has(key) ? key : null)
    if (resolved) candidates.push(resolved)
  }

  if (Array.isArray(layer.clippingMask)) {
    for (const rawTarget of layer.clippingMask) {
      if (typeof rawTarget !== 'string' || !rawTarget.trim()) continue
      const key = rawTarget.trim()
      const resolved = lookup.get(key) || (validPartIds.has(key) ? key : null)
      if (resolved) candidates.push(resolved)
    }
  }

  const deduped = []
  const seen = new Set()
  for (const targetId of candidates) {
    if (!targetId || targetId === id || seen.has(targetId)) continue
    seen.add(targetId)
    deduped.push(targetId)
  }
  return deduped.length > 0 ? deduped : undefined
}

const PHYSICS_CHAIN_CONFIG_BY_ROLE = {
  front_hair: { id: 'hair_front', segments: 3, stiffness: 28, damping: 0.32, maxAngleDeg: 22, gravity: 1, windScale: 0.65, inputParams: [{ id: 'ParamAngleX', weight: 0.4 }, { id: 'ParamAngleZ', weight: 0.7 }, { id: 'ParamHairFront', weight: 0.8 }] },
  back_hair: { id: 'hair_back', segments: 4, stiffness: 18, damping: 0.3, maxAngleDeg: 24, gravity: 1.1, windScale: 0.85, inputParams: [{ id: 'ParamAngleX', weight: 0.55 }, { id: 'ParamAngleZ', weight: 0.7 }, { id: 'ParamHairBack', weight: 0.8 }] },
  hair_side_l: { id: 'hair_side_l', segments: 3, stiffness: 24, damping: 0.32, maxAngleDeg: 20, gravity: 1, windScale: 0.75, inputParams: [{ id: 'ParamAngleX', weight: 0.45 }, { id: 'ParamAngleZ', weight: 0.65 }, { id: 'ParamHairFront', weight: 0.7 }] },
  hair_side_r: { id: 'hair_side_r', segments: 3, stiffness: 24, damping: 0.32, maxAngleDeg: 20, gravity: 1, windScale: 0.75, inputParams: [{ id: 'ParamAngleX', weight: 0.45 }, { id: 'ParamAngleZ', weight: 0.65 }, { id: 'ParamHairFront', weight: 0.7 }] },
  ear_l: { id: 'ear_l', segments: 2, stiffness: 26, damping: 0.35, maxAngleDeg: 18, gravity: 0.8, windScale: 0.35, inputParams: [{ id: 'ParamAngleX', weight: 0.35 }, { id: 'ParamAngleZ', weight: 0.65 }] },
  ear_r: { id: 'ear_r', segments: 2, stiffness: 26, damping: 0.35, maxAngleDeg: 18, gravity: 0.8, windScale: 0.35, inputParams: [{ id: 'ParamAngleX', weight: 0.35 }, { id: 'ParamAngleZ', weight: 0.65 }] },
  ribbon: { id: 'ribbon', segments: 2, stiffness: 22, damping: 0.3, maxAngleDeg: 22, gravity: 0.9, windScale: 0.65, inputParams: [{ id: 'ParamAngleX', weight: 0.35 }, { id: 'ParamBodyAngleX', weight: 0.5 }, { id: 'ParamBodyAngleZ', weight: 0.5 }] },
  wing: { id: 'wing', segments: 3, stiffness: 20, damping: 0.34, maxAngleDeg: 24, gravity: 0.7, windScale: 0.55, inputParams: [{ id: 'ParamBodyAngleX', weight: 0.55 }, { id: 'ParamBodyAngleZ', weight: 0.5 }, { id: 'ParamBreath', weight: 0.3 }] },
  tail: { id: 'tail', segments: 3, stiffness: 20, damping: 0.3, maxAngleDeg: 28, gravity: 1, windScale: 0.7, inputParams: [{ id: 'ParamAngleX', weight: 0.4 }, { id: 'ParamBodyAngleX', weight: 0.6 }] }
}

const buildPhysicsChainsForParts = (parts, roleById = new Map(), { skipRoles = new Set() } = {}) => {
  const physics = []
  const seenChainIds = new Set()
  for (const part of parts) {
    const role = roleById.get(part.id) || classifyLayerRole(part.id)
    if (skipRoles.has(role)) continue
    const cfg = PHYSICS_CHAIN_CONFIG_BY_ROLE[role]
    if (!cfg) continue
    const chainId = seenChainIds.has(cfg.id) ? `${cfg.id}_${part.id}` : cfg.id
    seenChainIds.add(chainId)
    physics.push({
      id: chainId,
      partId: part.id,
      inputParams: cfg.inputParams,
      segments: cfg.segments,
      windScale: cfg.windScale,
      stiffness: cfg.stiffness,
      damping: cfg.damping,
      maxAngleDeg: cfg.maxAngleDeg,
      gravity: cfg.gravity
    })
  }
  return physics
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

  const eyeMasks = resolveRoleMaskTargets(layers)
  const { lookup: partLookup, validPartIds } = buildPartIdLookup(layers)
  const roleById = new Map()
  const blushPartIds = []
  const parts = layers.map((layer, index) => {
    const id = layer.id || `layer_${index}`
    const role = resolveLayerRole(layer)
    roleById.set(id, role)
    if (role === 'blush') blushPartIds.push(id)
    const lx = Number(layer.x ?? 0)
    const ly = Number(layer.y ?? 0)
    const lw = Math.max(4, Number(layer.width ?? width))
    const lh = Math.max(4, Number(layer.height ?? height))
    const cols = PRIMARY_LIVE2D_MESH_ROLES.has(role) ? 6 : 4
    const rows = cols
    const parentBoneId = HEAD_ATTACHED_ROLES.has(role) ? 'head' : 'torso'
    const clippingMask = resolveLayerClippingMask({ layer, id, role, eyeMasks, lookup: partLookup, validPartIds })
    const defaultOpacity = role === 'blush' ? 0.25 : 1

    return {
      id,
      slot: id,
      image: layer.image,
      zIndex: Number(layer.zIndex ?? index),
      opacity: layer.opacity ?? defaultOpacity,
      visible: layer.visible !== false,
      blendMode: normalizePartBlendMode(layer.blendMode),
      ...(clippingMask ? { clippingMask } : {}),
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
      deformers: buildDeformersForRole(role, { x: lx, y: ly, width: lw, height: lh })
    }
  })

  const physics = buildPhysicsChainsForParts(parts, roleById)
  const withBlushOpacity = (expr, blushOpacity) => (
    blushPartIds.length > 0
      ? { ...expr, partOpacity: Object.fromEntries(blushPartIds.map((pid) => [pid, blushOpacity])) }
      : expr
  )

  const expressions = {
    normal: withBlushOpacity({ parameters: { ParamMouthForm: 0.15, ParamBrowLY: 0, ParamBrowRY: 0, ParamCheek: 0.15 } }, 0.25),
    happy: withBlushOpacity({ parameters: { ParamMouthForm: 0.9, ParamMouthOpenY: 0.35, ParamBrowLY: 0.4, ParamBrowRY: 0.4, ParamEyeLOpen: 0.65, ParamEyeROpen: 0.65, ParamEyeLSmile: 0.85, ParamEyeRSmile: 0.85, ParamCheek: 0.65 } }, 0.85),
    shy: withBlushOpacity({ parameters: { ParamAngleX: -8, ParamAngleY: -6, ParamAngleZ: 6, ParamBrowLY: 0.25, ParamBrowRY: 0.25, ParamMouthForm: 0.25, ParamEyeLOpen: 0.8, ParamEyeROpen: 0.8, ParamEyeLSmile: 0.45, ParamEyeRSmile: 0.45, ParamCheek: 0.95 } }, 1),
    love: withBlushOpacity({ parameters: { ParamAngleZ: -8, ParamBrowLY: 0.45, ParamBrowRY: 0.45, ParamMouthForm: 0.85, ParamEyeLOpen: 0.72, ParamEyeROpen: 0.72, ParamEyeLSmile: 0.95, ParamEyeRSmile: 0.95, ParamCheek: 1 } }, 1),
    focused: withBlushOpacity({ parameters: { ParamAngleY: -4, ParamBrowLY: -0.25, ParamBrowRY: -0.25, ParamMouthForm: 0 } }, 0.1),
    busy: withBlushOpacity({ parameters: { ParamAngleX: 5, ParamAngleY: -6, ParamBrowLY: -0.15, ParamBrowRY: -0.15 } }, 0.1),
    question: withBlushOpacity({ parameters: { ParamAngleZ: 10, ParamBrowLY: 0.5, ParamBrowRY: -0.15, ParamMouthForm: -0.15 } }, 0.15),
    concerned: withBlushOpacity({ parameters: { ParamAngleY: -8, ParamBrowLY: -0.5, ParamBrowRY: -0.5, ParamMouthForm: -0.7 } }, 0.1)
  }

  const animations = {
    idle: {
      durationMs: 3200,
      loop: true,
      fadeInMs: 220,
      fadeOutMs: 220,
      interpolation: 'ease-in-out',
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: -2 }, { timeMs: 1600, value: 2 }, { timeMs: 3200, value: -2 }]
      }
    },
    speaking: {
      durationMs: 1200,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthOpenY: [{ timeMs: 0, value: 0.15 }, { timeMs: 300, value: 0.85 }, { timeMs: 600, value: 0.35 }, { timeMs: 900, value: 0.95 }, { timeMs: 1200, value: 0.15 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.1 }, { timeMs: 400, value: 0.5 }, { timeMs: 800, value: -0.4 }, { timeMs: 1200, value: 0.1 }],
        ParamAngleY: [{ timeMs: 0, value: 0 }, { timeMs: 600, value: 4 }, { timeMs: 1200, value: 0 }]
      }
    },
    thinking: {
      durationMs: 2200,
      loop: true,
      fadeInMs: 200,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleZ: [{ timeMs: 0, value: 8 }, { timeMs: 1100, value: 12 }, { timeMs: 2200, value: 8 }],
        ParamEyeBallY: [{ timeMs: 0, value: 0.6 }, { timeMs: 2200, value: 0.6 }]
      }
    },
    working: {
      durationMs: 1400,
      loop: true,
      fadeInMs: 180,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -6 }, { timeMs: 700, value: 2 }, { timeMs: 1400, value: -6 }]
      }
    },
    waiting: {
      durationMs: 2600,
      loop: true,
      fadeInMs: 220,
      fadeOutMs: 220,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleX: [{ timeMs: 0, value: -10 }, { timeMs: 1300, value: 10 }, { timeMs: 2600, value: -10 }]
      }
    },
    waving: {
      durationMs: 1200,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleZ: [{ timeMs: 0, value: 0 }, { timeMs: 300, value: -10 }, { timeMs: 700, value: 10 }, { timeMs: 1200, value: 0 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.8 }, { timeMs: 1200, value: 0.8 }]
      }
    },
    walking: {
      durationMs: 900,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: -4 }, { timeMs: 450, value: 4 }, { timeMs: 900, value: -4 }],
        ParamAngleY: [{ timeMs: 0, value: 0 }, { timeMs: 225, value: 5 }, { timeMs: 450, value: 0 }, { timeMs: 675, value: 5 }, { timeMs: 900, value: 0 }],
        ParamHairFront: [{ timeMs: 0, value: -0.35 }, { timeMs: 450, value: 0.35 }, { timeMs: 900, value: -0.35 }]
      }
    },
    'running-right': {
      durationMs: 640,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: 8 }, { timeMs: 320, value: 10 }, { timeMs: 640, value: 8 }],
        ParamAngleX: [{ timeMs: 0, value: 12 }, { timeMs: 320, value: 16 }, { timeMs: 640, value: 12 }],
        ParamHairFront: [{ timeMs: 0, value: -0.6 }, { timeMs: 320, value: -0.8 }, { timeMs: 640, value: -0.6 }],
        ParamHairBack: [{ timeMs: 0, value: -0.8 }, { timeMs: 320, value: -1 }, { timeMs: 640, value: -0.8 }]
      }
    },
    'running-left': {
      durationMs: 640,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: -8 }, { timeMs: 320, value: -10 }, { timeMs: 640, value: -8 }],
        ParamAngleX: [{ timeMs: 0, value: -12 }, { timeMs: 320, value: -16 }, { timeMs: 640, value: -12 }],
        ParamHairFront: [{ timeMs: 0, value: 0.6 }, { timeMs: 320, value: 0.8 }, { timeMs: 640, value: 0.6 }],
        ParamHairBack: [{ timeMs: 0, value: 0.8 }, { timeMs: 320, value: 1 }, { timeMs: 640, value: 0.8 }]
      }
    },
    jumping: {
      durationMs: 950,
      loop: false,
      fadeInMs: 100,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -8 }, { timeMs: 450, value: 16 }, { timeMs: 950, value: 0 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.5 }, { timeMs: 450, value: 1 }, { timeMs: 950, value: 0.2 }],
        ParamHairBack: [{ timeMs: 0, value: 0 }, { timeMs: 450, value: 0.7 }, { timeMs: 950, value: 0 }]
      }
    },
    happy: {
      durationMs: 1200,
      loop: false,
      fadeInMs: 160,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthForm: [{ timeMs: 0, value: 1 }, { timeMs: 1200, value: 0.9 }],
        ParamAngleY: [{ timeMs: 0, value: 8 }, { timeMs: 600, value: 14 }, { timeMs: 1200, value: 0 }]
      }
    },
    concerned: {
      durationMs: 1400,
      loop: false,
      fadeInMs: 180,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -8 }, { timeMs: 1400, value: -8 }],
        ParamMouthForm: [{ timeMs: 0, value: -0.7 }, { timeMs: 1400, value: -0.7 }]
      }
    },
    failed: {
      durationMs: 1500,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleX: [{ timeMs: 0, value: -18 }, { timeMs: 500, value: 18 }, { timeMs: 1000, value: -12 }, { timeMs: 1500, value: 0 }],
        ParamMouthForm: [{ timeMs: 0, value: -0.9 }, { timeMs: 1500, value: -0.9 }]
      }
    },
    success: {
      durationMs: 1100,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: 0 }, { timeMs: 450, value: 14 }, { timeMs: 1100, value: 0 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.8 }, { timeMs: 550, value: 1 }, { timeMs: 1100, value: 0.8 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0 }, { timeMs: 450, value: 0.5 }, { timeMs: 1100, value: 0 }]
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
  if (HEAD_ATTACHED_ROLES.has(role)) {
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

  const eyeMasks = resolveRoleMaskTargets(layers)
  const { lookup: partLookup, validPartIds } = buildPartIdLookup(layers)
  const spineRoleById = new Map()
  const deformerRoles = new Set([
    'eye_l', 'pupil_l', 'eye_highlight_l', 'eyelid_l', 'eyelash_l',
    'eye_r', 'pupil_r', 'eye_highlight_r', 'eyelid_r', 'eyelash_r',
    'mouth', 'mouth_inside', 'blush',
    'face', 'front_hair', 'back_hair', 'hair_side_l', 'hair_side_r', 'body'
  ])
  const parts = layers.map((layer, index) => {
    const id = layer.id || `layer_${index}`
    const role = resolveLayerRole(layer)
    spineRoleById.set(id, role)
    const lx = Number(layer.x ?? 0)
    const ly = Number(layer.y ?? 0)
    const lw = Math.max(4, Number(layer.width ?? width))
    const lh = Math.max(4, Number(layer.height ?? height))
    const [bA, bB] = pickSpineBonesForRole(role)
    const anchorA = boneAnchorGuess[bA] || lm.torsoCenter
    const anchorB = boneAnchorGuess[bB] || lm.pelvis

    const cols = ['body', 'face', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'tail'].includes(role) ? 4 : 2
    const rows = cols
    const clippingMask = resolveLayerClippingMask({ layer, id, role, eyeMasks, lookup: partLookup, validPartIds })
    return {
      id,
      slot: id,
      image: layer.image,
      zIndex: Number(layer.zIndex ?? index),
      opacity: layer.opacity ?? 1,
      visible: layer.visible !== false,
      blendMode: normalizePartBlendMode(layer.blendMode),
      ...(clippingMask ? { clippingMask } : {}),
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
      deformers: deformerRoles.has(role)
        ? buildDeformersForRole(role, { x: lx, y: ly, width: lw, height: lh })
        : []
    }
  })

  const ikConstraints = [
    { id: 'leg_l_ik', bones: ['thigh_l', 'shin_l'], targetX: lm.pelvis.x - 20, targetY: height * 0.9, bendDirection: 1, mix: 0 },
    { id: 'leg_r_ik', bones: ['thigh_r', 'shin_r'], targetX: lm.pelvis.x + 20, targetY: height * 0.9, bendDirection: -1, mix: 0 }
  ]

  const physics = [
    { id: 'tail_spring', boneId: 'tail_0', inputParams: [{ id: 'ParamAngleX', weight: 0.35 }], segments: 3, windScale: 0.7, stiffness: 20, damping: 0.3, maxAngleDeg: 28, gravity: 1 },
    ...buildPhysicsChainsForParts(parts, spineRoleById, { skipRoles: new Set(['tail']) })
  ]

  const animations = {
    idle: {
      durationMs: 2400,
      loop: true,
      fadeInMs: 220,
      fadeOutMs: 220,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 1200, x: 0, y: -4 }, { timeMs: 2400, x: 0, y: 0 }] },
        torso: { rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 1200, angle: 2 }, { timeMs: 2400, angle: -2 }] },
        head: { rotate: [{ timeMs: 0, angle: 3 }, { timeMs: 1200, angle: -3 }, { timeMs: 2400, angle: 3 }] }
      }
    },
    speaking: {
      durationMs: 1200,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthOpenY: [{ timeMs: 0, value: 0.15 }, { timeMs: 300, value: 0.85 }, { timeMs: 600, value: 0.35 }, { timeMs: 900, value: 0.95 }, { timeMs: 1200, value: 0.15 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.1 }, { timeMs: 400, value: 0.5 }, { timeMs: 800, value: -0.4 }, { timeMs: 1200, value: 0.1 }]
      },
      bones: {
        head: { rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 600, angle: 3 }, { timeMs: 1200, angle: -2 }] }
      }
    },
    walking: {
      durationMs: 900,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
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
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: 10 }, { timeMs: 320, angle: 14 }, { timeMs: 640, angle: 10 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: 38 }, { timeMs: 320, angle: -38 }, { timeMs: 640, angle: 38 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: -38 }, { timeMs: 320, angle: 38 }, { timeMs: 640, angle: -38 }] }
      }
    },
    'running-left': {
      durationMs: 640,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: -10 }, { timeMs: 320, angle: -14 }, { timeMs: 640, angle: -10 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: -38 }, { timeMs: 320, angle: 38 }, { timeMs: 640, angle: -38 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: 38 }, { timeMs: 320, angle: -38 }, { timeMs: 640, angle: 38 }] }
      }
    },
    jumping: {
      durationMs: 950,
      loop: false,
      fadeInMs: 100,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 180, x: 0, y: 14 }, { timeMs: 520, x: 0, y: -48 }, { timeMs: 950, x: 0, y: 0 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 520, angle: -55 }, { timeMs: 950, angle: 0 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 520, angle: 55 }, { timeMs: 950, angle: 0 }] }
      }
    },
    waving: {
      durationMs: 1100,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      bones: {
        arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 250, angle: -95 }, { timeMs: 550, angle: -70 }, { timeMs: 850, angle: -95 }, { timeMs: 1100, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 550, angle: 8 }, { timeMs: 1100, angle: 0 }] }
      }
    },
    happy: {
      durationMs: 1100,
      loop: false,
      fadeInMs: 160,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthForm: [{ timeMs: 0, value: 0.9 }, { timeMs: 1100, value: 0.9 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0.3 }, { timeMs: 550, value: 0.5 }, { timeMs: 1100, value: 0.2 }]
      },
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 360, x: 0, y: -12 }, { timeMs: 1100, x: 0, y: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 550, angle: 6 }, { timeMs: 1100, angle: 0 }] }
      }
    },
    concerned: {
      durationMs: 1300,
      loop: false,
      fadeInMs: 180,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthForm: [{ timeMs: 0, value: -0.7 }, { timeMs: 1300, value: -0.7 }]
      },
      bones: {
        head: { rotate: [{ timeMs: 0, angle: -6 }, { timeMs: 650, angle: -10 }, { timeMs: 1300, angle: -6 }] }
      }
    },
    thinking: {
      durationMs: 1800,
      loop: true,
      fadeInMs: 200,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      bones: {
        head: { rotate: [{ timeMs: 0, angle: 10 }, { timeMs: 900, angle: 14 }, { timeMs: 1800, angle: 10 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: -42 }, { timeMs: 1800, angle: -42 }] }
      }
    },
    working: {
      durationMs: 900,
      loop: true,
      fadeInMs: 180,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: 6 }, { timeMs: 450, angle: 10 }, { timeMs: 900, angle: 6 }] },
        forearm_l: { rotate: [{ timeMs: 0, angle: -18 }, { timeMs: 450, angle: 12 }, { timeMs: 900, angle: -18 }] },
        forearm_r: { rotate: [{ timeMs: 0, angle: 18 }, { timeMs: 450, angle: -12 }, { timeMs: 900, angle: 18 }] }
      }
    },
    waiting: {
      durationMs: 2200,
      loop: true,
      fadeInMs: 220,
      fadeOutMs: 220,
      interpolation: 'ease-in-out',
      bones: {
        head: { rotate: [{ timeMs: 0, angle: -8 }, { timeMs: 1100, angle: 8 }, { timeMs: 2200, angle: -8 }] }
      }
    },
    failed: {
      durationMs: 1200,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      bones: {
        torso: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 600, angle: -12 }, { timeMs: 1200, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 400, angle: -15 }, { timeMs: 800, angle: 15 }, { timeMs: 1200, angle: 0 }] }
      }
    },
    success: {
      durationMs: 1000,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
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
      happy: { parameters: { ParamMouthForm: 0.9, ParamMouthOpenY: 0.4, ParamEyeLSmile: 0.8, ParamEyeRSmile: 0.8, ParamCheek: 0.6 } },
      shy: { parameters: { ParamAngleZ: 6, ParamMouthForm: 0.25, ParamEyeLSmile: 0.45, ParamEyeRSmile: 0.45, ParamCheek: 0.95 } },
      love: { parameters: { ParamAngleZ: -8, ParamMouthForm: 0.85, ParamEyeLSmile: 0.9, ParamEyeRSmile: 0.9, ParamCheek: 1 } },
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
