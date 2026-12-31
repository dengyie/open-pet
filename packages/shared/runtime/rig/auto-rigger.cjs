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
  if (/ponytail|twintail|双马尾|双馬尾|马尾|馬尾|ツインテ/.test(n)) return 'ponytail'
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
  if (/skirt|裙|スカート/.test(n)) return 'skirt'
  if (/cape|cloak|披风|斗篷|マント/.test(n)) return 'cape'
  if (/scarf|围巾|マフラー/.test(n)) return 'scarf'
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
  ponytail: -0.42,
  cape: -0.38,
  tail: -0.35,
  wing: -0.3,
  body: 0.15,
  skirt: 0.18,
  leg_l: 0.1,
  leg_r: 0.1,
  arm_l: 0.25,
  arm_r: 0.25,
  neck: 0.2,
  scarf: 0.95,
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
  'ponytail',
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

const JOINT_DENSE_ROLES = new Set(['face', 'body', 'arm_l', 'arm_r', 'leg_l', 'leg_r'])
const PENDULUM_DENSE_ROLES = new Set([
  'front_hair',
  'back_hair',
  'ponytail',
  'hair_side_l',
  'hair_side_r',
  'tail',
  'ribbon',
  'skirt',
  'cape',
  'scarf',
  'ear_l',
  'ear_r',
  'wing'
])

const resolveDensityProfileForRole = (role) => {
  if (JOINT_DENSE_ROLES.has(role)) return 'joint-dense'
  if (PENDULUM_DENSE_ROLES.has(role)) return 'vertical-pendulum'
  return 'uniform'
}

const JOINT_DENSE_K = 1.4
const JOINT_DENSE_TANH_K = Math.tanh(JOINT_DENSE_K)

/**
 * Remaps a normalized grid coordinate in [0, 1] according to the requested mesh density profile.
 * @param {number} t
 * @param {'uniform'|'joint-dense'|'vertical-pendulum'} densityProfile
 * @param {'u'|'v'} axis
 * @returns {number}
 */
const mapDensityCoord = (t, densityProfile, axis) => {
  if (t <= 0) return 0
  if (t >= 1) return 1
  if (densityProfile === 'joint-dense') {
    const centered = 2 * t - 1
    return 0.5 + (0.5 * Math.atanh(JOINT_DENSE_TANH_K * centered)) / JOINT_DENSE_K
  }
  if (densityProfile === 'vertical-pendulum') {
    return axis === 'v' ? 1 - Math.pow(1 - t, 1.35) : t
  }
  return t
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

const createSubdividedGridMesh = ({
  x,
  y,
  width,
  height,
  cols = 4,
  rows = 4,
  boneWeightsFn = null,
  densityProfile = 'uniform',
  alphaBbox = null,
  alphaGrid = null
}) => {
  const fullW = Math.max(1e-6, Number(width) || 1)
  const fullH = Math.max(1e-6, Number(height) || 1)
  let gx = x
  let gy = y
  let gw = width
  let gh = height
  let fittedToAlphaBbox = false

  if (
    alphaBbox &&
    typeof alphaBbox === 'object' &&
    Number.isFinite(Number(alphaBbox.x)) &&
    Number.isFinite(Number(alphaBbox.y)) &&
    Number(alphaBbox.width) > 0 &&
    Number(alphaBbox.height) > 0
  ) {
    const abx0 = Math.max(0, Math.min(fullW, Number(alphaBbox.x)))
    const aby0 = Math.max(0, Math.min(fullH, Number(alphaBbox.y)))
    const abx1 = Math.max(abx0, Math.min(fullW, Number(alphaBbox.x) + Number(alphaBbox.width)))
    const aby1 = Math.max(aby0, Math.min(fullH, Number(alphaBbox.y) + Number(alphaBbox.height)))
    const isTighter = abx1 > abx0 && aby1 > aby0 && (abx0 > 0 || aby0 > 0 || abx1 < fullW || aby1 < fullH)
    if (isTighter) {
      const pad = 2
      const bx0 = Math.max(0, Math.min(fullW, abx0 - pad))
      const by0 = Math.max(0, Math.min(fullH, aby0 - pad))
      const bx1 = Math.max(bx0 + 1e-3, Math.min(fullW, abx1 + pad))
      const by1 = Math.max(by0 + 1e-3, Math.min(fullH, aby1 + pad))
      gx = x + bx0
      gy = y + by0
      gw = bx1 - bx0
      gh = by1 - by0
      fittedToAlphaBbox = true
    }
  }

  const vertices = []
  const uvs = []
  const triangles = []
  const boneWeights = boneWeightsFn ? [] : null

  for (let r = 0; r <= rows; r += 1) {
    const ty = mapDensityCoord(r / rows, densityProfile, 'v')
    for (let c = 0; c <= cols; c += 1) {
      const tx = mapDensityCoord(c / cols, densityProfile, 'u')
      const vx = gx + tx * gw
      const vy = gy + ty * gh
      const u = fittedToAlphaBbox ? clamp01((vx - x) / fullW) : tx
      const v = fittedToAlphaBbox ? clamp01((vy - y) / fullH) : ty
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

  if (
    alphaGrid &&
    typeof alphaGrid === 'object' &&
    Number.isInteger(alphaGrid.cols) &&
    alphaGrid.cols >= 2 &&
    Number.isInteger(alphaGrid.rows) &&
    alphaGrid.rows >= 2 &&
    Array.isArray(alphaGrid.cells) &&
    alphaGrid.cells.length === alphaGrid.cols * alphaGrid.rows
  ) {
    const gCols = alphaGrid.cols
    const gRows = alphaGrid.rows
    const gCells = alphaGrid.cells
    const isCellOccupied = (u, v) => {
      const col = Math.min(gCols - 1, Math.max(0, Math.floor(clamp01(u) * gCols)))
      const row = Math.min(gRows - 1, Math.max(0, Math.floor(clamp01(v) * gRows)))
      return Number(gCells[row * gCols + col]) > 0
    }
    const keptTriangles = []
    for (let t = 0; t < triangles.length; t += 3) {
      const i0 = triangles[t]
      const i1 = triangles[t + 1]
      const i2 = triangles[t + 2]
      const u0 = uvs[i0 * 2]
      const v0 = uvs[i0 * 2 + 1]
      const u1 = uvs[i1 * 2]
      const v1 = uvs[i1 * 2 + 1]
      const u2 = uvs[i2 * 2]
      const v2 = uvs[i2 * 2 + 1]
      const uc = (u0 + u1 + u2) / 3
      const vc = (v0 + v1 + v2) / 3
      if (isCellOccupied(u0, v0) || isCellOccupied(u1, v1) || isCellOccupied(u2, v2) || isCellOccupied(uc, vc)) {
        keptTriangles.push(i0, i1, i2)
      }
    }
    if (keptTriangles.length >= 6 && keptTriangles.length < triangles.length) {
      const remap = new Int32Array(vertices.length / 2).fill(-1)
      const compactedVertices = []
      const compactedUvs = []
      const compactedWeights = boneWeights ? [] : null
      const remappedTriangles = new Array(keptTriangles.length)
      let nextIdx = 0
      for (let k = 0; k < keptTriangles.length; k += 1) {
        const oldIdx = keptTriangles[k]
        let newIdx = remap[oldIdx]
        if (newIdx === -1) {
          newIdx = nextIdx
          nextIdx += 1
          remap[oldIdx] = newIdx
          compactedVertices.push(vertices[oldIdx * 2], vertices[oldIdx * 2 + 1])
          compactedUvs.push(uvs[oldIdx * 2], uvs[oldIdx * 2 + 1])
          if (compactedWeights) compactedWeights.push(boneWeights[oldIdx])
        }
        remappedTriangles[k] = newIdx
      }
      return {
        vertices: compactedVertices,
        uvs: compactedUvs,
        triangles: remappedTriangles,
        ...(compactedWeights ? { boneWeights: compactedWeights } : {})
      }
    }
  }

  return { vertices, uvs, triangles, ...(boneWeights ? { boneWeights } : {}) }
}

const isValidPoint = (pt) => Boolean(
  pt &&
  typeof pt === 'object' &&
  Number.isFinite(Number(pt.x)) &&
  Number.isFinite(Number(pt.y))
)

const roundCoord = (val) => Math.round(Number(val) * 100) / 100

const pt = (x, y) => ({ x: roundCoord(x), y: roundCoord(y) })

const getEffectiveLayerBounds = (layer, canvasWidth, canvasHeight) => {
  const lx = Number.isFinite(Number(layer?.x)) ? Number(layer.x) : 0
  const ly = Number.isFinite(Number(layer?.y)) ? Number(layer.y) : 0
  const lw = Math.max(1, Number.isFinite(Number(layer?.width)) ? Number(layer.width) : canvasWidth)
  const lh = Math.max(1, Number.isFinite(Number(layer?.height)) ? Number(layer.height) : canvasHeight)
  const ab = layer?.alphaBbox
  if (
    ab &&
    typeof ab === 'object' &&
    Number.isFinite(Number(ab.x)) &&
    Number.isFinite(Number(ab.y)) &&
    Number(ab.width) > 0 &&
    Number(ab.height) > 0
  ) {
    const x = lx + Number(ab.x)
    const y = ly + Number(ab.y)
    const width = Math.max(1, Number(ab.width))
    const height = Math.max(1, Number(ab.height))
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, cx: x + width * 0.5, cy: y + height * 0.5 }
  }
  return { x: lx, y: ly, width: lw, height: lh, left: lx, top: ly, right: lx + lw, bottom: ly + lh, cx: lx + lw * 0.5, cy: ly + lh * 0.5 }
}

const unionEntryBounds = (entries = []) => {
  if (!entries.length) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const e of entries) {
    left = Math.min(left, e.bounds.left)
    top = Math.min(top, e.bounds.top)
    right = Math.max(right, e.bounds.right)
    bottom = Math.max(bottom, e.bounds.bottom)
  }
  const width = Math.max(1, right - left)
  const height = Math.max(1, bottom - top)
  return { x: left, y: top, width, height, left, top, right, bottom, cx: left + width * 0.5, cy: top + height * 0.5 }
}

const inferLandmarksFromLayers = (layers = [], canvas = { width: 512, height: 512 }, explicitLandmarks = {}) => {
  const canvasWidth = Math.max(128, Math.round(Number(canvas?.width) || 512))
  const canvasHeight = Math.max(128, Math.round(Number(canvas?.height) || 512))
  const safeExplicit = explicitLandmarks && typeof explicitLandmarks === 'object' ? explicitLandmarks : {}
  const pickExplicit = (key, fallback) => (
    isValidPoint(safeExplicit[key])
      ? { x: Number(safeExplicit[key].x), y: Number(safeExplicit[key].y) }
      : fallback
  )

  const allEntries = (Array.isArray(layers) ? layers : []).map((layer) => ({
    layer,
    role: resolveLayerRole(layer),
    visible: layer?.visible !== false,
    bounds: getEffectiveLayerBounds(layer, canvasWidth, canvasHeight)
  }))
  const visibleEntries = allEntries.filter((e) => e.visible)
  const activeEntries = visibleEntries.length > 0 ? visibleEntries : allEntries

  const byRole = (role) => activeEntries.filter((e) => e.role === role)
  const firstRole = (...roles) => {
    for (const r of roles) {
      const hit = activeEntries.find((e) => e.role === r)
      if (hit) return hit
    }
    return null
  }

  const charBounds = unionEntryBounds(activeEntries) || {
    x: canvasWidth * 0.25,
    y: canvasHeight * 0.1,
    width: canvasWidth * 0.5,
    height: canvasHeight * 0.8,
    left: canvasWidth * 0.25,
    top: canvasHeight * 0.1,
    right: canvasWidth * 0.75,
    bottom: canvasHeight * 0.9,
    cx: canvasWidth * 0.5,
    cy: canvasHeight * 0.5
  }

  const faceEntries = [...byRole('face'), ...byRole('head')]
  const headUnion = unionEntryBounds(faceEntries)
  const faceEntry = firstRole('face', 'head')
  const bodyUnion = unionEntryBounds([...byRole('body'), ...byRole('torso')])
  const eyeLEntry = firstRole('eye_l', 'pupil_l', 'eyelid_l')
  const eyeREntry = firstRole('eye_r', 'pupil_r', 'eyelid_r')
  const mouthEntry = firstRole('mouth', 'mouth_inside')
  const neckEntry = firstRole('neck')
  const armLEntry = firstRole('arm_l')
  const armREntry = firstRole('arm_r')
  const legLEntry = firstRole('leg_l')
  const legREntry = firstRole('leg_r')
  const tailEntry = firstRole('tail')

  const headRefBounds = faceEntry?.bounds || headUnion
  const inferredHeadW = headRefBounds ? headRefBounds.width : Math.max(40, charBounds.width * 0.45)
  const inferredHeadH = headRefBounds ? headRefBounds.height : Math.max(40, charBounds.height * 0.28)

  const inferredHeadCenter = headRefBounds
    ? pt(headRefBounds.cx, headRefBounds.cy)
    : (eyeLEntry && eyeREntry
      ? pt((eyeLEntry.bounds.cx + eyeREntry.bounds.cx) * 0.5, (eyeLEntry.bounds.cy + eyeREntry.bounds.cy) * 0.5 + inferredHeadH * 0.05)
      : (activeEntries.length > 0
        ? pt(charBounds.cx, charBounds.top + charBounds.height * 0.25)
        : pt(canvasWidth * 0.5, canvasHeight * 0.34)))
  const headCenter = pickExplicit('headCenter', inferredHeadCenter)

  const eyeL = pickExplicit(
    'eyeL',
    eyeLEntry
      ? pt(eyeLEntry.bounds.cx, eyeLEntry.bounds.cy)
      : pt(headCenter.x - inferredHeadW * 0.18, headCenter.y - inferredHeadH * 0.04)
  )
  const eyeR = pickExplicit(
    'eyeR',
    eyeREntry
      ? pt(eyeREntry.bounds.cx, eyeREntry.bounds.cy)
      : pt(headCenter.x + inferredHeadW * 0.18, headCenter.y - inferredHeadH * 0.04)
  )
  const mouth = pickExplicit(
    'mouth',
    mouthEntry
      ? pt(mouthEntry.bounds.cx, mouthEntry.bounds.cy)
      : pt(headCenter.x, headCenter.y + inferredHeadH * 0.24)
  )

  const inferredNeck = neckEntry
    ? pt(neckEntry.bounds.cx, neckEntry.bounds.cy)
    : (headUnion && bodyUnion
      ? pt((headCenter.x + bodyUnion.cx) * 0.5, (headUnion.bottom + bodyUnion.top) * 0.5)
      : (headUnion
        ? pt(headCenter.x, headUnion.bottom)
        : pt(headCenter.x, Math.min(canvasHeight * 0.65, headCenter.y + inferredHeadH * 0.5))))
  const neck = pickExplicit('neck', inferredNeck)

  const inferredTorsoCenter = bodyUnion
    ? pt(bodyUnion.cx, bodyUnion.cy)
    : (activeEntries.length > 0
      ? pt(headCenter.x, Math.min(canvasHeight * 0.78, neck.y + inferredHeadH * 0.55))
      : pt(canvasWidth * 0.5, canvasHeight * 0.63))
  const torsoCenter = pickExplicit('torsoCenter', inferredTorsoCenter)

  const shoulderY = bodyUnion
    ? bodyUnion.top + bodyUnion.height * 0.15
    : neck.y + Math.max(8, (torsoCenter.y - neck.y) * 0.3)

  const shoulderL = pickExplicit(
    'shoulderL',
    armLEntry
      ? pt(Math.min(torsoCenter.x - 6, armLEntry.bounds.cx), armLEntry.bounds.top + armLEntry.bounds.height * 0.14)
      : (bodyUnion
        ? pt(bodyUnion.left + bodyUnion.width * 0.14, shoulderY)
        : pt(torsoCenter.x - Math.max(24, inferredHeadW * 0.28), shoulderY))
  )
  const shoulderR = pickExplicit(
    'shoulderR',
    armREntry
      ? pt(Math.max(torsoCenter.x + 6, armREntry.bounds.cx), armREntry.bounds.top + armREntry.bounds.height * 0.14)
      : (bodyUnion
        ? pt(bodyUnion.right - bodyUnion.width * 0.14, shoulderY)
        : pt(torsoCenter.x + Math.max(24, inferredHeadW * 0.28), shoulderY))
  )

  let inferredPelvis
  if (legLEntry || legREntry) {
    const legTop = Math.min(
      legLEntry ? legLEntry.bounds.top : Infinity,
      legREntry ? legREntry.bounds.top : Infinity
    )
    const pelvisX = bodyUnion
      ? bodyUnion.cx
      : (legLEntry && legREntry ? (legLEntry.bounds.cx + legREntry.bounds.cx) * 0.5 : torsoCenter.x)
    const pelvisY = bodyUnion ? (bodyUnion.bottom + legTop) * 0.5 : legTop + 8
    inferredPelvis = pt(pelvisX, pelvisY)
  } else if (bodyUnion) {
    inferredPelvis = pt(bodyUnion.cx, bodyUnion.top + bodyUnion.height * 0.85)
  } else if (activeEntries.length > 0) {
    inferredPelvis = pt(torsoCenter.x, Math.min(canvasHeight * 0.85, torsoCenter.y + inferredHeadH * 0.4))
  } else {
    inferredPelvis = pt(canvasWidth * 0.5, canvasHeight * 0.72)
  }
  const pelvis = pickExplicit('pelvis', inferredPelvis)

  const hipL = pickExplicit(
    'hipL',
    legLEntry
      ? pt(legLEntry.bounds.cx, Math.min(legLEntry.bounds.top + legLEntry.bounds.height * 0.12, pelvis.y + 8))
      : (bodyUnion
        ? pt(bodyUnion.cx - bodyUnion.width * 0.18, pelvis.y)
        : pt(pelvis.x - 18, pelvis.y))
  )
  const hipR = pickExplicit(
    'hipR',
    legREntry
      ? pt(legREntry.bounds.cx, Math.min(legREntry.bounds.top + legREntry.bounds.height * 0.12, pelvis.y + 8))
      : (bodyUnion
        ? pt(bodyUnion.cx + bodyUnion.width * 0.18, pelvis.y)
        : pt(pelvis.x + 18, pelvis.y))
  )

  const defaultFootDrop = Math.max(48, charBounds.height * 0.22)
  const footL = pickExplicit(
    'footL',
    legLEntry
      ? pt(legLEntry.bounds.cx, legLEntry.bounds.bottom - Math.min(8, legLEntry.bounds.height * 0.08))
      : pt(hipL.x, Math.min(canvasHeight * 0.94, pelvis.y + defaultFootDrop))
  )
  const footR = pickExplicit(
    'footR',
    legREntry
      ? pt(legREntry.bounds.cx, legREntry.bounds.bottom - Math.min(8, legREntry.bounds.height * 0.08))
      : pt(hipR.x, Math.min(canvasHeight * 0.94, pelvis.y + defaultFootDrop))
  )

  const tailRoot = pickExplicit(
    'tailRoot',
    tailEntry
      ? pt(
        tailEntry.bounds.cx <= pelvis.x
          ? tailEntry.bounds.left + tailEntry.bounds.width * 0.85
          : tailEntry.bounds.left + tailEntry.bounds.width * 0.15,
        tailEntry.bounds.top + tailEntry.bounds.height * 0.55
      )
      : pt(pelvis.x - Math.max(20, bodyUnion ? bodyUnion.width * 0.22 : 24), pelvis.y - 4)
  )

  const headHeight = headUnion ? headUnion.height : inferredHeadH
  const torsoHeight = bodyUnion ? bodyUnion.height : Math.max(0, pelvis.y - neck.y)
  const headRatio = charBounds.height > 0 ? headHeight / charBounds.height : 0.34
  let proportionClass = 'standard'
  if (activeEntries.length > 0) {
    if (headRatio >= 0.42 || (bodyUnion && torsoHeight <= headHeight * 0.95)) {
      proportionClass = 'chibi'
    } else if (headRatio <= 0.25) {
      proportionClass = 'tall'
    }
  }

  return {
    headCenter,
    eyeL,
    eyeR,
    mouth,
    neck,
    shoulderL,
    shoulderR,
    torsoCenter,
    pelvis,
    hipL,
    hipR,
    footL,
    footR,
    tailRoot,
    proportionClass
  }
}

const resolveDefaultLandmarks = (canvasWidth, canvasHeight, landmarks = {}) => {
  const headCenter = isValidPoint(landmarks?.headCenter) ? landmarks.headCenter : { x: canvasWidth * 0.5, y: canvasHeight * 0.34 }
  const torsoCenter = isValidPoint(landmarks?.torsoCenter) ? landmarks.torsoCenter : { x: canvasWidth * 0.5, y: canvasHeight * 0.63 }
  const pelvis = isValidPoint(landmarks?.pelvis) ? landmarks.pelvis : { x: canvasWidth * 0.5, y: canvasHeight * 0.72 }
  const neck = isValidPoint(landmarks?.neck) ? landmarks.neck : { x: canvasWidth * 0.5, y: canvasHeight * 0.48 }
  const shoulderY = neck.y + (torsoCenter.y - neck.y) * 0.3
  return {
    headCenter,
    eyeL: isValidPoint(landmarks?.eyeL) ? landmarks.eyeL : { x: canvasWidth * 0.43, y: canvasHeight * 0.34 },
    eyeR: isValidPoint(landmarks?.eyeR) ? landmarks.eyeR : { x: canvasWidth * 0.57, y: canvasHeight * 0.34 },
    mouth: isValidPoint(landmarks?.mouth) ? landmarks.mouth : { x: canvasWidth * 0.5, y: canvasHeight * 0.42 },
    neck,
    shoulderL: isValidPoint(landmarks?.shoulderL) ? landmarks.shoulderL : { x: torsoCenter.x - 36, y: shoulderY },
    shoulderR: isValidPoint(landmarks?.shoulderR) ? landmarks.shoulderR : { x: torsoCenter.x + 36, y: shoulderY },
    torsoCenter,
    pelvis,
    hipL: isValidPoint(landmarks?.hipL) ? landmarks.hipL : { x: pelvis.x - 18, y: pelvis.y },
    hipR: isValidPoint(landmarks?.hipR) ? landmarks.hipR : { x: pelvis.x + 18, y: pelvis.y },
    footL: isValidPoint(landmarks?.footL) ? landmarks.footL : { x: pelvis.x - 20, y: canvasHeight * 0.9 },
    footR: isValidPoint(landmarks?.footR) ? landmarks.footR : { x: pelvis.x + 20, y: canvasHeight * 0.9 },
    tailRoot: isValidPoint(landmarks?.tailRoot) ? landmarks.tailRoot : { x: pelvis.x - 26, y: pelvis.y - 6 }
  }
}

const ROLE_PIVOT_PRESETS = {
  front_hair: { pivotX: 0.5, pivotY: 0.14 },
  back_hair: { pivotX: 0.5, pivotY: 0.15 },
  ponytail: { pivotX: 0.5, pivotY: 0.15 },
  hair_side_l: { pivotX: 0.5, pivotY: 0.12 },
  hair_side_r: { pivotX: 0.5, pivotY: 0.12 },
  ribbon: { pivotX: 0.5, pivotY: 0.2 },
  skirt: { pivotX: 0.5, pivotY: 0.12 },
  cape: { pivotX: 0.5, pivotY: 0.14 },
  scarf: { pivotX: 0.5, pivotY: 0.18 },
  arm_l: { pivotX: 0.5, pivotY: 0.14 },
  arm_r: { pivotX: 0.5, pivotY: 0.14 },
  leg_l: { pivotX: 0.5, pivotY: 0.14 },
  leg_r: { pivotX: 0.5, pivotY: 0.14 },
  hat: { pivotX: 0.5, pivotY: 0.18 },
  ear_l: { pivotX: 0.65, pivotY: 0.85 },
  ear_r: { pivotX: 0.35, pivotY: 0.85 }
}

const resolveRolePivot = (role, context = {}) => {
  if (role === 'wing') {
    const torsoX = context?.landmarks?.torsoCenter?.x
    const layer = context?.layer
    if (Number.isFinite(torsoX) && layer && Number.isFinite(Number(layer.x)) && Number.isFinite(Number(layer.width))) {
      const centerX = Number(layer.x) + Number(layer.width) * 0.5
      return { pivotX: centerX < torsoX ? 0.82 : 0.18, pivotY: 0.35 }
    }
    return { pivotX: 0.18, pivotY: 0.35 }
  }
  if (role === 'tail') {
    const pelvisX = context?.landmarks?.pelvis?.x
    const layer = context?.layer
    if (Number.isFinite(pelvisX) && layer && Number.isFinite(Number(layer.x)) && Number.isFinite(Number(layer.width))) {
      const centerX = Number(layer.x) + Number(layer.width) * 0.5
      return { pivotX: centerX > pelvisX ? 0.15 : 0.85, pivotY: 0.55 }
    }
    return { pivotX: 0.85, pivotY: 0.55 }
  }
  const preset = ROLE_PIVOT_PRESETS[role]
  return preset ? { ...preset } : { pivotX: 0.5, pivotY: 0.5 }
}

const WARP_GRID_ROLES = new Set([
  'face',
  'front_hair',
  'back_hair',
  'ponytail',
  'hair_side_l',
  'hair_side_r',
  'body',
  'skirt',
  'cape',
  'scarf',
  'ear_l',
  'ear_r',
  'tail',
  'wing',
  'ribbon'
])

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

const resolveWarpGridDeltaFns = (role, paramId, sign) => {
  if (role === 'face') {
    if (paramId === 'ParamAngleX') {
      return {
        dxFn: (u, v) => sign * ((u - 0.5) * -4 + Math.sin(v * Math.PI) * 3.5),
        dyFn: (u) => sign * (u - 0.5) * 2.5
      }
    }
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (u, v) => sign * (u - 0.5) * (v - 0.5) * 3,
        dyFn: (_u, v) => sign * (-4 + (1 - v) * 2.5)
      }
    }
  }
  if (role === 'front_hair') {
    if (paramId === 'ParamAngleX') {
      return {
        dxFn: (_u, v) => sign * (2 + v * 5),
        dyFn: (u) => sign * (u - 0.5) * 2
      }
    }
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (u, v) => sign * (u - 0.5) * v * 2.5,
        dyFn: (_u, v) => sign * (-3 - v * 2)
      }
    }
    if (paramId === 'ParamHairFront') {
      return {
        dxFn: (_u, v) => sign * v * v * 11,
        dyFn: (_u, v) => -Math.abs(sign) * v * 1.5
      }
    }
  }
  if (role === 'back_hair') {
    if (paramId === 'ParamAngleX') {
      return {
        dxFn: (_u, v) => sign * (-1.5 - v * 4.5),
        dyFn: (u, v) => sign * (u - 0.5) * v * 2
      }
    }
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (u, v) => sign * (u - 0.5) * v * -3,
        dyFn: (_u, v) => sign * (2 + v * 4)
      }
    }
    if (paramId === 'ParamHairBack') {
      return {
        dxFn: (_u, v) => sign * v * v * 14,
        dyFn: (_u, v) => -Math.abs(sign) * v * 2
      }
    }
  }
  if (role === 'hair_side_l' || role === 'hair_side_r') {
    const dir = role === 'hair_side_l' ? -1 : 1
    if (paramId === 'ParamAngleX') {
      return {
        dxFn: (_u, v) => sign * (1.5 + v * 4.5),
        dyFn: (u) => sign * (u - 0.5) * 1.8
      }
    }
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (_u, v) => sign * dir * v * 2.5,
        dyFn: (_u, v) => sign * (-2.5 - v * 2)
      }
    }
    if (paramId === 'ParamHairFront') {
      return {
        dxFn: (_u, v) => sign * v * v * 10,
        dyFn: (_u, v) => -Math.abs(sign) * v * 1.5
      }
    }
  }
  if (role === 'body') {
    if (paramId === 'ParamAngleX') {
      return {
        dxFn: (_u, v) => sign * (1 - v) * 4.5,
        dyFn: (u, v) => sign * (u - 0.5) * (1 - v) * 1.5
      }
    }
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (u, v) => sign * (u - 0.5) * (1 - v) * 2,
        dyFn: (_u, v) => sign * (1 - v) * -3.5
      }
    }
  }
  if (role === 'ear_l' || role === 'ear_r') {
    const dir = role === 'ear_l' ? -1 : 1
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (_u, v) => sign * dir * (1 - v) * 2.5,
        dyFn: (_u, v) => sign * (1 - v) * -4.5
      }
    }
    if (paramId === 'ParamAngleZ') {
      return {
        dxFn: (_u, v) => sign * (1 - v) * 4.5,
        dyFn: (u, v) => sign * dir * (u - 0.5) * (1 - v) * 2.5
      }
    }
    if (paramId === 'ParamBodyAngleX') {
      return {
        dxFn: (_u, v) => sign * (1 - v) * -3.5,
        dyFn: (_u, v) => sign * dir * (1 - v) * 1.8
      }
    }
  }
  if (role === 'tail' && paramId === 'ParamBodyAngleX') {
    return {
      dxFn: (u, v) => sign * (4 + (1 - u) * 7 + Math.sin(v * Math.PI) * 3),
      dyFn: (u, v) => sign * ((u - 0.5) * 4 - v * 5)
    }
  }
  if (role === 'wing') {
    if (paramId === 'ParamBreath') {
      return {
        dxFn: (u, v) => sign * (u - 0.5) * (1 - v) * 4.5,
        dyFn: (u, v) => sign * (-3.5 * (1 - v) - Math.sin(u * Math.PI) * 2.5)
      }
    }
    if (paramId === 'ParamAngleY') {
      return {
        dxFn: (u) => sign * (u - 0.5) * 3.5,
        dyFn: (_u, v) => sign * (-3 - (1 - v) * 3.5)
      }
    }
  }
  if (role === 'ribbon' && paramId === 'ParamHairFront') {
    return {
      dxFn: (_u, v) => sign * v * v * 8.5,
      dyFn: (u, v) => sign * (u - 0.5) * v * 3.2
    }
  }
  if (role === 'ponytail') {
    if (paramId === 'ParamAngleX') {
      return {
        dxFn: (_u, v) => sign * (-1.5 - v * 5),
        dyFn: (u, v) => sign * (u - 0.5) * v * 2
      }
    }
    if (paramId === 'ParamHairBack') {
      return {
        dxFn: (_u, v) => sign * v * v * 14,
        dyFn: (_u, v) => -Math.abs(sign) * v * 2.5
      }
    }
  }
  if (role === 'skirt' && paramId === 'ParamBodyAngleX') {
    return {
      dxFn: (_u, v) => sign * (1.5 + v * v * 7),
      dyFn: (u, v) => sign * (u - 0.5) * v * 2.5
    }
  }
  if (role === 'cape') {
    if (paramId === 'ParamHairBack') {
      return {
        dxFn: (_u, v) => sign * v * v * 12,
        dyFn: (_u, v) => -Math.abs(sign) * v * 2
      }
    }
    if (paramId === 'ParamBodyAngleX') {
      return {
        dxFn: (_u, v) => sign * (2 + v * v * 8),
        dyFn: (u, v) => sign * (u - 0.5) * v * 3
      }
    }
  }
  if (role === 'scarf') {
    if (paramId === 'ParamHairFront') {
      return {
        dxFn: (_u, v) => sign * v * v * 9,
        dyFn: (u, v) => sign * (u - 0.5) * v * 2.5
      }
    }
    if (paramId === 'ParamBodyAngleX') {
      return {
        dxFn: (_u, v) => sign * (1.5 + v * 5),
        dyFn: (u, v) => sign * (u - 0.5) * v * 2
      }
    }
  }
  return null
}

