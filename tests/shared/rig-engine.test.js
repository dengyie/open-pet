const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')

const { validateRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
const { parseSpineAtlas, importSpineToOpenRig } = require('../../packages/shared/runtime/rig/spine-importer.cjs')
const { buildLive2DOpenRig, buildSkeletonSpineRig, classifyLayerRole } = require('../../packages/shared/runtime/rig/auto-rigger.cjs')
const { evaluateRigQa } = require('../../packages/shared/runtime/rig/rig-qa.cjs')
const { createRigEvaluator, solveTwoBoneIk } = require('../../apps/desktop/src/stage/rig-evaluator.js')

const createSolidPartPng = (w, h, color) =>
  sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer()

test('validateRigDocument accepts valid openpet-rig-v1 and rejects bone cycles, bad triangles, and missing parameter refs', () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'face', image: 'layers/face.png', x: 80, y: 60, width: 120, height: 120 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 110, y: 100, width: 20, height: 20 }
    ],
    canvas: { width: 256, height: 256 }
  })
  assert.equal(validateRigDocument(rig).ok, true)

  const cyclic = structuredClone(rig)
  cyclic.bones = [
    { id: 'a', parentId: 'b', x: 0, y: 0 },
    { id: 'b', parentId: 'a', x: 0, y: 0 }
  ]
  assert.equal(validateRigDocument(cyclic).ok, false)

  const badTri = structuredClone(rig)
  badTri.parts[0].mesh.triangles = [0, 1, 9999]
  assert.equal(validateRigDocument(badTri).ok, false)

  const badParam = structuredClone(rig)
  badParam.parts[0].deformers = [{ parameterId: 'NoSuchParam', points: [{ value: 0 }] }]
  assert.equal(validateRigDocument(badParam).ok, false)
})

test('rig evaluator solves 2-bone IK accurately, stabilizes spring physics, evaluates deformers and triangle hitTest', () => {
  const solved = solveTwoBoneIk({
    rootX: 0,
    rootY: 0,
    len1: 40,
    len2: 40,
    targetX: 50,
    targetY: 20,
    bendDirection: 1
  })
  assert.ok(Number.isFinite(solved.parentWorldDeg))
  assert.ok(Number.isFinite(solved.childLocalDeg))
  const endX = solved.midX + Math.cos((solved.parentWorldDeg + solved.childLocalDeg) * Math.PI / 180) * 40
  const endY = solved.midY + Math.sin((solved.parentWorldDeg + solved.childLocalDeg) * Math.PI / 180) * 40
  assert.ok(Math.hypot(endX - 50, endY - 20) < 0.05)

  const rig = buildSkeletonSpineRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 180, y: 200, width: 140, height: 160 },
      { id: 'face', image: 'layers/face.png', x: 190, y: 90, width: 120, height: 120 },
      { id: 'tail', image: 'layers/tail.png', x: 110, y: 260, width: 80, height: 80 }
    ],
    canvas: { width: 512, height: 512 }
  })
  const evaluator = createRigEvaluator(rig)
  const neutral = evaluator.step({ timeMs: 0, actionId: 'idle' })
  assert.ok(neutral.drawList.length === 3)
  const hit = evaluator.hitTest(250, 150)
  assert.equal(hit.hit, true)
  assert.equal(evaluator.hitTest(-50, -50).hit, false)

  // Impulse stability over 180 frames
  for (let i = 0; i < 180; i += 1) {
    const step = evaluator.step({ timeMs: i * 16.67, dtMs: 16.67, actionId: 'walking', lookAtX: 0.8, lipSync: 0.7, impulseX: 25 })
    assert.ok(Number.isFinite(step.physicsState.tail_spring.angle))
    assert.ok(Math.abs(step.physicsState.tail_spring.angle) <= 28.001)
  }
})

