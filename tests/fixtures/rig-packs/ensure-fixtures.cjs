#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')

const { buildLive2DOpenRig, buildSkeletonSpineRig } = require('../../../packages/shared/runtime/rig/auto-rigger.cjs')
const { normalizeRigDocument } = require('../../../packages/shared/runtime/rig/rig-schema.cjs')

const FIXTURE_ROOT = __dirname

const ensureDir = (dirPath) => fs.mkdirSync(dirPath, { recursive: true })

const svgToPngBuffer = (svg, width, height) =>
  sharp(Buffer.from(svg), { density: 72 })
    .resize(width, height)
    .png({ compressionLevel: 9, palette: true })
    .toBuffer()

const writePng = async (filePath, svg, width, height) => {
  ensureDir(path.dirname(filePath))
  const buf = await svgToPngBuffer(svg, width, height)
  fs.writeFileSync(filePath, buf)
  return buf
}

const writeJson = (filePath, value) => {
  ensureDir(path.dirname(filePath))
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function generateLive2DOpenMascot() {
  const dir = path.join(FIXTURE_ROOT, 'live2d-open-mascot')
  const layersDir = path.join(dir, 'layers')

  await Promise.all([
    writePng(
      path.join(layersDir, 'back_hair.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="168" viewBox="0 0 160 168"><rect x="10" y="6" width="140" height="156" rx="56" fill="#2d2a55"/><path d="M16 90 L4 160 L54 148 Z" fill="#232046"/><path d="M144 90 L156 160 L106 148 Z" fill="#232046"/></svg>',
      160,
      168
    ),
    writePng(
      path.join(layersDir, 'body.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="104" height="104" viewBox="0 0 104 104"><path d="M22 10 L82 10 L96 100 L8 100 Z" rx="18" fill="#3b82f6"/><path d="M36 10 L52 34 L68 10 Z" fill="#f8fafc"/><circle cx="52" cy="54" r="8" fill="#fbbf24"/></svg>',
      104,
      104
    ),
    writePng(
      path.join(layersDir, 'face.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="116" height="116" viewBox="0 0 116 116"><rect x="8" y="8" width="100" height="100" rx="46" fill="#ffe0cc"/><ellipse cx="26" cy="70" rx="10" ry="6" fill="#fda4af" opacity="0.65"/><ellipse cx="90" cy="70" rx="10" ry="6" fill="#fda4af" opacity="0.65"/></svg>',
      116,
      116
    ),
    writePng(
      path.join(layersDir, 'eye_l.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="20" viewBox="0 0 26 20"><ellipse cx="13" cy="10" rx="12" ry="9" fill="#ffffff" stroke="#1e293b" stroke-width="2"/></svg>',
      26,
      20
    ),
    writePng(
      path.join(layersDir, 'eye_r.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="20" viewBox="0 0 26 20"><ellipse cx="13" cy="10" rx="12" ry="9" fill="#ffffff" stroke="#1e293b" stroke-width="2"/></svg>',
      26,
      20
    ),
    writePng(
      path.join(layersDir, 'pupil_l.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#2563eb"/><circle cx="8" cy="8" r="3.5" fill="#0f172a"/><circle cx="5.5" cy="5.5" r="2" fill="#ffffff"/></svg>',
      16,
      16
    ),
    writePng(
      path.join(layersDir, 'pupil_r.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#2563eb"/><circle cx="8" cy="8" r="3.5" fill="#0f172a"/><circle cx="5.5" cy="5.5" r="2" fill="#ffffff"/></svg>',
      16,
      16
    ),
    writePng(
      path.join(layersDir, 'mouth.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="18" viewBox="0 0 30 18"><path d="M4 5 Q15 16 26 5 Q15 10 4 5 Z" fill="#e11d48"/><rect x="8" y="4" width="14" height="4" rx="2" fill="#be123c"/></svg>',
      30,
      18
    ),
    writePng(
      path.join(layersDir, 'front_hair.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="136" height="68" viewBox="0 0 136 68"><path d="M8 58 Q18 6 68 6 Q118 6 128 58 L104 34 L86 52 L68 28 L50 52 L32 34 Z" fill="#4338ca"/><path d="M36 22 Q68 12 100 22" stroke="#818cf8" stroke-width="4" fill="none" stroke-linecap="round"/></svg>',
      136,
      68
    ),
    writePng(
      path.join(dir, 'preview.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect x="24" y="14" width="80" height="90" rx="34" fill="#4338ca"/><rect x="34" y="28" width="60" height="58" rx="26" fill="#ffe0cc"/><circle cx="50" cy="54" r="6" fill="#2563eb"/><circle cx="78" cy="54" r="6" fill="#2563eb"/><path d="M54 70 Q64 78 74 70" stroke="#e11d48" stroke-width="4" fill="none" stroke-linecap="round"/><rect x="36" y="84" width="56" height="36" rx="12" fill="#3b82f6"/></svg>',
      128,
      128
    )
  ])

  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'back_hair', image: 'layers/back_hair.png', x: 48, y: 18, width: 160, height: 168, zIndex: 0 },
      { id: 'body', image: 'layers/body.png', x: 76, y: 136, width: 104, height: 104, zIndex: 1 },
      { id: 'face', image: 'layers/face.png', x: 70, y: 36, width: 116, height: 116, zIndex: 2 },
      { id: 'eye_l', image: 'layers/eye_l.png', x: 88, y: 78, width: 26, height: 20, zIndex: 3 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 93, y: 80, width: 16, height: 16, zIndex: 4 },
      { id: 'eye_r', image: 'layers/eye_r.png', x: 142, y: 78, width: 26, height: 20, zIndex: 5 },
      { id: 'pupil_r', image: 'layers/pupil_r.png', x: 147, y: 80, width: 16, height: 16, zIndex: 6 },
      { id: 'mouth', image: 'layers/mouth.png', x: 113, y: 114, width: 30, height: 18, zIndex: 7 },
      { id: 'front_hair', image: 'layers/front_hair.png', x: 60, y: 20, width: 136, height: 68, zIndex: 8 }
    ],
    landmarks: {
      headCenter: { x: 128, y: 92 },
      eyeL: { x: 101, y: 88 },
      eyeR: { x: 155, y: 88 },
      mouth: { x: 128, y: 122 },
      neck: { x: 128, y: 140 },
      torsoCenter: { x: 128, y: 182 },
      pelvis: { x: 128, y: 224 }
    },
    canvas: { width: 256, height: 256 }
  })

  writeJson(path.join(dir, 'rig.json'), rig)
  writeJson(path.join(dir, 'pet.json'), {
    schemaVersion: 2,
    renderMode: 'live2d-open',
    id: 'live2d-open-mascot',
    displayName: 'Live2D Open Mascot',
    version: '1.0.0',
    provenance: {
      originalFormat: 'live2d-open:fixture'
    },
    model: {
      entry: 'rig.json',
      preview: 'preview.png',
      canvasWidth: 256,
      canvasHeight: 256
    },
    defaultAction: 'idle',
    clickAction: 'waving',
    actions: [
      { id: 'idle', label: 'Idle', kind: 'idle', loop: true, clipId: 'idle' },
      { id: 'waving', label: 'Waving', kind: 'greeting', loop: false, clipId: 'waving' },
      { id: 'happy', label: 'Happy', kind: 'custom', loop: false, clipId: 'happy', expression: 'happy' },
      { id: 'speaking', label: 'Speaking', kind: 'custom', loop: true, clipId: 'speaking' }
    ]
  })
}

async function generateSkeletonSpineRunner() {
  const dir = path.join(FIXTURE_ROOT, 'skeleton-spine-runner')
  const layersDir = path.join(dir, 'layers')

  await Promise.all([
    writePng(
      path.join(layersDir, 'tail.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="48" viewBox="0 0 60 48"><path d="M56 32 Q28 42 8 18 Q18 6 34 22 Q46 28 56 26 Z" fill="#f97316"/></svg>',
      60,
      48
    ),
    writePng(
      path.join(layersDir, 'leg_l.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="72" viewBox="0 0 32 72"><rect x="8" y="4" width="16" height="52" rx="8" fill="#1d4ed8"/><rect x="4" y="50" width="24" height="16" rx="6" fill="#0f172a"/></svg>',
      32,
      72
    ),
    writePng(
      path.join(layersDir, 'leg_r.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="72" viewBox="0 0 32 72"><rect x="8" y="4" width="16" height="52" rx="8" fill="#2563eb"/><rect x="4" y="50" width="24" height="16" rx="6" fill="#0f172a"/></svg>',
      32,
      72
    ),
    writePng(
      path.join(layersDir, 'body.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="92" viewBox="0 0 88 92"><rect x="12" y="6" width="64" height="80" rx="22" fill="#0ea5e9"/><rect x="24" y="20" width="40" height="28" rx="10" fill="#bae6fd"/></svg>',
      88,
      92
    ),
    writePng(
      path.join(layersDir, 'arm_l.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="68" viewBox="0 0 30 68"><rect x="6" y="4" width="18" height="46" rx="9" fill="#38bdf8"/><circle cx="15" cy="54" r="9" fill="#fde68a"/></svg>',
      30,
      68
    ),
    writePng(
      path.join(layersDir, 'arm_r.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="68" viewBox="0 0 30 68"><rect x="6" y="4" width="18" height="46" rx="9" fill="#38bdf8"/><circle cx="15" cy="54" r="9" fill="#fde68a"/></svg>',
      30,
      68
    ),
    writePng(
      path.join(layersDir, 'head.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="92" height="92" viewBox="0 0 92 92"><circle cx="46" cy="46" r="40" fill="#fde68a"/><circle cx="32" cy="44" r="6" fill="#1e293b"/><circle cx="60" cy="44" r="6" fill="#1e293b"/><path d="M36 62 Q46 70 56 62" stroke="#b91c1c" stroke-width="4" fill="none" stroke-linecap="round"/></svg>',
      92,
      92
    ),
    writePng(
      path.join(dir, 'preview.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><circle cx="64" cy="42" r="24" fill="#fde68a"/><rect x="44" y="64" width="40" height="44" rx="14" fill="#0ea5e9"/><circle cx="56" cy="40" r="4" fill="#1e293b"/><circle cx="72" cy="40" r="4" fill="#1e293b"/></svg>',
      128,
      128
    )
  ])

  const rig = buildSkeletonSpineRig({
    layers: [
      { id: 'tail', image: 'layers/tail.png', x: 46, y: 158, width: 60, height: 48, zIndex: 0 },
      { id: 'leg_l', image: 'layers/leg_l.png', x: 96, y: 170, width: 32, height: 72, zIndex: 1 },
      { id: 'leg_r', image: 'layers/leg_r.png', x: 130, y: 170, width: 32, height: 72, zIndex: 2 },
      { id: 'arm_l', image: 'layers/arm_l.png', x: 64, y: 108, width: 30, height: 68, zIndex: 3 },
      { id: 'body', image: 'layers/body.png', x: 84, y: 102, width: 88, height: 92, zIndex: 4 },
      { id: 'arm_r', image: 'layers/arm_r.png', x: 162, y: 108, width: 30, height: 68, zIndex: 5 },
      { id: 'head', image: 'layers/head.png', x: 82, y: 24, width: 92, height: 92, zIndex: 6 }
    ],
    landmarks: {
      headCenter: { x: 128, y: 70 },
      eyeL: { x: 114, y: 68 },
      eyeR: { x: 142, y: 68 },
      mouth: { x: 128, y: 86 },
      neck: { x: 128, y: 104 },
      torsoCenter: { x: 128, y: 146 },
      pelvis: { x: 128, y: 178 }
    },
    canvas: { width: 256, height: 256 }
  })

  // Enable IK legs slightly for runner fixture verification
  if (Array.isArray(rig.ikConstraints) && rig.ikConstraints[0]) {
    rig.ikConstraints[0].mix = 0.5
  }

  writeJson(path.join(dir, 'rig.json'), rig)
  writeJson(path.join(dir, 'pet.json'), {
    schemaVersion: 2,
    renderMode: 'skeleton-spine',
    id: 'skeleton-spine-runner',
    displayName: 'Skeleton Spine Runner',
    version: '1.0.0',
    provenance: {
      originalFormat: 'skeleton-spine:fixture'
    },
    model: {
      format: 'openpet-rig-v1',
      entry: 'rig.json',
      preview: 'preview.png',
      canvasWidth: 256,
      canvasHeight: 256
    },
    defaultAction: 'idle',
    clickAction: 'waving',
    actions: [
      { id: 'idle', label: 'Idle', kind: 'idle', loop: true, clipId: 'idle' },
      { id: 'walking', label: 'Walking', kind: 'working', loop: true, clipId: 'walking' },
      { id: 'jumping', label: 'Jumping', kind: 'custom', loop: false, clipId: 'jumping' },
      { id: 'waving', label: 'Waving', kind: 'greeting', loop: false, clipId: 'waving' }
    ]
  })
}

async function generateCommunitySpine42() {
  const dir = path.join(FIXTURE_ROOT, 'community-spine-42')
  // Raw Spine 4.2 community pack WITHOUT pet.json so community auto-detection is tested
  await writePng(
    path.join(dir, 'chibi.png'),
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">',
      '<rect x="2" y="2" width="80" height="96" rx="16" fill="#10b981"/>',
      '<rect x="86" y="2" width="80" height="80" rx="28" fill="#fef08a"/>',
      '<circle cx="112" cy="38" r="6" fill="#0f172a"/><circle cx="140" cy="38" r="6" fill="#0f172a"/>',
      '<rect x="170" y="2" width="80" height="48" rx="12" fill="#8b5cf6"/>',
      '<rect x="2" y="104" width="32" height="64" rx="10" fill="#059669"/>',
      '</svg>'
    ].join(''),
    256,
    256
  )

  const atlasText = [
    '',
    'chibi.png',
    'size: 256, 256',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'torso',
    '  bounds: 2, 2, 80, 96',
    'head',
    '  bounds: 86, 2, 80, 80',
    'cape',
    '  bounds: 170, 2, 48, 80',
    '  rotate: 90',
    'limb',
    '  bounds: 2, 104, 32, 64',
    ''
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'chibi.atlas'), atlasText, 'utf8')

  const skeletonJson = {
    skeleton: { spine: '4.2.10', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'torso', parent: 'root', y: 70, length: 64 },
      { name: 'head', parent: 'torso', y: 64, length: 52 },
      { name: 'cape_tip', parent: 'torso', x: -30, y: 20, length: 48 },
      { name: 'arm_u', parent: 'torso', x: 34, y: 42, length: 28 },
      { name: 'arm_l', parent: 'arm_u', x: 28, length: 28 }
    ],
    ik: [
      { name: 'arm_ik', bones: ['arm_u', 'arm_l'], bendPositive: false, mix: 0.75 }
    ],
    slots: [
      { name: 'cape_slot', bone: 'torso', attachment: 'cape', blend: 'multiply' },
      { name: 'torso_slot', bone: 'torso', attachment: 'torso' },
      { name: 'limb_slot', bone: 'arm_u', attachment: 'limb' },
      { name: 'head_slot', bone: 'head', attachment: 'head' }
    ],
    skins: [
      {
        name: 'default',
        attachments: {
          cape_slot: {
            cape: {
              type: 'mesh',
              uvs: [0, 0, 1, 0, 1, 1, 0, 1],
              triangles: [0, 1, 2, 0, 2, 3],
              vertices: [
                1, 1, -24, 36, 1,
                1, 1, 24, 36, 1,
                2, 1, 24, -36, 0.4, 3, -10, -36, 0.6,
                2, 1, -24, -36, 0.5, 3, -24, 0, 0.5
              ]
            }
          },
          torso_slot: { torso: { type: 'region', width: 80, height: 96 } },
          limb_slot: { limb: { type: 'region', width: 32, height: 64 } },
          head_slot: { head: { type: 'region', width: 80, height: 80 } }
        }
      }
    ],
    animations: {
      idle: {
        bones: {
          torso: { rotate: [{ time: 0, value: -3 }, { time: 0.8, value: 3 }, { time: 1.6, value: -3 }] },
          head: { rotate: [{ time: 0, value: 2 }, { time: 0.8, value: -2 }, { time: 1.6, value: 2 }] }
        }
      },
      walking: {
        bones: {
          torso: {
            translate: [{ time: 0, x: 0, y: 0 }, { time: 0.3, x: 0, y: 12 }, { time: 0.6, x: 0, y: 0 }],
            rotate: [{ time: 0, value: -8 }, { time: 0.3, value: 8 }, { time: 0.6, value: -8 }]
          },
          arm_u: { rotate: [{ time: 0, value: 25 }, { time: 0.3, value: -25 }, { time: 0.6, value: 25 }] }
        }
      },
      jumping: {
        bones: {
          torso: { translate: [{ time: 0, x: 0, y: 0 }, { time: 0.4, x: 0, y: 36 }, { time: 0.8, x: 0, y: 0 }] }
        }
      }
    }
  }
  writeJson(path.join(dir, 'chibi.json'), skeletonJson)
}

async function generateCommunityLive2DCubism() {
  const dir = path.join(FIXTURE_ROOT, 'community-live2d-cubism')
  // Standard Cubism model3 folder WITHOUT pet.json so community auto-detection is tested
  await Promise.all([
    writePng(
      path.join(dir, 'textures', 'tex00.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect x="8" y="8" width="112" height="52" rx="22" fill="#f472b6"/><circle cx="44" cy="34" r="8" fill="#1e293b"/><circle cx="84" cy="34" r="8" fill="#1e293b"/><rect x="18" y="68" width="92" height="52" rx="18" fill="#a855f7"/></svg>',
      128,
      128
    ),
    writePng(
      path.join(dir, 'preview.png'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><circle cx="64" cy="44" r="28" fill="#f472b6"/><circle cx="52" cy="42" r="5" fill="#1e293b"/><circle cx="76" cy="42" r="5" fill="#1e293b"/><rect x="34" y="72" width="60" height="44" rx="16" fill="#a855f7"/></svg>',
      128,
      128
    )
  ])

  fs.writeFileSync(path.join(dir, 'Mascot.moc3'), Buffer.from('MOC3\x00\x00\x00\x01OPENPET_FIXTURE', 'utf8'))

  writeJson(path.join(dir, 'Mascot.model3.json'), {
    Version: 4,
    FileReferences: {
      Moc: 'Mascot.moc3',
      Textures: ['textures/tex00.png'],
      Physics: 'Mascot.physics3.json',
      Expressions: [
        { Name: 'happy', File: 'expressions/happy.exp3.json' }
      ],
      Motions: {
        Idle: [{ File: 'motions/idle.motion3.json' }],
        Wave: [{ File: 'motions/wave.motion3.json' }]
      }
    },
    HitAreas: [
      { Id: 'HitAreaHead', Name: 'Head' },
      { Id: 'HitAreaBody', Name: 'Body' }
    ]
  })

  writeJson(path.join(dir, 'expressions', 'happy.exp3.json'), {
    Type: 'Live2D Expression',
    Parameters: [
      { Id: 'ParamMouthForm', Value: 0.9, Blend: 'Overwrite' }
    ]
  })

  writeJson(path.join(dir, 'motions', 'idle.motion3.json'), {
    Version: 3,
    Meta: { Duration: 2.0, Loop: true },
    Curves: [
      { Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, -4, 0, 1.0, 4, 0, 2.0, -4] }
    ]
  })

  writeJson(path.join(dir, 'motions', 'wave.motion3.json'), {
    Version: 3,
    Meta: { Duration: 1.0, Loop: false },
    Curves: [
      { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 1, 0.3, 12, 0.7, -12, 1.0, 0] }
    ]
  })

  writeJson(path.join(dir, 'Mascot.physics3.json'), {
    Version: 3,
    PhysicsSettings: [
      {
        Id: 'HairFront',
        Input: [{ Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
        Output: [{ Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 1, Scale: 5, Weight: 100, Type: 'Angle', Reflect: false }],
        Vertices: [
          { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 1, Acceleration: 1 },
          { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 1, Acceleration: 1 }
        ]
      }
    ]
  })
}

async function generateLive2DOpenComplexVtuber() {
  const dir = path.join(FIXTURE_ROOT, 'live2d-open-complex-vtuber')
  const layersDir = path.join(dir, 'layers')
  const skinsDir = path.join(layersDir, 'skins')

  const writeLayerSet = async (items) => Promise.all(
    items.map(({ rel, svg, w, h }) => writePng(path.join(dir, rel), svg, w, h))
  )

  const twintailSvg = (flip, c1, c2, rib) => `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="260" viewBox="0 0 110 260">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
    <g transform="${flip ? 'translate(110,0) scale(-1,1)' : ''}">
      <path d="M84 18 C36 28 14 96 18 172 C20 214 32 246 56 254 C46 218 52 174 68 134 C82 96 96 58 98 24 Z" fill="url(#g)" stroke="#1e1b4b" stroke-width="3" stroke-linejoin="round"/>
      <path d="M74 36 C44 58 32 122 36 188" stroke="#ffffff" stroke-opacity="0.28" stroke-width="6" fill="none" stroke-linecap="round"/>
      <path d="M90 22 L62 12 L70 36 Z" fill="${rib}" stroke="#1e1b4b" stroke-width="2.5"/>
      <path d="M90 22 L106 8 L104 34 Z" fill="${rib}" stroke="#1e1b4b" stroke-width="2.5"/>
      <circle cx="90" cy="22" r="7" fill="${rib}" stroke="#1e1b4b" stroke-width="2"/>
    </g></svg>`

  const capeSvg = (c1, c2, trim) => `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240">
    <defs><linearGradient id="cp" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
    <path d="M92 10 L228 10 L306 216 Q220 236 160 226 Q100 236 14 216 Z" fill="url(#cp)" stroke="#1e1b4b" stroke-width="4" stroke-linejoin="round"/>
    <path d="M26 204 Q160 228 294 204" stroke="${trim}" stroke-width="6" fill="none" stroke-linecap="round"/>
    <circle cx="62" cy="186" r="5" fill="${trim}"/><circle cx="258" cy="186" r="5" fill="${trim}"/><circle cx="160" cy="198" r="6" fill="${trim}"/>
  </svg>`

  const jacketSvg = (c1, c2, bow, trim) => `<svg xmlns="http://www.w3.org/2000/svg" width="184" height="214" viewBox="0 0 184 214">
    <defs><linearGradient id="jk" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
    <path d="M44 16 L140 16 L168 184 Q92 210 16 184 Z" fill="url(#jk)" stroke="#1e1b4b" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M62 16 L92 78 L122 16 Z" fill="#f8fafc" stroke="#1e1b4b" stroke-width="2.5"/>
    <path d="M92 48 L66 36 L68 62 Z" fill="${bow}" stroke="#1e1b4b" stroke-width="2"/>
    <path d="M92 48 L118 36 L116 62 Z" fill="${bow}" stroke="#1e1b4b" stroke-width="2"/>
    <circle cx="92" cy="48" r="8" fill="${trim}" stroke="#1e1b4b" stroke-width="2"/>
    <path d="M36 142 Q92 156 148 142" stroke="${trim}" stroke-width="5" fill="none"/>
    <circle cx="92" cy="108" r="5" fill="${trim}"/><circle cx="92" cy="128" r="5" fill="${trim}"/>
  </svg>`

  const bangsSvg = (c1, c2, hi) => `<svg xmlns="http://www.w3.org/2000/svg" width="212" height="118" viewBox="0 0 212 118">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
    <path d="M8 94 C12 28 54 6 106 6 C158 6 200 28 204 94 L184 56 L172 104 L144 48 L124 98 L106 44 L88 98 L68 48 L40 104 L28 56 Z" fill="url(#bg)" stroke="#1e1b4b" stroke-width="3" stroke-linejoin="round"/>
    <path d="M40 36 Q106 16 172 36" stroke="${hi}" stroke-width="7" stroke-opacity="0.7" fill="none" stroke-linecap="round"/>
    <path d="M58 48 Q106 34 154 48" stroke="#ffffff" stroke-width="3" stroke-opacity="0.45" fill="none" stroke-linecap="round"/>
  </svg>`

  const irisSvg = (c1, c2, acc) => `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 38 38">
    <defs><radialGradient id="ir" cx="50%" cy="42%" r="55%"><stop offset="0%" stop-color="${c1}"/><stop offset="68%" stop-color="${c2}"/><stop offset="100%" stop-color="#0f172a"/></radialGradient></defs>
    <ellipse cx="19" cy="19" rx="16" ry="17" fill="url(#ir)"/>
    <ellipse cx="19" cy="21" rx="7" ry="8" fill="#0f172a"/>
    <path d="M10 27 Q19 34 28 27" stroke="${acc}" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <circle cx="13" cy="12" r="5" fill="#ffffff"/><circle cx="25" cy="24" r="2.5" fill="#ffffff" opacity="0.85"/>
  </svg>`

  await writeLayerSet([
    {
      rel: 'layers/halo_aura.png', w: 220, h: 120,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="120" viewBox="0 0 220 120"><defs><radialGradient id="ha" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fde047" stop-opacity="0.9"/><stop offset="55%" stop-color="#818cf8" stop-opacity="0.45"/><stop offset="100%" stop-color="#818cf8" stop-opacity="0"/></radialGradient></defs><ellipse cx="110" cy="60" rx="102" ry="44" fill="url(#ha)"/><ellipse cx="110" cy="60" rx="82" ry="20" fill="none" stroke="#fef08a" stroke-width="4" opacity="0.9"/><polygon points="110,8 114,20 126,24 114,28 110,40 106,28 94,24 106,20" fill="#fef9c3"/></svg>'
    },
    { rel: 'layers/cape_back.png', w: 320, h: 240, svg: capeSvg('#312e81', '#1e1b4b', '#fbbf24') },
    { rel: 'layers/twintail_l.png', w: 110, h: 260, svg: twintailSvg(false, '#6366f1', '#312e81', '#f472b6') },
    { rel: 'layers/twintail_r.png', w: 110, h: 260, svg: twintailSvg(true, '#6366f1', '#312e81', '#f472b6') },
    {
      rel: 'layers/back_hair.png', w: 256, h: 264,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="264" viewBox="0 0 256 264"><defs><linearGradient id="bh" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4338ca"/><stop offset="100%" stop-color="#1e1b4b"/></linearGradient></defs><path d="M26 112 C24 38 72 8 128 8 C184 8 232 38 230 112 L242 238 Q186 254 128 242 Q70 254 14 238 Z" fill="url(#bh)" stroke="#1e1b4b" stroke-width="4"/></svg>'
    },
    { rel: 'layers/torso_jacket.png', w: 184, h: 214, svg: jacketSvg('#3b82f6', '#1d4ed8', '#ec4899', '#fbbf24') },
    {
      rel: 'layers/arm_l_idle.png', w: 58, h: 132,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="58" height="132" viewBox="0 0 58 132"><path d="M38 10 L50 100 L22 106 L12 18 Z" fill="#2563eb" stroke="#1e1b4b" stroke-width="3" stroke-linejoin="round"/><rect x="18" y="92" width="32" height="14" rx="5" fill="#fbbf24" stroke="#1e1b4b" stroke-width="2"/><circle cx="34" cy="116" r="12" fill="#ffe0cc" stroke="#1e1b4b" stroke-width="2.5"/></svg>'
    },
    {
      rel: 'layers/arm_r_idle.png', w: 58, h: 132,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="58" height="132" viewBox="0 0 58 132"><path d="M20 10 L8 100 L36 106 L46 18 Z" fill="#2563eb" stroke="#1e1b4b" stroke-width="3" stroke-linejoin="round"/><rect x="8" y="92" width="32" height="14" rx="5" fill="#fbbf24" stroke="#1e1b4b" stroke-width="2"/><circle cx="24" cy="116" r="12" fill="#ffe0cc" stroke="#1e1b4b" stroke-width="2.5"/></svg>'
    },
    {
      rel: 'layers/arm_r_wand.png', w: 120, h: 160,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160" viewBox="0 0 120 160"><path d="M18 118 L52 54 L76 66 L44 134 Z" fill="#2563eb" stroke="#1e1b4b" stroke-width="3" stroke-linejoin="round"/><circle cx="66" cy="56" r="12" fill="#ffe0cc" stroke="#1e1b4b" stroke-width="2.5"/><line x1="68" y1="54" x2="104" y2="18" stroke="#78350f" stroke-width="6" stroke-linecap="round"/><polygon points="104,4 109,14 119,18 109,22 104,32 99,22 89,18 99,14" fill="#fde047" stroke="#f59e0b" stroke-width="1.5"/></svg>'
    },
    {
      rel: 'layers/neck_shadow.png', w: 80, h: 48,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="48" viewBox="0 0 80 48"><rect x="20" y="2" width="40" height="42" rx="14" fill="#ffe0cc"/><ellipse cx="40" cy="12" rx="20" ry="12" fill="#c08497" opacity="0.55"/></svg>'
    },
    {
      rel: 'layers/face_base.png', w: 184, h: 174,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="184" height="174" viewBox="0 0 184 174"><defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffebd8"/><stop offset="100%" stop-color="#ffd2be"/></linearGradient></defs><ellipse cx="14" cy="96" rx="11" ry="18" fill="#ffd2be" stroke="#7c2d12" stroke-width="2.5"/><ellipse cx="170" cy="96" rx="11" ry="18" fill="#ffd2be" stroke="#7c2d12" stroke-width="2.5"/><path d="M22 66 C22 20 56 8 92 8 C128 8 162 20 162 66 C162 126 130 166 92 166 C54 166 22 126 22 66 Z" fill="url(#sk)" stroke="#7c2d12" stroke-width="3"/><circle cx="92" cy="112" r="2.2" fill="#d97757" opacity="0.6"/></svg>'
    },
    {
      rel: 'layers/face_rim.png', w: 184, h: 174,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="184" height="174" viewBox="0 0 184 174"><ellipse cx="92" cy="144" rx="54" ry="16" fill="#fef3c7" opacity="0.28"/><ellipse cx="44" cy="70" rx="14" ry="26" fill="#ffffff" opacity="0.16"/><ellipse cx="140" cy="70" rx="14" ry="26" fill="#ffffff" opacity="0.16"/></svg>'
    },
    {
      rel: 'layers/blush_cheeks.png', w: 140, h: 32,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="32" viewBox="0 0 140 32"><ellipse cx="22" cy="16" rx="19" ry="10" fill="#fb7185" opacity="0.55"/><ellipse cx="118" cy="16" rx="19" ry="10" fill="#fb7185" opacity="0.55"/><line x1="16" y1="18" x2="21" y2="12" stroke="#e11d48" stroke-width="2" stroke-linecap="round"/><line x1="118" y1="18" x2="123" y2="12" stroke="#e11d48" stroke-width="2" stroke-linecap="round"/></svg>'
    },
    {
      rel: 'layers/eye_l_sclera.png', w: 46, h: 38,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="46" height="38" viewBox="0 0 46 38"><ellipse cx="23" cy="20" rx="20" ry="16" fill="#ffffff"/></svg>'
    },
    {
      rel: 'layers/eye_r_sclera.png', w: 46, h: 38,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="46" height="38" viewBox="0 0 46 38"><ellipse cx="23" cy="20" rx="20" ry="16" fill="#ffffff"/></svg>'
    },
    { rel: 'layers/eye_l_iris.png', w: 38, h: 38, svg: irisSvg('#60a5fa', '#4f46e5', '#f0abfc') },
    { rel: 'layers/eye_r_iris.png', w: 38, h: 38, svg: irisSvg('#60a5fa', '#4f46e5', '#f0abfc') },
    {
      rel: 'layers/eye_l_lash.png', w: 50, h: 42,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="42" viewBox="0 0 50 42"><path d="M3 20 Q12 5 26 5 Q40 5 46 18" stroke="#1e1b4b" stroke-width="5.5" fill="none" stroke-linecap="round"/><path d="M12 34 Q25 38 38 34" stroke="#475569" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
    },
    {
      rel: 'layers/eye_r_lash.png', w: 50, h: 42,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="42" viewBox="0 0 50 42"><path d="M4 18 Q10 5 24 5 Q38 5 47 20" stroke="#1e1b4b" stroke-width="5.5" fill="none" stroke-linecap="round"/><path d="M12 34 Q25 38 38 34" stroke="#475569" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
    },
    {
      rel: 'layers/brow_l.png', w: 42, h: 16,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="42" height="16" viewBox="0 0 42 16"><path d="M4 11 Q20 3 38 9" stroke="#312e81" stroke-width="4" fill="none" stroke-linecap="round"/></svg>'
    },
    {
      rel: 'layers/brow_r.png', w: 42, h: 16,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="42" height="16" viewBox="0 0 42 16"><path d="M4 9 Q22 3 38 11" stroke="#312e81" stroke-width="4" fill="none" stroke-linecap="round"/></svg>'
    },
    {
      rel: 'layers/mouth_base.png', w: 48, h: 28,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="28" viewBox="0 0 48 28"><path d="M6 8 Q24 26 42 8 Q24 14 6 8 Z" fill="#e11d48" stroke="#881337" stroke-width="2"/><path d="M14 9 Q24 15 34 9 Z" fill="#ffffff"/><ellipse cx="24" cy="18" rx="9" ry="4" fill="#fda4af"/></svg>'
    },
    { rel: 'layers/bangs_front.png', w: 212, h: 118, svg: bangsSvg('#6366f1', '#312e81', '#a5b4fc') },
    {
      rel: 'layers/ahoge_strand.png', w: 54, h: 66,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="54" height="66" viewBox="0 0 54 66"><path d="M24 62 C6 42 14 14 48 6 C26 24 28 42 32 62 Z" fill="#6366f1" stroke="#1e1b4b" stroke-width="3" stroke-linejoin="round"/></svg>'
    },
    {
      rel: 'layers/headgear_beret.png', w: 184, h: 86,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="184" height="86" viewBox="0 0 184 86"><ellipse cx="92" cy="44" rx="84" ry="32" fill="#1e1b4b" stroke="#fbbf24" stroke-width="3.5"/><path d="M28 56 Q92 80 156 56" fill="#312e81" stroke="#fbbf24" stroke-width="2.5"/><polygon points="132,20 137,30 148,34 137,38 132,48 127,38 116,34 127,30" fill="#fbbf24"/></svg>'
    },
    {
      rel: 'layers/headgear_glasses.png', w: 144, h: 52,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="52" viewBox="0 0 144 52"><rect x="10" y="10" width="50" height="32" rx="12" fill="#93c5fd" fill-opacity="0.22" stroke="#1e1b4b" stroke-width="4.5"/><rect x="84" y="10" width="50" height="32" rx="12" fill="#93c5fd" fill-opacity="0.22" stroke="#1e1b4b" stroke-width="4.5"/><line x1="60" y1="24" x2="84" y2="24" stroke="#1e1b4b" stroke-width="4.5"/></svg>'
    },
    // Skin 2: midnight-idol
    { rel: 'layers/skins/midnight_cape.png', w: 320, h: 240, svg: capeSvg('#0f172a', '#4c1d95', '#38bdf8') },
    { rel: 'layers/skins/midnight_jacket.png', w: 184, h: 214, svg: jacketSvg('#1e293b', '#0f172a', '#a855f7', '#38bdf8') },
    { rel: 'layers/skins/midnight_bangs.png', w: 212, h: 118, svg: bangsSvg('#7c3aed', '#1e1b4b', '#38bdf8') },
    { rel: 'layers/skins/midnight_twintail_l.png', w: 110, h: 260, svg: twintailSvg(false, '#7c3aed', '#0f172a', '#38bdf8') },
    { rel: 'layers/skins/midnight_twintail_r.png', w: 110, h: 260, svg: twintailSvg(true, '#7c3aed', '#0f172a', '#38bdf8') },
    // Skin 3: sakura-spring
    { rel: 'layers/skins/sakura_cape.png', w: 320, h: 240, svg: capeSvg('#fb7185', '#be185d', '#fde68a') },
    { rel: 'layers/skins/sakura_jacket.png', w: 184, h: 214, svg: jacketSvg('#f9a8d4', '#ec4899', '#fff1f2', '#fde68a') },
    { rel: 'layers/skins/sakura_bangs.png', w: 212, h: 118, svg: bangsSvg('#fda4af', '#be123c', '#fff1f2') },
    { rel: 'layers/skins/sakura_twintail_l.png', w: 110, h: 260, svg: twintailSvg(false, '#fda4af', '#be123c', '#fde68a') },
    { rel: 'layers/skins/sakura_twintail_r.png', w: 110, h: 260, svg: twintailSvg(true, '#fda4af', '#be123c', '#fde68a') },
    {
      rel: 'preview.png', w: 256, h: 256,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><ellipse cx="128" cy="128" rx="108" ry="108" fill="#1e1b4b"/><circle cx="128" cy="108" r="56" fill="#ffebd8"/><path d="M62 110 Q72 36 128 36 Q184 36 194 110 L166 78 L148 104 L128 68 L108 104 L90 78 Z" fill="#6366f1"/><circle cx="104" cy="112" r="10" fill="#4f46e5"/><circle cx="152" cy="112" r="10" fill="#4f46e5"/><path d="M112 138 Q128 152 144 138" stroke="#e11d48" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M78 166 L178 166 L196 244 L60 244 Z" fill="#3b82f6"/></svg>'
    }
  ])

  const make2DHeadDeformer = (scale = 1) => ({
    parameterIds: ['ParamAngleX', 'ParamAngleY'],
    gridPoints: [
      { x: -30, y: -30, offsetX: -12 * scale, offsetY: -8 * scale },
      { x: 30, y: -30, offsetX: 12 * scale, offsetY: -8 * scale },
      { x: -30, y: 30, offsetX: -12 * scale, offsetY: 8 * scale },
      { x: 30, y: 30, offsetX: 12 * scale, offsetY: 8 * scale },
      { x: 0, y: 0, offsetX: 0, offsetY: 0 }
    ]
  })

  const makeQuadMesh = (x, y, w, h, boneId) => ({
    vertices: [x, y, x + w, y, x + w, y + h, x, y + h],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    triangles: [0, 1, 2, 0, 2, 3],
    boneWeights: [
      [{ boneId, weight: 1 }],
      [{ boneId, weight: 1 }],
      [{ boneId, weight: 1 }],
      [{ boneId, weight: 1 }]
    ]
  })

  const rig = {
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'live2d-open',
    canvas: { width: 512, height: 512 },
    parameters: [
      { id: 'ParamAngleX', label: 'Head Yaw', min: -30, default: 0, max: 30 },
      { id: 'ParamAngleY', label: 'Head Pitch', min: -30, default: 0, max: 30 },
      { id: 'ParamAngleZ', label: 'Head Roll', min: -30, default: 0, max: 30 },
      { id: 'ParamBodyAngleX', label: 'Body Yaw', min: -10, default: 0, max: 10 },
      { id: 'ParamBodyAngleY', label: 'Body Pitch', min: -10, default: 0, max: 10 },
      { id: 'ParamEyeLOpen', label: 'Left Eye Open', min: 0, default: 1, max: 1 },
      { id: 'ParamEyeROpen', label: 'Right Eye Open', min: 0, default: 1, max: 1 },
      { id: 'ParamEyeLSmile', label: 'Left Eye Smile', min: 0, default: 0, max: 1 },
      { id: 'ParamEyeRSmile', label: 'Right Eye Smile', min: 0, default: 0, max: 1 },
      { id: 'ParamEyeBallX', label: 'Gaze X', min: -1, default: 0, max: 1 },
      { id: 'ParamEyeBallY', label: 'Gaze Y', min: -1, default: 0, max: 1 },
      { id: 'ParamMouthOpenY', label: 'Mouth Open', min: 0, default: 0, max: 1 },
      { id: 'ParamMouthForm', label: 'Mouth Form', min: -1, default: 0, max: 1 },
      { id: 'ParamCheek', label: 'Cheek Blush', min: 0, default: 0.25, max: 1 },
      { id: 'ParamBreath', label: 'Breath', min: 0, default: 0.5, max: 1 },
      { id: 'ParamHairFront', label: 'Hair Front', min: -30, default: 0, max: 30 }
    ],
    bones: [
      { id: 'root', parentId: null, x: 256, y: 472, rotation: 0, scaleX: 1, scaleY: 1, length: 0 },
      { id: 'pelvis', parentId: 'root', x: 0, y: -44, rotation: 0, scaleX: 1, scaleY: 1, length: 40 },
      { id: 'torso', parentId: 'pelvis', x: 0, y: -74, rotation: 0, scaleX: 1, scaleY: 1, length: 70 },
      { id: 'chest', parentId: 'torso', x: 0, y: -72, rotation: 0, scaleX: 1, scaleY: 1, length: 50 },
      { id: 'neck', parentId: 'chest', x: 0, y: -28, rotation: 0, scaleX: 1, scaleY: 1, length: 28 },
      { id: 'head', parentId: 'neck', x: 0, y: -74, rotation: 0, scaleX: 1, scaleY: 1, length: 84 },
      { id: 'eye_l_bone', parentId: 'head', x: -38, y: 2, rotation: 0, scaleX: 1, scaleY: 1, length: 16 },
      { id: 'eye_r_bone', parentId: 'head', x: 38, y: 2, rotation: 0, scaleX: 1, scaleY: 1, length: 16 },
      { id: 'twintail_l1', parentId: 'head', x: -82, y: -32, rotation: 0, scaleX: 1, scaleY: 1, length: 90 },
      { id: 'twintail_l2', parentId: 'twintail_l1', x: -20, y: 90, rotation: 0, scaleX: 1, scaleY: 1, length: 110 },
      { id: 'twintail_r1', parentId: 'head', x: 82, y: -32, rotation: 0, scaleX: 1, scaleY: 1, length: 90 },
      { id: 'twintail_r2', parentId: 'twintail_r1', x: 20, y: 90, rotation: 0, scaleX: 1, scaleY: 1, length: 110 },
      { id: 'ahoge_bone', parentId: 'head', x: 0, y: -96, rotation: 0, scaleX: 1, scaleY: 1, length: 54 },
      { id: 'bangs_bone', parentId: 'head', x: 0, y: -56, rotation: 0, scaleX: 1, scaleY: 1, length: 68 },
      { id: 'cape1', parentId: 'chest', x: 0, y: -12, rotation: 0, scaleX: 1, scaleY: 1, length: 90 },
      { id: 'cape2', parentId: 'cape1', x: 0, y: 90, rotation: 0, scaleX: 1, scaleY: 1, length: 110 },
      { id: 'arm_l', parentId: 'chest', x: -66, y: 4, rotation: 0, scaleX: 1, scaleY: 1, length: 98 },
      { id: 'arm_r', parentId: 'chest', x: 66, y: 4, rotation: 0, scaleX: 1, scaleY: 1, length: 98 }
    ],
    ikConstraints: [],
    parts: [
      { id: 'halo_aura', image: 'layers/halo_aura.png', zIndex: 0, blendMode: 'add', opacity: 0.85, parentBoneId: 'head', x: 256, y: 68, width: 220, height: 120 },
      { id: 'cape_back', image: 'layers/cape_back.png', zIndex: 1, parentBoneId: 'cape1', x: 256, y: 374, width: 320, height: 240, mesh: makeQuadMesh(96, 254, 320, 240, 'cape1') },
      { id: 'twintail_l', image: 'layers/twintail_l.png', zIndex: 2, parentBoneId: 'twintail_l1', x: 132, y: 248, pivotX: 0.82, pivotY: 0.12, width: 110, height: 260, mesh: makeQuadMesh(82, 118, 110, 260, 'twintail_l1') },
      { id: 'twintail_r', image: 'layers/twintail_r.png', zIndex: 3, parentBoneId: 'twintail_r1', x: 380, y: 248, pivotX: 0.18, pivotY: 0.12, width: 110, height: 260, mesh: makeQuadMesh(320, 118, 110, 260, 'twintail_r1') },
      { id: 'back_hair', image: 'layers/back_hair.png', zIndex: 4, parentBoneId: 'head', x: 256, y: 196, pivotX: 0.5, pivotY: 0.25, width: 256, height: 264 },
      { id: 'arm_l_idle', image: 'layers/arm_l_idle.png', zIndex: 5, parentBoneId: 'arm_l', x: 162, y: 326, pivotX: 0.65, pivotY: 0.14, width: 58, height: 132 },
      { id: 'arm_r_idle', image: 'layers/arm_r_idle.png', zIndex: 6, parentBoneId: 'arm_r', x: 350, y: 326, pivotX: 0.35, pivotY: 0.14, width: 58, height: 132 },
      { id: 'arm_r_wand', image: 'layers/arm_r_wand.png', zIndex: 7, opacity: 0, parentBoneId: 'arm_r', x: 374, y: 262, pivotX: 0.2, pivotY: 0.8, width: 120, height: 160 },
      { id: 'torso_jacket', image: 'layers/torso_jacket.png', zIndex: 8, parentBoneId: 'torso', x: 256, y: 364, width: 184, height: 214 },
      { id: 'neck_shadow', image: 'layers/neck_shadow.png', zIndex: 9, blendMode: 'multiply', parentBoneId: 'neck', x: 256, y: 258, width: 80, height: 48 },
      { id: 'face_base', image: 'layers/face_base.png', zIndex: 10, parentBoneId: 'head', x: 256, y: 170, width: 184, height: 174, mesh: makeQuadMesh(164, 83, 184, 174, 'head'), deformers: [make2DHeadDeformer(0.65)] },
      { id: 'face_rim', image: 'layers/face_rim.png', zIndex: 11, blendMode: 'screen', clippingMask: ['eye_l_sclera', 'eye_r_sclera'], invertedMask: true, parentBoneId: 'head', x: 256, y: 170, width: 184, height: 174 },
      { id: 'blush_cheeks', image: 'layers/blush_cheeks.png', zIndex: 12, parentBoneId: 'head', x: 256, y: 196, width: 140, height: 32, deformers: [{ parameterId: 'ParamCheek', points: [{ value: 0, opacity: 0.1 }, { value: 1, opacity: 0.95 }] }] },
      { id: 'eye_l_sclera', image: 'layers/eye_l_sclera.png', zIndex: 13, parentBoneId: 'eye_l_bone', x: 218, y: 172, width: 46, height: 38, deformers: [{ parameterId: 'ParamEyeLOpen', points: [{ value: 0, scaleY: 0.08, opacity: 0.2 }, { value: 1, scaleY: 1, opacity: 1 }] }] },
      { id: 'eye_l_iris', image: 'layers/eye_l_iris.png', zIndex: 14, clippingMask: ['eye_l_sclera'], parentBoneId: 'eye_l_bone', x: 218, y: 172, width: 38, height: 38, deformers: [make2DHeadDeformer(0.4), { parameterId: 'ParamEyeBallX', points: [{ value: -1, offsetX: -8 }, { value: 1, offsetX: 8 }] }, { parameterId: 'ParamEyeBallY', points: [{ value: -1, offsetY: 6 }, { value: 1, offsetY: -6 }] }, { parameterId: 'ParamEyeLOpen', points: [{ value: 0, scaleY: 0.05, opacity: 0 }, { value: 1, scaleY: 1, opacity: 1 }] }] },
      { id: 'eye_r_sclera', image: 'layers/eye_r_sclera.png', zIndex: 15, parentBoneId: 'eye_r_bone', x: 294, y: 172, width: 46, height: 38, deformers: [{ parameterId: 'ParamEyeROpen', points: [{ value: 0, scaleY: 0.08, opacity: 0.2 }, { value: 1, scaleY: 1, opacity: 1 }] }] },
      { id: 'eye_r_iris', image: 'layers/eye_r_iris.png', zIndex: 16, clippingMask: ['eye_r_sclera'], parentBoneId: 'eye_r_bone', x: 294, y: 172, width: 38, height: 38, deformers: [make2DHeadDeformer(0.4), { parameterId: 'ParamEyeBallX', points: [{ value: -1, offsetX: -8 }, { value: 1, offsetX: 8 }] }, { parameterId: 'ParamEyeBallY', points: [{ value: -1, offsetY: 6 }, { value: 1, offsetY: -6 }] }, { parameterId: 'ParamEyeROpen', points: [{ value: 0, scaleY: 0.05, opacity: 0 }, { value: 1, scaleY: 1, opacity: 1 }] }] },
      { id: 'eye_l_lash', image: 'layers/eye_l_lash.png', zIndex: 17, parentBoneId: 'eye_l_bone', x: 218, y: 170, width: 50, height: 42, deformers: [{ parameterId: 'ParamEyeLOpen', points: [{ value: 0, scaleY: 0.2, offsetY: 8 }, { value: 1, scaleY: 1, offsetY: 0 }] }] },
      { id: 'eye_r_lash', image: 'layers/eye_r_lash.png', zIndex: 18, parentBoneId: 'eye_r_bone', x: 294, y: 170, width: 50, height: 42, deformers: [{ parameterId: 'ParamEyeROpen', points: [{ value: 0, scaleY: 0.2, offsetY: 8 }, { value: 1, scaleY: 1, offsetY: 0 }] }] },
      { id: 'brow_l', image: 'layers/brow_l.png', zIndex: 19, parentBoneId: 'head', x: 218, y: 138, width: 42, height: 16, deformers: [{ parameterId: 'ParamEyeLSmile', points: [{ value: 0, offsetY: 0 }, { value: 1, offsetY: -5 }] }] },
      { id: 'brow_r', image: 'layers/brow_r.png', zIndex: 20, parentBoneId: 'head', x: 294, y: 138, width: 42, height: 16, deformers: [{ parameterId: 'ParamEyeRSmile', points: [{ value: 0, offsetY: 0 }, { value: 1, offsetY: -5 }] }] },
      { id: 'mouth_base', image: 'layers/mouth_base.png', zIndex: 21, parentBoneId: 'head', x: 256, y: 222, width: 48, height: 28, deformers: [{ parameterId: 'ParamMouthOpenY', points: [{ value: 0, scaleY: 0.35 }, { value: 1, scaleY: 1.55 }] }, { parameterId: 'ParamMouthForm', points: [{ value: -1, scaleX: 0.72 }, { value: 1, scaleX: 1.28 }] }] },
      { id: 'bangs_front', image: 'layers/bangs_front.png', zIndex: 22, parentBoneId: 'bangs_bone', x: 256, y: 120, pivotX: 0.5, pivotY: 0.16, width: 212, height: 118, deformers: [make2DHeadDeformer(0.9)] },
      { id: 'ahoge_strand', image: 'layers/ahoge_strand.png', zIndex: 23, parentBoneId: 'ahoge_bone', x: 266, y: 66, pivotX: 0.45, pivotY: 0.9, width: 54, height: 66 },
      { id: 'headgear_beret', image: 'layers/headgear_beret.png', zIndex: 24, parentBoneId: 'head', x: 256, y: 74, width: 184, height: 86 },
      { id: 'headgear_glasses', image: 'layers/headgear_glasses.png', zIndex: 25, opacity: 0, parentBoneId: 'head', x: 256, y: 172, width: 144, height: 52 }
    ],
    physics: [
      { id: 'twintail_l_phys', boneId: 'twintail_l1', boneIds: ['twintail_l1', 'twintail_l2'], segments: 3, stiffness: 22, damping: 0.35, gravity: 1, windScale: 0.9, maxAngleDeg: 28, inputParams: [{ id: 'ParamAngleX', weight: 0.8 }, { id: 'ParamAngleZ', weight: 0.6 }] },
      { id: 'twintail_r_phys', boneId: 'twintail_r1', boneIds: ['twintail_r1', 'twintail_r2'], segments: 3, stiffness: 22, damping: 0.35, gravity: 1, windScale: 0.9, maxAngleDeg: 28, inputParams: [{ id: 'ParamAngleX', weight: 0.8 }, { id: 'ParamAngleZ', weight: 0.6 }] },
      { id: 'ahoge_phys', boneId: 'ahoge_bone', segments: 2, stiffness: 32, damping: 0.25, gravity: 0.4, windScale: 1.1, maxAngleDeg: 32, inputParams: [{ id: 'ParamAngleX', weight: 0.9 }] },
      { id: 'cape_phys', boneId: 'cape1', boneIds: ['cape1', 'cape2'], segments: 2, stiffness: 18, damping: 0.42, gravity: 1.1, windScale: 1.2, maxAngleDeg: 22, inputParams: [{ id: 'ParamBodyAngleX', weight: 0.7 }] }
    ],
    poseGroups: [
      { id: 'arm-pose', label: 'Right Arm', partIds: ['arm_r_idle', 'arm_r_wand'] },
      { id: 'headgear', label: 'Headgear', partIds: ['headgear_beret', 'headgear_glasses'] }
    ],
    skins: {
      default: {
        cape_back: { image: 'layers/cape_back.png', width: 320, height: 240, visible: true },
        torso_jacket: { image: 'layers/torso_jacket.png', width: 184, height: 214, visible: true },
        bangs_front: { image: 'layers/bangs_front.png', width: 212, height: 118, visible: true },
        twintail_l: { image: 'layers/twintail_l.png', width: 110, height: 260, visible: true },
        twintail_r: { image: 'layers/twintail_r.png', width: 110, height: 260, visible: true }
      },
      'midnight-idol': {
        cape_back: { image: 'layers/skins/midnight_cape.png', width: 320, height: 240, visible: true },
        torso_jacket: { image: 'layers/skins/midnight_jacket.png', width: 184, height: 214, visible: true },
        bangs_front: { image: 'layers/skins/midnight_bangs.png', width: 212, height: 118, visible: true },
        twintail_l: { image: 'layers/skins/midnight_twintail_l.png', width: 110, height: 260, visible: true },
        twintail_r: { image: 'layers/skins/midnight_twintail_r.png', width: 110, height: 260, visible: true }
      },
      'sakura-spring': {
        cape_back: { image: 'layers/skins/sakura_cape.png', width: 320, height: 240, visible: true },
        torso_jacket: { image: 'layers/skins/sakura_jacket.png', width: 184, height: 214, visible: true },
        bangs_front: { image: 'layers/skins/sakura_bangs.png', width: 212, height: 118, visible: true },
        twintail_l: { image: 'layers/skins/sakura_twintail_l.png', width: 110, height: 260, visible: true },
        twintail_r: { image: 'layers/skins/sakura_twintail_r.png', width: 110, height: 260, visible: true }
      }
    },
    activeSkin: 'default',
    expressions: {
      normal: { parameters: {} },
      happy: { parameters: { ParamEyeLSmile: 0.9, ParamEyeRSmile: 0.9, ParamCheek: 0.8, ParamMouthForm: 0.9 }, screenColor: { halo_aura: [0.18, 0.14, 0.04, 1] } },
      shy: { parameters: { ParamCheek: 1, ParamAngleZ: 8, ParamEyeBallX: -0.35, ParamMouthForm: -0.2 }, multiplyColor: { face_base: [1, 0.92, 0.92, 1] } },
      surprised: { parameters: { ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamMouthOpenY: 0.75, ParamAngleY: 6 } },
      angry: { parameters: { ParamMouthForm: -0.85, ParamCheek: 0.65, ParamAngleY: -5 }, multiplyColor: { halo_aura: [1, 0.55, 0.55, 1] } },
      sleepy: { parameters: { ParamEyeLOpen: 0.25, ParamEyeROpen: 0.25, ParamAngleY: -8, ParamBreath: 0.2 } }
    },
    animations: {
      idle: {
        durationMs: 2800,
        loop: true,
        parameters: {
          ParamBreath: [{ timeMs: 0, value: 0.2 }, { timeMs: 1400, value: 0.85 }, { timeMs: 2800, value: 0.2 }],
          ParamAngleZ: [{ timeMs: 0, value: -2.5 }, { timeMs: 1400, value: 2.5 }, { timeMs: 2800, value: -2.5 }]
        },
        bones: {
          torso: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 1400, x: 0, y: -4 }, { timeMs: 2800, x: 0, y: 0 }] },
          head: { rotate: [{ timeMs: 0, angle: -2 }, { timeMs: 1400, angle: 2 }, { timeMs: 2800, angle: -2 }] }
        }
      },
      waving: {
        durationMs: 1400,
        loop: false,
        bones: {
          arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 320, angle: -68 }, { timeMs: 640, angle: -42 }, { timeMs: 960, angle: -68 }, { timeMs: 1400, angle: 0 }] },
          head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 450, angle: 9 }, { timeMs: 1400, angle: 0 }] }
        },
        parameters: { ParamMouthForm: [{ timeMs: 0, value: 0 }, { timeMs: 400, value: 0.8 }, { timeMs: 1400, value: 0 }] }
      },
      happy: {
        durationMs: 1200,
        loop: false,
        bones: { torso: { translate: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 300, x: 0, y: -18 }, { timeMs: 600, x: 0, y: 0 }, { timeMs: 900, x: 0, y: -12 }, { timeMs: 1200, x: 0, y: 0 }] } },
        parameters: { ParamCheek: [{ timeMs: 0, value: 0.4 }, { timeMs: 500, value: 1 }, { timeMs: 1200, value: 0.3 }], ParamMouthForm: [{ timeMs: 0, value: 0.2 }, { timeMs: 600, value: 1 }, { timeMs: 1200, value: 0.2 }] }
      },
      speaking: {
        durationMs: 1200,
        loop: true,
        parameters: {
          ParamMouthOpenY: [{ timeMs: 0, value: 0.1 }, { timeMs: 300, value: 0.9 }, { timeMs: 600, value: 0.25 }, { timeMs: 900, value: 0.8 }, { timeMs: 1200, value: 0.1 }],
          ParamAngleY: [{ timeMs: 0, value: 0 }, { timeMs: 600, value: 4 }, { timeMs: 1200, value: 0 }]
        }
      },
      casting: {
        durationMs: 1800,
        loop: false,
        bones: { arm_r: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 600, angle: -28 }, { timeMs: 1200, angle: 8 }, { timeMs: 1800, angle: 0 }] } },
        events: [{ timeMs: 250, name: 'directive', string: 'expression:surprised' }, { timeMs: 900, name: 'cast_spark', string: 'starburst' }]
      },
      nod: {
        durationMs: 900,
        loop: true,
        layer: 'overlay',
        boneMask: ['head', 'neck'],
        paramMask: ['ParamAngleY'],
        bones: { head: { rotate: [{ timeMs: 0, angle: 0 }, { timeMs: 450, angle: 8 }, { timeMs: 900, angle: 0 }] } },
        parameters: { ParamAngleY: [{ timeMs: 0, value: 0 }, { timeMs: 450, value: -10 }, { timeMs: 900, value: 0 }] }
      }
    },
    hitAreas: [
      { id: 'head', x: 164, y: 74, width: 184, height: 174, boneId: 'head', reaction: { actionId: 'happy', expression: 'happy' } },
      { id: 'face', x: 184, y: 124, width: 144, height: 112, boneId: 'head', reaction: { expression: 'shy' } },
      { id: 'body', x: 158, y: 256, width: 196, height: 220, boneId: 'torso', reaction: { actionId: 'waving' } },
      { id: 'twintail_l', x: 82, y: 118, width: 110, height: 260, boneId: 'twintail_l1' },
      { id: 'twintail_r', x: 320, y: 118, width: 110, height: 260, boneId: 'twintail_r1' }
    ]
  }

  writeJson(path.join(dir, 'rig.json'), normalizeRigDocument(rig))
  writeJson(path.join(dir, 'pet.json'), {
    schemaVersion: 2,
    renderMode: 'live2d-open',
    id: 'live2d-open-complex-vtuber',
    displayName: 'Live2D Open Complex VTuber',
    version: '1.0.0',
    provenance: {
      originalFormat: 'live2d-open:complex-showcase'
    },
    model: {
      entry: 'rig.json',
      preview: 'preview.png',
      canvasWidth: 512,
      canvasHeight: 512
    },
    defaultAction: 'idle',
    clickAction: 'waving',
    actions: [
      { id: 'idle', label: 'Idle', kind: 'idle', loop: true, clipId: 'idle' },
      { id: 'waving', label: 'Waving', kind: 'greeting', loop: false, clipId: 'waving' },
      { id: 'happy', label: 'Happy', kind: 'custom', loop: false, clipId: 'happy', expression: 'happy' },
      { id: 'speaking', label: 'Speaking', kind: 'custom', loop: true, clipId: 'speaking' },
      { id: 'casting', label: 'Casting', kind: 'custom', loop: false, clipId: 'casting' },
      { id: 'nod', label: 'Nod', kind: 'custom', loop: true, clipId: 'nod' }
    ]
  })
}