const buildWarpGridForRoleParam = (role, paramId, sign, bounds) => {
  if (!bounds || !WARP_GRID_ROLES.has(role)) return undefined
  const deltaFns = resolveWarpGridDeltaFns(role, paramId, sign)
  if (!deltaFns) return undefined
  if (sign === 0) {
    return createWarpGrid({ cols: 3, rows: 3, bounds })
  }
  return createWarpGrid({ cols: 3, rows: 3, bounds, ...deltaFns })
}

const buildTriPointWarpDeformer = (role, paramId, bounds, { minVal, maxVal, offsetX = 0, rotation = 0 }) => {
  const warpNeg = buildWarpGridForRoleParam(role, paramId, -1, bounds)
  const warpZero = buildWarpGridForRoleParam(role, paramId, 0, bounds)
  const warpPos = buildWarpGridForRoleParam(role, paramId, 1, bounds)
  return {
    parameterId: paramId,
    points: [
      { value: minVal, ...(offsetX ? { offsetX: -offsetX } : {}), ...(rotation ? { rotation: -rotation } : {}), ...(warpNeg ? { warpGrid: warpNeg } : {}) },
      { value: 0, ...(offsetX ? { offsetX: 0 } : {}), ...(rotation ? { rotation: 0 } : {}), ...(warpZero ? { warpGrid: warpZero } : {}) },
      { value: maxVal, ...(offsetX ? { offsetX } : {}), ...(rotation ? { rotation } : {}), ...(warpPos ? { warpGrid: warpPos } : {}) }
    ]
  }
}

const HEAD_XY_2D_ROLES = new Set([
  'face',
  'front_hair',
  'back_hair',
  'hair_side_l',
  'hair_side_r',
  'eye_l',
  'eye_r',
  'ear_l',
  'ear_r',
  'mouth'
])