test('parseSpineAtlas and importSpineToOpenRig convert Spine 3.8-4.2 atlas + skeleton into valid openpet-rig-v1', () => {
  const atlasText = [
    '',
    'hero.png',
    'size: 256, 256',
    'format: RGBA8888',
    'torso',
    '  xy: 2, 2',
    '  size: 100, 120',
    '  orig: 100, 120',
    '  offset: 0, 0',
    'head',
    '  bounds: 106, 2, 90, 90'
  ].join('\n')

  const parsed = parseSpineAtlas(atlasText)
  assert.equal(parsed.pages.length, 1)
  assert.equal(parsed.pages[0].regions.length, 2)

  const skel = {
    skeleton: { spine: '4.2.1', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'torso', parent: 'root', length: 60, y: 50 },
      { name: 'head', parent: 'torso', length: 45, x: 60 },
      { name: 'arm_u', parent: 'torso', length: 30, y: 10 },
      { name: 'arm_l', parent: 'arm_u', length: 30, x: 30 }
    ],
    ik: [{ name: 'arm_ik', bones: ['arm_u', 'arm_l'], bendPositive: false, mix: 0.8 }],
    slots: [
      { name: 'torso_slot', bone: 'torso', attachment: 'torso' },
      { name: 'head_slot', bone: 'head', attachment: 'head' }
    ],
    skins: [{
      name: 'default',
      attachments: {
        torso_slot: { torso: { width: 100, height: 120 } },
        head_slot: { head: { width: 90, height: 90 } }
      }
    }],
    animations: {
      idle: {
        bones: {
          torso: { rotate: [{ time: 0, value: -5 }, { time: 1.0, value: 5 }] }
        }
      }
    }
  }

  const { rig, interopReport } = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(rig).ok, true)
  assert.equal(rig.rigType, 'skeleton-spine')
  assert.equal(interopReport.importedBones, 5)
  assert.equal(interopReport.importedParts, 2)
  assert.equal(interopReport.importedIk, 1)
  assert.deepEqual(interopReport.importedAnimations, ['idle'])
})

test('evaluateRigQa software rasterizes and passes all 7 automated QA gates with contact sheet PNG', async () => {
  const partBuffers = {
    'layers/body.png': await createSolidPartPng(96, 110, { r: 90, g: 140, b: 190, alpha: 1 }),
    'layers/face.png': await createSolidPartPng(96, 96, { r: 255, g: 224, b: 204, alpha: 1 }),
    'layers/pupil_l.png': await createSolidPartPng(18, 18, { r: 30, g: 40, b: 60, alpha: 1 }),
    'layers/front_hair.png': await createSolidPartPng(110, 64, { r: 105, g: 75, b: 140, alpha: 1 })
  }
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 80, y: 120, width: 96, height: 110 },
      { id: 'face', image: 'layers/face.png', x: 80, y: 40, width: 96, height: 96 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 105, y: 78, width: 18, height: 18 },
      { id: 'front_hair', image: 'layers/front_hair.png', x: 73, y: 28, width: 110, height: 64 }
    ],
    canvas: { width: 256, height: 256 }
  })

  const qa = await evaluateRigQa({ rig, partBuffers, sampleSize: 96 })
  assert.equal(qa.ok, true, JSON.stringify(qa.gates))
  assert.equal(qa.gates.length, 7)
  assert.ok(Buffer.isBuffer(qa.contactSheetPng) && qa.contactSheetPng.length > 500)
})

