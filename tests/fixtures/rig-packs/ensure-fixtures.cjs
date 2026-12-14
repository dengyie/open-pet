#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')

const { buildLive2DOpenRig, buildSkeletonSpineRig } = require('../../../packages/shared/runtime/rig/auto-rigger.cjs')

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

async function ensureAllRigFixtures() {
  await generateLive2DOpenMascot()
  await generateSkeletonSpineRunner()
  await generateCommunitySpine42()
  await generateCommunityLive2DCubism()
  return {
    root: FIXTURE_ROOT,
    packs: [
      'live2d-open-mascot',
      'skeleton-spine-runner',
      'community-spine-42',
      'community-live2d-cubism'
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