const buildHeadXY2DDeformer = (role, bounds) => {
  if (!bounds || !HEAD_XY_2D_ROLES.has(role)) return null
  const xs = [-30, 0, 30]
  const ys = [-25, 0, 25]
  const gridPoints = []
  for (const y of ys) {
    const ny = y / 25
    for (const x of xs) {
      const nx = x / 30
      const cross = nx * ny
      const point = { x, y }
      if (role === 'eye_l') {
        point.scaleX = x < 0 ? 0.84 : (x > 0 ? 1.05 : 1)
      } else if (role === 'eye_r') {
        point.scaleX = x > 0 ? 0.84 : (x < 0 ? 1.05 : 1)
      } else if (role === 'ear_l') {
        point.scaleX = x < 0 ? 0.86 : (x > 0 ? 1.06 : 1)
        if (x < 0) point.zIndexOffset = -2
        else if (x > 0) point.zIndexOffset = 1
      } else if (role === 'ear_r') {
        point.scaleX = x > 0 ? 0.86 : (x < 0 ? 1.06 : 1)
        if (x > 0) point.zIndexOffset = -2
        else if (x < 0) point.zIndexOffset = 1
      } else if (role === 'hair_side_l') {
        if (x < 0) point.zIndexOffset = -1
        else if (x > 0) point.zIndexOffset = 1
      } else if (role === 'hair_side_r') {
        if (x > 0) point.zIndexOffset = -1
        else if (x < 0) point.zIndexOffset = 1
      }

      if (Math.abs(cross) > 0) {
        const isHair = role === 'front_hair' || role === 'back_hair' || role === 'hair_side_l' || role === 'hair_side_r'
        const isFace = role === 'face'
        point.warpGrid = createWarpGrid({
          cols: 3,
          rows: 3,
          bounds,
          dxFn: (u, v) => {
            if (isFace) return cross * (u - 0.5) * (0.5 - v) * 8
            if (isHair) return cross * (v - 0.3) * (role === 'back_hair' ? -5.5 : 4.5)
            return cross * (u - 0.5) * 3.5
          },
          dyFn: (u, v) => {
            if (isFace) return cross * (u - 0.5) * (v - 0.2) * 5.5
            if (isHair) return cross * (u - 0.5) * v * 4.5
            return cross * (v - 0.5) * 3
          }
        })
      } else if (role === 'hair_side_l' || role === 'hair_side_r') {
        const sideSign = role === 'hair_side_l' ? -1 : 1
        point.warpGrid = createWarpGrid({
          cols: 3,
          rows: 3,
          bounds,
          dxFn: (_u, v) => nx * sideSign * v * 2.5,
          dyFn: (u, v) => ny * (u - 0.5) * v * 2
        })
      }
      gridPoints.push(point)
    }
  }
  return {
    parameterIds: ['ParamAngleX', 'ParamAngleY'],
    gridPoints
  }
}

const buildMouth2DDeformer = (role, bounds) => {
  if (!bounds || (role !== 'mouth' && role !== 'mouth_inside')) return null
  const opens = [0, 0.5, 1]
  const forms = [-1, 0, 1]
  const gridPoints = []
  for (const form of forms) {
    for (const open of opens) {
      const isInside = role === 'mouth_inside'
      const point = {
        x: open,
        y: form,
        ...(isInside ? { opacity: open === 0 ? 0 : (open <= 0.5 ? 0.85 : 1) } : {})
      }
      point.warpGrid = createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => {
          const cu = u - 0.5
          const wideFactor = form * (0.6 + open * 0.4)
          return cu * wideFactor * (isInside ? 3.5 : 4.5) * (1 - v * 0.2)
        },
        dyFn: (u, v) => {
          const cu = u - 0.5
          const edgeCurl = 4 * cu * cu
          const smileArc = -form * edgeCurl * (open === 0 ? 3.2 : (1.8 + open * 0.8))
          const dShapeBottom = open > 0 && form > 0 ? form * open * (1 - edgeCurl) * v * 2.6 : 0
          const oShapeStretch = open > 0 && form < 0 ? (-form) * open * (1 - edgeCurl) * (v - 0.5) * 3.0 : 0
          return smileArc + dShapeBottom + oShapeStretch
        }
      })
      gridPoints.push(point)
    }
  }
  return {
    parameterIds: ['ParamMouthOpenY', 'ParamMouthForm'],
    gridPoints
  }
}

const buildEyeSmile2DDeformer = (role, bounds) => {
  if (!bounds) return null
  const isLeft = role === 'eye_l' || role === 'eyelid_l'
  const isRight = role === 'eye_r' || role === 'eyelid_r'
  if (!isLeft && !isRight) return null
  const openId = isLeft ? 'ParamEyeLOpen' : 'ParamEyeROpen'
  const smileId = isLeft ? 'ParamEyeLSmile' : 'ParamEyeRSmile'
  const opens = [0, 0.5, 1]
  const smiles = [0, 1]
  const gridPoints = []
  for (const smile of smiles) {
    for (const open of opens) {
      const point = { x: open, y: smile }
      const crescentStrength = smile === 1 ? (open === 0.5 ? 1 : (open === 0 ? 0.5 : 0.35)) : 0
      point.warpGrid = createWarpGrid({
        cols: 3,
        rows: 3,
        bounds,
        dxFn: (u, v) => crescentStrength * (u - 0.5) * (0.5 - v) * 2.2,
        dyFn: (u) => {
          if (crescentStrength <= 0) return 0
          const cu = u - 0.5
          return -crescentStrength * (1 - 4 * cu * cu) * (role.startsWith('eyelid') ? 3.5 : 2.8)
        }
      })
      gridPoints.push(point)
    }
  }
  return {
    parameterIds: [openId, smileId],
    gridPoints
  }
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
  if (role === 'back_hair' || role === 'ponytail') {
    deformers.push(buildTriPointWarpDeformer(role, 'ParamHairBack', bounds, { minVal: -1, maxVal: 1, offsetX: 6, rotation: 4 }))
  }

  if (HEAD_ATTACHED_ROLES.has(role)) {
    const angleZWarpNeg = buildWarpGridForRoleParam(role, 'ParamAngleZ', -1, bounds)
    const angleZWarpZero = buildWarpGridForRoleParam(role, 'ParamAngleZ', 0, bounds)
    const angleZWarpPos = buildWarpGridForRoleParam(role, 'ParamAngleZ', 1, bounds)
    deformers.push({
      parameterId: 'ParamAngleZ',
      points: [
        { value: -15, rotation: -12, ...(angleZWarpNeg ? { warpGrid: angleZWarpNeg } : {}) },
        { value: 0, rotation: 0, ...(angleZWarpZero ? { warpGrid: angleZWarpZero } : {}) },
        { value: 15, rotation: 12, ...(angleZWarpPos ? { warpGrid: angleZWarpPos } : {}) }
      ]
    })
  }
  if (role === 'ear_l' || role === 'ear_r') {
    const earBodyNeg = buildWarpGridForRoleParam(role, 'ParamBodyAngleX', -1, bounds)
    const earBodyZero = buildWarpGridForRoleParam(role, 'ParamBodyAngleX', 0, bounds)
    const earBodyPos = buildWarpGridForRoleParam(role, 'ParamBodyAngleX', 1, bounds)
    const dir = role === 'ear_l' ? -1 : 1
    deformers.push({
      parameterId: 'ParamBodyAngleX',
      points: [
        { value: -10, offsetX: -3, rotation: -4 * dir, ...(earBodyNeg ? { warpGrid: earBodyNeg } : {}) },
        { value: 0, offsetX: 0, rotation: 0, ...(earBodyZero ? { warpGrid: earBodyZero } : {}) },
        { value: 10, offsetX: 3, rotation: 4 * dir, ...(earBodyPos ? { warpGrid: earBodyPos } : {}) }
      ]
    })
  }
  if (role === 'tail') {
    const tailBodyNeg = buildWarpGridForRoleParam(role, 'ParamBodyAngleX', -1, bounds)
    const tailBodyZero = buildWarpGridForRoleParam(role, 'ParamBodyAngleX', 0, bounds)
    const tailBodyPos = buildWarpGridForRoleParam(role, 'ParamBodyAngleX', 1, bounds)
    deformers.push({
      parameterId: 'ParamBodyAngleX',
      points: [
        { value: -10, offsetX: -5, rotation: -8, ...(tailBodyNeg ? { warpGrid: tailBodyNeg } : {}) },
        { value: 0, offsetX: 0, rotation: 0, ...(tailBodyZero ? { warpGrid: tailBodyZero } : {}) },
        { value: 10, offsetX: 5, rotation: 8, ...(tailBodyPos ? { warpGrid: tailBodyPos } : {}) }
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
    const wingBreathZero = buildWarpGridForRoleParam(role, 'ParamBreath', 0, bounds)
    const wingBreathPos = buildWarpGridForRoleParam(role, 'ParamBreath', 1, bounds)
    deformers.push(
      {
        parameterId: 'ParamBreath',
        points: [
          { value: 0, offsetY: 0, rotation: 0, ...(wingBreathZero ? { warpGrid: wingBreathZero } : {}) },
          { value: 1, offsetY: -1.5, rotation: -2, ...(wingBreathPos ? { warpGrid: wingBreathPos } : {}) }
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
    const ribbonFlutterNeg = buildWarpGridForRoleParam(role, 'ParamHairFront', -1, bounds)
    const ribbonFlutterZero = buildWarpGridForRoleParam(role, 'ParamHairFront', 0, bounds)
    const ribbonFlutterPos = buildWarpGridForRoleParam(role, 'ParamHairFront', 1, bounds)
    deformers.push(
      {
        parameterId: 'ParamHairFront',
        points: [
          { value: -1, offsetX: -3, rotation: -5, ...(ribbonFlutterNeg ? { warpGrid: ribbonFlutterNeg } : {}) },
          { value: 0, offsetX: 0, rotation: 0, ...(ribbonFlutterZero ? { warpGrid: ribbonFlutterZero } : {}) },
          { value: 1, offsetX: 3, rotation: 5, ...(ribbonFlutterPos ? { warpGrid: ribbonFlutterPos } : {}) }
        ]
      },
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
  if (role === 'skirt') {
    deformers.push(
      buildTriPointWarpDeformer(role, 'ParamBodyAngleX', bounds, { minVal: -10, maxVal: 10, offsetX: 4, rotation: 5 }),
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
  if (role === 'cape') {
    deformers.push(
      buildTriPointWarpDeformer(role, 'ParamHairBack', bounds, { minVal: -1, maxVal: 1, offsetX: 6, rotation: 5 }),
      buildTriPointWarpDeformer(role, 'ParamBodyAngleX', bounds, { minVal: -10, maxVal: 10, offsetX: 5, rotation: 6 }),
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
  if (role === 'scarf') {
    deformers.push(
      buildTriPointWarpDeformer(role, 'ParamHairFront', bounds, { minVal: -1, maxVal: 1, offsetX: 4, rotation: 4 }),
      buildTriPointWarpDeformer(role, 'ParamBodyAngleX', bounds, { minVal: -10, maxVal: 10, offsetX: 3.5, rotation: 4 })
    )
  }
  const headXY2D = buildHeadXY2DDeformer(role, bounds)
  if (headXY2D) deformers.push(headXY2D)
  const mouth2D = buildMouth2DDeformer(role, bounds)
  if (mouth2D) deformers.push(mouth2D)
  const eyeSmile2D = buildEyeSmile2DDeformer(role, bounds)
  if (eyeSmile2D) deformers.push(eyeSmile2D)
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
  ponytail: { id: 'ponytail', segments: 3, stiffness: 19, damping: 0.3, maxAngleDeg: 25, gravity: 1.05, windScale: 0.85, inputParams: [{ id: 'ParamAngleX', weight: 0.5 }, { id: 'ParamAngleZ', weight: 0.7 }, { id: 'ParamHairBack', weight: 0.8 }] },
  hair_side_l: { id: 'hair_side_l', segments: 3, stiffness: 24, damping: 0.32, maxAngleDeg: 20, gravity: 1, windScale: 0.75, inputParams: [{ id: 'ParamAngleX', weight: 0.45 }, { id: 'ParamAngleZ', weight: 0.65 }, { id: 'ParamHairFront', weight: 0.7 }] },
  hair_side_r: { id: 'hair_side_r', segments: 3, stiffness: 24, damping: 0.32, maxAngleDeg: 20, gravity: 1, windScale: 0.75, inputParams: [{ id: 'ParamAngleX', weight: 0.45 }, { id: 'ParamAngleZ', weight: 0.65 }, { id: 'ParamHairFront', weight: 0.7 }] },
  ear_l: { id: 'ear_l', segments: 2, stiffness: 26, damping: 0.35, maxAngleDeg: 18, gravity: 0.8, windScale: 0.35, inputParams: [{ id: 'ParamAngleX', weight: 0.35 }, { id: 'ParamAngleZ', weight: 0.65 }] },
  ear_r: { id: 'ear_r', segments: 2, stiffness: 26, damping: 0.35, maxAngleDeg: 18, gravity: 0.8, windScale: 0.35, inputParams: [{ id: 'ParamAngleX', weight: 0.35 }, { id: 'ParamAngleZ', weight: 0.65 }] },
  ribbon: { id: 'ribbon', segments: 2, stiffness: 22, damping: 0.3, maxAngleDeg: 22, gravity: 0.9, windScale: 0.65, inputParams: [{ id: 'ParamAngleX', weight: 0.35 }, { id: 'ParamBodyAngleX', weight: 0.5 }, { id: 'ParamBodyAngleZ', weight: 0.5 }] },
  skirt: { id: 'skirt', segments: 3, stiffness: 20, damping: 0.34, maxAngleDeg: 22, gravity: 1.05, windScale: 0.75, inputParams: [{ id: 'ParamBodyAngleX', weight: 0.55 }, { id: 'ParamBodyAngleZ', weight: 0.6 }] },
  cape: { id: 'cape', segments: 3, stiffness: 17, damping: 0.32, maxAngleDeg: 26, gravity: 1.1, windScale: 0.9, inputParams: [{ id: 'ParamBodyAngleX', weight: 0.6 }, { id: 'ParamBodyAngleZ', weight: 0.55 }, { id: 'ParamHairBack', weight: 0.6 }] },
  scarf: { id: 'scarf', segments: 3, stiffness: 22, damping: 0.32, maxAngleDeg: 24, gravity: 0.95, windScale: 0.8, inputParams: [{ id: 'ParamAngleX', weight: 0.4 }, { id: 'ParamBodyAngleX', weight: 0.5 }, { id: 'ParamHairFront', weight: 0.6 }] },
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

const CURVE_TAKEOFF = [0.18, 0.85, 0.35, 1]
const CURVE_APEX = [0.35, 0.05, 0.65, 0.95]
const CURVE_SETTLE = [0.22, 1, 0.36, 1]
const CURVE_CRISP = [0.25, 0.9, 0.35, 1]

const filterMaskBySet = (ids, allowedSet = null) => {
  const out = []
  const seen = new Set()
  for (const id of ids) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue
    if (allowedSet && !allowedSet.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

const buildCompanionMotionClips = (bonesByClip = {}, existingBoneIds = null) => {
  const curiousMask = filterMaskBySet(['neck', 'head'], existingBoneIds)
  const nodMask = filterMaskBySet(['neck', 'head'], existingBoneIds)
  return {
  dizzy: {
    durationMs: 1400,
    loop: true,
    fadeInMs: 180,
    fadeOutMs: 200,
    interpolation: 'ease-in-out',
    ...(bonesByClip.dizzy ? { bones: bonesByClip.dizzy } : {}),
    parameters: {
      ParamAngleX: [
        { timeMs: 0, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 350, value: 18, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 1050, value: -18, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 0 }
      ],
      ParamAngleY: [
        { timeMs: 0, value: 12, curveHandles: CURVE_APEX },
        { timeMs: 350, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 700, value: -12, curveHandles: CURVE_APEX },
        { timeMs: 1050, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 12 }
      ],
      ParamAngleZ: [
        { timeMs: 0, value: -10, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 10, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: -10 }
      ],
      ParamEyeLOpen: [
        { timeMs: 0, value: 0.78, curveHandles: CURVE_APEX },
        { timeMs: 350, value: 0.42, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 0.8, curveHandles: CURVE_APEX },
        { timeMs: 1050, value: 0.45, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 0.78 }
      ],
      ParamEyeROpen: [
        { timeMs: 0, value: 0.45, curveHandles: CURVE_APEX },
        { timeMs: 350, value: 0.8, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 0.42, curveHandles: CURVE_APEX },
        { timeMs: 1050, value: 0.78, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 0.45 }
      ],
      ParamEyeBallX: [
        { timeMs: 0, value: 0.75, curveHandles: CURVE_APEX },
        { timeMs: 350, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 700, value: -0.75, curveHandles: CURVE_APEX },
        { timeMs: 1050, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 0.75 }
      ],
      ParamEyeBallY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 350, value: 0.75, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 0, curveHandles: CURVE_APEX },
        { timeMs: 1050, value: -0.75, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 0 }
      ],
      ParamMouthOpenY: [
        { timeMs: 0, value: 0.3, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 0.45, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: 0.3 }
      ],
      ParamHairFront: [
        { timeMs: 0, value: -0.45, curveHandles: CURVE_APEX },
        { timeMs: 700, value: 0.45, curveHandles: CURVE_APEX },
        { timeMs: 1400, value: -0.45 }
      ]
    }
  },
  curious: {
    durationMs: 1300,
    loop: false,
    fadeInMs: 140,
    fadeOutMs: 180,
    interpolation: 'ease-in-out',
    layer: 'overlay',
    ...(curiousMask.length > 0 ? { boneMask: curiousMask } : {}),
    ...(bonesByClip.curious ? { bones: bonesByClip.curious } : {}),
    parameters: {
      ParamAngleZ: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 260, value: 14, curveHandles: CURVE_APEX },
        { timeMs: 880, value: 13, curveHandles: CURVE_SETTLE },
        { timeMs: 1300, value: 0 }
      ],
      ParamAngleX: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 260, value: 10, curveHandles: CURVE_APEX },
        { timeMs: 880, value: 10, curveHandles: CURVE_SETTLE },
        { timeMs: 1300, value: 0 }
      ],
      ParamAngleY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 260, value: 6, curveHandles: CURVE_APEX },
        { timeMs: 880, value: 5, curveHandles: CURVE_SETTLE },
        { timeMs: 1300, value: 0 }
      ],
      ParamBrowLY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 220, value: 0.75, curveHandles: CURVE_APEX },
        { timeMs: 880, value: 0.65, curveHandles: CURVE_SETTLE },
        { timeMs: 1300, value: 0 }
      ],
      ParamBrowRY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 220, value: 0.15, curveHandles: CURVE_APEX },
        { timeMs: 880, value: 0.12, curveHandles: CURVE_SETTLE },
        { timeMs: 1300, value: 0 }
      ],
      ParamEyeBallX: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 260, value: 0.45, curveHandles: CURVE_APEX },
        { timeMs: 880, value: 0.4, curveHandles: CURVE_SETTLE },
        { timeMs: 1300, value: 0 }
      ]
    }
  },
  stretch: {
    durationMs: 1600,
    loop: false,
    fadeInMs: 180,
    fadeOutMs: 220,
    interpolation: 'ease-in-out',
    ...(bonesByClip.stretch ? { bones: bonesByClip.stretch } : {}),
    parameters: {
      ParamBreath: [
        { timeMs: 0, value: 0.1, curveHandles: CURVE_TAKEOFF },
        { timeMs: 560, value: 1, curveHandles: CURVE_APEX },
        { timeMs: 1080, value: 0.85, curveHandles: CURVE_SETTLE },
        { timeMs: 1600, value: 0.15 }
      ],
      ParamAngleY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_TAKEOFF },
        { timeMs: 520, value: 12, curveHandles: CURVE_APEX },
        { timeMs: 1020, value: 8, curveHandles: CURVE_SETTLE },
        { timeMs: 1600, value: 0 }
      ],
      ParamEyeLOpen: [
        { timeMs: 0, value: 1, curveHandles: CURVE_TAKEOFF },
        { timeMs: 420, value: 0.25, curveHandles: CURVE_APEX },
        { timeMs: 1020, value: 0.35, curveHandles: CURVE_SETTLE },
        { timeMs: 1600, value: 1 }
      ],
      ParamEyeROpen: [
        { timeMs: 0, value: 1, curveHandles: CURVE_TAKEOFF },
        { timeMs: 420, value: 0.25, curveHandles: CURVE_APEX },
        { timeMs: 1020, value: 0.35, curveHandles: CURVE_SETTLE },
        { timeMs: 1600, value: 1 }
      ],
      ParamMouthOpenY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_TAKEOFF },
        { timeMs: 560, value: 0.45, curveHandles: CURVE_APEX },
        { timeMs: 1120, value: 0.2, curveHandles: CURVE_SETTLE },
        { timeMs: 1600, value: 0 }
      ]
    }
  },
  nod: {
    durationMs: 900,
    loop: false,
    fadeInMs: 120,
    fadeOutMs: 150,
    interpolation: 'ease-in-out',
    layer: 'additive',
    ...(nodMask.length > 0 ? { boneMask: nodMask } : {}),
    ...(bonesByClip.nod ? { bones: bonesByClip.nod } : {}),
    parameters: {
      ParamAngleY: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 180, value: -14, curveHandles: CURVE_SETTLE },
        { timeMs: 360, value: 3, curveHandles: CURVE_CRISP },
        { timeMs: 560, value: -12, curveHandles: CURVE_SETTLE },
        { timeMs: 900, value: 0 }
      ],
      ParamMouthForm: [
        { timeMs: 0, value: 0.2, curveHandles: CURVE_CRISP },
        { timeMs: 450, value: 0.6, curveHandles: CURVE_SETTLE },
        { timeMs: 900, value: 0.25 }
      ],
      ParamHairFront: [
        { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
        { timeMs: 220, value: 0.3, curveHandles: CURVE_SETTLE },
        { timeMs: 400, value: -0.15, curveHandles: CURVE_CRISP },
        { timeMs: 600, value: 0.25, curveHandles: CURVE_SETTLE },
        { timeMs: 900, value: 0 }
      ]
    }
  }
  }
}