test('rig-schema v2 optional fields validate blendMode, clippingMask, warpGrid, multi-segment physics, and animation fades', () => {
  const base = buildLive2DOpenRig({
    layers: [
      { id: 'face', image: 'layers/face.png', x: 60, y: 40, width: 120, height: 120 },
      { id: 'eye_l', image: 'layers/eye_l.png', x: 85, y: 80, width: 28, height: 20 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 92, y: 83, width: 14, height: 14 },
      { id: 'eye_r', image: 'layers/eye_r.png', x: 135, y: 80, width: 28, height: 20 },
      { id: 'pupil_r', image: 'layers/pupil_r.png', x: 142, y: 83, width: 14, height: 14 },
      { id: 'mouth', image: 'layers/mouth.png', x: 105, y: 125, width: 32, height: 18 },
      { id: 'front_hair', image: 'layers/front_hair.png', x: 52, y: 30, width: 136, height: 64 },
      { id: 'back_hair', image: 'layers/back_hair.png', x: 40, y: 24, width: 160, height: 170 },
      { id: 'body', image: 'layers/body.png', x: 70, y: 150, width: 100, height: 96 },
      { id: 'ear_l', image: 'layers/ear_l.png', x: 56, y: 18, width: 32, height: 42 },
      { id: 'ear_r', image: 'layers/ear_r.png', x: 152, y: 18, width: 32, height: 42 },
      { id: 'tail', image: 'layers/tail.png', x: 24, y: 170, width: 64, height: 64 }
    ],
    canvas: { width: 256, height: 256 }
  })

  assert.equal(validateRigDocument(base).ok, true)
  const pupilL = base.parts.find((p) => p.id === 'pupil_l')
  const pupilR = base.parts.find((p) => p.id === 'pupil_r')
  assert.deepEqual(pupilL.clippingMask, ['eye_l'])
  assert.deepEqual(pupilR.clippingMask, ['eye_r'])
  assert.equal(pupilL.blendMode, 'normal')

  for (const roleId of ['face', 'front_hair', 'back_hair', 'body']) {
    const part = base.parts.find((p) => p.id === roleId)
    const angleXDef = part.deformers.find((d) => d.parameterId === 'ParamAngleX')
    assert.ok(angleXDef.points.some((pt) => pt.warpGrid && pt.warpGrid.deltas.length === (pt.warpGrid.cols + 1) * (pt.warpGrid.rows + 1) * 2))
  }
  const mouthPart = base.parts.find((p) => p.id === 'mouth')
  assert.equal(mouthPart.deformers.find((d) => d.parameterId === 'ParamMouthOpenY').points.length, 5)
  assert.equal(mouthPart.deformers.find((d) => d.parameterId === 'ParamMouthForm').points.length, 5)

  assert.ok(base.physics.some((c) => c.id === 'hair_front' && c.segments >= 2 && c.windScale > 0))
  assert.ok(base.physics.some((c) => c.id === 'hair_back' && c.segments >= 2))
  assert.ok(base.physics.some((c) => c.id === 'ear_l' && c.segments >= 2))
  assert.ok(base.physics.some((c) => c.id === 'tail' && c.segments >= 2))
  for (const clipId of ['idle', 'speaking', 'happy', 'concerned', 'thinking', 'working', 'waiting', 'waving', 'walking', 'running-right', 'running-left', 'jumping', 'failed', 'success']) {
    assert.ok(base.animations[clipId], `missing animation clip ${clipId}`)
    assert.ok(base.animations[clipId].fadeInMs > 0)
    assert.ok(base.animations[clipId].fadeOutMs > 0)
  }

  const badBlend = structuredClone(base)
  badBlend.parts[0].blendMode = 'overlay-invalid'
  assert.equal(validateRigDocument(badBlend).ok, false)

  const badWarp = structuredClone(base)
  badWarp.parts[0].deformers[0].points[0].warpGrid.deltas = [0, 1]
  assert.equal(validateRigDocument(badWarp).ok, false)

  const badSegments = structuredClone(base)
  badSegments.physics[0].segments = 0
  assert.equal(validateRigDocument(badSegments).ok, false)

  const badInterp = structuredClone(base)
  badInterp.animations.idle.interpolation = 'cubic-invalid'
  assert.equal(validateRigDocument(badInterp).ok, false)
})