async function generateCommunitySpine42Complex() {
  const dir = path.join(FIXTURE_ROOT, 'community-spine-42-complex')
  // Raw Spine 4.2 complex showcase pack WITHOUT pet.json to test community auto-detection + full 4.2 features
  await writePng(
    path.join(dir, 'astral.png'),
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">',
      '<defs>',
      '<linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#1d4ed8"/></linearGradient>',
      '<linearGradient id="c" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#312e81"/></linearGradient>',
      '<linearGradient id="cr" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fb7185"/><stop offset="100%" stop-color="#881337"/></linearGradient>',
      '</defs>',
      // torso (4,4,120,140)
      '<rect x="4" y="4" width="120" height="140" rx="28" fill="url(#t)" stroke="#0f172a" stroke-width="4"/>',
      // torso_crimson (132,4,120,140)
      '<rect x="132" y="4" width="120" height="140" rx="28" fill="url(#cr)" stroke="#0f172a" stroke-width="4"/>',
      // head (260,4,116,112)
      '<circle cx="318" cy="60" r="54" fill="#ffebd8" stroke="#7c2d12" stroke-width="4"/>',
      // cape rotated 90deg in atlas (384,4,96,180 -> packed as 120x180)
      '<rect x="384" y="4" width="96" height="180" rx="24" fill="url(#c)" stroke="#1e1b4b" stroke-width="4"/>',
      // scarf (4,156,180,44)
      '<rect x="4" y="156" width="180" height="44" rx="18" fill="#f59e0b" stroke="#78350f" stroke-width="3"/>',
      // arm (4,212,42,96)
      '<rect x="4" y="212" width="42" height="96" rx="18" fill="#0ea5e9" stroke="#0f172a" stroke-width="3"/>',
      // leg (56,212,44,108)
      '<rect x="56" y="212" width="44" height="108" rx="18" fill="#1e293b" stroke="#0f172a" stroke-width="3"/>',
      // eye_white (116,212,44,34)
      '<ellipse cx="138" cy="229" rx="20" ry="15" fill="#ffffff" stroke="#0f172a" stroke-width="2"/>',
      // eye_iris (172,212,30,30)
      '<circle cx="187" cy="227" r="13" fill="#4f46e5"/><circle cx="184" cy="224" r="4" fill="#ffffff"/>',
      // hat (216,212,136,74)
      '<polygon points="284,214 348,282 220,282" fill="#312e81" stroke="#fbbf24" stroke-width="4"/>',
      // star_orb (368,212,68,68)
      '<circle cx="402" cy="246" r="30" fill="#fde047" stroke="#f59e0b" stroke-width="4"/>',
      '</svg>'
    ].join(''),
    512,
    512
  )

  const atlasText = [
    '',
    'astral.png',
    'size: 512, 512',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'torso',
    '  bounds: 4, 4, 120, 140',
    'torso_crimson',
    '  bounds: 132, 4, 120, 140',
    'head',
    '  bounds: 260, 4, 116, 112',
    'cape',
    '  bounds: 384, 4, 180, 96',
    '  rotate: 90',
    'scarf',
    '  bounds: 4, 156, 180, 44',
    'arm',
    '  bounds: 4, 212, 42, 96',
    'leg',
    '  bounds: 56, 212, 44, 108',
    'eye_white',
    '  bounds: 116, 212, 44, 34',
    'eye_iris',
    '  bounds: 172, 212, 30, 30',
    'hat',
    '  bounds: 216, 212, 136, 74',
    'star_orb',
    '  bounds: 368, 212, 68, 68',
    ''
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'astral.atlas'), atlasText, 'utf8')

  const skeletonJson = {
    skeleton: { spine: '4.2.22', x: -160, y: -12, width: 320, height: 390 },
    bones: [
      { name: 'root' },
      { name: 'hip', parent: 'root', y: 108, length: 24 },
      { name: 'torso', parent: 'hip', y: 12, length: 112 },
      { name: 'head', parent: 'torso', y: 118, length: 92 },
      { name: 'hat_bone', parent: 'head', y: 58, length: 48, inherit: 'noRotationOrReflection' },
      { name: 'arm_u', parent: 'torso', x: 56, y: 92, length: 44 },
      { name: 'arm_l', parent: 'arm_u', x: 44, length: 44 },
      { name: 'arm_target', parent: 'root', x: 110, y: 185 },
      { name: 'leg_l', parent: 'hip', x: -28, y: 0, length: 98 },
      { name: 'leg_r', parent: 'hip', x: 28, y: 0, length: 98 },
      { name: 'cape_1', parent: 'torso', x: -34, y: 90, length: 70 },
      { name: 'cape_2', parent: 'cape_1', x: -46, y: -60, length: 70 },
      { name: 'scarf_1', parent: 'torso', x: -16, y: 108, length: 42 },
      { name: 'scarf_2', parent: 'scarf_1', x: -42, length: 42 },
      { name: 'orb_bone', parent: 'root', x: 112, y: 270, inherit: 'onlyTranslation' },
      { name: 'eye_bone', parent: 'head', x: 12, y: 16 }
    ],
    ik: [
      { name: 'arm_ik', bones: ['arm_u', 'arm_l'], target: 'arm_target', bendPositive: false, mix: 0.7 }
    ],
    transform: [
      { name: 'orb_follow', bones: ['orb_bone'], target: 'head', x: 96, y: 16, mixRotate: 0.5, mixX: 0.5, mixY: 0.5, mixScaleX: 0, mixScaleY: 0 }
    ],
    path: [
      { name: 'scarf_path', bones: ['scarf_1', 'scarf_2'], target: 'scarf_path_slot', positionMode: 'percent', spacingMode: 'fixed', rotateMode: 'tangent', position: 0, spacing: 46 }
    ],
    physics: [
      { name: 'cape_phys', bone: 'cape_1', inertia: 0.7, strength: 60, damping: 0.45, gravity: 1, wind: 0.2, rotate: 1 },
      { name: 'cape_tip_phys', bone: 'cape_2', inertia: 0.9, strength: 45, damping: 0.4, gravity: 1, wind: 0.35, rotate: 1 }
    ],
    slots: [
      { name: 'cape_slot', bone: 'cape_1', attachment: 'cape', color: 'f5f0ffff', dark: '1e1b4b' },
      { name: 'scarf_path_slot', bone: 'torso', attachment: 'scarf_curve' },
      { name: 'scarf_slot', bone: 'scarf_1', attachment: 'scarf' },
      { name: 'leg_l_slot', bone: 'leg_l', attachment: 'leg' },
      { name: 'leg_r_slot', bone: 'leg_r', attachment: 'leg' },
      { name: 'torso_slot', bone: 'torso', attachment: 'torso' },
      { name: 'arm_slot', bone: 'arm_u', attachment: 'arm' },
      { name: 'head_slot', bone: 'head', attachment: 'head' },
      { name: 'eye_clip', bone: 'eye_bone', attachment: 'eye_clip_poly', end: 'eye_iris_slot' },
      { name: 'eye_white_slot', bone: 'eye_bone', attachment: 'eye_white' },
      { name: 'eye_iris_slot', bone: 'eye_bone', attachment: 'eye_iris' },
      { name: 'hat_slot', bone: 'hat_bone', attachment: 'hat' },
      { name: 'portal_clip', bone: 'root', attachment: null, end: 'orb_slot' },
      { name: 'orb_slot', bone: 'orb_bone', attachment: 'star_orb', blend: 'additive' },
      { name: 'head_box_slot', bone: 'head', attachment: 'head_box' },
      { name: 'body_box_slot', bone: 'torso', attachment: 'body_box' }
    ],
    skins: [
      {
        name: 'default',
        attachments: {
          scarf_path_slot: {
            scarf_curve: { type: 'path', vertexCount: 6, vertices: [-40, 106, -12, 108, 18, 102, 54, 96, 86, 98, 112, 104] }
          },
          cape_slot: {
            cape: {
              type: 'mesh',
              uvs: [0, 0, 1, 0, 1, 1, 0, 1],
              triangles: [0, 1, 2, 0, 2, 3],
              vertices: [
                1, 10, -48, 80, 1,
                1, 10, 48, 80, 1,
                2, 10, 48, -80, 0.4, 11, 20, -20, 0.6,
                2, 10, -48, -80, 0.4, 11, -20, -20, 0.6
              ]
            }
          },
          scarf_slot: { scarf: { type: 'region', width: 92, height: 24, x: 24 } },
          leg_l_slot: { leg: { type: 'region', width: 44, height: 108, y: -54 } },
          leg_r_slot: { leg: { type: 'region', width: 44, height: 108, y: -54 } },
          torso_slot: {
            torso: {
              type: 'mesh',
              uvs: [0, 0, 1, 0, 1, 1, 0, 1],
              triangles: [0, 1, 2, 0, 2, 3],
              vertices: [-60, 118, 60, 118, 60, -12, -60, -12]
            }
          },
          arm_slot: { arm: { type: 'region', width: 42, height: 96, x: 20, y: -28, rotation: 90 } },
          head_slot: { head: { type: 'region', width: 116, height: 112 } },
          eye_clip: {
            eye_clip_poly: { type: 'clipping', end: 'eye_iris_slot', vertexCount: 4, vertices: [-22, -16, 22, -16, 22, 16, -22, 16] }
          },
          eye_white_slot: { eye_white: { type: 'region', width: 44, height: 34 } },
          eye_iris_slot: { eye_iris: { type: 'region', width: 30, height: 30 } },
          hat_slot: { hat: { type: 'region', width: 136, height: 74, y: 12 } },
          portal_clip: {
            portal_poly: { type: 'clipping', end: 'orb_slot', vertexCount: 4, vertices: [60, 220, 160, 220, 160, 320, 60, 320] }
          },
          orb_slot: { star_orb: { type: 'region', width: 68, height: 68 } },
          head_box_slot: { head_box: { type: 'boundingbox', vertexCount: 4, vertices: [0, 56, 56, 0, 0, -56, -56, 0] } },
          body_box_slot: { body_box: { type: 'boundingbox', vertexCount: 4, vertices: [-60, 116, 60, 116, 60, -12, -60, -12] } }
        }
      },
      {
        name: 'starlight',
        attachments: {
          torso_slot: { torso: { type: 'linkedmesh', parent: 'torso', skin: 'default', path: 'torso' } }
        }
      },
      {
        name: 'crimson',
        attachments: {
          torso_slot: { torso: { type: 'linkedmesh', parent: 'torso', skin: 'default', path: 'torso_crimson' } }
        }
      }
    ],
    animations: {
      idle: {
        bones: {
          torso: { rotate: [{ time: 0, value: -2 }, { time: 0.9, value: 2 }, { time: 1.8, value: -2 }] },
          head: { rotate: [{ time: 0, value: 1.5 }, { time: 0.9, value: -1.5 }, { time: 1.8, value: 1.5 }] }
        },
        slots: {
          cape_slot: { rgba2: [{ time: 0, light: 'f5f0ffff', dark: '1e1b4b' }, { time: 0.9, light: 'e0f2feff', dark: '312e81' }, { time: 1.8, light: 'f5f0ffff', dark: '1e1b4b' }] }
        }
      },
      walking: {
        bones: {
          hip: { translate: [{ time: 0, x: 0, y: 0 }, { time: 0.35, x: 0, y: 12 }, { time: 0.7, x: 0, y: 0 }] },
          leg_l: { rotate: [{ time: 0, value: -18 }, { time: 0.35, value: 18 }, { time: 0.7, value: -18 }] },
          leg_r: { rotate: [{ time: 0, value: 18 }, { time: 0.35, value: -18 }, { time: 0.7, value: 18 }] }
        }
      },
      casting: {
        bones: {
          arm_target: { translate: [{ time: 0, x: 0, y: 0 }, { time: 0.4, x: 24, y: 62 }, { time: 0.9, x: 0, y: 0 }] }
        },
        deform: {
          default: {
            cape_slot: {
              cape: [
                { time: 0, offset: 0, vertices: [0, 0, 0, 0, 0, 0, 0, 0] },
                { time: 0.45, offset: 0, vertices: [0, 0, 0, 0, 14, -8, -14, -8] },
                { time: 0.9, offset: 0, vertices: [0, 0, 0, 0, 0, 0, 0, 0] }
              ]
            }
          }
        },
        drawOrder: [
          { time: 0, offsets: [] },
          { time: 0.4, offsets: [{ slot: 'orb_slot', offset: 1 }] },
          { time: 0.9, offsets: [] }
        ],
        events: [{ time: 0.4, name: 'cast', string: 'starlight' }]
      },
      portal: {
        slots: {
          portal_clip: { attachment: [{ time: 0, name: 'portal_poly' }, { time: 0.8, name: null }] }
        }
      }
    }
  }
  writeJson(path.join(dir, 'astral.json'), skeletonJson)
}

async function ensureAllRigFixtures() {
  await generateLive2DOpenMascot()
  await generateSkeletonSpineRunner()
  await generateCommunitySpine42()
  await generateCommunityLive2DCubism()
  await generateLive2DOpenComplexVtuber()
  await generateCommunitySpine42Complex()
  return {
    root: FIXTURE_ROOT,
    packs: [
      'live2d-open-mascot',
      'skeleton-spine-runner',
      'community-spine-42',
      'community-live2d-cubism',
      'live2d-open-complex-vtuber',
      'community-spine-42-complex'
    ]
  }
}

if (require.main === module) {
  ensureAllRigFixtures()
    .then((res) => {
      console.log(JSON.stringify(res, null, 2))
    })
    .catch((err) => {
      console.error(err)
      process.exit(1)
    })
}

module.exports = {
  FIXTURE_ROOT,
  ensureAllRigFixtures
}