const buildAutoHitAreas = ({ parts, roleById, lm, width, height, headRect, bodyRect }) => {
  const headPartIds = []
  const bodyPartIds = []
  for (const part of parts) {
    const role = roleById.get(part.id) || classifyLayerRole(part.id)
    if (HEAD_ATTACHED_ROLES.has(role)) {
      headPartIds.push(part.id)
    } else {
      bodyPartIds.push(part.id)
    }
  }
  return [
    {
      id: 'head',
      x: Math.round(lm.headCenter.x - width * headRect.xOffset),
      y: Math.round(lm.headCenter.y - height * headRect.yOffset),
      width: Math.round(width * headRect.w),
      height: Math.round(height * headRect.h),
      boneId: 'head',
      ...(headPartIds.length > 0 ? { partIds: headPartIds } : {})
    },
    {
      id: 'body',
      x: Math.round(lm.torsoCenter.x - width * bodyRect.xOffset),
      y: Math.round(lm.neck.y),
      width: Math.round(width * bodyRect.w),
      height: Math.round(height * bodyRect.h),
      boneId: 'torso',
      ...(bodyPartIds.length > 0 ? { partIds: bodyPartIds } : {})
    }
  ]
}

const buildPoseGroupsFromLayers = (layers = [], parts = []) => {
  if (!Array.isArray(layers) || layers.length === 0 || !Array.isArray(parts) || parts.length === 0) {
    return []
  }
  const partById = new Map(parts.map((part) => [part.id, part]))
  const grouped = new Map()
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue
    const rawGroup = typeof layer.poseGroup === 'string' ? layer.poseGroup.trim() : ''
    if (!rawGroup) continue
    const candidateId = typeof layer.id === 'string' ? layer.id.trim() : ''
    const matchedPart = candidateId && partById.has(candidateId)
      ? partById.get(candidateId)
      : parts.find((p) => p.id === candidateId || (layer.name && p.slot === layer.name))
    if (!matchedPart) continue
    const slug = rawGroup.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'pose-group'
    if (slug === '__proto__' || slug === 'constructor' || slug === 'prototype') continue
    let entry = grouped.get(slug)
    if (!entry) {
      entry = { id: slug, label: rawGroup, partIds: [], fadeInMs: 220 }
      grouped.set(slug, entry)
    }
    if (!entry.partIds.includes(matchedPart.id)) {
      entry.partIds.push(matchedPart.id)
    }
  }
  const poseGroups = []
  for (const entry of grouped.values()) {
    if (entry.partIds.length < 2) continue
    entry.partIds.forEach((pid, idx) => {
      const part = partById.get(pid)
      if (part && !(part.opacity > 0)) part.opacity = 1
    })
    poseGroups.push(entry)
  }
  return poseGroups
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
  const boneIds = new Set(bones.map((b) => b.id))

  const eyeMasks = resolveRoleMaskTargets(layers)
  const { lookup: partLookup, validPartIds } = buildPartIdLookup(layers)
  const roleById = new Map()
  const blushPartIds = []
  const facePartIds = []
  const parts = layers.map((layer, index) => {
    const id = layer.id || `layer_${index}`
    const role = resolveLayerRole(layer)
    roleById.set(id, role)
    if (role === 'blush') blushPartIds.push(id)
    if (role === 'face') facePartIds.push(id)
    const lx = Number(layer.x ?? 0)
    const ly = Number(layer.y ?? 0)
    const lw = Math.max(4, Number(layer.width ?? width))
    const lh = Math.max(4, Number(layer.height ?? height))
    const cols = PRIMARY_LIVE2D_MESH_ROLES.has(role) ? 6 : 4
    const rows = cols
    const parentBoneId = HEAD_ATTACHED_ROLES.has(role) ? 'head' : 'torso'
    const clippingMask = resolveLayerClippingMask({ layer, id, role, eyeMasks, lookup: partLookup, validPartIds })
    const defaultOpacity = role === 'blush' ? 0.25 : 1
    const pivot = resolveRolePivot(role, { layer: { x: lx, y: ly, width: lw, height: lh }, landmarks: lm })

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
      x: lx + lw * pivot.pivotX,
      y: ly + lh * pivot.pivotY,
      pivotX: pivot.pivotX,
      pivotY: pivot.pivotY,
      width: lw,
      height: lh,
      mesh: createSubdividedGridMesh({
        x: lx,
        y: ly,
        width: lw,
        height: lh,
        cols,
        rows,
        densityProfile: resolveDensityProfileForRole(role),
        alphaBbox: layer.alphaBbox || null,
        alphaGrid: layer.alphaGrid || null,
        boneWeightsFn: () => [{ boneId: parentBoneId, weight: 1 }]
      }),
      deformers: buildDeformersForRole(role, { x: lx, y: ly, width: lw, height: lh })
    }
  })

  const physics = buildPhysicsChainsForParts(parts, roleById)
  const withBlushOpacity = (expr, blushOpacity, { faceMultiplyColor = null, blushScreenColor = null } = {}) => {
    const next = { ...expr }
    if (blushPartIds.length > 0) {
      next.partOpacity = Object.fromEntries(blushPartIds.map((pid) => [pid, blushOpacity]))
      if (blushScreenColor) {
        next.screenColor = Object.fromEntries(blushPartIds.map((pid) => [pid, blushScreenColor]))
      }
    }
    if (faceMultiplyColor && facePartIds.length > 0) {
      next.multiplyColor = Object.fromEntries(facePartIds.map((pid) => [pid, faceMultiplyColor]))
    }
    return next
  }

  const expressions = {
    normal: withBlushOpacity({ parameters: { ParamMouthForm: 0.15, ParamBrowLY: 0, ParamBrowRY: 0, ParamCheek: 0.15 } }, 0.25),
    happy: withBlushOpacity({ parameters: { ParamMouthForm: 0.9, ParamMouthOpenY: 0.35, ParamBrowLY: 0.4, ParamBrowRY: 0.4, ParamEyeLOpen: 0.65, ParamEyeROpen: 0.65, ParamEyeLSmile: 0.85, ParamEyeRSmile: 0.85, ParamCheek: 0.65 } }, 0.85),
    shy: withBlushOpacity({ parameters: { ParamAngleX: -8, ParamAngleY: -6, ParamAngleZ: 6, ParamBrowLY: 0.25, ParamBrowRY: 0.25, ParamMouthForm: 0.25, ParamEyeLOpen: 0.8, ParamEyeROpen: 0.8, ParamEyeLSmile: 0.45, ParamEyeRSmile: 0.45, ParamCheek: 0.95 } }, 1, { blushScreenColor: [0.12, 0.04, 0.06, 1] }),
    love: withBlushOpacity({ parameters: { ParamAngleZ: -8, ParamBrowLY: 0.45, ParamBrowRY: 0.45, ParamMouthForm: 0.85, ParamEyeLOpen: 0.72, ParamEyeROpen: 0.72, ParamEyeLSmile: 0.95, ParamEyeRSmile: 0.95, ParamCheek: 1 } }, 1, { blushScreenColor: [0.12, 0.04, 0.06, 1] }),
    petted: withBlushOpacity({ parameters: { ParamAngleZ: 6, ParamAngleY: 6, ParamEyeLOpen: 0.3, ParamEyeROpen: 0.3, ParamEyeLSmile: 0.95, ParamEyeRSmile: 0.95, ParamMouthForm: 0.9, ParamCheek: 0.9 } }, 0.95),
    sleepy: withBlushOpacity({ parameters: { ParamAngleY: -8, ParamBrowLY: -0.3, ParamBrowRY: -0.3, ParamEyeLOpen: 0.18, ParamEyeROpen: 0.18, ParamMouthOpenY: 0.15, ParamCheek: 0.15 } }, 0.15, { faceMultiplyColor: [0.93, 0.95, 1.0, 1] }),
    focused: withBlushOpacity({ parameters: { ParamAngleY: -4, ParamBrowLY: -0.25, ParamBrowRY: -0.25, ParamMouthForm: 0 } }, 0.1),
    busy: withBlushOpacity({ parameters: { ParamAngleX: 5, ParamAngleY: -6, ParamBrowLY: -0.15, ParamBrowRY: -0.15 } }, 0.1),
    question: withBlushOpacity({ parameters: { ParamAngleZ: 10, ParamBrowLY: 0.5, ParamBrowRY: -0.15, ParamMouthForm: -0.15 } }, 0.15),
    concerned: withBlushOpacity({ parameters: { ParamAngleY: -8, ParamBrowLY: -0.5, ParamBrowRY: -0.5, ParamMouthForm: -0.7 } }, 0.1, { faceMultiplyColor: [0.93, 0.95, 1.0, 1] }),
    dizzy: withBlushOpacity({ parameters: { ParamAngleZ: -10, ParamAngleY: -4, ParamEyeLOpen: 0.72, ParamEyeROpen: 0.55, ParamEyeBallX: 0.65, ParamEyeBallY: 0.55, ParamBrowLY: 0.35, ParamBrowRY: -0.35, ParamMouthOpenY: 0.35, ParamMouthForm: -0.45, ParamCheek: 0.45 } }, 0.45),
    curious: withBlushOpacity({ parameters: { ParamAngleX: 8, ParamAngleY: 5, ParamAngleZ: 12, ParamBrowLY: 0.6, ParamBrowRY: -0.1, ParamEyeLOpen: 1, ParamEyeROpen: 0.92, ParamEyeBallX: 0.35, ParamEyeBallY: 0.25, ParamMouthForm: 0.2, ParamMouthOpenY: 0.12 } }, 0.2),
    peek: withBlushOpacity({ parameters: { ParamAngleX: 10, ParamAngleZ: 9, ParamEyeBallX: 0.45, ParamBrowLY: 0.35, ParamMouthForm: 0.35 } }, 0.2)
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
      layer: 'overlay',
      paramMask: ['ParamMouthOpenY', 'ParamMouthForm'],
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
      layer: 'overlay',
      boneMask: filterMaskBySet(['arm_r', 'forearm_r', 'head'], boneIds),
      parameters: {
        ParamAngleZ: [
          { timeMs: 0, value: 0, curveHandles: CURVE_TAKEOFF },
          { timeMs: 300, value: -10, curveHandles: CURVE_APEX },
          { timeMs: 700, value: 10, curveHandles: CURVE_SETTLE },
          { timeMs: 1200, value: 0 }
        ],
        ParamMouthForm: [
          { timeMs: 0, value: 0.8, curveHandles: CURVE_SETTLE },
          { timeMs: 1200, value: 0.8 }
        ]
      }
    },
    sit: {
      durationMs: 2400,
      loop: true,
      fadeInMs: 220,
      fadeOutMs: 240,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [
            { timeMs: 0, x: 0, y: 12, curveHandles: CURVE_SETTLE },
            { timeMs: 1200, x: 0, y: 14, curveHandles: CURVE_APEX },
            { timeMs: 2400, x: 0, y: 12 }
          ],
          scale: [
            { timeMs: 0, x: 1.03, y: 0.96, curveHandles: CURVE_SETTLE },
            { timeMs: 1200, x: 1.04, y: 0.95, curveHandles: CURVE_APEX },
            { timeMs: 2400, x: 1.03, y: 0.96 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: -2, curveHandles: CURVE_APEX },
            { timeMs: 1200, angle: 3, curveHandles: CURVE_APEX },
            { timeMs: 2400, angle: -2 }
          ]
        }
      },
      parameters: {
        ParamBreath: [
          { timeMs: 0, value: 0.15, curveHandles: CURVE_APEX },
          { timeMs: 1200, value: 0.85, curveHandles: CURVE_APEX },
          { timeMs: 2400, value: 0.15 }
        ],
        ParamBodyAngleX: [
          { timeMs: 0, value: -1.5, curveHandles: CURVE_APEX },
          { timeMs: 1200, value: 1.5, curveHandles: CURVE_APEX },
          { timeMs: 2400, value: -1.5 }
        ],
        ParamAngleY: [
          { timeMs: 0, value: -2, curveHandles: CURVE_APEX },
          { timeMs: 1200, value: 2, curveHandles: CURVE_APEX },
          { timeMs: 2400, value: -2 }
        ]
      }
    },
    peek: {
      durationMs: 1800,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [
            { timeMs: 0, x: 6, y: 2, curveHandles: CURVE_CRISP },
            { timeMs: 900, x: 10, y: 0, curveHandles: CURVE_APEX },
            { timeMs: 1800, x: 6, y: 2 }
          ],
          rotate: [
            { timeMs: 0, angle: 5, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 8, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 5 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: 8, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 12, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 8 }
          ]
        }
      },
      parameters: {
        ParamAngleX: [
          { timeMs: 0, value: 8, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 14, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 8 }
        ],
        ParamAngleZ: [
          { timeMs: 0, value: 7, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 11, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 7 }
        ],
        ParamBodyAngleZ: [
          { timeMs: 0, value: 4, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 6, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 4 }
        ],
        ParamEyeBallX: [
          { timeMs: 0, value: 0.35, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 0.55, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 0.35 }
        ],
        ParamMouthForm: [
          { timeMs: 0, value: 0.25, curveHandles: CURVE_CRISP },
          { timeMs: 1800, value: 0.25 }
        ]
      }
    },
    walking: {
      durationMs: 960,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [
            { timeMs: 0, x: 0, y: 2, curveHandles: CURVE_TAKEOFF },
            { timeMs: 240, x: 0, y: -6, curveHandles: CURVE_SETTLE },
            { timeMs: 480, x: 0, y: 2, curveHandles: CURVE_TAKEOFF },
            { timeMs: 720, x: 0, y: -6, curveHandles: CURVE_SETTLE },
            { timeMs: 960, x: 0, y: 2 }
          ],
          rotate: [
            { timeMs: 0, angle: -3, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 3, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -3 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: 2, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: -2, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -2, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 2, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 2 }
          ]
        }
      },
      parameters: {
        ParamBodyAngleX: [
          { timeMs: 0, value: -5, curveHandles: CURVE_APEX },
          { timeMs: 480, value: 5, curveHandles: CURVE_APEX },
          { timeMs: 960, value: -5 }
        ],
        ParamBodyAngleZ: [
          { timeMs: 0, value: -4, curveHandles: CURVE_APEX },
          { timeMs: 480, value: 4, curveHandles: CURVE_APEX },
          { timeMs: 960, value: -4 }
        ],
        ParamAngleY: [
          { timeMs: 0, value: -2, curveHandles: CURVE_TAKEOFF },
          { timeMs: 240, value: 6, curveHandles: CURVE_SETTLE },
          { timeMs: 480, value: -2, curveHandles: CURVE_TAKEOFF },
          { timeMs: 720, value: 6, curveHandles: CURVE_SETTLE },
          { timeMs: 960, value: -2 }
        ],
        ParamHairFront: [
          { timeMs: 0, value: 0.35, curveHandles: CURVE_APEX },
          { timeMs: 240, value: -0.45, curveHandles: CURVE_APEX },
          { timeMs: 480, value: -0.35, curveHandles: CURVE_APEX },
          { timeMs: 720, value: 0.45, curveHandles: CURVE_APEX },
          { timeMs: 960, value: 0.35 }
        ],
        ParamHairBack: [
          { timeMs: 0, value: 0.45, curveHandles: CURVE_APEX },
          { timeMs: 240, value: -0.6, curveHandles: CURVE_APEX },
          { timeMs: 480, value: -0.45, curveHandles: CURVE_APEX },
          { timeMs: 720, value: 0.6, curveHandles: CURVE_APEX },
          { timeMs: 960, value: 0.45 }
        ]
      }
    },
    'running-right': {
      durationMs: 600,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [
            { timeMs: 0, x: 0, y: 3, curveHandles: CURVE_TAKEOFF },
            { timeMs: 150, x: 0, y: -8, curveHandles: CURVE_SETTLE },
            { timeMs: 300, x: 0, y: 3, curveHandles: CURVE_TAKEOFF },
            { timeMs: 450, x: 0, y: -8, curveHandles: CURVE_SETTLE },
            { timeMs: 600, x: 0, y: 3 }
          ],
          rotate: [
            { timeMs: 0, angle: 6, curveHandles: CURVE_APEX },
            { timeMs: 300, angle: 9, curveHandles: CURVE_APEX },
            { timeMs: 600, angle: 6 }
          ]
        }
      },
      parameters: {
        ParamBodyAngleX: [
          { timeMs: 0, value: 8, curveHandles: CURVE_APEX },
          { timeMs: 300, value: 10, curveHandles: CURVE_APEX },
          { timeMs: 600, value: 8 }
        ],
        ParamBodyAngleZ: [
          { timeMs: 0, value: 5, curveHandles: CURVE_APEX },
          { timeMs: 300, value: 8, curveHandles: CURVE_APEX },
          { timeMs: 600, value: 5 }
        ],
        ParamAngleX: [
          { timeMs: 0, value: 14, curveHandles: CURVE_APEX },
          { timeMs: 300, value: 18, curveHandles: CURVE_APEX },
          { timeMs: 600, value: 14 }
        ],
        ParamHairFront: [
          { timeMs: 0, value: -0.75, curveHandles: CURVE_APEX },
          { timeMs: 300, value: -0.95, curveHandles: CURVE_APEX },
          { timeMs: 600, value: -0.75 }
        ],
        ParamHairBack: [
          { timeMs: 0, value: -0.85, curveHandles: CURVE_APEX },
          { timeMs: 300, value: -1, curveHandles: CURVE_APEX },
          { timeMs: 600, value: -0.85 }
        ]
      }
    },
    'running-left': {
      durationMs: 600,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [
            { timeMs: 0, x: 0, y: 3, curveHandles: CURVE_TAKEOFF },
            { timeMs: 150, x: 0, y: -8, curveHandles: CURVE_SETTLE },
            { timeMs: 300, x: 0, y: 3, curveHandles: CURVE_TAKEOFF },
            { timeMs: 450, x: 0, y: -8, curveHandles: CURVE_SETTLE },
            { timeMs: 600, x: 0, y: 3 }
          ],
          rotate: [
            { timeMs: 0, angle: -6, curveHandles: CURVE_APEX },
            { timeMs: 300, angle: -9, curveHandles: CURVE_APEX },
            { timeMs: 600, angle: -6 }
          ]
        }
      },
      parameters: {
        ParamBodyAngleX: [
          { timeMs: 0, value: -8, curveHandles: CURVE_APEX },
          { timeMs: 300, value: -10, curveHandles: CURVE_APEX },
          { timeMs: 600, value: -8 }
        ],
        ParamBodyAngleZ: [
          { timeMs: 0, value: -5, curveHandles: CURVE_APEX },
          { timeMs: 300, value: -8, curveHandles: CURVE_APEX },
          { timeMs: 600, value: -5 }
        ],
        ParamAngleX: [
          { timeMs: 0, value: -14, curveHandles: CURVE_APEX },
          { timeMs: 300, value: -18, curveHandles: CURVE_APEX },
          { timeMs: 600, value: -14 }
        ],
        ParamHairFront: [
          { timeMs: 0, value: 0.75, curveHandles: CURVE_APEX },
          { timeMs: 300, value: 0.95, curveHandles: CURVE_APEX },
          { timeMs: 600, value: 0.75 }
        ],
        ParamHairBack: [
          { timeMs: 0, value: 0.85, curveHandles: CURVE_APEX },
          { timeMs: 300, value: 1, curveHandles: CURVE_APEX },
          { timeMs: 600, value: 0.85 }
        ]
      }
    },
    jumping: {
      durationMs: 1000,
      loop: false,
      fadeInMs: 100,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [
            { timeMs: 0, x: 0, y: 0, curveHandles: CURVE_CRISP },
            { timeMs: 180, x: 0, y: 10, curveHandles: CURVE_TAKEOFF },
            { timeMs: 340, x: 0, y: -16, curveHandles: CURVE_APEX },
            { timeMs: 520, x: 0, y: -24, curveHandles: CURVE_APEX },
            { timeMs: 820, x: 0, y: 8, curveHandles: CURVE_SETTLE },
            { timeMs: 1000, x: 0, y: 0 }
          ],
          scale: [
            { timeMs: 0, x: 1, y: 1, curveHandles: CURVE_CRISP },
            { timeMs: 180, x: 1.05, y: 0.92, curveHandles: CURVE_TAKEOFF },
            { timeMs: 340, x: 0.95, y: 1.06, curveHandles: CURVE_APEX },
            { timeMs: 520, x: 0.98, y: 1.02, curveHandles: CURVE_APEX },
            { timeMs: 820, x: 1.06, y: 0.92, curveHandles: CURVE_SETTLE },
            { timeMs: 1000, x: 1, y: 1 }
          ]
        }
      },
      parameters: {
        ParamAngleY: [
          { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
          { timeMs: 180, value: -10, curveHandles: CURVE_TAKEOFF },
          { timeMs: 340, value: 12, curveHandles: CURVE_APEX },
          { timeMs: 520, value: 18, curveHandles: CURVE_APEX },
          { timeMs: 820, value: -6, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0 }
        ],
        ParamMouthForm: [
          { timeMs: 0, value: 0.3, curveHandles: CURVE_CRISP },
          { timeMs: 180, value: 0.2, curveHandles: CURVE_TAKEOFF },
          { timeMs: 520, value: 1, curveHandles: CURVE_APEX },
          { timeMs: 820, value: 0.4, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0.2 }
        ],
        ParamHairFront: [
          { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
          { timeMs: 180, value: -0.25, curveHandles: CURVE_TAKEOFF },
          { timeMs: 520, value: 0.55, curveHandles: CURVE_APEX },
          { timeMs: 820, value: -0.35, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0 }
        ],
        ParamHairBack: [
          { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
          { timeMs: 180, value: -0.3, curveHandles: CURVE_TAKEOFF },
          { timeMs: 520, value: 0.85, curveHandles: CURVE_APEX },
          { timeMs: 820, value: -0.45, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0 }
        ]
      }
    },
    petted: {
      durationMs: 1400,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      bones: {
        head: {
          rotate: [
            { timeMs: 0, angle: -6, curveHandles: CURVE_APEX },
            { timeMs: 350, angle: 8, curveHandles: CURVE_APEX },
            { timeMs: 700, angle: -8, curveHandles: CURVE_APEX },
            { timeMs: 1050, angle: 8, curveHandles: CURVE_APEX },
            { timeMs: 1400, angle: -6 }
          ]
        }
      },
      parameters: {
        ParamEyeLOpen: [{ timeMs: 0, value: 0.32, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.24, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.32 }],
        ParamEyeROpen: [{ timeMs: 0, value: 0.32, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.24, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.32 }],
        ParamEyeLSmile: [{ timeMs: 0, value: 0.9, curveHandles: CURVE_APEX }, { timeMs: 700, value: 1, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.9 }],
        ParamEyeRSmile: [{ timeMs: 0, value: 0.9, curveHandles: CURVE_APEX }, { timeMs: 700, value: 1, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.9 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.85, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.95, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.85 }],
        ParamCheek: [{ timeMs: 0, value: 0.85, curveHandles: CURVE_APEX }, { timeMs: 700, value: 1, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.85 }],
        ParamAngleZ: [{ timeMs: 0, value: -8, curveHandles: CURVE_APEX }, { timeMs: 700, value: 10, curveHandles: CURVE_APEX }, { timeMs: 1400, value: -8 }],
        ParamAngleY: [{ timeMs: 0, value: 5, curveHandles: CURVE_APEX }, { timeMs: 700, value: 9, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 5 }],
        ParamHairFront: [{ timeMs: 0, value: -0.35, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.35, curveHandles: CURVE_APEX }, { timeMs: 1400, value: -0.35 }],
        ParamHairBack: [{ timeMs: 0, value: 0.3, curveHandles: CURVE_APEX }, { timeMs: 700, value: -0.3, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.3 }]
      }
    },
    dragged: {
      durationMs: 1200,
      loop: true,
      fadeInMs: 100,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      bones: {
        torso: {
          translate: [{ timeMs: 0, x: 0, y: 6 }, { timeMs: 600, x: 0, y: 9 }, { timeMs: 1200, x: 0, y: 6 }],
          rotate: [{ timeMs: 0, angle: -5 }, { timeMs: 600, angle: 5 }, { timeMs: 1200, angle: -5 }]
        }
      },
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -6 }, { timeMs: 600, value: -10 }, { timeMs: 1200, value: -6 }],
        ParamAngleZ: [{ timeMs: 0, value: -6 }, { timeMs: 600, value: 6 }, { timeMs: 1200, value: -6 }],
        ParamBodyAngleZ: [{ timeMs: 0, value: -8 }, { timeMs: 600, value: 8 }, { timeMs: 1200, value: -8 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0.35 }, { timeMs: 600, value: 0.45 }, { timeMs: 1200, value: 0.35 }],
        ParamMouthForm: [{ timeMs: 0, value: -0.35 }, { timeMs: 600, value: -0.25 }, { timeMs: 1200, value: -0.35 }],
        ParamHairFront: [{ timeMs: 0, value: -0.4 }, { timeMs: 600, value: 0.4 }, { timeMs: 1200, value: -0.4 }],
        ParamHairBack: [{ timeMs: 0, value: -0.5 }, { timeMs: 600, value: 0.5 }, { timeMs: 1200, value: -0.5 }]
      }
    },
    sleepy: {
      durationMs: 3600,
      loop: true,
      fadeInMs: 260,
      fadeOutMs: 260,
      interpolation: 'ease-in-out',
      bones: {
        head: {
          rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 1800, angle: 8 }, { timeMs: 3600, angle: -2 }]
        },
        torso: {
          rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 1800, angle: 3 }, { timeMs: 3600, angle: 0 }]
        }
      },
      parameters: {
        ParamEyeLOpen: [{ timeMs: 0, value: 0.45 }, { timeMs: 1200, value: 0.14 }, { timeMs: 2400, value: 0.08 }, { timeMs: 3000, value: 0.25 }, { timeMs: 3600, value: 0.45 }],
        ParamEyeROpen: [{ timeMs: 0, value: 0.45 }, { timeMs: 1200, value: 0.14 }, { timeMs: 2400, value: 0.08 }, { timeMs: 3000, value: 0.25 }, { timeMs: 3600, value: 0.45 }],
        ParamBrowLY: [{ timeMs: 0, value: -0.2 }, { timeMs: 1800, value: -0.35 }, { timeMs: 3600, value: -0.2 }],
        ParamBrowRY: [{ timeMs: 0, value: -0.2 }, { timeMs: 1800, value: -0.35 }, { timeMs: 3600, value: -0.2 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0 }, { timeMs: 1800, value: 0.28 }, { timeMs: 3600, value: 0 }],
        ParamBreath: [{ timeMs: 0, value: 0.1 }, { timeMs: 1800, value: 1 }, { timeMs: 3600, value: 0.1 }],
        ParamAngleY: [{ timeMs: 0, value: -4 }, { timeMs: 1800, value: -14 }, { timeMs: 2700, value: -16 }, { timeMs: 3600, value: -4 }],
        ParamAngleZ: [{ timeMs: 0, value: 3 }, { timeMs: 1800, value: 8 }, { timeMs: 3600, value: 3 }]
      }
    },
    happy: {
      durationMs: 1200,
      loop: false,
      fadeInMs: 160,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthForm: [{ timeMs: 0, value: 1, curveHandles: CURVE_SETTLE }, { timeMs: 1200, value: 0.9 }],
        ParamAngleY: [
          { timeMs: 0, value: 8, curveHandles: CURVE_TAKEOFF },
          { timeMs: 600, value: 14, curveHandles: CURVE_SETTLE },
          { timeMs: 1200, value: 0 }
        ]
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
    },
    ...buildCompanionMotionClips({
      dizzy: {
        torso: { rotate: [{ timeMs: 0, angle: -4, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 4, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -4 }] },
        head: { rotate: [{ timeMs: 0, angle: -10, curveHandles: CURVE_APEX }, { timeMs: 350, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 10, curveHandles: CURVE_APEX }, { timeMs: 1050, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -10 }] }
      },
      curious: {
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 260, angle: 13, curveHandles: CURVE_APEX }, { timeMs: 880, angle: 12, curveHandles: CURVE_SETTLE }, { timeMs: 1300, angle: 0 }] }
      },
      stretch: {
        torso: {
          translate: [{ timeMs: 0, x: 0, y: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, x: 0, y: -12, curveHandles: CURVE_APEX }, { timeMs: 1020, x: 0, y: -10, curveHandles: CURVE_SETTLE }, { timeMs: 1600, x: 0, y: 0 }],
          scale: [{ timeMs: 0, x: 1, y: 1, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, x: 0.96, y: 1.07, curveHandles: CURVE_APEX }, { timeMs: 1020, x: 0.97, y: 1.05, curveHandles: CURVE_SETTLE }, { timeMs: 1600, x: 1, y: 1 }],
          rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -5, curveHandles: CURVE_APEX }, { timeMs: 1020, angle: 4, curveHandles: CURVE_SETTLE }, { timeMs: 1600, angle: 0 }]
        },
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -8, curveHandles: CURVE_APEX }, { timeMs: 1020, angle: -4, curveHandles: CURVE_SETTLE }, { timeMs: 1600, angle: 0 }] }
      },
      nod: {
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 12, curveHandles: CURVE_SETTLE }, { timeMs: 360, angle: -2, curveHandles: CURVE_CRISP }, { timeMs: 560, angle: 11, curveHandles: CURVE_SETTLE }, { timeMs: 900, angle: 0 }] }
      }
    }, boneIds)
  }

  const poseGroups = buildPoseGroupsFromLayers(layers, parts)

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
    hitAreas: buildAutoHitAreas({
      parts,
      roleById,
      lm,
      width,
      height,
      headRect: { xOffset: 0.22, yOffset: 0.22, w: 0.44, h: 0.42 },
      bodyRect: { xOffset: 0.24, w: 0.48, h: 0.42 }
    }),
    ...(poseGroups.length > 0 ? { poseGroups } : {})
  })
}

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