test('importSpineToOpenRig unpacks weighted meshes, rotated atlas regions (90/270), and multiple skins', () => {
  const atlasText = [
    '',
    'hero.png',
    'size: 512, 512',
    'format: RGBA8888',
    'cape',
    '  xy: 10, 20',
    '  size: 100, 160',
    '  orig: 100, 160',
    '  rotate: 90',
    'crest',
    '  bounds: 200, 20, 60, 80',
    '  rotate: 270'
  ].join('\n')

  const parsedAtlas = parseSpineAtlas(atlasText)
  assert.equal(parsedAtlas.pages[0].regions[0].rotate, 90)
  assert.equal(parsedAtlas.pages[0].regions[1].rotate, 270)

  const skel = {
    skeleton: { spine: '4.1.24', width: 512, height: 512 },
    bones: [
      { name: 'root' },
      { name: 'torso', parent: 'root', y: 120, length: 80 },
      { name: 'cape_tip', parent: 'torso', x: 80, length: 60 }
    ],
    slots: [
      { name: 'cape_slot', bone: 'torso', attachment: 'cape', blend: 'multiply' },
      { name: 'crest_slot', bone: 'torso', attachment: 'crest', blend: 'additive' }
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
              // 4 weighted vertices: [boneCount, boneIdx, x, y, weight, ...]
              vertices: [
                1, 1, -20, 40, 1,
                1, 1, 20, 40, 1,
                2, 1, 20, -40, 0.4, 2, -60, -40, 0.6,
                2, 1, -20, -40, 0.5, 2, -60, 0, 0.5
              ]
            }
          }
        }
      },
      {
        name: 'royal',
        attachments: {
          crest_slot: {
            crest: { type: 'region', width: 60, height: 80 }
          }
        }
      }
    ],
    animations: {
      idle: { bones: { torso: { rotate: [{ time: 0, value: 0 }, { time: 1, value: 6 }] } } }
    }
  }

  const { rig, interopReport } = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(rig).ok, true)
  assert.equal(interopReport.importedWeightedMeshes, 1)
  assert.equal(interopReport.rotatedRegions, 2)
  assert.equal(interopReport.skinsCount, 2)

  const capePart = rig.parts.find((p) => p.id === 'cape_slot')
  const crestPart = rig.parts.find((p) => p.id === 'crest_slot')
  assert.equal(capePart.blendMode, 'multiply')
  assert.equal(crestPart.blendMode, 'add')
  assert.equal(capePart.mesh.boneWeights.length, 4)
  assert.equal(capePart.mesh.boneWeights[2].length, 2)
  assert.ok(Math.abs((capePart.mesh.boneWeights[2][0].weight + capePart.mesh.boneWeights[2][1].weight) - 1) < 1e-6)
  // Rotated UV (90 deg) swaps orientation compared to standard [u0,v0, u1,v0, u1,v1, u0,v1]
  assert.notDeepEqual(capePart.mesh.uvs.slice(0, 4), [10 / 512, 20 / 512, 110 / 512, 20 / 512])
})