const computeBoneBindWorld = (bones = []) => {
  const byId = new Map(bones.map((b) => [b.id, b]))
  const worldMap = new Map()
  const visit = (bone) => {
    if (worldMap.has(bone.id)) return worldMap.get(bone.id)
    const parentM = bone.parentId && byId.has(bone.parentId) ? visit(byId.get(bone.parentId)) : [1, 0, 0, 1, 0, 0]
    const rad = Number(bone.rotation || 0) * DEG_TO_RAD
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const sx = Number(bone.scaleX ?? 1)
    const sy = Number(bone.scaleY ?? 1)
    const local = [cos * sx, sin * sx, -sin * sy, cos * sy, Number(bone.x || 0), Number(bone.y || 0)]
    const world = [
      parentM[0] * local[0] + parentM[2] * local[1],
      parentM[1] * local[0] + parentM[3] * local[1],
      parentM[0] * local[2] + parentM[2] * local[3],
      parentM[1] * local[2] + parentM[3] * local[3],
      parentM[0] * local[4] + parentM[2] * local[5] + parentM[4],
      parentM[1] * local[4] + parentM[3] * local[5] + parentM[5]
    ]
    worldMap.set(bone.id, world)
    return world
  }
  for (const b of bones) visit(b)
  return worldMap
}

const buildBoneSegments = (bones = []) => {
  const worldMap = computeBoneBindWorld(bones)
  const segments = {}
  for (const bone of bones) {
    const m = worldMap.get(bone.id) || [1, 0, 0, 1, 0, 0]
    const len = Math.max(0, Number(bone.length || 0))
    const ax = m[4]
    const ay = m[5]
    const bx = m[0] * len + m[4]
    const by = m[1] * len + m[5]
    segments[bone.id] = { ax, ay, bx, by }
  }
  return segments
}

const pointToSegmentDistance = (px, py, ax, ay, bx, by) => {
  const abx = bx - ax
  const aby = by - ay
  const abLenSq = abx * abx + aby * aby
  if (abLenSq <= 1e-6) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq))
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby))
}

/**
 * Computes normalized multi-bone capsule skinning weights up to `maxInfluences` sorted descending.
 * @param {number} vx
 * @param {number} vy
 * @param {string[]} boneList
 * @param {Record<string, { ax: number, ay: number, bx: number, by: number }>} boneSegments
 * @param {{ falloffPower?: number, softness?: number, maxInfluences?: number }} [options]
 * @returns {Array<{ boneId: string, weight: number }>}
 */
const computeMultiCapsuleBoneWeights = (
  vx,
  vy,
  boneList = [],
  boneSegments = {},
  { falloffPower = 2, softness = 14, maxInfluences = 3 } = {}
) => {
  const uniqueBones = []
  const seen = new Set()
  for (const bid of Array.isArray(boneList) ? boneList : []) {
    if (typeof bid !== 'string' || !bid || seen.has(bid)) continue
    seen.add(bid)
    uniqueBones.push(bid)
  }
  if (uniqueBones.length === 0) return []
  const presentBones = uniqueBones.filter((bid) => Boolean(boneSegments && boneSegments[bid]))
  const activeBones = presentBones.length > 0 ? presentBones : uniqueBones
  const safePower = Number.isFinite(Number(falloffPower)) && Number(falloffPower) > 0 ? Number(falloffPower) : 2
  const safeSoftness = Number.isFinite(Number(softness)) && Number(softness) >= 1e-3 ? Number(softness) : 14
  const limit = Math.max(1, Math.floor(Number(maxInfluences) || 3))

  const scored = activeBones.map((boneId) => {
    const seg = boneSegments?.[boneId]
    const dist = seg ? pointToSegmentDistance(vx, vy, seg.ax, seg.ay, seg.bx, seg.by) : 0
    const weight = 1 / Math.pow(dist + safeSoftness, safePower)
    return { boneId, weight: Number.isFinite(weight) ? weight : 0 }
  })
  scored.sort((a, b) => b.weight - a.weight)
  const top = scored.slice(0, limit)
  const sum = top.reduce((acc, entry) => acc + entry.weight, 0)
  if (!Number.isFinite(sum) || sum <= 1e-9) {
    const eq = 1 / top.length
    return top.map((entry) => ({ boneId: entry.boneId, weight: eq }))
  }
  return top.map((entry) => ({ boneId: entry.boneId, weight: entry.weight / sum }))
}

const computeCapsuleBoneWeights = (vx, vy, boneA, boneB, boneSegments) =>
  computeMultiCapsuleBoneWeights(vx, vy, [boneA, boneB], boneSegments, { falloffPower: 2, softness: 10, maxInfluences: 2 })