test('importSpineToOpenRig parses Spine 3.8-4.2 curve interpolation, skinName selection, and slot timelines safely', () => {
  const atlasText = [
    '',
    'hero.png',
    'size: 256, 256',
    'body',
    '  xy: 0, 0',
    '  size: 80, 100',
    'hat_default',
    '  xy: 80, 0',
    '  size: 40, 40',
    'hat_royal',
    '  xy: 120, 0',
    '  size: 56, 48',
    'aura',
    '  xy: 180, 0',
    '  size: 64, 64'
  ].join('\n')

  // 1) Spine 3.8 object skins + stepped/bezier curves + color/attachment slot timelines
  const skel38 = {
    skeleton: { spine: '3.8.99', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'torso', parent: 'root', y: 40, length: 60 }
    ],
    slots: [
      { name: 'body_slot', bone: 'torso', attachment: 'body' },
      { name: 'hat_slot', bone: 'torso', attachment: 'hat' },
      { name: 'aura_slot', bone: 'torso', attachment: 'aura', color: 'ffffff80' }
    ],
    skins: {
      default: {
        body_slot: { body: { width: 80, height: 100 } },
        hat_slot: { hat: { path: 'hat_default', width: 40, height: 40 } }
      },
      royal: {
        hat_slot: { hat: { path: 'hat_royal', width: 56, height: 48 } }
      },
      shadow: {
        aura_slot: { aura: { width: 64, height: 64 } }
      }
    },
    animations: {
      emote: {
        bones: {
          torso: {
            rotate: [
              { time: 0, angle: 0, curve: 'stepped' },
              { time: 0.5, angle: 20, curve: [0.25, 0, 0.75, 1] },
              { time: 1.0, angle: 0 }
            ],
            translate: [
              { time: 0, x: 0, y: 0, curve: [0.2, 0.1, 0.8, 0.9] },
              { time: 1.0, x: 10, y: 20 }
            ],
            scale: [
              { time: 0, x: 1, y: 1, curve: 'stepped' },
              { time: 1.0, x: 1.2, y: 0.8 }
            ]
          }
        },
        slots: {
          aura_slot: {
            color: [
              { time: 0, color: 'ffffffff', curve: 'stepped' },
              { time: 0.5, color: 'ffffff00' }
            ],
            attachment: [
              { time: 0, name: 'aura' },
              { time: 0.5, name: null }
            ]
          }
        }
      }
    }
  }

  const royalRes = importSpineToOpenRig({ skeletonJson: skel38, atlasText, skinName: 'royal' })
  assert.equal(validateRigDocument(royalRes.rig).ok, true)
  assert.deepEqual(royalRes.interopReport.availableSkins, ['default', 'royal', 'shadow'])
  assert.equal(royalRes.interopReport.selectedSkin, 'royal')
  assert.equal(royalRes.interopReport.skinsCount, 3)
  assert.equal(royalRes.interopReport.slotTimelinesCount, 2)
  assert.equal(royalRes.rig.parts.find((p) => p.id === 'hat_slot').width, 56)
  assert.ok(Math.abs(royalRes.rig.parts.find((p) => p.id === 'aura_slot').opacity - 0.502) < 0.01)

  const emoteAnim = royalRes.rig.animations.emote
  assert.equal(emoteAnim.bones.torso.rotate[0].interpolation, 'step')
  assert.equal(emoteAnim.bones.torso.rotate[1].interpolation, 'ease-in-out')
  assert.deepEqual(emoteAnim.bones.torso.rotate[1].curveHandles, [0.25, 0, 0.75, 1])
  assert.equal(emoteAnim.bones.torso.translate[0].interpolation, 'ease-in-out')
  assert.equal(emoteAnim.bones.torso.scale[0].interpolation, 'step')
  assert.equal(emoteAnim.partOpacity.aura_slot[0].value, 1)
  assert.equal(emoteAnim.partOpacity.aura_slot[0].interpolation, 'step')
  assert.equal(emoteAnim.partOpacity.aura_slot[1].value, 0)
  assert.equal(emoteAnim.slots.aura_slot.attachment[1].name, null)
  assert.ok(royalRes.interopReport.warnings.some((w) => /attachment/i.test(w)))

  // Verify evaluator honors stepped interpolation emitted by importer
  const evaluator = createRigEvaluator(royalRes.rig)
  const stepEval = evaluator.step({ timeMs: 250, actionId: 'emote' })
  assert.ok(Math.abs(stepEval.bonesWorld.torso.x - 128) < 1)

  // Omitting skinName preserves backward-compatible merge of all skins (shadow aura_slot width 64)
  const defaultMerged = importSpineToOpenRig({ skeletonJson: skel38, atlasText })
  assert.equal(defaultMerged.interopReport.selectedSkin, 'default')
  assert.equal(defaultMerged.rig.parts.find((p) => p.id === 'hat_slot').width, 40)
  assert.equal(defaultMerged.rig.parts.find((p) => p.id === 'aura_slot').width, 64)

  // 2) Spine 4.2 array skins + object/8-number bezier curves + split rgb/alpha/rgba slot channels
  const skel42 = {
    skeleton: { spine: '4.2.30', width: 256, height: 256 },
    bones: [{ name: 'root' }, { name: 'torso', parent: 'root' }],
    slots: [
      { name: 'body_slot', bone: 'torso', attachment: 'body' },
      { name: 'hat_slot', bone: 'torso', attachment: 'hat_a' }
    ],
    skins: [
      { name: 'default', attachments: { body_slot: { body: { width: 80, height: 100 } }, hat_slot: { hat_a: { path: 'hat_default', width: 40, height: 40 } } } },
      { name: 'crimson', attachments: { hat_slot: { hat_b: { path: 'hat_royal', width: 56, height: 48 } } } }
    ],
    animations: {
      split: {
        bones: {
          torso: {
            rotate: [
              { time: 0, value: 0, curve: { type: 'bezier', cx1: 0.1, cy1: 0, cx2: 0.9, cy2: 1 } },
              { time: 0.8, value: 15 }
            ],
            translate: [
              { time: 0, x: 0, y: 0, curve: [0.1, 0, 0.9, 1, 0.2, 0, 0.8, 1] },
              { time: 0.8, x: 12, y: 0 }
            ]
          }
        },
        slots: {
          body_slot: {
            rgba: [{ time: 0, color: 'ffffffff' }, { time: 0.4, color: 'ffffff80', curve: [0.2, 0, 0.8, 1] }]
          },
          hat_slot: {
            rgb: [{ time: 0, color: 'ff8844' }],
            alpha: [{ time: 0, value: 1 }, { time: 0.6, value: 0.25 }]
          }
        }
      }
    }
  }

  const crimsonRes = importSpineToOpenRig({ skeletonJson: skel42, atlasText, skinName: 'crimson' })
  assert.equal(validateRigDocument(crimsonRes.rig).ok, true)
  assert.deepEqual(crimsonRes.interopReport.availableSkins, ['default', 'crimson'])
  assert.equal(crimsonRes.interopReport.selectedSkin, 'crimson')
  assert.equal(crimsonRes.interopReport.slotTimelinesCount, 3)
  assert.equal(crimsonRes.rig.parts.find((p) => p.id === 'hat_slot').width, 56)
  assert.equal(crimsonRes.rig.animations.split.bones.torso.rotate[0].interpolation, 'ease-in-out')
  assert.equal(crimsonRes.rig.animations.split.bones.torso.translate[0].curveHandles.length, 8)
  assert.ok(Math.abs(crimsonRes.rig.animations.split.partOpacity.body_slot[1].value - 0.502) < 0.01)
  assert.equal(crimsonRes.rig.animations.split.partOpacity.body_slot[1].interpolation, 'ease-in-out')
  assert.equal(crimsonRes.rig.animations.split.partOpacity.hat_slot[1].value, 0.25)

  // Missing skin warns without crashing
  const missingSkinRes = importSpineToOpenRig({ skeletonJson: skel42, atlasText, skinName: 'nonexistent' })
  assert.equal(validateRigDocument(missingSkinRes.rig).ok, true)
  assert.ok(missingSkinRes.interopReport.warnings.some((w) => /nonexistent/i.test(w)))
})