const pickSpineBonesForRole = (role) => {
  if (role === 'arm_l') return ['arm_l', 'forearm_l']
  if (role === 'arm_r') return ['arm_r', 'forearm_r']
  if (role === 'leg_l') return ['thigh_l', 'shin_l']
  if (role === 'leg_r') return ['thigh_r', 'shin_r']
  if (role === 'tail') return ['tail_0', 'tail_1']
  if (role === 'neck') return ['neck', 'torso', 'head']
  if (role === 'skirt') return ['pelvis', 'thigh_l', 'thigh_r']
  if (role === 'cape') return ['torso', 'pelvis']
  if (role === 'scarf') return ['neck', 'torso']
  if (role === 'body' || role === 'torso') return ['torso', 'pelvis', 'neck']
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
  const inferred = inferLandmarksFromLayers(layers, { width, height }, landmarks)
  const lm = resolveDefaultLandmarks(width, height, inferred)

  const boundsByRole = new Map()
  for (const layer of layers) {
    const role = resolveLayerRole(layer)
    if (!boundsByRole.has(role)) {
      boundsByRole.set(role, getEffectiveLayerBounds(layer, width, height))
    }
  }
  const faceBounds = boundsByRole.get('face') || boundsByRole.get('head')
  const armLBounds = boundsByRole.get('arm_l')
  const armRBounds = boundsByRole.get('arm_r')
  const tailBounds = boundsByRole.get('tail')

  const rootX = lm.pelvis.x
  const rootY = Math.min(height, Math.max(lm.pelvis.y + 40, lm.footL.y, lm.footR.y))
  const pelvisToTorsoY = Math.max(16, lm.pelvis.y - lm.torsoCenter.y)
  const torsoToNeckY = Math.max(14, lm.torsoCenter.y - lm.neck.y)
  const neckToHeadY = Math.max(12, lm.neck.y - lm.headCenter.y)
  const headLength = Math.max(24, faceBounds ? faceBounds.height * 0.52 : 56)

  const armReachL = armLBounds
    ? Math.max(24, Math.hypot(armLBounds.cx - lm.shoulderL.x, (armLBounds.bottom - armLBounds.height * 0.1) - lm.shoulderL.y))
    : Math.max(36, torsoToNeckY * 1.45)
  const armReachR = armRBounds
    ? Math.max(24, Math.hypot(armRBounds.cx - lm.shoulderR.x, (armRBounds.bottom - armRBounds.height * 0.1) - lm.shoulderR.y))
    : Math.max(36, torsoToNeckY * 1.45)
  const armLenL = Math.max(16, armReachL * 0.52)
  const forearmLenL = Math.max(14, armReachL * 0.48)
  const armLenR = Math.max(16, armReachR * 0.52)
  const forearmLenR = Math.max(14, armReachR * 0.48)

  const armWorldDegL = armLBounds
    ? Math.atan2((armLBounds.bottom - armLBounds.height * 0.1) - lm.shoulderL.y, armLBounds.cx - lm.shoulderL.x) * RAD_TO_DEG
    : 80
  const armWorldDegR = armRBounds
    ? Math.atan2((armRBounds.bottom - armRBounds.height * 0.1) - lm.shoulderR.y, armRBounds.cx - lm.shoulderR.x) * RAD_TO_DEG
    : 100

  const legDxL = lm.footL.x - lm.hipL.x
  const legDyL = Math.max(24, lm.footL.y - lm.hipL.y)
  const legDistL = Math.hypot(legDxL, legDyL)
  const thighLenL = Math.max(18, legDistL * 0.54)
  const shinLenL = Math.max(16, legDistL * 0.52)
  const legBaseDegL = Math.atan2(legDyL, legDxL) * RAD_TO_DEG

  const legDxR = lm.footR.x - lm.hipR.x
  const legDyR = Math.max(24, lm.footR.y - lm.hipR.y)
  const legDistR = Math.hypot(legDxR, legDyR)
  const thighLenR = Math.max(18, legDistR * 0.54)
  const shinLenR = Math.max(16, legDistR * 0.52)
  const legBaseDegR = Math.atan2(legDyR, legDxR) * RAD_TO_DEG

  let tailDist = 68
  let tailWorldDeg = -145
  if (tailBounds) {
    const tipX = tailBounds.cx <= lm.pelvis.x
      ? tailBounds.left + tailBounds.width * 0.16
      : tailBounds.right - tailBounds.width * 0.16
    const tipY = tailBounds.top + tailBounds.height * 0.25
    const tdx = tipX - lm.tailRoot.x
    const tdy = tipY - lm.tailRoot.y
    tailDist = Math.max(28, Math.hypot(tdx, tdy))
    tailWorldDeg = Math.atan2(tdy, tdx) * RAD_TO_DEG
  }
  const tail0Len = Math.max(16, tailDist * 0.52)
  const tail1Len = Math.max(14, tailDist * 0.48)

  const bones = [
    { id: 'root', parentId: null, x: rootX, y: rootY, rotation: 0, scaleX: 1, scaleY: 1, length: 0 },
    { id: 'pelvis', parentId: 'root', x: 0, y: lm.pelvis.y - rootY, rotation: -90, scaleX: 1, scaleY: 1, length: pelvisToTorsoY },
    { id: 'torso', parentId: 'pelvis', x: pelvisToTorsoY, y: lm.torsoCenter.x - lm.pelvis.x, rotation: 0, scaleX: 1, scaleY: 1, length: torsoToNeckY },
    { id: 'neck', parentId: 'torso', x: torsoToNeckY, y: lm.neck.x - lm.torsoCenter.x, rotation: 0, scaleX: 1, scaleY: 1, length: neckToHeadY },
    { id: 'head', parentId: 'neck', x: neckToHeadY, y: lm.headCenter.x - lm.neck.x, rotation: 0, scaleX: 1, scaleY: 1, length: headLength },
    { id: 'arm_l', parentId: 'torso', x: lm.torsoCenter.y - lm.shoulderL.y, y: lm.shoulderL.x - lm.torsoCenter.x, rotation: armWorldDegL + 90, scaleX: 1, scaleY: 1, length: armLenL },
    { id: 'forearm_l', parentId: 'arm_l', x: armLenL, y: 0, rotation: 10, scaleX: 1, scaleY: 1, length: forearmLenL },
    { id: 'arm_r', parentId: 'torso', x: lm.torsoCenter.y - lm.shoulderR.y, y: lm.shoulderR.x - lm.torsoCenter.x, rotation: armWorldDegR - 270, scaleX: 1, scaleY: 1, length: armLenR },
    { id: 'forearm_r', parentId: 'arm_r', x: armLenR, y: 0, rotation: -10, scaleX: 1, scaleY: 1, length: forearmLenR },
    { id: 'thigh_l', parentId: 'pelvis', x: lm.pelvis.y - lm.hipL.y, y: lm.hipL.x - lm.pelvis.x, rotation: legBaseDegL + 95, scaleX: 1, scaleY: 1, length: thighLenL },
    { id: 'shin_l', parentId: 'thigh_l', x: thighLenL, y: 0, rotation: -10, scaleX: 1, scaleY: 1, length: shinLenL },
    { id: 'thigh_r', parentId: 'pelvis', x: lm.pelvis.y - lm.hipR.y, y: lm.hipR.x - lm.pelvis.x, rotation: legBaseDegR + 85, scaleX: 1, scaleY: 1, length: thighLenR },
    { id: 'shin_r', parentId: 'thigh_r', x: thighLenR, y: 0, rotation: 10, scaleX: 1, scaleY: 1, length: shinLenR },
    { id: 'tail_0', parentId: 'pelvis', x: lm.pelvis.y - lm.tailRoot.y, y: lm.tailRoot.x - lm.pelvis.x, rotation: tailWorldDeg + 90, scaleX: 1, scaleY: 1, length: tail0Len },
    { id: 'tail_1', parentId: 'tail_0', x: tail0Len, y: 0, rotation: -20, scaleX: 1, scaleY: 1, length: tail1Len }
  ]

  const boneIds = new Set(bones.map((b) => b.id))
  const boneSegments = buildBoneSegments(bones)

  const eyeMasks = resolveRoleMaskTargets(layers)
  const { lookup: partLookup, validPartIds } = buildPartIdLookup(layers)
  const spineRoleById = new Map()
  const deformerRoles = new Set([
    'eye_l', 'pupil_l', 'eye_highlight_l', 'eyelid_l', 'eyelash_l',
    'eye_r', 'pupil_r', 'eye_highlight_r', 'eyelid_r', 'eyelash_r',
    'mouth', 'mouth_inside', 'blush',
    'face', 'front_hair', 'back_hair', 'ponytail', 'hair_side_l', 'hair_side_r', 'body',
    'skirt', 'cape', 'scarf',
    'ear_l', 'ear_r', 'tail', 'wing', 'ribbon'
  ])
  const parts = layers.map((layer, index) => {
    const id = layer.id || `layer_${index}`
    const role = resolveLayerRole(layer)
    spineRoleById.set(id, role)
    const lx = Number(layer.x ?? 0)
    const ly = Number(layer.y ?? 0)
    const lw = Math.max(4, Number(layer.width ?? width))
    const lh = Math.max(4, Number(layer.height ?? height))
    const spineBones = pickSpineBonesForRole(role)
    const bA = spineBones[0] || 'torso'
    const pivot = resolveRolePivot(role, { layer: { x: lx, y: ly, width: lw, height: lh }, landmarks: lm })

    const cols = ['body', 'face', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'tail', 'front_hair', 'back_hair', 'ponytail', 'skirt', 'cape', 'scarf'].includes(role) ? 4 : 2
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
      x: lx + lw * pivot.pivotX,
      y: ly + lh * pivot.pivotY,
      pivotX: pivot.pivotX,
      pivotY: pivot.pivotY,
      width: lw,
      height: lh,
      mesh: createSubdividedGridMesh({
        x: lx,
        y: ly,
        width: lw,
        height: lh,
        cols,
        rows,
        densityProfile: resolveDensityProfileForRole(role),
        alphaBbox: layer.alphaBbox || null,
        alphaGrid: layer.alphaGrid || null,
        boneWeightsFn: (vx, vy) => computeMultiCapsuleBoneWeights(vx, vy, spineBones, boneSegments)
      }),
      deformers: deformerRoles.has(role)
        ? buildDeformersForRole(role, { x: lx, y: ly, width: lw, height: lh })
        : []
    }
  })

  const ikConstraints = [
    { id: 'leg_l_ik', bones: ['thigh_l', 'shin_l'], targetX: Number(lm.footL.x), targetY: Number(lm.footL.y), bendDirection: 1, mix: 0.35 },
    { id: 'leg_r_ik', bones: ['thigh_r', 'shin_r'], targetX: Number(lm.footR.x), targetY: Number(lm.footR.y), bendDirection: -1, mix: 0.35 }
  ]

  const physics = [
    { id: 'tail_spring', boneId: 'tail_0', boneIds: ['tail_0', 'tail_1'], inputParams: [{ id: 'ParamAngleX', weight: 0.35 }], segments: 3, windScale: 0.7, stiffness: 20, damping: 0.3, maxAngleDeg: 28, gravity: 1 },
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
      layer: 'overlay',
      paramMask: ['ParamMouthOpenY', 'ParamMouthForm'],
      parameters: {
        ParamMouthOpenY: [{ timeMs: 0, value: 0.15 }, { timeMs: 300, value: 0.85 }, { timeMs: 600, value: 0.35 }, { timeMs: 900, value: 0.95 }, { timeMs: 1200, value: 0.15 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.1 }, { timeMs: 400, value: 0.5 }, { timeMs: 800, value: -0.4 }, { timeMs: 1200, value: 0.1 }]
      },
      bones: {
        head: { rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 600, angle: 3 }, { timeMs: 1200, angle: -2 }] }
      }
    },
    walking: {
      durationMs: 960,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: {
          translate: [
            { timeMs: 0, x: 0, y: 2, curveHandles: CURVE_TAKEOFF },
            { timeMs: 240, x: 0, y: -8, curveHandles: CURVE_SETTLE },
            { timeMs: 480, x: 0, y: 2, curveHandles: CURVE_TAKEOFF },
            { timeMs: 720, x: 0, y: -8, curveHandles: CURVE_SETTLE },
            { timeMs: 960, x: 0, y: 2 }
          ],
          rotate: [
            { timeMs: 0, angle: -2, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 2, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -2 }
          ]
        },
        torso: {
          rotate: [
            { timeMs: 0, angle: 3, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: 5, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -3, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 5, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 3 }
          ],
          shear: [
            { timeMs: 0, x: -2, y: 0, curveHandles: CURVE_APEX },
            { timeMs: 480, x: 2, y: 0, curveHandles: CURVE_APEX },
            { timeMs: 960, x: -2, y: 0 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: -2, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: 1, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 2, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 1, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -2 }
          ]
        },
        thigh_l: {
          rotate: [
            { timeMs: 0, angle: 26, curveHandles: CURVE_TAKEOFF },
            { timeMs: 240, angle: 6, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -26, curveHandles: CURVE_SETTLE },
            { timeMs: 720, angle: -4, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 26 }
          ]
        },
        shin_l: {
          rotate: [
            { timeMs: 0, angle: -6, curveHandles: CURVE_TAKEOFF },
            { timeMs: 240, angle: -28, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 8, curveHandles: CURVE_SETTLE },
            { timeMs: 720, angle: -18, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -6 }
          ]
        },
        thigh_r: {
          rotate: [
            { timeMs: 0, angle: -26, curveHandles: CURVE_TAKEOFF },
            { timeMs: 240, angle: -4, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 26, curveHandles: CURVE_SETTLE },
            { timeMs: 720, angle: 6, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -26 }
          ]
        },
        shin_r: {
          rotate: [
            { timeMs: 0, angle: 8, curveHandles: CURVE_TAKEOFF },
            { timeMs: 240, angle: -18, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -6, curveHandles: CURVE_SETTLE },
            { timeMs: 720, angle: -28, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 8 }
          ]
        },
        arm_l: {
          rotate: [
            { timeMs: 0, angle: -22, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: 0, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 22, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 0, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -22 }
          ]
        },
        forearm_l: {
          rotate: [
            { timeMs: 0, angle: -14, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: -24, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 10, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: -8, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -14 }
          ]
        },
        arm_r: {
          rotate: [
            { timeMs: 0, angle: 22, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: 0, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -22, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 0, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 22 }
          ]
        },
        forearm_r: {
          rotate: [
            { timeMs: 0, angle: 10, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: -8, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -14, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: -24, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 10 }
          ]
        },
        tail_0: {
          rotate: [
            { timeMs: 0, angle: -14, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: 8, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: 14, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 8, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: -14 }
          ]
        },
        tail_1: {
          rotate: [
            { timeMs: 0, angle: 12, curveHandles: CURVE_APEX },
            { timeMs: 240, angle: -16, curveHandles: CURVE_APEX },
            { timeMs: 480, angle: -12, curveHandles: CURVE_APEX },
            { timeMs: 720, angle: 16, curveHandles: CURVE_APEX },
            { timeMs: 960, angle: 12 }
          ]
        }
      },
      parameters: {
        ParamBodyAngleX: [
          { timeMs: 0, value: -4, curveHandles: CURVE_APEX },
          { timeMs: 480, value: 4, curveHandles: CURVE_APEX },
          { timeMs: 960, value: -4 }
        ],
        ParamHairFront: [
          { timeMs: 0, value: 0.3, curveHandles: CURVE_APEX },
          { timeMs: 240, value: -0.45, curveHandles: CURVE_APEX },
          { timeMs: 480, value: -0.3, curveHandles: CURVE_APEX },
          { timeMs: 720, value: 0.45, curveHandles: CURVE_APEX },
          { timeMs: 960, value: 0.3 }
        ],
        ParamHairBack: [
          { timeMs: 0, value: 0.4, curveHandles: CURVE_APEX },
          { timeMs: 240, value: -0.55, curveHandles: CURVE_APEX },
          { timeMs: 480, value: -0.4, curveHandles: CURVE_APEX },
          { timeMs: 720, value: 0.55, curveHandles: CURVE_APEX },
          { timeMs: 960, value: 0.4 }
        ]
      }
    },
    'running-right': {
      durationMs: 600,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: {
          translate: [
            { timeMs: 0, x: 0, y: 4, curveHandles: CURVE_TAKEOFF },
            { timeMs: 150, x: 0, y: -12, curveHandles: CURVE_SETTLE },
            { timeMs: 300, x: 0, y: 4, curveHandles: CURVE_TAKEOFF },
            { timeMs: 450, x: 0, y: -12, curveHandles: CURVE_SETTLE },
            { timeMs: 600, x: 0, y: 4 }
          ]
        },
        torso: {
          rotate: [
            { timeMs: 0, angle: 12, curveHandles: CURVE_APEX },
            { timeMs: 150, angle: 16, curveHandles: CURVE_APEX },
            { timeMs: 300, angle: 12, curveHandles: CURVE_APEX },
            { timeMs: 450, angle: 16, curveHandles: CURVE_APEX },
            { timeMs: 600, angle: 12 }
          ],
          shear: [
            { timeMs: 0, x: 5, y: -1, curveHandles: CURVE_SETTLE },
            { timeMs: 300, x: 7, y: -2, curveHandles: CURVE_APEX },
            { timeMs: 600, x: 5, y: -1 }
          ]
        },
        head: { rotate: [{ timeMs: 0, angle: -6, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -10, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -6 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: 42, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: 8, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -44, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: 16, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 42 }] },
        shin_l: { rotate: [{ timeMs: 0, angle: -14, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 18, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: -32, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -14 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: -44, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: 16, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 42, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: 8, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -44 }] },
        shin_r: { rotate: [{ timeMs: 0, angle: 18, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: -32, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -14, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 18 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 150, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 42, curveHandles: CURVE_APEX }, { timeMs: 450, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -42 }] },
        forearm_l: { rotate: [{ timeMs: 0, angle: -38, curveHandles: CURVE_APEX }, { timeMs: 150, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -26, curveHandles: CURVE_APEX }, { timeMs: 450, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -38 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 42, curveHandles: CURVE_APEX }, { timeMs: 150, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 450, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 42 }] },
        forearm_r: { rotate: [{ timeMs: 0, angle: -26, curveHandles: CURVE_APEX }, { timeMs: 150, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -38, curveHandles: CURVE_APEX }, { timeMs: 450, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -26 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: -26, curveHandles: CURVE_APEX }, { timeMs: 150, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -28, curveHandles: CURVE_APEX }, { timeMs: 450, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -26 }] },
        tail_1: { rotate: [{ timeMs: 0, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 150, angle: -30, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -16, curveHandles: CURVE_APEX }, { timeMs: 450, angle: -28, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -18 }] }
      },
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: 8, curveHandles: CURVE_APEX }, { timeMs: 300, value: 10, curveHandles: CURVE_APEX }, { timeMs: 600, value: 8 }],
        ParamAngleX: [{ timeMs: 0, value: 14, curveHandles: CURVE_APEX }, { timeMs: 300, value: 18, curveHandles: CURVE_APEX }, { timeMs: 600, value: 14 }],
        ParamHairFront: [{ timeMs: 0, value: -0.75, curveHandles: CURVE_APEX }, { timeMs: 300, value: -0.95, curveHandles: CURVE_APEX }, { timeMs: 600, value: -0.75 }],
        ParamHairBack: [{ timeMs: 0, value: -0.85, curveHandles: CURVE_APEX }, { timeMs: 300, value: -1, curveHandles: CURVE_APEX }, { timeMs: 600, value: -0.85 }]
      }
    },
    'running-left': {
      durationMs: 600,
      loop: true,
      fadeInMs: 120,
      fadeOutMs: 120,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: {
          translate: [
            { timeMs: 0, x: 0, y: 4, curveHandles: CURVE_TAKEOFF },
            { timeMs: 150, x: 0, y: -12, curveHandles: CURVE_SETTLE },
            { timeMs: 300, x: 0, y: 4, curveHandles: CURVE_TAKEOFF },
            { timeMs: 450, x: 0, y: -12, curveHandles: CURVE_SETTLE },
            { timeMs: 600, x: 0, y: 4 }
          ]
        },
        torso: {
          rotate: [
            { timeMs: 0, angle: -12, curveHandles: CURVE_APEX },
            { timeMs: 150, angle: -16, curveHandles: CURVE_APEX },
            { timeMs: 300, angle: -12, curveHandles: CURVE_APEX },
            { timeMs: 450, angle: -16, curveHandles: CURVE_APEX },
            { timeMs: 600, angle: -12 }
          ],
          shear: [
            { timeMs: 0, x: -5, y: -1, curveHandles: CURVE_SETTLE },
            { timeMs: 300, x: -7, y: -2, curveHandles: CURVE_APEX },
            { timeMs: 600, x: -5, y: -1 }
          ]
        },
        head: { rotate: [{ timeMs: 0, angle: 6, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 10, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 6 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: -44, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: 16, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 42, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: 8, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -44 }] },
        shin_l: { rotate: [{ timeMs: 0, angle: 18, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: -32, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -14, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 18 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: 42, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: 8, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -44, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: 16, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 42 }] },
        shin_r: { rotate: [{ timeMs: 0, angle: -14, curveHandles: CURVE_TAKEOFF }, { timeMs: 150, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 18, curveHandles: CURVE_SETTLE }, { timeMs: 450, angle: -32, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -14 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: 42, curveHandles: CURVE_APEX }, { timeMs: 150, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 450, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 42 }] },
        forearm_l: { rotate: [{ timeMs: 0, angle: -26, curveHandles: CURVE_APEX }, { timeMs: 150, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -38, curveHandles: CURVE_APEX }, { timeMs: 450, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -26 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 150, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 42, curveHandles: CURVE_APEX }, { timeMs: 450, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -42 }] },
        forearm_r: { rotate: [{ timeMs: 0, angle: -38, curveHandles: CURVE_APEX }, { timeMs: 150, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 300, angle: -26, curveHandles: CURVE_APEX }, { timeMs: 450, angle: -42, curveHandles: CURVE_APEX }, { timeMs: 600, angle: -38 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: 26, curveHandles: CURVE_APEX }, { timeMs: 150, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 28, curveHandles: CURVE_APEX }, { timeMs: 450, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 26 }] },
        tail_1: { rotate: [{ timeMs: 0, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 150, angle: 30, curveHandles: CURVE_APEX }, { timeMs: 300, angle: 16, curveHandles: CURVE_APEX }, { timeMs: 450, angle: 28, curveHandles: CURVE_APEX }, { timeMs: 600, angle: 18 }] }
      },
      parameters: {
        ParamBodyAngleX: [{ timeMs: 0, value: -8, curveHandles: CURVE_APEX }, { timeMs: 300, value: -10, curveHandles: CURVE_APEX }, { timeMs: 600, value: -8 }],
        ParamAngleX: [{ timeMs: 0, value: -14, curveHandles: CURVE_APEX }, { timeMs: 300, value: -18, curveHandles: CURVE_APEX }, { timeMs: 600, value: -14 }],
        ParamHairFront: [{ timeMs: 0, value: 0.75, curveHandles: CURVE_APEX }, { timeMs: 300, value: 0.95, curveHandles: CURVE_APEX }, { timeMs: 600, value: 0.75 }],
        ParamHairBack: [{ timeMs: 0, value: 0.85, curveHandles: CURVE_APEX }, { timeMs: 300, value: 1, curveHandles: CURVE_APEX }, { timeMs: 600, value: 0.85 }]
      }
    },
    jumping: {
      durationMs: 1000,
      loop: false,
      fadeInMs: 100,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: {
          translate: [
            { timeMs: 0, x: 0, y: 0, curveHandles: CURVE_CRISP },
            { timeMs: 180, x: 0, y: 14, curveHandles: CURVE_TAKEOFF },
            { timeMs: 340, x: 0, y: -26, curveHandles: CURVE_APEX },
            { timeMs: 520, x: 0, y: -52, curveHandles: CURVE_APEX },
            { timeMs: 820, x: 0, y: 10, curveHandles: CURVE_SETTLE },
            { timeMs: 1000, x: 0, y: 0 }
          ],
          scale: [
            { timeMs: 0, x: 1, y: 1, curveHandles: CURVE_CRISP },
            { timeMs: 180, x: 0.94, y: 1.05, curveHandles: CURVE_TAKEOFF },
            { timeMs: 340, x: 1.06, y: 0.96, curveHandles: CURVE_APEX },
            { timeMs: 520, x: 1.02, y: 0.98, curveHandles: CURVE_APEX },
            { timeMs: 820, x: 0.93, y: 1.06, curveHandles: CURVE_SETTLE },
            { timeMs: 1000, x: 1, y: 1 }
          ],
          shear: [
            { timeMs: 0, x: 0, y: 0, curveHandles: CURVE_CRISP },
            { timeMs: 180, x: 3, y: -2, curveHandles: CURVE_TAKEOFF },
            { timeMs: 520, x: -2, y: 2, curveHandles: CURVE_APEX },
            { timeMs: 820, x: 3, y: -2, curveHandles: CURVE_SETTLE },
            { timeMs: 1000, x: 0, y: 0 }
          ]
        },
        torso: {
          rotate: [
            { timeMs: 0, angle: 0, curveHandles: CURVE_CRISP },
            { timeMs: 180, angle: 12, curveHandles: CURVE_TAKEOFF },
            { timeMs: 340, angle: -6, curveHandles: CURVE_APEX },
            { timeMs: 520, angle: -4, curveHandles: CURVE_APEX },
            { timeMs: 820, angle: 10, curveHandles: CURVE_SETTLE },
            { timeMs: 1000, angle: 0 }
          ]
        },
        thigh_l: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: -24, curveHandles: CURVE_TAKEOFF }, { timeMs: 340, angle: 12, curveHandles: CURVE_APEX }, { timeMs: 520, angle: 32, curveHandles: CURVE_APEX }, { timeMs: 820, angle: -20, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] },
        shin_l: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: -34, curveHandles: CURVE_TAKEOFF }, { timeMs: 340, angle: 8, curveHandles: CURVE_APEX }, { timeMs: 520, angle: -44, curveHandles: CURVE_APEX }, { timeMs: 820, angle: -28, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 24, curveHandles: CURVE_TAKEOFF }, { timeMs: 340, angle: -12, curveHandles: CURVE_APEX }, { timeMs: 520, angle: -32, curveHandles: CURVE_APEX }, { timeMs: 820, angle: 20, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] },
        shin_r: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 34, curveHandles: CURVE_TAKEOFF }, { timeMs: 340, angle: -8, curveHandles: CURVE_APEX }, { timeMs: 520, angle: 44, curveHandles: CURVE_APEX }, { timeMs: 820, angle: 28, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 24, curveHandles: CURVE_TAKEOFF }, { timeMs: 340, angle: -48, curveHandles: CURVE_APEX }, { timeMs: 520, angle: -68, curveHandles: CURVE_APEX }, { timeMs: 820, angle: 18, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: -24, curveHandles: CURVE_TAKEOFF }, { timeMs: 340, angle: 48, curveHandles: CURVE_APEX }, { timeMs: 520, angle: 68, curveHandles: CURVE_APEX }, { timeMs: 820, angle: -18, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 14, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -28, curveHandles: CURVE_APEX }, { timeMs: 820, angle: 18, curveHandles: CURVE_SETTLE }, { timeMs: 1000, angle: 0 }] }
      },
      parameters: {
        ParamAngleY: [
          { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
          { timeMs: 180, value: -10, curveHandles: CURVE_TAKEOFF },
          { timeMs: 340, value: 12, curveHandles: CURVE_APEX },
          { timeMs: 520, value: 18, curveHandles: CURVE_APEX },
          { timeMs: 820, value: -6, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0 }
        ],
        ParamMouthForm: [
          { timeMs: 0, value: 0.3, curveHandles: CURVE_TAKEOFF },
          { timeMs: 520, value: 1, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0.2 }
        ],
        ParamHairBack: [
          { timeMs: 0, value: 0, curveHandles: CURVE_CRISP },
          { timeMs: 180, value: -0.3, curveHandles: CURVE_TAKEOFF },
          { timeMs: 520, value: 0.85, curveHandles: CURVE_APEX },
          { timeMs: 820, value: -0.45, curveHandles: CURVE_SETTLE },
          { timeMs: 1000, value: 0 }
        ]
      }
    },
    petted: {
      durationMs: 1400,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0, curveHandles: CURVE_APEX }, { timeMs: 700, x: 0, y: -4, curveHandles: CURVE_APEX }, { timeMs: 1400, x: 0, y: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: -8, curveHandles: CURVE_APEX }, { timeMs: 350, angle: 10, curveHandles: CURVE_APEX }, { timeMs: 700, angle: -8, curveHandles: CURVE_APEX }, { timeMs: 1050, angle: 10, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -8 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 700, angle: -28, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -18 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 28, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: 18 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 350, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 700, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 1050, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -18 }] }
      },
      parameters: {
        ParamEyeLOpen: [{ timeMs: 0, value: 0.32, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.24, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.32 }],
        ParamEyeROpen: [{ timeMs: 0, value: 0.32, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.24, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.32 }],
        ParamEyeLSmile: [{ timeMs: 0, value: 0.9, curveHandles: CURVE_APEX }, { timeMs: 700, value: 1, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.9 }],
        ParamEyeRSmile: [{ timeMs: 0, value: 0.9, curveHandles: CURVE_APEX }, { timeMs: 700, value: 1, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.9 }],
        ParamMouthForm: [{ timeMs: 0, value: 0.85, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.95, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.85 }],
        ParamCheek: [{ timeMs: 0, value: 0.85, curveHandles: CURVE_APEX }, { timeMs: 700, value: 1, curveHandles: CURVE_APEX }, { timeMs: 1400, value: 0.85 }],
        ParamAngleZ: [{ timeMs: 0, value: -8, curveHandles: CURVE_APEX }, { timeMs: 700, value: 10, curveHandles: CURVE_APEX }, { timeMs: 1400, value: -8 }],
        ParamHairFront: [{ timeMs: 0, value: -0.35, curveHandles: CURVE_APEX }, { timeMs: 700, value: 0.35, curveHandles: CURVE_APEX }, { timeMs: 1400, value: -0.35 }]
      }
    },
    dragged: {
      durationMs: 1200,
      loop: true,
      fadeInMs: 100,
      fadeOutMs: 160,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 6 }, { timeMs: 600, x: 0, y: 10 }, { timeMs: 1200, x: 0, y: 6 }] },
        torso: { rotate: [{ timeMs: 0, angle: -5 }, { timeMs: 600, angle: 5 }, { timeMs: 1200, angle: -5 }] },
        thigh_l: { rotate: [{ timeMs: 0, angle: 8 }, { timeMs: 600, angle: -8 }, { timeMs: 1200, angle: 8 }] },
        shin_l: { rotate: [{ timeMs: 0, angle: 12 }, { timeMs: 600, angle: -12 }, { timeMs: 1200, angle: 12 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: -8 }, { timeMs: 600, angle: 8 }, { timeMs: 1200, angle: -8 }] },
        shin_r: { rotate: [{ timeMs: 0, angle: -12 }, { timeMs: 600, angle: 12 }, { timeMs: 1200, angle: -12 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: -35 }, { timeMs: 600, angle: -25 }, { timeMs: 1200, angle: -35 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 35 }, { timeMs: 600, angle: 25 }, { timeMs: 1200, angle: 35 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: 24 }, { timeMs: 600, angle: -16 }, { timeMs: 1200, angle: 24 }] }
      },
      parameters: {
        ParamAngleY: [{ timeMs: 0, value: -6 }, { timeMs: 600, value: -10 }, { timeMs: 1200, value: -6 }],
        ParamAngleZ: [{ timeMs: 0, value: -6 }, { timeMs: 600, value: 6 }, { timeMs: 1200, value: -6 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0.35 }, { timeMs: 600, value: 0.45 }, { timeMs: 1200, value: 0.35 }],
        ParamMouthForm: [{ timeMs: 0, value: -0.35 }, { timeMs: 600, value: -0.25 }, { timeMs: 1200, value: -0.35 }]
      }
    },
    sleepy: {
      durationMs: 3600,
      loop: true,
      fadeInMs: 260,
      fadeOutMs: 260,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 1800, x: 0, y: 3 }, { timeMs: 3600, x: 0, y: 0 }] },
        torso: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 1800, angle: 3 }, { timeMs: 3600, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 1800, angle: 8 }, { timeMs: 3600, angle: -2 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: -6 }, { timeMs: 1800, angle: 6 }, { timeMs: 3600, angle: -6 }] }
      },
      parameters: {
        ParamEyeLOpen: [{ timeMs: 0, value: 0.45 }, { timeMs: 1200, value: 0.14 }, { timeMs: 2400, value: 0.08 }, { timeMs: 3000, value: 0.25 }, { timeMs: 3600, value: 0.45 }],
        ParamEyeROpen: [{ timeMs: 0, value: 0.45 }, { timeMs: 1200, value: 0.14 }, { timeMs: 2400, value: 0.08 }, { timeMs: 3000, value: 0.25 }, { timeMs: 3600, value: 0.45 }],
        ParamBrowLY: [{ timeMs: 0, value: -0.2 }, { timeMs: 1800, value: -0.35 }, { timeMs: 3600, value: -0.2 }],
        ParamBrowRY: [{ timeMs: 0, value: -0.2 }, { timeMs: 1800, value: -0.35 }, { timeMs: 3600, value: -0.2 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0 }, { timeMs: 1800, value: 0.28 }, { timeMs: 3600, value: 0 }],
        ParamBreath: [{ timeMs: 0, value: 0.1 }, { timeMs: 1800, value: 1 }, { timeMs: 3600, value: 0.1 }],
        ParamAngleY: [{ timeMs: 0, value: -4 }, { timeMs: 1800, value: -14 }, { timeMs: 2700, value: -16 }, { timeMs: 3600, value: -4 }]
      }
    },
    waving: {
      durationMs: 1100,
      loop: false,
      fadeInMs: 140,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      layer: 'overlay',
      boneMask: filterMaskBySet(['arm_r', 'forearm_r', 'head'], boneIds),
      bones: {
        arm_r: {
          rotate: [
            { timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF },
            { timeMs: 250, angle: -95, curveHandles: CURVE_APEX },
            { timeMs: 550, angle: -70, curveHandles: CURVE_APEX },
            { timeMs: 850, angle: -95, curveHandles: CURVE_SETTLE },
            { timeMs: 1100, angle: 0 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF },
            { timeMs: 550, angle: 8, curveHandles: CURVE_SETTLE },
            { timeMs: 1100, angle: 0 }
          ]
        }
      }
    },
    sit: {
      durationMs: 2400,
      loop: true,
      fadeInMs: 220,
      fadeOutMs: 240,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: {
          translate: [
            { timeMs: 0, x: 0, y: 12, curveHandles: CURVE_SETTLE },
            { timeMs: 1200, x: 0, y: 14, curveHandles: CURVE_APEX },
            { timeMs: 2400, x: 0, y: 12 }
          ]
        },
        torso: {
          rotate: [
            { timeMs: 0, angle: 4, curveHandles: CURVE_APEX },
            { timeMs: 1200, angle: 6, curveHandles: CURVE_APEX },
            { timeMs: 2400, angle: 4 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: -3, curveHandles: CURVE_APEX },
            { timeMs: 1200, angle: 2, curveHandles: CURVE_APEX },
            { timeMs: 2400, angle: -3 }
          ]
        },
        thigh_l: { rotate: [{ timeMs: 0, angle: -24, curveHandles: CURVE_SETTLE }, { timeMs: 2400, angle: -24 }] },
        shin_l: { rotate: [{ timeMs: 0, angle: -34, curveHandles: CURVE_SETTLE }, { timeMs: 2400, angle: -34 }] },
        thigh_r: { rotate: [{ timeMs: 0, angle: 24, curveHandles: CURVE_SETTLE }, { timeMs: 2400, angle: 24 }] },
        shin_r: { rotate: [{ timeMs: 0, angle: 34, curveHandles: CURVE_SETTLE }, { timeMs: 2400, angle: 34 }] },
        arm_l: {
          rotate: [
            { timeMs: 0, angle: -10, curveHandles: CURVE_APEX },
            { timeMs: 1200, angle: -6, curveHandles: CURVE_APEX },
            { timeMs: 2400, angle: -10 }
          ]
        },
        arm_r: {
          rotate: [
            { timeMs: 0, angle: 10, curveHandles: CURVE_APEX },
            { timeMs: 1200, angle: 6, curveHandles: CURVE_APEX },
            { timeMs: 2400, angle: 10 }
          ]
        },
        tail_0: {
          rotate: [
            { timeMs: 0, angle: -8, curveHandles: CURVE_APEX },
            { timeMs: 1200, angle: 8, curveHandles: CURVE_APEX },
            { timeMs: 2400, angle: -8 }
          ]
        }
      },
      parameters: {
        ParamBreath: [
          { timeMs: 0, value: 0.15, curveHandles: CURVE_APEX },
          { timeMs: 1200, value: 0.85, curveHandles: CURVE_APEX },
          { timeMs: 2400, value: 0.15 }
        ],
        ParamAngleY: [
          { timeMs: 0, value: -2, curveHandles: CURVE_APEX },
          { timeMs: 1200, value: 2, curveHandles: CURVE_APEX },
          { timeMs: 2400, value: -2 }
        ]
      }
    },
    peek: {
      durationMs: 1800,
      loop: true,
      fadeInMs: 160,
      fadeOutMs: 200,
      interpolation: 'ease-in-out',
      bones: {
        pelvis: {
          translate: [
            { timeMs: 0, x: 6, y: 2, curveHandles: CURVE_CRISP },
            { timeMs: 900, x: 10, y: 0, curveHandles: CURVE_APEX },
            { timeMs: 1800, x: 6, y: 2 }
          ],
          rotate: [
            { timeMs: 0, angle: 4, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 7, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 4 }
          ]
        },
        torso: {
          rotate: [
            { timeMs: 0, angle: 6, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 9, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 6 }
          ]
        },
        neck: {
          rotate: [
            { timeMs: 0, angle: 4, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 6, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 4 }
          ]
        },
        head: {
          rotate: [
            { timeMs: 0, angle: 8, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 12, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 8 }
          ]
        },
        arm_r: {
          rotate: [
            { timeMs: 0, angle: 28, curveHandles: CURVE_CRISP },
            { timeMs: 900, angle: 36, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: 28 }
          ]
        },
        tail_0: {
          rotate: [
            { timeMs: 0, angle: -10, curveHandles: CURVE_APEX },
            { timeMs: 900, angle: 10, curveHandles: CURVE_APEX },
            { timeMs: 1800, angle: -10 }
          ]
        }
      },
      parameters: {
        ParamAngleX: [
          { timeMs: 0, value: 8, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 14, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 8 }
        ],
        ParamAngleZ: [
          { timeMs: 0, value: 7, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 11, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 7 }
        ],
        ParamEyeBallX: [
          { timeMs: 0, value: 0.35, curveHandles: CURVE_CRISP },
          { timeMs: 900, value: 0.55, curveHandles: CURVE_APEX },
          { timeMs: 1800, value: 0.35 }
        ],
        ParamMouthForm: [
          { timeMs: 0, value: 0.25, curveHandles: CURVE_CRISP },
          { timeMs: 1800, value: 0.25 }
        ]
      }
    },
    happy: {
      durationMs: 1100,
      loop: false,
      fadeInMs: 160,
      fadeOutMs: 180,
      interpolation: 'ease-in-out',
      parameters: {
        ParamMouthForm: [{ timeMs: 0, value: 0.9, curveHandles: CURVE_SETTLE }, { timeMs: 1100, value: 0.9 }],
        ParamMouthOpenY: [{ timeMs: 0, value: 0.3, curveHandles: CURVE_TAKEOFF }, { timeMs: 550, value: 0.5, curveHandles: CURVE_SETTLE }, { timeMs: 1100, value: 0.2 }]
      },
      bones: {
        pelvis: { translate: [{ timeMs: 0, x: 0, y: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 360, x: 0, y: -12, curveHandles: CURVE_SETTLE }, { timeMs: 1100, x: 0, y: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 550, angle: 6, curveHandles: CURVE_SETTLE }, { timeMs: 1100, angle: 0 }] }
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
    },
    ...buildCompanionMotionClips({
      dizzy: {
        pelvis: { translate: [{ timeMs: 0, x: -4, y: 0, curveHandles: CURVE_APEX }, { timeMs: 700, x: 4, y: 3, curveHandles: CURVE_APEX }, { timeMs: 1400, x: -4, y: 0 }] },
        torso: { rotate: [{ timeMs: 0, angle: -6, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 6, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -6 }] },
        head: { rotate: [{ timeMs: 0, angle: -12, curveHandles: CURVE_APEX }, { timeMs: 350, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 12, curveHandles: CURVE_APEX }, { timeMs: 1050, angle: 0, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -12 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 12, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -18 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 12, curveHandles: CURVE_APEX }, { timeMs: 700, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: 12 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: -16, curveHandles: CURVE_APEX }, { timeMs: 700, angle: 16, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: -16 }] },
        tail_1: { rotate: [{ timeMs: 0, angle: 20, curveHandles: CURVE_APEX }, { timeMs: 700, angle: -20, curveHandles: CURVE_APEX }, { timeMs: 1400, angle: 20 }] }
      },
      curious: {
        neck: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 260, angle: 6, curveHandles: CURVE_APEX }, { timeMs: 880, angle: 5, curveHandles: CURVE_SETTLE }, { timeMs: 1300, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 260, angle: 14, curveHandles: CURVE_APEX }, { timeMs: 880, angle: 13, curveHandles: CURVE_SETTLE }, { timeMs: 1300, angle: 0 }] },
        tail_0: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 280, angle: -14, curveHandles: CURVE_APEX }, { timeMs: 880, angle: -10, curveHandles: CURVE_SETTLE }, { timeMs: 1300, angle: 0 }] }
      },
      stretch: {
        pelvis: {
          translate: [{ timeMs: 0, x: 0, y: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, x: 0, y: -14, curveHandles: CURVE_APEX }, { timeMs: 1020, x: 0, y: -10, curveHandles: CURVE_SETTLE }, { timeMs: 1600, x: 0, y: 0 }],
          scale: [{ timeMs: 0, x: 1, y: 1, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, x: 1.06, y: 0.96, curveHandles: CURVE_APEX }, { timeMs: 1020, x: 1.04, y: 0.97, curveHandles: CURVE_SETTLE }, { timeMs: 1600, x: 1, y: 1 }]
        },
        torso: {
          rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -6, curveHandles: CURVE_APEX }, { timeMs: 1020, angle: 4, curveHandles: CURVE_SETTLE }, { timeMs: 1600, angle: 0 }],
          shear: [{ timeMs: 0, x: 0, y: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, x: -3, y: 2, curveHandles: CURVE_APEX }, { timeMs: 1600, x: 0, y: 0 }]
        },
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -10, curveHandles: CURVE_APEX }, { timeMs: 1020, angle: -4, curveHandles: CURVE_SETTLE }, { timeMs: 1600, angle: 0 }] },
        arm_l: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -125, curveHandles: CURVE_APEX }, { timeMs: 1020, angle: -115, curveHandles: CURVE_SETTLE }, { timeMs: 1600, angle: 0 }] },
        arm_r: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: 125, curveHandles: CURVE_APEX }, { timeMs: 1020, angle: 115, curveHandles: CURVE_SETTLE }, { timeMs: 1600, angle: 0 }] },
        forearm_l: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: -18, curveHandles: CURVE_APEX }, { timeMs: 1600, angle: 0 }] },
        forearm_r: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_TAKEOFF }, { timeMs: 520, angle: 18, curveHandles: CURVE_APEX }, { timeMs: 1600, angle: 0 }] }
      },
      nod: {
        neck: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 5, curveHandles: CURVE_SETTLE }, { timeMs: 360, angle: -1, curveHandles: CURVE_CRISP }, { timeMs: 560, angle: 4, curveHandles: CURVE_SETTLE }, { timeMs: 900, angle: 0 }] },
        head: { rotate: [{ timeMs: 0, angle: 0, curveHandles: CURVE_CRISP }, { timeMs: 180, angle: 12, curveHandles: CURVE_SETTLE }, { timeMs: 360, angle: -2, curveHandles: CURVE_CRISP }, { timeMs: 560, angle: 11, curveHandles: CURVE_SETTLE }, { timeMs: 900, angle: 0 }] }
      }
    }, boneIds)
  }

  const poseGroups = buildPoseGroupsFromLayers(layers, parts)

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
      petted: { parameters: { ParamAngleZ: 6, ParamEyeLOpen: 0.3, ParamEyeROpen: 0.3, ParamEyeLSmile: 0.95, ParamEyeRSmile: 0.95, ParamMouthForm: 0.9, ParamCheek: 0.9 } },
      sleepy: { parameters: { ParamAngleY: -8, ParamEyeLOpen: 0.18, ParamEyeROpen: 0.18, ParamBrowLY: -0.3, ParamBrowRY: -0.3, ParamMouthOpenY: 0.15 } },
      focused: { parameters: { ParamBrowLY: -0.25, ParamBrowRY: -0.25 } },
      busy: { parameters: { ParamBrowLY: -0.15, ParamBrowRY: -0.15 } },
      question: { parameters: { ParamAngleZ: 8, ParamBrowLY: 0.45 } },
      concerned: { parameters: { ParamMouthForm: -0.7, ParamBrowLY: -0.45, ParamBrowRY: -0.45 } },
      dizzy: { parameters: { ParamAngleZ: -10, ParamAngleY: -4, ParamEyeLOpen: 0.72, ParamEyeROpen: 0.55, ParamEyeBallX: 0.65, ParamEyeBallY: 0.55, ParamBrowLY: 0.35, ParamBrowRY: -0.35, ParamMouthOpenY: 0.35, ParamMouthForm: -0.45, ParamCheek: 0.45 } },
      curious: { parameters: { ParamAngleX: 8, ParamAngleY: 5, ParamAngleZ: 12, ParamBrowLY: 0.6, ParamBrowRY: -0.1, ParamEyeLOpen: 1, ParamEyeROpen: 0.92, ParamEyeBallX: 0.35, ParamEyeBallY: 0.25, ParamMouthForm: 0.2, ParamMouthOpenY: 0.12 } },
      peek: { parameters: { ParamAngleX: 10, ParamAngleZ: 9, ParamEyeBallX: 0.45, ParamBrowLY: 0.35, ParamMouthForm: 0.35 } }
    },
    animations,
    hitAreas: buildAutoHitAreas({
      parts,
      roleById: spineRoleById,
      lm,
      width,
      height,
      headRect: { xOffset: 0.2, yOffset: 0.2, w: 0.4, h: 0.36 },
      bodyRect: { xOffset: 0.24, w: 0.48, h: 0.52 }
    }),
    ...(poseGroups.length > 0 ? { poseGroups } : {})
  })
}

module.exports = {
  STANDARD_LIVE2D_PARAMETERS,
  buildLive2DOpenRig,
  buildSkeletonSpineRig,
  classifyLayerRole,
  computeMultiCapsuleBoneWeights,
  createSubdividedGridMesh,
  inferLandmarksFromLayers,
  resolveRolePivot
}