test('classifyLayerRole handles CJK/JP and English layer names and auto-rigger propagates blendMode and clippingBaseName', () => {
  const expectedRoles = [
    ['前发', 'front_hair'],
    ['刘海', 'front_hair'],
    ['呆毛', 'front_hair'],
    ['前髪', 'front_hair'],
    ['アホ毛', 'front_hair'],
    ['后发', 'back_hair'],
    ['后脑', 'back_hair'],
    ['後ろ髪', 'back_hair'],
    ['後髪', 'back_hair'],
    ['左眼', 'eye_l'],
    ['左目', 'eye_l'],
    ['目L', 'eye_l'],
    ['左目_blur', 'eye_l'],
    ['右眼', 'eye_r'],
    ['右目', 'eye_r'],
    ['目R', 'eye_r'],
    ['右目_light', 'eye_r'],
    ['左瞳', 'pupil_l'],
    ['左眼球', 'pupil_l'],
    ['右瞳', 'pupil_r'],
    ['右眼球', 'pupil_r'],
    ['左眉', 'brow_l'],
    ['右眉', 'brow_r'],
    ['嘴', 'mouth'],
    ['嘴巴', 'mouth'],
    ['口', 'mouth'],
    ['唇', 'mouth'],
    ['袖口', 'accessory'],
    ['脸', 'face'],
    ['脸部', 'face'],
    ['顔', 'face'],
    ['头', 'head'],
    ['头部', 'head'],
    ['頭', 'head'],
    ['脖子', 'neck'],
    ['首', 'neck'],
    ['身体', 'body'],
    ['躯干', 'body'],
    ['衣服', 'body'],
    ['体', 'body'],
    ['服', 'body'],
    ['左耳', 'ear_l'],
    ['右耳', 'ear_r'],
    ['尾巴', 'tail'],
    ['尻尾', 'tail'],
    ['左手', 'arm_l'],
    ['左臂', 'arm_l'],
    ['右手', 'arm_r'],
    ['右臂', 'arm_r'],
    ['左脚', 'leg_l'],
    ['左腿', 'leg_l'],
    ['右脚', 'leg_r'],
    ['右腿', 'leg_r'],
    ['front_hair', 'front_hair'],
    ['back_hair', 'back_hair'],
    ['eye_l', 'eye_l'],
    ['pupil_r', 'pupil_r']
  ]
  for (const [name, expected] of expectedRoles) {
    assert.equal(classifyLayerRole(name), expected, `expected "${name}" -> ${expected}`)
  }

  const layers = [
    { id: 'body_cjk', name: '身体', image: 'layers/body.png', x: 70, y: 140, width: 110, height: 100 },
    { id: 'face_cjk', name: '脸部', image: 'layers/face.png', x: 64, y: 40, width: 128, height: 120 },
    { id: 'blush', name: '腮红', image: 'layers/blush.png', x: 78, y: 95, width: 96, height: 32, blendMode: 'multiply', clippingBaseName: '脸部' },
    { id: 'eye_l_cjk', name: '左眼', image: 'layers/eye_l.png', x: 85, y: 80, width: 28, height: 22 },
    { id: 'pupil_l_cjk', name: '左瞳', image: 'layers/pupil_l.png', x: 92, y: 83, width: 14, height: 16, blendMode: 'screen', clippingBaseName: '左眼' },
    { id: 'hair_front_cjk', name: '前髪', image: 'layers/front_hair.png', x: 56, y: 24, width: 144, height: 70, blendMode: 'add' }
  ]

  const live2dRig = buildLive2DOpenRig({ layers, canvas: { width: 256, height: 256 } })
  assert.equal(validateRigDocument(live2dRig).ok, true)
  const blushPart = live2dRig.parts.find((p) => p.id === 'blush')
  const pupilPart = live2dRig.parts.find((p) => p.id === 'pupil_l_cjk')
  const hairPart = live2dRig.parts.find((p) => p.id === 'hair_front_cjk')
  assert.equal(blushPart.blendMode, 'multiply')
  assert.deepEqual(blushPart.clippingMask, ['face_cjk'])
  assert.equal(pupilPart.blendMode, 'screen')
  assert.deepEqual(pupilPart.clippingMask, ['eye_l_cjk'])
  assert.equal(hairPart.blendMode, 'add')
  assert.ok(live2dRig.physics.some((c) => c.partId === 'hair_front_cjk'))

  const spineRig = buildSkeletonSpineRig({ layers, canvas: { width: 256, height: 256 } })
  assert.equal(validateRigDocument(spineRig).ok, true)
  assert.equal(spineRig.parts.find((p) => p.id === 'blush').blendMode, 'multiply')
  assert.deepEqual(spineRig.parts.find((p) => p.id === 'blush').clippingMask, ['face_cjk'])
})
