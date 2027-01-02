const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')

const { validateRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
const { normalizePetPackManifest } = require('../../packages/shared/runtime/pet-pack-schema.cjs')
const { detectCommunityPetPack } = require('../../packages/shared/runtime/rig/pet-pack-importers.cjs')
const { parseSpineAtlas, importSpineToOpenRig } = require('../../packages/shared/runtime/rig/spine-importer.cjs')
const { STANDARD_LIVE2D_PARAMETERS, buildLive2DOpenRig, buildSkeletonSpineRig, classifyLayerRole, computeMultiCapsuleBoneWeights, createSubdividedGridMesh, inferLandmarksFromLayers, resolveRolePivot } = require('../../packages/shared/runtime/rig/auto-rigger.cjs')
const { computeAlphaOccupancyGrid } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/decompose-backends.cjs')
const { evaluateRigQa, rasterizeEvaluatedFrame } = require('../../packages/shared/runtime/rig/rig-qa.cjs')
const { createRigEvaluator, solveTwoBoneIk } = require('../../apps/desktop/src/stage/rig-evaluator.js')
const { createOpenRigStage } = require('../../apps/desktop/src/stage/open-rig-stage.js')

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

test('evaluateRigQa software rasterizes and passes all 16 automated QA gates with contact sheet PNG', async () => {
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
  assert.equal(qa.gates.length, 16)
  assert.equal(qa.metrics.poseSwitchOk, true)
  assert.equal(qa.metrics.cameraFramingOk, true)
  assert.equal(typeof qa.metrics.facingMirrorOk, 'boolean')
  assert.ok(Number.isFinite(qa.metrics.transitionMaxCentroidJump))
  assert.ok(Number.isFinite(qa.metrics.impulsePeakAngle))
  assert.ok(Number.isFinite(qa.metrics.impulseSettleRatio))
  assert.ok(Number.isFinite(qa.metrics.contourUtilization) && qa.metrics.contourUtilization > 0)
  assert.equal(qa.metrics.layeredBlendFinite, true)
  assert.ok(Number.isFinite(qa.metrics.layeredDiff) && qa.metrics.layeredDiff > 0)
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
  assert.equal(royalRes.interopReport.warnings.length, 0)

  // Verify evaluator honors stepped interpolation (rotate/scale/partOpacity) and cubic Bezier curveHandles (translate)
  const evaluator = createRigEvaluator(royalRes.rig)
  const stepEval = evaluator.step({ timeMs: 250, actionId: 'emote' })
  assert.ok(Math.abs(stepEval.bonesWorld.torso.matrix[0] - 1) < 1e-6)
  assert.ok(Math.abs(stepEval.bonesWorld.torso.matrix[1]) < 1e-6)
  assert.equal(stepEval.drawList.find((d) => d.id === 'aura_slot')?.opacity, 1)
  assert.ok(Math.abs(stepEval.bonesWorld.torso.x - 130.237) < 0.15)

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

test('auto-rigger supports expanded multilingual roles, 6x6 primary meshes, clipping masks, micro-expressions, and secondary physics', async () => {
  const paramIds = STANDARD_LIVE2D_PARAMETERS.map((p) => p.id)
  for (const id of ['ParamCheek', 'ParamEyeLSmile', 'ParamEyeRSmile', 'ParamBodyAngleZ']) {
    assert.ok(paramIds.includes(id), `missing parameter ${id}`)
  }

  const expandedRoles = [
    ['blush', 'blush'],
    ['cheek', 'blush'],
    ['shy', 'blush'],
    ['腮红', 'blush'],
    ['腮紅', 'blush'],
    ['脸红', 'blush'],
    ['臉紅', 'blush'],
    ['红晕', 'blush'],
    ['チーク', 'blush'],
    ['頬', 'blush'],
    ['eye_highlight_l', 'eye_highlight_l'],
    ['highlight_r', 'eye_highlight_r'],
    ['左眼高光', 'eye_highlight_l'],
    ['右目ハイライト', 'eye_highlight_r'],
    ['eyelash_l', 'eyelash_l'],
    ['lash_r', 'eyelash_r'],
    ['左睫毛', 'eyelash_l'],
    ['右まつ毛', 'eyelash_r'],
    ['eyelid_l', 'eyelid_l'],
    ['eyelid_r', 'eyelid_r'],
    ['左眼睑', 'eyelid_l'],
    ['右眼皮', 'eyelid_r'],
    ['左まぶた', 'eyelid_l'],
    ['mouth_inside', 'mouth_inside'],
    ['tongue', 'mouth_inside'],
    ['teeth', 'mouth_inside'],
    ['舌头', 'mouth_inside'],
    ['牙齿', 'mouth_inside'],
    ['口内', 'mouth_inside'],
    ['口腔', 'mouth_inside'],
    ['side_hair_l', 'hair_side_l'],
    ['sidelock_r', 'hair_side_r'],
    ['左鬓角', 'hair_side_l'],
    ['侧发R', 'hair_side_r'],
    ['側髪L', 'hair_side_l'],
    ['左横髪', 'hair_side_l'],
    ['もみあげR', 'hair_side_r'],
    ['ribbon', 'ribbon'],
    ['蝴蝶结', 'ribbon'],
    ['リボン', 'ribbon'],
    ['wing_l', 'wing'],
    ['翅膀', 'wing'],
    ['翼', 'wing'],
    ['hat', 'hat'],
    ['帽子', 'hat'],
    ['ハット', 'hat'],
    ['glasses', 'glasses'],
    ['眼镜', 'glasses'],
    ['メガネ', 'glasses'],
    ['face_glow', 'face'],
    ['右目_light', 'eye_r'],
    ['cape', 'cape'],
    ['pendant', 'accessory'],
    ['waving', 'accessory']
  ]
  for (const [name, expected] of expandedRoles) {
    assert.equal(classifyLayerRole(name), expected, `expected "${name}" -> ${expected}`)
  }

  const layers = [
    { id: 'wing', image: 'layers/wing.png', x: 24, y: 120, width: 64, height: 80 },
    { id: 'back_hair', image: 'layers/back_hair.png', x: 40, y: 20, width: 176, height: 180 },
    { id: 'body', image: 'layers/body.png', x: 72, y: 140, width: 112, height: 100 },
    { id: 'ribbon', image: 'layers/ribbon.png', x: 106, y: 148, width: 44, height: 28 },
    { id: 'face', image: 'layers/face.png', x: 68, y: 40, width: 120, height: 116 },
    { id: 'blush', image: 'layers/blush.png', x: 82, y: 98, width: 92, height: 24 },
    { id: 'mouth', image: 'layers/mouth.png', x: 110, y: 120, width: 36, height: 20 },
    { id: 'mouth_inside', image: 'layers/mouth_inside.png', x: 114, y: 123, width: 28, height: 14 },
    { id: 'eye_l', image: 'layers/eye_l.png', x: 88, y: 80, width: 28, height: 22 },
    { id: 'eye_highlight_l', image: 'layers/hl_l.png', x: 96, y: 83, width: 10, height: 10 },
    { id: 'eyelid_l', image: 'layers/lid_l.png', x: 86, y: 76, width: 32, height: 12 },
    { id: 'eyelash_l', image: 'layers/lash_l.png', x: 86, y: 76, width: 32, height: 10 },
    { id: 'eye_r', image: 'layers/eye_r.png', x: 140, y: 80, width: 28, height: 22 },
    { id: 'eye_highlight_r', image: 'layers/hl_r.png', x: 148, y: 83, width: 10, height: 10 },
    { id: 'eyelid_r', image: 'layers/lid_r.png', x: 138, y: 76, width: 32, height: 12 },
    { id: 'eyelash_r', image: 'layers/lash_r.png', x: 138, y: 76, width: 32, height: 10 },
    { id: 'hair_side_l', image: 'layers/side_l.png', x: 56, y: 60, width: 28, height: 96 },
    { id: 'hair_side_r', image: 'layers/side_r.png', x: 172, y: 60, width: 28, height: 96 },
    { id: 'front_hair', image: 'layers/front_hair.png', x: 58, y: 24, width: 140, height: 70 },
    { id: 'glasses', image: 'layers/glasses.png', x: 80, y: 76, width: 96, height: 28 },
    { id: 'hat', image: 'layers/hat.png', x: 64, y: 6, width: 128, height: 48 }
  ]

  const rig = buildLive2DOpenRig({ layers, canvas: { width: 256, height: 256 } })
  assert.equal(validateRigDocument(rig).ok, true)

  // Primary deformable layers get 6x6 mesh (49 verts, 72 tris); secondary/detail layers get 4x4 (25 verts, 32 tris)
  for (const primaryId of ['face', 'front_hair', 'back_hair', 'hair_side_l', 'hair_side_r', 'body']) {
    const part = rig.parts.find((p) => p.id === primaryId)
    assert.equal(part.mesh.vertices.length, 49 * 2, `${primaryId} should have 6x6 (49) vertices`)
    assert.equal(part.mesh.triangles.length, 72 * 3, `${primaryId} should have 6x6 (72) triangles`)
  }
  for (const detailId of ['eye_l', 'mouth', 'ribbon', 'glasses', 'hat']) {
    const part = rig.parts.find((p) => p.id === detailId)
    assert.equal(part.mesh.vertices.length, 25 * 2, `${detailId} should have 4x4 (25) vertices`)
    assert.equal(part.mesh.triangles.length, 32 * 3, `${detailId} should have 4x4 (32) triangles`)
  }

  // Auto clipping masks for eye highlights & mouth interior
  assert.deepEqual(rig.parts.find((p) => p.id === 'eye_highlight_l').clippingMask, ['eye_l'])
  assert.deepEqual(rig.parts.find((p) => p.id === 'eye_highlight_r').clippingMask, ['eye_r'])
  assert.deepEqual(rig.parts.find((p) => p.id === 'mouth_inside').clippingMask, ['mouth'])

  // Deformer bindings & blush expression wiring
  assert.ok(rig.parts.find((p) => p.id === 'eyelid_l').deformers.some((d) => d.parameterId === 'ParamEyeLOpen'))
  assert.ok(rig.parts.find((p) => p.id === 'eyelash_l').deformers.some((d) => d.parameterId === 'ParamEyeLSmile'))
  assert.ok(rig.parts.find((p) => p.id === 'blush').deformers.some((d) => d.parameterId === 'ParamCheek'))
  assert.ok(rig.parts.find((p) => p.id === 'body').deformers.some((d) => d.parameterId === 'ParamBodyAngleZ'))
  assert.equal(rig.parts.find((p) => p.id === 'blush').opacity, 0.25)
  assert.ok(rig.expressions.happy.partOpacity.blush > 0.5)
  assert.equal(rig.expressions.shy.partOpacity.blush, 1)
  assert.equal(rig.expressions.love.partOpacity.blush, 1)

  // Secondary multi-segment physics chains
  for (const chainId of ['hair_side_l', 'hair_side_r', 'ribbon', 'wing']) {
    const chain = rig.physics.find((c) => c.id === chainId)
    assert.ok(chain, `missing physics chain ${chainId}`)
    assert.ok(chain.segments >= 2)
  }

  // 7-gate QA passes on expanded role rig
  const partBuffers = {}
  for (const l of layers) {
    partBuffers[l.image] = await createSolidPartPng(l.width, l.height, { r: 160, g: 130, b: 190, alpha: 1 })
  }
  const qa = await evaluateRigQa({ rig, partBuffers, sampleSize: 96 })
  assert.equal(qa.ok, true, JSON.stringify(qa.gates))
})

test('rig evaluator implements multi-phase auto-blink with suppression, 2.5D head-to-body follow-through, and micro-expression coupling', () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 70, y: 140, width: 110, height: 100 },
      { id: 'face', image: 'layers/face.png', x: 70, y: 40, width: 116, height: 110 },
      { id: 'blush', image: 'layers/blush.png', x: 84, y: 95, width: 88, height: 24 },
      { id: 'eye_l', image: 'layers/eye_l.png', x: 88, y: 78, width: 26, height: 20 },
      { id: 'eye_r', image: 'layers/eye_r.png', x: 142, y: 78, width: 26, height: 20 },
      { id: 'hair_side_l', image: 'layers/side_l.png', x: 56, y: 60, width: 24, height: 80 }
    ],
    canvas: { width: 256, height: 256 }
  })
  rig.expressions.sleepy = {
    parameters: { ParamEyeLOpen: 0.1, ParamEyeROpen: 0.1 }
  }
  const evaluator = createRigEvaluator(rig)

  // Multi-phase blink schedule: open at t=0, smoothly fading around t=3010ms, closed at 3070ms, double-blink phase at 10790ms & 11115ms
  assert.equal(evaluator.step({ timeMs: 0, actionId: 'speaking' }).parameters.ParamEyeLOpen, 1)
  const midFade = evaluator.step({ timeMs: 3000, actionId: 'speaking' }).parameters.ParamEyeLOpen
  assert.ok(midFade > 0.05 && midFade < 0.95, `expected smooth blink fade, got ${midFade}`)
  assert.ok(evaluator.step({ timeMs: 3070, actionId: 'speaking' }).parameters.ParamEyeLOpen < 0.05)
  // Old uniform 4200ms period would blink at 4100ms; new varied schedule is open there (cycle 1 runs 3200..7600)
  assert.equal(evaluator.step({ timeMs: 4100, actionId: 'speaking' }).parameters.ParamEyeLOpen, 1)
  // Double-blink cycle
  assert.ok(evaluator.step({ timeMs: 10800, actionId: 'speaking' }).parameters.ParamEyeLOpen < 0.05)
  assert.ok(evaluator.step({ timeMs: 10975, actionId: 'speaking' }).parameters.ParamEyeLOpen > 0.9)
  assert.ok(evaluator.step({ timeMs: 11120, actionId: 'speaking' }).parameters.ParamEyeLOpen < 0.15)

  // Suppression by autoBlink=false and eye-closing expressions (<= 0.2)
  assert.equal(
    evaluator.step({ timeMs: 3070, actionId: 'speaking', autoBlink: false }).parameters.ParamEyeLOpen,
    1
  )
  assert.equal(
    evaluator.step({ timeMs: 3070, actionId: 'speaking', expression: 'sleepy' }).parameters.ParamEyeLOpen,
    0.1
  )

  // 2.5D head-to-body follow-through when not driven by active clip
  const follow = evaluator.step({
    timeMs: 0,
    actionId: 'speaking',
    lookAtX: 1,
    parameterOverrides: { ParamAngleZ: 10 }
  })
  assert.ok(Math.abs(follow.parameters.ParamBodyAngleX - follow.parameters.ParamAngleX * 0.25) < 1e-5)
  assert.ok(follow.parameters.ParamBodyAngleZ > 3)

  // Active clip driving ParamBodyAngleX takes precedence over follow-through
  const idleDriven = evaluator.step({ timeMs: 0, actionId: 'idle', lookAtX: 1 })
  assert.equal(idleDriven.parameters.ParamBodyAngleX, -2)

  // Micro-expression + blush + chest breath coupling
  const shyStep = evaluator.step({ timeMs: 826, actionId: 'speaking', expression: 'shy' })
  assert.equal(shyStep.parameters.ParamCheek, 0.95)
  assert.equal(shyStep.drawList.find((d) => d.id === 'blush').opacity, 1)
  assert.ok(shyStep.bonesWorld.torso.y < rig.bones[0].y - (rig.bones[0].y - (256 * 0.63)))

  const cheekOverride = evaluator.step({
    timeMs: 0,
    actionId: 'speaking',
    expression: 'normal',
    parameterOverrides: { ParamCheek: 0.88, ParamEyeLSmile: 0.9 }
  })
  assert.ok(cheekOverride.drawList.find((d) => d.id === 'blush').opacity >= 0.88)
  assert.ok(cheekOverride.parameters.ParamEyeLOpen < 0.8)
})

test('OpenRigStage exposes inspector controls and recovers WebGL2 context loss cleanly', async () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 70, y: 130, width: 110, height: 100 },
      { id: 'face', image: 'layers/face.png', x: 70, y: 40, width: 110, height: 100 },
      { id: 'hair_side_l', image: 'layers/side_l.png', x: 56, y: 50, width: 24, height: 80 }
    ],
    canvas: { width: 256, height: 256 }
  })

  const listeners = new Map()
  const glMetrics = {
    createProgram: 0,
    createBuffer: 0,
    texImage2D: 0,
    drawElements: 0,
    deleteProgram: 0,
    disabledCaps: []
  }
  let lostState = false
  const glCanvas = {
    width: 256,
    height: 256,
    style: {},
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name, fn) => {
      if (listeners.get(name) === fn) listeners.delete(name)
    },
    getContext: (type) => (type === 'webgl2' ? {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      TEXTURE_2D: 5,
      TEXTURE0: 6,
      TEXTURE_WRAP_S: 7,
      TEXTURE_WRAP_T: 8,
      TEXTURE_MIN_FILTER: 9,
      TEXTURE_MAG_FILTER: 10,
      CLAMP_TO_EDGE: 11,
      LINEAR: 12,
      RGBA: 13,
      UNSIGNED_BYTE: 14,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      ARRAY_BUFFER: 15,
      ELEMENT_ARRAY_BUFFER: 16,
      DYNAMIC_DRAW: 17,
      FLOAT: 18,
      UNSIGNED_SHORT: 19,
      TRIANGLES: 20,
      COLOR_BUFFER_BIT: 21,
      STENCIL_BUFFER_BIT: 22,
      BLEND: 23,
      STENCIL_TEST: 24,
      CULL_FACE: 0x0B44,
      ALWAYS: 25,
      EQUAL: 26,
      KEEP: 27,
      REPLACE: 28,
      FUNC_ADD: 29,
      SRC_ALPHA: 30,
      ONE_MINUS_SRC_ALPHA: 31,
      ONE: 32,
      DST_COLOR: 33,
      ONE_MINUS_SRC_COLOR: 34,
      isContextLost: () => lostState,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {},
      createProgram: () => { glMetrics.createProgram += 1; return {} },
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: () => { glMetrics.deleteProgram += 1 },
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      createBuffer: () => { glMetrics.createBuffer += 1; return {} },
      deleteBuffer: () => {},
      createTexture: () => ({}),
      deleteTexture: () => {},
      bindTexture: () => {},
      pixelStorei: () => {},
      texParameteri: () => {},
      texImage2D: () => { glMetrics.texImage2D += 1 },
      viewport: () => {},
      clearColor: () => {},
      clearStencil: () => {},
      clear: () => {},
      enable: () => {},
      disable: (cap) => { glMetrics.disabledCaps.push(cap) },
      colorMask: () => {},
      stencilFunc: () => {},
      stencilOp: () => {},
      blendEquation: () => {},
      blendFuncSeparate: () => {},
      useProgram: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      activeTexture: () => {},
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      drawElements: () => { glMetrics.drawElements += 1 }
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const stage = createOpenRigStage({
    canvas: glCanvas,
    loadImage: async () => ({ width: 80, height: 80 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'idle', model: { baseUrl: 'file:///pack/', rigData: rig } })
  assert.equal(glMetrics.createProgram, 1)
  assert.equal(glMetrics.texImage2D, 3)
  assert.ok(glMetrics.disabledCaps.includes(0x0B44), 'WebGL2 renderer must disable gl.CULL_FACE during render()')

  assert.equal(stage.setParameterOverride('ParamAngleX', 18), true)
  assert.equal(stage.setParameterOverride('ParamCheek', 0.7), true)
  stage.setRuntimeOptions({ autoBlink: false, physicsEnabled: false, lookAtEnabled: false, lipSyncEnabled: false })
  stage.setLookAt(1, -1)
  stage.setLipSync(0.9, 1000, 'a')
  stage.setPhysicsImpulse(20, 0)

  const inspector = stage.getInspectorState()
  assert.equal(inspector.rigType, 'live2d-open')
  assert.equal(inspector.currentAction, 'idle')
  assert.equal(inspector.currentExpression, 'normal')
  assert.deepEqual(inspector.parameterOverrides, { ParamAngleX: 18, ParamCheek: 0.7 })
  assert.deepEqual(inspector.runtimeOptions, {
    autoBlink: false,
    physicsEnabled: false,
    lookAtEnabled: false,
    lipSyncEnabled: false
  })
  assert.ok(inspector.expressions.includes('shy'))
  assert.ok(inspector.animations.includes('idle'))
  assert.ok(inspector.parameterIds.includes('ParamCheek'))

  const evalStep = stage.renderNow(Date.now() + 3070)
  assert.equal(evalStep.parameters.ParamAngleX, 18)
  assert.equal(evalStep.parameters.ParamEyeBallX, 0)
  assert.equal(evalStep.parameters.ParamMouthOpenY, 0)
  assert.equal(evalStep.parameters.ParamEyeLOpen, 1)
  assert.equal(evalStep.physicsState.hair_side_l.angle, 0)

  assert.equal(stage.clearParameterOverride('ParamAngleX'), true)
  assert.deepEqual(stage.getInspectorState().parameterOverrides, { ParamCheek: 0.7 })
  stage.clearParameterOverrides()
  assert.deepEqual(stage.getInspectorState().parameterOverrides, {})

  // Simulate WebGL2 context loss and restore
  assert.equal(listeners.has('webglcontextlost'), true)
  assert.equal(listeners.has('webglcontextrestored'), true)
  let defaultPrevented = false
  lostState = true
  listeners.get('webglcontextlost')({ preventDefault: () => { defaultPrevented = true } })
  assert.equal(defaultPrevented, true)

  const drawsBeforeLostRender = glMetrics.drawElements
  stage.renderNow(Date.now() + 3100)
  assert.equal(glMetrics.drawElements, drawsBeforeLostRender, 'must not draw while GL context is lost')

  lostState = false
  listeners.get('webglcontextrestored')()
  assert.equal(glMetrics.createProgram, 2, 'shader program must rebuild on context restore')
  assert.equal(glMetrics.createBuffer, 6, 'GL buffers must rebuild on context restore')
  assert.equal(glMetrics.texImage2D, 6, 'all textures must re-upload after context restore')
  assert.ok(glMetrics.drawElements > drawsBeforeLostRender, 'stage must render cleanly after context restore')

  stage.dispose()
  assert.equal(listeners.size, 0, 'dispose must remove WebGL context listeners')
})

test('OpenRigStage normalizes DOMHighResTimeStamp rAF ticks to Date.now() epoch so animation elapsed advances', async () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 70, y: 130, width: 110, height: 100 },
      { id: 'face', image: 'layers/face.png', x: 70, y: 40, width: 110, height: 100 }
    ],
    canvas: { width: 256, height: 256 }
  })

  const scheduledCallbacks = []
  const stepCalls = []
  const canvas2d = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: () => {},
      transform: () => {},
      drawImage: () => {}
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const stage = createOpenRigStage({
    canvas: canvas2d,
    evaluatorApi: {
      createRigEvaluator: (loadedRig) => {
        const inner = createRigEvaluator(loadedRig)
        return {
          ...inner,
          step: (args) => {
            stepCalls.push(args)
            return inner.step(args)
          }
        }
      }
    },
    loadImage: async () => ({ width: 100, height: 100 }),
    scheduleFrame: (cb) => {
      scheduledCallbacks.push(cb)
      return scheduledCallbacks.length
    },
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'idle', model: { baseUrl: 'file:///pack/', rigData: rig } })
  assert.equal(stepCalls.length, 1)
  assert.equal(stepCalls[0].timeMs, 0)
  assert.equal(scheduledCallbacks.length, 1)

  await new Promise((resolve) => setTimeout(resolve, 35))
  scheduledCallbacks[0](250)
  assert.equal(stepCalls.length, 2)
  assert.ok(stepCalls[1].timeMs > 0, `expected rAF tick(250) to advance elapsed time > 0, got ${stepCalls[1].timeMs}`)

  stage.dispose()
})

test('detectLive2DCubismDirectory maps all motions, expressions, hitAreas and validates against Pet Pack schema', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-cubism-importer-'))
  try {
    fs.mkdirSync(path.join(tmpDir, 'textures'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, 'Haru.moc3'), Buffer.from('MOC3'))
    fs.writeFileSync(path.join(tmpDir, 'textures/tex00.png'), Buffer.from('PNG'))
    const motions = {
      Idle: [{ File: 'motions/idle_00.motion3.json' }, { File: 'motions/idle_01.motion3.json' }],
      TapBody: [{ File: 'motions/tap_body.motion3.json' }],
      FlickHead: [{ File: 'motions/flick_head.motion3.json' }],
      'Wave Hello!': [{ File: 'motions/wave.motion3.json' }],
      '待机动作': [{ File: 'motions/cjk_1.motion3.json' }],
      '开心动作': [{ File: 'motions/cjk_2.motion3.json' }]
    }
    fs.writeFileSync(path.join(tmpDir, 'Haru.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: {
        Moc: 'Haru.moc3',
        Textures: ['textures/tex00.png'],
        Expressions: [
          { Name: 'Happy', File: 'expressions/happy.exp3.json' },
          { Name: 'Shy', File: 'expressions/shy.exp3.json' }
        ],
        Motions: motions
      },
      HitAreas: [
        { Id: 'HitAreaHead', Name: 'Head' },
        { Id: 'HitAreaBody', Name: 'Body' }
      ]
    }))

    const detected = detectCommunityPetPack(tmpDir)
    assert.equal(detected.detectedFormat, 'live2d-cubism-community')
    const normalized = normalizePetPackManifest(detected.manifest)
    assert.equal(normalized.renderMode, 'live2d-cubism')
    assert.equal(normalized.defaultAction, 'idle')
    assert.equal(normalized.clickAction, 'tapbody')
    assert.equal(normalized.actions.length, 6)
    assert.equal(new Set(normalized.actions.map((a) => a.id)).size, 6)
    assert.equal(normalized.actions.find((a) => a.id === 'idle').motionGroup, 'Idle')
    assert.equal(normalized.actions.find((a) => a.id === 'idle').loop, true)
    assert.equal(normalized.actions.find((a) => a.id === 'tapbody').kind, 'click')
    assert.equal(normalized.actions.find((a) => a.id === 'tapbody').motionIndex, 0)
    assert.deepEqual(normalized.model.expressionMap, {
      Happy: 'expressions/happy.exp3.json',
      Shy: 'expressions/shy.exp3.json'
    })
    assert.deepEqual(normalized.model.motionMap.Idle, [
      'motions/idle_00.motion3.json',
      'motions/idle_01.motion3.json'
    ])
    assert.deepEqual(normalized.model.hitAreaMap, {
      Head: 'HitAreaHead',
      Body: 'HitAreaBody'
    })
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('inferLandmarksFromLayers uses alphaBbox, honors explicit landmarks, and classifies chibi/standard/tall proportions', () => {
  // 1) alphaBbox shifts effective bounds inward from padded transparent layers + explicit overrides win
  const paddedLayers = [
    { id: 'face', x: 100, y: 20, width: 140, height: 140, alphaBbox: { x: 20, y: 10, width: 100, height: 100 } },
    { id: 'eye_l', x: 120, y: 50, width: 40, height: 30, alphaBbox: { x: 10, y: 5, width: 20, height: 16 } },
    { id: 'eye_r', x: 180, y: 50, width: 40, height: 30, alphaBbox: { x: 10, y: 5, width: 20, height: 16 } },
    { id: 'mouth', x: 150, y: 90, width: 40, height: 30, alphaBbox: { x: 10, y: 8, width: 20, height: 10 } },
    { id: 'body', x: 110, y: 130, width: 120, height: 140, alphaBbox: { x: 10, y: 10, width: 100, height: 110 } },
    { id: 'arm_l', x: 60, y: 135, width: 50, height: 100, alphaBbox: { x: 15, y: 10, width: 24, height: 80 } },
    { id: 'arm_r', x: 230, y: 135, width: 50, height: 100, alphaBbox: { x: 10, y: 10, width: 24, height: 80 } },
    { id: 'leg_l', x: 120, y: 245, width: 44, height: 105, alphaBbox: { x: 8, y: 5, width: 28, height: 95 } },
    { id: 'leg_r', x: 176, y: 245, width: 44, height: 105, alphaBbox: { x: 8, y: 5, width: 28, height: 95 } },
    { id: 'tail', x: 40, y: 210, width: 80, height: 60, alphaBbox: { x: 8, y: 10, width: 64, height: 40 } }
  ]
  const inferred = inferLandmarksFromLayers(paddedLayers, { width: 512, height: 512 }, { mouth: { x: 177, y: 107 } })
  for (const key of ['headCenter', 'eyeL', 'eyeR', 'mouth', 'neck', 'shoulderL', 'shoulderR', 'torsoCenter', 'pelvis', 'hipL', 'hipR', 'footL', 'footR', 'tailRoot']) {
    assert.ok(Number.isFinite(inferred[key]?.x) && Number.isFinite(inferred[key]?.y), `missing finite landmark ${key}`)
  }
  // Effective face rect: x=120..220, y=30..130 => center (170, 80)
  assert.equal(inferred.headCenter.x, 170)
  assert.equal(inferred.headCenter.y, 80)
  // Explicit landmark honored verbatim
  assert.deepEqual(inferred.mouth, { x: 177, y: 107 })
  // Effective leg_l bottom: 245 + 5 + 95 = 345 => footL near 337..345
  assert.ok(inferred.footL.y >= 335 && inferred.footL.y <= 345)
  // Effective head=100, charHeight=(345-30)=315 -> 0.317, torso=110 > 95 -> standard
  assert.equal(inferred.proportionClass, 'standard')

  // 2) Chibi proportionClass (head/char >= 0.42 or torso <= head * 0.95)
  const chibi = inferLandmarksFromLayers([
    { id: 'face', x: 120, y: 40, width: 160, height: 150 },
    { id: 'body', x: 140, y: 185, width: 120, height: 110 },
    { id: 'leg_l', x: 150, y: 285, width: 40, height: 65 }
  ], { width: 512, height: 512 })
  assert.equal(chibi.proportionClass, 'chibi')

  // 3) Tall proportionClass (head/char <= 0.25)
  const tall = inferLandmarksFromLayers([
    { id: 'face', x: 210, y: 20, width: 80, height: 80 },
    { id: 'body', x: 190, y: 100, width: 120, height: 150 },
    { id: 'leg_l', x: 195, y: 245, width: 45, height: 175 }
  ], { width: 512, height: 512 })
  assert.equal(tall.proportionClass, 'tall')
})

test('resolveRolePivot preserves partTop/partLeft invariant while rotating around anatomical root anchors', () => {
  for (const topRole of ['front_hair', 'back_hair', 'hair_side_l', 'hair_side_r', 'ribbon', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'hat']) {
    const p = resolveRolePivot(topRole)
    assert.equal(p.pivotX, 0.5, `${topRole} pivotX`)
    assert.ok(p.pivotY >= 0.12 && p.pivotY <= 0.20, `${topRole} pivotY=${p.pivotY}`)
  }
  assert.deepEqual(resolveRolePivot('ear_l'), { pivotX: 0.65, pivotY: 0.85 })
  assert.deepEqual(resolveRolePivot('ear_r'), { pivotX: 0.35, pivotY: 0.85 })
  assert.deepEqual(resolveRolePivot('wing'), { pivotX: 0.18, pivotY: 0.35 })
  assert.deepEqual(resolveRolePivot('wing', { layer: { x: 40, width: 60 }, landmarks: { torsoCenter: { x: 256, y: 300 } } }), { pivotX: 0.82, pivotY: 0.35 })
  assert.deepEqual(resolveRolePivot('tail'), { pivotX: 0.85, pivotY: 0.55 })
  assert.deepEqual(resolveRolePivot('face'), { pivotX: 0.5, pivotY: 0.5 })

  const layers = [
    { id: 'body', image: 'layers/body.png', x: 180, y: 200, width: 140, height: 140 },
    { id: 'face', image: 'layers/face.png', x: 190, y: 80, width: 120, height: 120 },
    { id: 'front_hair', image: 'layers/front_hair.png', x: 170, y: 60, width: 160, height: 80 },
    { id: 'ear_l', image: 'layers/ear_l.png', x: 160, y: 30, width: 50, height: 60 },
    { id: 'tail', image: 'layers/tail.png', x: 90, y: 260, width: 100, height: 80 }
  ]
  for (const rig of [
    buildLive2DOpenRig({ layers, canvas: { width: 512, height: 512 } }),
    buildSkeletonSpineRig({ layers, canvas: { width: 512, height: 512 } })
  ]) {
    const hair = rig.parts.find((p) => p.id === 'front_hair')
    assert.ok(hair.pivotY <= 0.2)
    assert.ok(Math.abs((hair.x - hair.pivotX * hair.width) - 170) < 1e-6)
    assert.ok(Math.abs((hair.y - hair.pivotY * hair.height) - 60) < 1e-6)

    const earL = rig.parts.find((p) => p.id === 'ear_l')
    assert.equal(earL.pivotX, 0.65)
    assert.equal(earL.pivotY, 0.85)
    assert.ok(Math.abs((earL.x - earL.pivotX * earL.width) - 160) < 1e-6)
    assert.ok(Math.abs((earL.y - earL.pivotY * earL.height) - 30) < 1e-6)

    const tail = rig.parts.find((p) => p.id === 'tail')
    assert.equal(tail.pivotX, 0.85)
    assert.equal(tail.pivotY, 0.55)
    assert.ok(Math.abs((tail.x - tail.pivotX * tail.width) - 90) < 1e-6)
    assert.ok(Math.abs((tail.y - tail.pivotY * tail.height) - 260) < 1e-6)
  }

  // Verify evaluator neutral position invariance and root-pivot rotation behavior
  const l2dRig = buildLive2DOpenRig({ layers, canvas: { width: 512, height: 512 } })
  const evaluator = createRigEvaluator(l2dRig)
  const neutral = evaluator.step({ timeMs: 0, actionId: 'idle', autoBlink: false, physicsEnabled: false })
  const neutralHair = neutral.drawList.find((d) => d.id === 'front_hair')
  assert.ok(Math.abs(neutralHair.vertices[0] - 170) < 1e-3)
  assert.ok(Math.abs(neutralHair.vertices[1] - 60) < 1e-3)
})

test('buildSkeletonSpineRig uses capsule LBS weights, finite 2-bone leg IK, and multi-phase locomotion + interaction clips', () => {
  const layers = [
    { id: 'tail', image: 'layers/tail.png', x: 100, y: 270, width: 90, height: 80 },
    { id: 'leg_l', image: 'layers/leg_l.png', x: 196, y: 340, width: 44, height: 110 },
    { id: 'leg_r', image: 'layers/leg_r.png', x: 272, y: 340, width: 44, height: 110 },
    { id: 'body', image: 'layers/body.png', x: 180, y: 210, width: 152, height: 144 },
    { id: 'arm_l', image: 'layers/arm_l.png', x: 140, y: 218, width: 46, height: 104 },
    { id: 'arm_r', image: 'layers/arm_r.png', x: 326, y: 218, width: 46, height: 104 },
    { id: 'ear_l', image: 'layers/ear_l.png', x: 164, y: 40, width: 50, height: 64 },
    { id: 'ear_r', image: 'layers/ear_r.png', x: 298, y: 40, width: 50, height: 64 },
    { id: 'face', image: 'layers/face.png', x: 176, y: 74, width: 160, height: 144 },
    { id: 'eye_l', image: 'layers/eye_l.png', x: 200, y: 128, width: 38, height: 28 },
    { id: 'eye_r', image: 'layers/eye_r.png', x: 274, y: 128, width: 38, height: 28 },
    { id: 'mouth', image: 'layers/mouth.png', x: 236, y: 176, width: 40, height: 24 },
    { id: 'front_hair', image: 'layers/front_hair.png', x: 168, y: 60, width: 176, height: 84 }
  ]

  const spineRig = buildSkeletonSpineRig({ layers, canvas: { width: 512, height: 512 } })
  const l2dRig = buildLive2DOpenRig({ layers, canvas: { width: 512, height: 512 } })
  assert.equal(validateRigDocument(spineRig).ok, true)
  assert.equal(validateRigDocument(l2dRig).ok, true)
  assert.equal(Object.hasOwn(spineRig, 'proportionClass'), false)

  // Capsule LBS weights on leg_l transition smoothly from thigh_l (top) to shin_l (bottom)
  const legL = spineRig.parts.find((p) => p.id === 'leg_l')
  const topThighWeight = legL.mesh.boneWeights[0].find((w) => w.boneId === 'thigh_l').weight
  const botThighWeight = legL.mesh.boneWeights[legL.mesh.boneWeights.length - 1].find((w) => w.boneId === 'thigh_l').weight
  const botShinWeight = legL.mesh.boneWeights[legL.mesh.boneWeights.length - 1].find((w) => w.boneId === 'shin_l').weight
  assert.ok(topThighWeight > 0.7, `expected top vertex weighted to thigh_l, got ${topThighWeight}`)
  assert.ok(botShinWeight > 0.7, `expected bottom vertex weighted to shin_l, got ${botShinWeight}`)
  assert.ok(topThighWeight > botThighWeight)
  for (const infs of legL.mesh.boneWeights) {
    const sum = infs.reduce((s, e) => s + e.weight, 0)
    assert.ok(Math.abs(sum - 1) < 1e-6)
  }

  // 2-bone leg IK constraints configured with mix: 0.35 and foot targets
  assert.equal(spineRig.ikConstraints.length, 2)
  for (const ik of spineRig.ikConstraints) {
    assert.equal(ik.mix, 0.35)
    assert.ok(Number.isFinite(ik.targetX) && Number.isFinite(ik.targetY))
    assert.ok(ik.targetY > 400)
  }

  // Both rigs have upgraded multi-phase clips & desktop interaction clips + expressions
  for (const rig of [spineRig, l2dRig]) {
    for (const clipId of ['walking', 'running-right', 'running-left', 'jumping', 'petted', 'dragged', 'sleepy']) {
      assert.ok(rig.animations[clipId], `${rig.rigType} missing clip ${clipId}`)
    }
    assert.ok(rig.expressions.petted, `${rig.rigType} missing petted expression`)
    assert.ok(rig.expressions.sleepy, `${rig.rigType} missing sleepy expression`)
    assert.ok(rig.animations.jumping.durationMs >= 900)
  }
  assert.ok(spineRig.animations.walking.bones.shin_l, 'walking should drive shin follow-through')
  assert.ok(spineRig.animations.walking.bones.forearm_l, 'walking should drive forearm follow-through')
  assert.ok(spineRig.animations.walking.bones.pelvis.translate.length >= 5, 'walking should have double-bounce pelvis')
  assert.ok(spineRig.animations.jumping.bones.pelvis.translate.length >= 5, 'jumping should have 4+ phase keyframes')

  const evaluator = createRigEvaluator(spineRig)
  for (const actionId of ['idle', 'walking', 'running-right', 'running-left', 'jumping', 'petted', 'dragged', 'sleepy']) {
    for (const timeMs of [0, 180, 420, 520, 820]) {
      const step = evaluator.step({ timeMs, dtMs: 16.67, actionId })
      for (const bw of Object.values(step.bonesWorld)) {
        assert.ok(Number.isFinite(bw.x) && Number.isFinite(bw.y), `non-finite bone during ${actionId}@${timeMs}`)
      }
      for (const item of step.drawList) {
        for (let i = 0; i < item.vertices.length; i += 1) {
          assert.ok(Number.isFinite(item.vertices[i]), `non-finite vertex in ${item.id} during ${actionId}@${timeMs}`)
        }
      }
    }
  }
})

test('importSpineToOpenRig parses shear bone tracks, events, drawOrder, and deform timelines with interopReport counts', () => {
  const atlasText = [
    '',
    'hero.png',
    'size: 256, 256',
    'body',
    '  xy: 0, 0',
    '  size: 80, 100',
    'cape',
    '  xy: 80, 0',
    '  size: 64, 80'
  ].join('\n')

  const skel = {
    skeleton: { spine: '4.1.20', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'torso', parent: 'root', y: 40, length: 60 },
      { name: 'cape_bone', parent: 'torso', x: -20, length: 48 }
    ],
    slots: [
      { name: 'body_slot', bone: 'torso', attachment: 'body' },
      { name: 'cape_slot', bone: 'cape_bone', attachment: 'cape' }
    ],
    skins: [{
      name: 'default',
      attachments: {
        body_slot: { body: { width: 80, height: 100 } },
        cape_slot: {
          cape: {
            type: 'mesh',
            uvs: [0, 0, 1, 0, 1, 1, 0, 1],
            triangles: [0, 1, 2, 0, 2, 3],
            vertices: [-30, 40, 30, 40, 30, -40, -30, -40]
          }
        }
      }
    }],
    animations: {
      dash: {
        bones: {
          torso: {
            rotate: [{ time: 0, value: 0 }, { time: 0.4, value: -12 }],
            shear: [
              { time: 0, x: 0, y: 0, curve: [0.2, 0, 0.8, 1] },
              { time: 0.4, x: 14, y: -4 }
            ]
          }
        },
        events: [
          { time: 0.15, name: 'footstep', int: 1, float: 0.5, string: 'left' },
          { time: 0.35, name: 'whoosh' }
        ],
        drawOrder: [
          { time: 0, offsets: [] },
          { time: 0.25, offsets: [{ slot: 'cape_slot', offset: 1 }] }
        ],
        deform: {
          default: {
            cape_slot: {
              cape: [
                { time: 0, offset: 0, vertices: [0, 0, 0, 0] },
                { time: 0.4, offset: 2, vertices: [4, -2, 6, -3], curve: 'stepped' }
              ]
            },
            missing_slot: {
              ghost: [{ time: 0, vertices: [1, 2] }]
            }
          }
        }
      }
    }
  }

  const { rig, interopReport } = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(rig).ok, true)
  assert.equal(interopReport.shearTimelinesCount, 1)
  assert.equal(interopReport.eventsCount, 2)
  assert.equal(interopReport.drawOrderTimelinesCount, 1)
  assert.equal(interopReport.deformTimelinesCount, 1)
  assert.ok(interopReport.warnings.some((w) => /missing_slot/.test(w)))

  const dash = rig.animations.dash
  assert.equal(dash.bones.torso.shear.length, 2)
  assert.equal(dash.bones.torso.shear[0].interpolation, 'ease-in-out')
  assert.equal(dash.bones.torso.shear[1].x, 14)
  assert.equal(dash.bones.torso.shear[1].y, -4)
  assert.equal(dash.events.length, 2)
  assert.equal(dash.events[0].name, 'footstep')
  assert.equal(dash.events[0].int, 1)
  assert.equal(dash.events[0].string, 'left')
  assert.equal(dash.drawOrder.length, 2)
  assert.deepEqual(dash.drawOrder[1].offsets, [{ slot: 'cape_slot', offset: 1 }])
  assert.equal(dash.deform.default.cape_slot.cape[1].interpolation, 'step')
  assert.deepEqual(dash.deform.default.cape_slot.cape[1].vertices, [4, -2, 6, -3])
})

test('rig-qa rasterizer performs bilinear interpolation and reports locomotionDiff, proportionClass, and pivotsConfigured', async () => {
  // 2x2 black/white checkerboard texture upsampled to 32x32 should produce smooth intermediate grays
  const checkerBuf = await sharp(Buffer.from([
    0, 0, 0, 255,       255, 255, 255, 255,
    255, 255, 255, 255, 0, 0, 0, 255
  ]), { raw: { width: 2, height: 2, channels: 4 } }).png().toBuffer()

  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'face', image: 'layers/checker.png', x: 0, y: 0, width: 32, height: 32 }
    ],
    canvas: { width: 128, height: 128 }
  })
  rig.parts[0].mesh = {
    vertices: [0, 0, 128, 0, 128, 128, 0, 128],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    triangles: [0, 1, 2, 0, 2, 3]
  }
  const evaluated = createRigEvaluator(rig).step({ timeMs: 0, actionId: 'idle', autoBlink: false, physicsEnabled: false })
  const rgba = rasterizeEvaluatedFrame({
    evaluated,
    decodedParts: {
      'layers/checker.png': {
        width: 2,
        height: 2,
        data: Buffer.from([
          0, 0, 0, 255,       255, 255, 255, 255,
          255, 255, 255, 255, 0, 0, 0, 255
        ])
      }
    },
    width: 32,
    height: 32
  })
  let midGrayPixels = 0
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] > 20 && rgba[i] < 235) midGrayPixels += 1
  }
  assert.ok(midGrayPixels > 200, `expected smooth bilinear grays, got ${midGrayPixels}`)

  const spineLayers = [
    { id: 'body', image: 'layers/body.png', x: 96, y: 120, width: 64, height: 70 },
    { id: 'face', image: 'layers/face.png', x: 90, y: 40, width: 76, height: 76 },
    { id: 'front_hair', image: 'layers/front_hair.png', x: 84, y: 28, width: 88, height: 48 },
    { id: 'leg_l', image: 'layers/leg_l.png', x: 102, y: 185, width: 22, height: 50 },
    { id: 'leg_r', image: 'layers/leg_r.png', x: 132, y: 185, width: 22, height: 50 }
  ]
  const partBuffers = {
    'layers/body.png': await createSolidPartPng(64, 70, { r: 80, g: 140, b: 200, alpha: 1 }),
    'layers/face.png': await createSolidPartPng(76, 76, { r: 255, g: 220, b: 195, alpha: 1 }),
    'layers/front_hair.png': await createSolidPartPng(88, 48, { r: 95, g: 70, b: 130, alpha: 1 }),
    'layers/leg_l.png': await createSolidPartPng(22, 50, { r: 70, g: 90, b: 140, alpha: 1 }),
    'layers/leg_r.png': await createSolidPartPng(22, 50, { r: 70, g: 90, b: 140, alpha: 1 })
  }
  assert.ok(Buffer.isBuffer(checkerBuf))
  const spineRig = buildSkeletonSpineRig({ layers: spineLayers, canvas: { width: 256, height: 256 } })
  const qa = await evaluateRigQa({ rig: spineRig, partBuffers, sampleSize: 96 })
  assert.equal(qa.ok, true, JSON.stringify(qa.gates))
  assert.deepEqual(
    qa.gates.map((g) => g.id),
    [
      'schema-valid',
      'mesh-integrity',
      'alpha-coverage',
      'motion-distinctness',
      'physics-stability',
      'ik-validity',
      'hit-areas-valid',
      'facing-mirror-symmetry',
      'curve-transition-smoothness',
      'secondary-motion-response',
      'mesh-contour-efficiency',
      'layered-blend-stability',
      'keyform-2d-continuity',
      'viseme-lip-sync-articulation',
      'part-opacity-and-pose-switching',
      'camera-framing-bounds-integrity'
    ]
  )
  assert.ok(Number.isFinite(qa.metrics.locomotionDiff) && qa.metrics.locomotionDiff > 0.002)
  assert.ok(['chibi', 'standard', 'tall'].includes(qa.metrics.proportionClass))
  assert.ok(qa.metrics.pivotsConfigured >= 3)
  assert.equal(qa.metrics.facingMirrorOk, true)
  assert.ok(Number.isFinite(qa.metrics.transitionMaxCentroidJump))
  assert.ok(Number.isFinite(qa.metrics.impulsePeakAngle) && qa.metrics.impulsePeakAngle > 0.05)
  assert.ok(Number.isFinite(qa.metrics.impulseSettleRatio))
})

test('rig-schema Wave 20 preserves interpolations, bone shear, physics boneIds, and hitArea partIds/reaction cleanly', () => {
  const base = buildLive2DOpenRig({
    layers: [
      { id: 'face', image: 'layers/face.png', x: 60, y: 40, width: 120, height: 120 },
      { id: 'body', image: 'layers/body.png', x: 70, y: 150, width: 100, height: 96 }
    ],
    canvas: { width: 256, height: 256 }
  })

  // Without shear keys, normalized bones must not gain extra shear properties
  for (const bone of base.bones) {
    assert.equal(Object.hasOwn(bone, 'shearX'), false)
    assert.equal(Object.hasOwn(bone, 'shearY'), false)
  }

  for (const interp of ['linear', 'ease-in-out', 'ease-in', 'ease-out', 'step', 'bezier']) {
    const copy = structuredClone(base)
    copy.animations.idle.interpolation = interp
    assert.equal(validateRigDocument(copy).ok, true, `expected interpolation "${interp}" to validate`)
  }

  const enriched = structuredClone(base)
  enriched.bones[1].shearX = 12.5
  enriched.bones[1].shearY = -4
  enriched.bones[2].shearX = 0
  enriched.physics = [
    {
      id: 'chain_a',
      boneId: 'torso',
      boneIds: ['torso', 'head', 'torso'],
      inputParams: [{ id: 'ParamAngleX', weight: 0.5 }],
      segments: 2
    },
    {
      id: 'chain_empty',
      boneId: 'head',
      boneIds: [],
      inputParams: [{ id: 'ParamAngleX', weight: 0.3 }],
      segments: 1
    }
  ]
  enriched.hitAreas = [
    {
      id: 'head',
      x: 50,
      y: 30,
      width: 140,
      height: 130,
      boneId: 'head',
      partIds: [' face ', 'face', 'head'],
      reaction: { actionId: ' curious ', expression: ' curious ' }
    },
    {
      id: 'body',
      x: 60,
      y: 140,
      width: 120,
      height: 100,
      boneId: 'torso',
      partIds: []
    }
  ]

  const validated = validateRigDocument(enriched)
  assert.equal(validated.ok, true, JSON.stringify(validated.errors))
  assert.equal(validated.rig.bones[1].shearX, 12.5)
  assert.equal(validated.rig.bones[1].shearY, -4)
  assert.equal(Object.hasOwn(validated.rig.bones[2], 'shearX'), false)
  assert.deepEqual(validated.rig.physics[0].boneIds, ['torso', 'head'])
  assert.equal(Object.hasOwn(validated.rig.physics[1], 'boneIds'), false)
  assert.deepEqual(validated.rig.hitAreas[0].partIds, ['face', 'head'])
  assert.deepEqual(validated.rig.hitAreas[0].reaction, { actionId: 'curious', expression: 'curious' })
  assert.equal(Object.hasOwn(validated.rig.hitAreas[1], 'partIds'), false)
  assert.equal(Object.hasOwn(validated.rig.hitAreas[1], 'reaction'), false)

  const badPhysicsBoneIds = structuredClone(base)
  badPhysicsBoneIds.physics = [{ id: 'bad', boneIds: ['missing_bone'], inputParams: [] }]
  assert.equal(validateRigDocument(badPhysicsBoneIds).ok, false)

  const badHitAreaPartIds = structuredClone(base)
  badHitAreaPartIds.hitAreas[0].partIds = ['']
  assert.equal(validateRigDocument(badHitAreaPartIds).ok, false)

  const badHitAreaReaction = structuredClone(base)
  badHitAreaReaction.hitAreas[0].reaction = { actionId: '   ' }
  assert.equal(validateRigDocument(badHitAreaReaction).ok, false)
})

test('auto-rigger builds adaptive grid meshes, secondary appendage warp grids, tail boneIds, hitArea partIds, companion clips, and curveHandles', () => {
  const uniformMesh = createSubdividedGridMesh({ x: 0, y: 0, width: 100, height: 100, cols: 6, rows: 6, densityProfile: 'uniform' })
  const jointMesh = createSubdividedGridMesh({ x: 0, y: 0, width: 100, height: 100, cols: 6, rows: 6, densityProfile: 'joint-dense' })
  const pendulumMesh = createSubdividedGridMesh({ x: 0, y: 0, width: 100, height: 100, cols: 6, rows: 6, densityProfile: 'vertical-pendulum' })

  // Boundary preservation & monotonicity
  assert.equal(jointMesh.uvs[0], 0)
  assert.equal(jointMesh.uvs[1], 0)
  assert.equal(jointMesh.uvs[6 * 2], 1)
  assert.equal(jointMesh.uvs[(6 * 7) * 2 + 1], 1)
  for (let c = 1; c <= 6; c += 1) {
    assert.ok(jointMesh.uvs[c * 2] > jointMesh.uvs[(c - 1) * 2], 'joint-dense u must be strictly increasing')
    assert.ok(pendulumMesh.uvs[(c * 7) * 2 + 1] > pendulumMesh.uvs[((c - 1) * 7) * 2 + 1], 'vertical-pendulum v must be strictly increasing')
    assert.equal(pendulumMesh.uvs[c * 2], uniformMesh.uvs[c * 2], 'vertical-pendulum keeps linear u')
  }
  const jointCenterGap = jointMesh.uvs[3 * 2] - jointMesh.uvs[2 * 2]
  const jointEdgeGap = jointMesh.uvs[1 * 2] - jointMesh.uvs[0]
  assert.ok(jointCenterGap < jointEdgeGap, `expected denser rings near center (${jointCenterGap} < ${jointEdgeGap})`)
  const pendulumTipGap = pendulumMesh.uvs[(6 * 7) * 2 + 1] - pendulumMesh.uvs[(5 * 7) * 2 + 1]
  const pendulumRootGap = pendulumMesh.uvs[(1 * 7) * 2 + 1] - pendulumMesh.uvs[1]
  assert.ok(pendulumTipGap < pendulumRootGap, `expected denser rows near tip (${pendulumTipGap} < ${pendulumRootGap})`)

  const layers = [
    { id: 'tail', image: 'layers/tail.png', x: 100, y: 270, width: 90, height: 80 },
    { id: 'wing', image: 'layers/wing.png', x: 80, y: 190, width: 70, height: 90 },
    { id: 'leg_l', image: 'layers/leg_l.png', x: 196, y: 340, width: 44, height: 110 },
    { id: 'leg_r', image: 'layers/leg_r.png', x: 272, y: 340, width: 44, height: 110 },
    { id: 'body', image: 'layers/body.png', x: 180, y: 210, width: 152, height: 144 },
    { id: 'ribbon', image: 'layers/ribbon.png', x: 232, y: 222, width: 48, height: 30 },
    { id: 'arm_l', image: 'layers/arm_l.png', x: 140, y: 218, width: 46, height: 104 },
    { id: 'arm_r', image: 'layers/arm_r.png', x: 326, y: 218, width: 46, height: 104 },
    { id: 'ear_l', image: 'layers/ear_l.png', x: 164, y: 40, width: 50, height: 64 },
    { id: 'ear_r', image: 'layers/ear_r.png', x: 298, y: 40, width: 50, height: 64 },
    { id: 'face', image: 'layers/face.png', x: 176, y: 74, width: 160, height: 144 },
    { id: 'front_hair', image: 'layers/front_hair.png', x: 168, y: 60, width: 176, height: 84 }
  ]

  const l2dRig = buildLive2DOpenRig({ layers, canvas: { width: 512, height: 512 } })
  const spineRig = buildSkeletonSpineRig({ layers, canvas: { width: 512, height: 512 } })

  for (const rig of [l2dRig, spineRig]) {
    assert.equal(validateRigDocument(rig).ok, true)

    // Secondary appendage warp grids
    const earL = rig.parts.find((p) => p.id === 'ear_l')
    for (const pid of ['ParamAngleY', 'ParamAngleZ', 'ParamBodyAngleX']) {
      const def = earL.deformers.find((d) => d.parameterId === pid)
      assert.ok(def && def.points.some((pt) => pt.warpGrid), `${rig.rigType} ear_l missing warpGrid on ${pid}`)
    }
    const tailPart = rig.parts.find((p) => p.id === 'tail')
    assert.ok(tailPart.deformers.find((d) => d.parameterId === 'ParamBodyAngleX')?.points.some((pt) => pt.warpGrid))
    const wingPart = rig.parts.find((p) => p.id === 'wing')
    assert.ok(wingPart.deformers.find((d) => d.parameterId === 'ParamBreath')?.points.some((pt) => pt.warpGrid))
    assert.ok(wingPart.deformers.find((d) => d.parameterId === 'ParamAngleY')?.points.some((pt) => pt.warpGrid))
    const ribbonPart = rig.parts.find((p) => p.id === 'ribbon')
    assert.ok(ribbonPart.deformers.find((d) => d.parameterId === 'ParamHairFront')?.points.some((pt) => pt.warpGrid))

    // HitAreas include partIds matching head/body roles
    const headHit = rig.hitAreas.find((h) => h.id === 'head')
    const bodyHit = rig.hitAreas.find((h) => h.id === 'body')
    assert.ok(headHit.partIds.includes('face') && headHit.partIds.includes('ear_l'))
    assert.ok(bodyHit.partIds.includes('body') && bodyHit.partIds.includes('tail') && bodyHit.partIds.includes('wing'))

    // New Wave 20 expressions and animations
    assert.ok(rig.expressions.dizzy && rig.expressions.curious)
    for (const clipId of ['dizzy', 'curious', 'stretch', 'nod']) {
      const clip = rig.animations[clipId]
      assert.ok(clip, `${rig.rigType} missing clip ${clipId}`)
      assert.ok(clip.fadeInMs > 0 && clip.fadeOutMs > 0)
    }

    // Existing clips enriched with normalized curveHandles
    for (const clipId of ['jumping', 'walking', 'running-right', 'running-left', 'petted', 'waving', 'happy']) {
      const clip = rig.animations[clipId]
      const paramTracks = Object.values(clip.parameters || {})
      const boneTracks = Object.values(clip.bones || {}).flatMap((b) => Object.values(b))
      const allKfs = [...paramTracks, ...boneTracks].flat()
      assert.ok(allKfs.some((kf) => Array.isArray(kf.curveHandles) && kf.curveHandles.length === 4), `${rig.rigType} ${clipId} missing curveHandles`)
    }

    // Evaluator runs cleanly on all 4 new animations
    const evaluator = createRigEvaluator(rig)
    for (const clipId of ['dizzy', 'curious', 'stretch', 'nod']) {
      const res = evaluator.step({ timeMs: 320, dtMs: 16.67, actionId: clipId })
      for (const item of res.drawList) {
        assert.ok(item.vertices.every(Number.isFinite), `${rig.rigType} ${clipId} emitted non-finite vertex`)
      }
    }
  }

  // Spine-specific multi-bone tail_spring & shear tracks
  const tailSpring = spineRig.physics.find((c) => c.id === 'tail_spring')
  assert.deepEqual(tailSpring.boneIds, ['tail_0', 'tail_1'])
  assert.ok(Array.isArray(spineRig.animations['running-right'].bones.torso.shear))
  assert.ok(Array.isArray(spineRig.animations['running-left'].bones.torso.shear))
  assert.ok(Array.isArray(spineRig.animations.jumping.bones.pelvis.shear))

  // Head-only rig omits empty body partIds gracefully
  const headOnly = buildLive2DOpenRig({
    layers: [{ id: 'face', image: 'layers/face.png', x: 60, y: 40, width: 120, height: 120 }],
    canvas: { width: 256, height: 256 }
  })
  assert.deepEqual(headOnly.hitAreas.find((h) => h.id === 'head').partIds, ['face'])
  assert.equal(Object.hasOwn(headOnly.hitAreas.find((h) => h.id === 'body'), 'partIds'), false)
})

test('importSpineToOpenRig preserves bone shearX/shearY and composes accurate bind world matrices', () => {
  const atlasText = [
    '',
    'hero.png',
    'size: 256, 256',
    'blade',
    '  xy: 0, 0',
    '  size: 40, 80'
  ].join('\n')

  const skel = {
    skeleton: { spine: '4.1.24', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'torso', parent: 'root', y: 40, rotation: 10, shearX: 15, shearY: -6, length: 60 }
    ],
    slots: [
      { name: 'blade_slot', bone: 'torso', attachment: 'blade' }
    ],
    skins: [{
      name: 'default',
      attachments: {
        blade_slot: {
          blade: { type: 'region', x: 20, y: 10, width: 40, height: 80 }
        }
      }
    }],
    animations: {
      idle: { bones: { torso: { rotate: [{ time: 0, value: 0 }] } } }
    }
  }

  const { rig } = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(rig).ok, true)
  const rootBone = rig.bones.find((b) => b.id === 'root')
  const torsoBone = rig.bones.find((b) => b.id === 'torso')
  assert.equal(Object.hasOwn(rootBone, 'shearX'), false)
  assert.equal(torsoBone.shearX, 15)
  assert.equal(torsoBone.shearY, -6)

  // Verify bind world matrix alignment at neutral pose against expected sheared coordinates
  const rx = (torsoBone.rotation + torsoBone.shearX) * Math.PI / 180
  const ry = (torsoBone.rotation + torsoBone.shearY) * Math.PI / 180
  const bladePart = rig.parts.find((p) => p.id === 'blade_slot')
  const p0x = rootBone.x + torsoBone.x + Math.cos(rx) * 0 + -Math.sin(ry) * (-50)
  const p0y = rootBone.y + torsoBone.y + Math.sin(rx) * 0 + Math.cos(ry) * (-50)
  assert.ok(Math.abs(bladePart.mesh.vertices[0] - p0x) < 1e-4)
  assert.ok(Math.abs(bladePart.mesh.vertices[1] - p0y) < 1e-4)
})

test('evaluateRigQa handles zero-physics rigs gracefully and passes 16 gates on symmetric fixtures', async () => {
  const partBuffers = {
    'layers/body.png': await createSolidPartPng(80, 80, { r: 100, g: 150, b: 200, alpha: 1 }),
    'layers/face.png': await createSolidPartPng(80, 80, { r: 240, g: 200, b: 180, alpha: 1 })
  }
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 88, y: 120, width: 80, height: 80 },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 80 }
    ],
    canvas: { width: 256, height: 256 }
  })
  assert.equal(rig.physics.length, 0)

  const qa = await evaluateRigQa({ rig, partBuffers, sampleSize: 96 })
  assert.equal(qa.ok, true, JSON.stringify(qa.gates))
  assert.equal(qa.gates.length, 16)
  const secGate = qa.gates.find((g) => g.id === 'secondary-motion-response')
  assert.equal(secGate.ok, true)
  assert.equal(secGate.detail, 'no physics chains (skipped)')
  assert.equal(qa.metrics.facingMirrorOk, true)
  assert.equal(qa.metrics.impulsePeakAngle, 0)
  assert.equal(qa.metrics.impulseSettleRatio, 0)
  assert.equal(qa.metrics.layeredBlendFinite, true)
  assert.ok(Number.isFinite(qa.metrics.contourUtilization) && qa.metrics.contourUtilization > 0)
})

test('rig-schema validates animation layer, boneMask, paramMask and preserves backward compatibility when omitted', () => {
  const base = buildSkeletonSpineRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 80, y: 120, width: 96, height: 96 },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 80 }
    ],
    canvas: { width: 256, height: 256 }
  })

  // Omitted optional layered fields remain absent on normalized animations
  assert.equal(Object.hasOwn(base.animations.idle, 'layer'), false)
  assert.equal(Object.hasOwn(base.animations.idle, 'boneMask'), false)
  assert.equal(Object.hasOwn(base.animations.idle, 'paramMask'), false)

  for (const layerVal of ['base', 'overlay', 'additive']) {
    const copy = structuredClone(base)
    copy.animations.idle.layer = ` ${layerVal} `
    copy.animations.idle.boneMask = [' head ', 'neck', 'head']
    copy.animations.idle.paramMask = [' ParamAngleX ', 'ParamMouthOpenY', 'ParamAngleX']
    const res = validateRigDocument(copy)
    assert.equal(res.ok, true, JSON.stringify(res.errors))
    assert.equal(res.rig.animations.idle.layer, layerVal)
    assert.deepEqual(res.rig.animations.idle.boneMask, ['head', 'neck'])
    assert.deepEqual(res.rig.animations.idle.paramMask, ['ParamAngleX', 'ParamMouthOpenY'])
  }

  // Null values are treated as omitted cleanly
  const withNulls = structuredClone(base)
  withNulls.animations.idle.layer = null
  withNulls.animations.idle.boneMask = null
  withNulls.animations.idle.paramMask = null
  const nullRes = validateRigDocument(withNulls)
  assert.equal(nullRes.ok, true)
  assert.equal(Object.hasOwn(nullRes.rig.animations.idle, 'layer'), false)
  assert.equal(Object.hasOwn(nullRes.rig.animations.idle, 'boneMask'), false)
  assert.equal(Object.hasOwn(nullRes.rig.animations.idle, 'paramMask'), false)

  const badLayer = structuredClone(base)
  badLayer.animations.idle.layer = 'multiply-layer'
  assert.equal(validateRigDocument(badLayer).ok, false)

  const badEmptyLayer = structuredClone(base)
  badEmptyLayer.animations.idle.layer = ''
  assert.equal(validateRigDocument(badEmptyLayer).ok, false)

  const badBoneMaskRef = structuredClone(base)
  badBoneMaskRef.animations.idle.boneMask = ['nonexistent_bone']
  assert.equal(validateRigDocument(badBoneMaskRef).ok, false)

  const badBoneMaskType = structuredClone(base)
  badBoneMaskType.animations.idle.boneMask = 'head'
  assert.equal(validateRigDocument(badBoneMaskType).ok, false)

  const badParamMaskRef = structuredClone(base)
  badParamMaskRef.animations.idle.paramMask = ['ParamDoesNotExist']
  assert.equal(validateRigDocument(badParamMaskRef).ok, false)
})

test('computeAlphaOccupancyGrid and createSubdividedGridMesh build alpha-fitted contour meshes with <2 triangle guard', () => {
  // 1) computeAlphaOccupancyGrid marks opaque region + 1-cell Moore dilation and leaves far corner empty
  const w = 64
  const h = 64
  const rgba = Buffer.alloc(w * h * 4, 0)
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      const idx = (y * w + x) * 4
      rgba[idx] = 255
      rgba[idx + 3] = 255
    }
  }
  const grid = computeAlphaOccupancyGrid(rgba, w, h, 8, 8)
  assert.equal(grid.cols, 8)
  assert.equal(grid.rows, 8)
  assert.equal(grid.cells.length, 64)
  // Top-left 2x2 cells dilated by 1 => rows 0..2, cols 0..2 (9 cells = 1)
  assert.equal(grid.cells[0], 1)
  assert.equal(grid.cells[2 * 8 + 2], 1)
  assert.equal(grid.cells[2 * 8 + 3], 0)
  assert.equal(grid.cells[7 * 8 + 7], 0)

  // Transparent or undersized buffers fall back to all-1 grid
  const emptyGrid = computeAlphaOccupancyGrid(Buffer.alloc(16 * 16 * 4, 0), 16, 16, 4, 4)
  assert.deepEqual(emptyGrid, { cols: 4, rows: 4, cells: new Array(16).fill(1) })
  const shortGrid = computeAlphaOccupancyGrid(Buffer.alloc(10), 16, 16, 4, 4)
  assert.deepEqual(shortGrid, { cols: 4, rows: 4, cells: new Array(16).fill(1) })

  // 2) alphaBbox fitting + full-layer UV mapping
  const fitted = createSubdividedGridMesh({
    x: 50,
    y: 40,
    width: 100,
    height: 100,
    cols: 4,
    rows: 4,
    alphaBbox: { x: 20, y: 10, width: 50, height: 60 }
  })
  // Padded by 2 => x in [50+18, 50+72] = [68, 122], y in [40+8, 40+72] = [48, 112]
  assert.equal(fitted.vertices[0], 68)
  assert.equal(fitted.vertices[1], 48)
  assert.ok(Math.abs(fitted.uvs[0] - 0.18) < 1e-6)
  assert.ok(Math.abs(fitted.uvs[1] - 0.08) < 1e-6)
  const lastVertIdx = (fitted.vertices.length / 2) - 1
  assert.equal(fitted.vertices[lastVertIdx * 2], 122)
  assert.equal(fitted.vertices[lastVertIdx * 2 + 1], 112)
  assert.ok(Math.abs(fitted.uvs[lastVertIdx * 2] - 0.72) < 1e-6)
  assert.ok(Math.abs(fitted.uvs[lastVertIdx * 2 + 1] - 0.72) < 1e-6)

  // 3) alphaGrid pruning + vertex/UV/boneWeight compaction
  const pruned = createSubdividedGridMesh({
    x: 0,
    y: 0,
    width: 80,
    height: 80,
    cols: 4,
    rows: 4,
    alphaGrid: grid,
    boneWeightsFn: (vx, vy) => [{ boneId: 'torso', weight: vx >= 0 && vy >= 0 ? 1 : 0 }]
  })
  assert.ok(pruned.triangles.length >= 6 && pruned.triangles.length < 4 * 4 * 6)
  assert.ok(pruned.vertices.length < 25 * 2, 'unreferenced vertices should be compacted')
  assert.equal(pruned.uvs.length, pruned.vertices.length)
  assert.equal(pruned.boneWeights.length, pruned.vertices.length / 2)
  const maxTriIdx = Math.max(...pruned.triangles)
  assert.ok(maxTriIdx < pruned.vertices.length / 2)

  // 4) Safety guard: never prunes below 2 triangles when alphaGrid is all 0s
  const allZeroGrid = { cols: 4, rows: 4, cells: new Array(16).fill(0) }
  const guarded = createSubdividedGridMesh({
    x: 0,
    y: 0,
    width: 64,
    height: 64,
    cols: 3,
    rows: 3,
    alphaGrid: allZeroGrid
  })
  assert.equal(guarded.triangles.length, 3 * 3 * 6)
  assert.equal(guarded.vertices.length, 16 * 2)
})

test('computeMultiCapsuleBoneWeights, skirt/cape/scarf/ponytail roles, layered tags, and sit/peek clips work end-to-end', () => {
  const segs = {
    a: { ax: 0, ay: 0, bx: 0, by: 50 },
    b: { ax: 0, ay: 50, bx: 0, by: 100 },
    c: { ax: 0, ay: 100, bx: 0, by: 150 },
    d: { ax: 200, ay: 200, bx: 250, by: 250 }
  }
  const weights = computeMultiCapsuleBoneWeights(0, 45, ['a', 'b', 'c', 'd'], segs, { maxInfluences: 3 })
  assert.equal(weights.length, 3)
  assert.ok(weights[0].weight >= weights[1].weight && weights[1].weight >= weights[2].weight)
  assert.ok(Math.abs(weights.reduce((s, w) => s + w.weight, 0) - 1) < 1e-6)
  assert.equal(weights.some((w) => w.boneId === 'd'), false, 'distant 4th bone dropped by maxInfluences=3')

  const fallbackWeights = computeMultiCapsuleBoneWeights(10, 10, ['x', 'y'], {})
  assert.deepEqual(fallbackWeights, [{ boneId: 'x', weight: 0.5 }, { boneId: 'y', weight: 0.5 }])

  // Multilingual role classification for skirt, cape, scarf, ponytail (and ponytail takes precedence over tail)
  for (const [name, expected] of [
    ['skirt', 'skirt'],
    ['百褶裙', 'skirt'],
    ['スカート', 'skirt'],
    ['cape', 'cape'],
    ['cloak', 'cape'],
    ['披风', 'cape'],
    ['斗篷', 'cape'],
    ['マント', 'cape'],
    ['scarf', 'scarf'],
    ['围巾', 'scarf'],
    ['マフラー', 'scarf'],
    ['ponytail', 'ponytail'],
    ['twintail_l', 'ponytail'],
    ['双马尾', 'ponytail'],
    ['马尾', 'ponytail'],
    ['ツインテ', 'ponytail']
  ]) {
    assert.equal(classifyLayerRole(name), expected, `expected "${name}" -> ${expected}`)
  }

  const layers = [
    { id: 'cape', name: '披风', image: 'layers/cape.png', x: 64, y: 120, width: 128, height: 110 },
    { id: 'ponytail', name: '双马尾', image: 'layers/ponytail.png', x: 40, y: 30, width: 56, height: 140 },
    { id: 'leg_l', image: 'layers/leg_l.png', x: 96, y: 190, width: 28, height: 56 },
    { id: 'leg_r', image: 'layers/leg_r.png', x: 132, y: 190, width: 28, height: 56 },
    { id: 'skirt', name: '百褶裙', image: 'layers/skirt.png', x: 82, y: 164, width: 92, height: 48 },
    { id: 'body', image: 'layers/body.png', x: 84, y: 110, width: 88, height: 74 },
    { id: 'neck', image: 'layers/neck.png', x: 116, y: 98, width: 24, height: 20 },
    { id: 'scarf', name: '围巾', image: 'layers/scarf.png', x: 94, y: 102, width: 68, height: 34 },
    { id: 'face', image: 'layers/face.png', x: 84, y: 32, width: 88, height: 74 }
  ]

  const l2d = buildLive2DOpenRig({ layers, canvas: { width: 256, height: 256 } })
  const spine = buildSkeletonSpineRig({ layers, canvas: { width: 256, height: 256 } })

  for (const rig of [l2d, spine]) {
    assert.equal(validateRigDocument(rig).ok, true)

    // New roles receive 3-segment pendulum physics with windScale > 0 and warp grids
    for (const chainId of ['skirt', 'cape', 'scarf', 'ponytail']) {
      const chain = rig.physics.find((c) => c.id === chainId)
      assert.ok(chain, `${rig.rigType} missing physics chain ${chainId}`)
      assert.equal(chain.segments, 3)
      assert.ok(chain.windScale > 0)
    }
    assert.ok(rig.parts.find((p) => p.id === 'skirt').deformers.some((d) => d.parameterId === 'ParamBodyAngleX' && d.points.some((pt) => pt.warpGrid)))
    assert.ok(rig.parts.find((p) => p.id === 'cape').deformers.some((d) => d.parameterId === 'ParamHairBack' && d.points.some((pt) => pt.warpGrid)))
    assert.ok(rig.parts.find((p) => p.id === 'scarf').deformers.some((d) => d.parameterId === 'ParamHairFront' && d.points.some((pt) => pt.warpGrid)))
    assert.ok(rig.parts.find((p) => p.id === 'ponytail').deformers.some((d) => d.parameterId === 'ParamHairBack' && d.points.some((pt) => pt.warpGrid)))
    assert.ok(rig.hitAreas.find((h) => h.id === 'head').partIds.includes('ponytail'))
    assert.ok(rig.hitAreas.find((h) => h.id === 'body').partIds.includes('skirt'))

    // Layered animation tags
    assert.equal(rig.animations.waving.layer, 'overlay')
    assert.ok(Array.isArray(rig.animations.waving.boneMask) && rig.animations.waving.boneMask.length > 0)
    assert.equal(rig.animations.nod.layer, 'additive')
    assert.ok(Array.isArray(rig.animations.nod.boneMask) && rig.animations.nod.boneMask.length > 0)
    assert.equal(rig.animations.speaking.layer, 'overlay')
    assert.deepEqual(rig.animations.speaking.paramMask, ['ParamMouthOpenY', 'ParamMouthForm'])
    assert.equal(rig.animations.curious.layer, 'overlay')
    assert.ok(Array.isArray(rig.animations.curious.boneMask) && rig.animations.curious.boneMask.length > 0)

    // sit and peek clips evaluate cleanly
    const ev = createRigEvaluator(rig)
    for (const clipId of ['sit', 'peek']) {
      assert.ok(rig.animations[clipId], `${rig.rigType} missing ${clipId} animation`)
      const stepRes = ev.step({ timeMs: 300, dtMs: 16.67, actionId: clipId })
      assert.ok(stepRes.drawList.every((d) => d.vertices.every(Number.isFinite)))
    }
  }

  // Spine multi-bone skinning across body, neck, and skirt
  const spineBody = spine.parts.find((p) => p.id === 'body')
  const spineNeck = spine.parts.find((p) => p.id === 'neck')
  const spineSkirt = spine.parts.find((p) => p.id === 'skirt')
  assert.equal(spineBody.mesh.boneWeights[0].length, 3)
  assert.equal(spineNeck.mesh.boneWeights[0].length, 3)
  assert.equal(spineSkirt.mesh.boneWeights[0].length, 3)
  assert.deepEqual(spineSkirt.mesh.boneWeights[0].map((w) => w.boneId).sort(), ['pelvis', 'thigh_l', 'thigh_r'])
})

test('evaluateRigQa enforces 16-gate mesh-contour-efficiency, layered-blend-stability, keyform-2d-continuity, viseme-lip-sync-articulation, pose-switching, and camera-framing checks', async () => {
  const partBuffers = {
    'layers/body.png': await createSolidPartPng(80, 80, { r: 100, g: 150, b: 200, alpha: 1 }),
    'layers/face.png': await createSolidPartPng(80, 80, { r: 240, g: 200, b: 180, alpha: 1 })
  }
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 88, y: 120, width: 80, height: 80, alphaBbox: { x: 8, y: 8, width: 64, height: 64 } },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 80 }
    ],
    canvas: { width: 256, height: 256 }
  })
  const okQa = await evaluateRigQa({ rig, partBuffers, sampleSize: 96 })
  assert.equal(okQa.ok, true)
  assert.equal(okQa.gates.length, 16)
  assert.ok(Number.isFinite(okQa.metrics.keyform2dMaxDelta))
  assert.equal(okQa.metrics.visemeArticulationOk, true)
  assert.ok(okQa.metrics.contourUtilization > 0 && okQa.metrics.contourUtilization < 1)
  assert.equal(okQa.metrics.layeredBlendFinite, true)
  assert.ok(okQa.metrics.layeredDiff > 0)

  // Out-of-bounds UVs must fail Gate 11 (mesh-contour-efficiency)
  const badUvRig = structuredClone(rig)
  badUvRig.parts[0].mesh.uvs[0] = 1.5
  const badUvQa = await evaluateRigQa({ rig: badUvRig, partBuffers, sampleSize: 96 })
  assert.equal(badUvQa.ok, false)
  assert.equal(badUvQa.gates.find((g) => g.id === 'mesh-contour-efficiency')?.ok, false)

  // Degenerate zero-area triangle must fail Gate 11 (mesh-contour-efficiency)
  const degenTriRig = structuredClone(rig)
  degenTriRig.parts[0].mesh.vertices[2] = degenTriRig.parts[0].mesh.vertices[0]
  degenTriRig.parts[0].mesh.vertices[3] = degenTriRig.parts[0].mesh.vertices[1]
  const degenQa = await evaluateRigQa({ rig: degenTriRig, partBuffers, sampleSize: 96 })
  assert.equal(degenQa.ok, false)
  assert.equal(degenQa.gates.find((g) => g.id === 'mesh-contour-efficiency')?.ok, false)
})

test('Wave 22: 2D bilinear keyform deformers, invertedMask, multiply/screen colors, nested community importer, and hitAreaMotionMap', async () => {
  // 1. 2D keyform grid validation & bilinear interpolation
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'face', image: 'layers/face.png', x: 80, y: 60, width: 100, height: 100 },
      { id: 'eye_l', image: 'layers/eye_l.png', x: 96, y: 92, width: 24, height: 18 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 102, y: 95, width: 12, height: 12 },
      { id: 'mouth', image: 'layers/mouth.png', x: 112, y: 130, width: 32, height: 16 }
    ],
    canvas: { width: 256, height: 256 }
  })
  assert.equal(validateRigDocument(rig).ok, true)

  const facePart = rig.parts.find((p) => p.id === 'face')
  const head2d = facePart.deformers.find((d) => Array.isArray(d.parameterIds))
  assert.ok(head2d, 'face part gets 2D ParamAngleX/Y deformer')
  assert.ok(head2d.gridPoints.length >= 4)

  const badGrid = structuredClone(rig)
  const badFace = badGrid.parts.find((p) => p.id === 'face')
  badFace.deformers.push({
    parameterIds: ['ParamAngleX', 'ParamAngleY'],
    gridPoints: [
      { x: -30, y: -30 },
      { x: -30, y: -30 },
      { x: 30, y: -30 },
      { x: 30, y: 30 }
    ]
  })
  assert.equal(validateRigDocument(badGrid).ok, false)

  // 2. InvertedMask + multiplyColor + screenColor rasterization
  const partBuffers = {
    'layers/face.png': await createSolidPartPng(100, 100, { r: 220, g: 200, b: 190, alpha: 1 }),
    'layers/eye_l.png': await createSolidPartPng(24, 18, { r: 255, g: 255, b: 255, alpha: 1 }),
    'layers/pupil_l.png': await createSolidPartPng(12, 12, { r: 40, g: 60, b: 120, alpha: 1 }),
    'layers/mouth.png': await createSolidPartPng(32, 16, { r: 210, g: 100, b: 95, alpha: 1 })
  }
  const tintedRig = structuredClone(rig)
  const tFace = tintedRig.parts.find((p) => p.id === 'face')
  tFace.multiplyColor = [0.6, 0.7, 0.8, 1]
  tFace.screenColor = [0.15, 0.05, 0.05, 1]
  const evBase = createRigEvaluator(rig)
  const evTint = createRigEvaluator(tintedRig)
  const decodedParts = {}
  for (const [k, buf] of Object.entries(partBuffers)) {
    const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    decodedParts[k] = { width: info.width, height: info.height, data }
  }
  const baseRgba = rasterizeEvaluatedFrame({ evaluated: evBase.step({ timeMs: 0, actionId: 'idle' }), decodedParts, width: 96, height: 96 })
  const tintRgba = rasterizeEvaluatedFrame({ evaluated: evTint.step({ timeMs: 0, actionId: 'idle' }), decodedParts, width: 96, height: 96 })
  assert.equal(Buffer.compare(Buffer.from(baseRgba), Buffer.from(tintRgba)) !== 0, true, 'multiply/screen color changes rendered pixels')

  // 3. Nested community Cubism pack (depth 2) + motionFadeMap + hitAreaMotionMap
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-nested-cubism-'))
  try {
    const nestedDir = path.join(tmpRoot, 'Outer', 'Inner')
    fs.mkdirSync(path.join(nestedDir, 'motions'), { recursive: true })
    fs.writeFileSync(path.join(nestedDir, 'Hero.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: {
        Moc: 'Hero.moc3',
        Textures: ['tex.png'],
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json', FadeInTime: 0.4, FadeOutTime: 0.3 }],
          TapHead: [{ File: 'motions/tap.motion3.json', FadeInTime: 0.2, FadeOutTime: 0.2 }]
        }
      },
      HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }]
    }))
    fs.writeFileSync(path.join(nestedDir, 'Hero.moc3'), 'MOC3')
    fs.writeFileSync(path.join(nestedDir, 'tex.png'), await createSolidPartPng(16, 16, { r: 200, g: 120, b: 140, alpha: 1 }))
    fs.writeFileSync(path.join(nestedDir, 'motions', 'idle.motion3.json'), JSON.stringify({ Meta: { Duration: 1 }, Curves: [] }))
    fs.writeFileSync(path.join(nestedDir, 'motions', 'tap.motion3.json'), JSON.stringify({ Meta: { Duration: 1 }, Curves: [] }))

    const detected = detectCommunityPetPack(tmpRoot)
    assert.ok(detected)
    assert.equal(detected.detectedFormat, 'live2d-cubism-community')
    assert.equal(detected.manifest.model.motionFadeMap.Idle[0].fadeInMs, 400)
    assert.equal(detected.manifest.model.hitAreaMotionMap.Head, 'TapHead')
    const normalized = normalizePetPackManifest(detected.manifest)
    assert.equal(normalized.model.motionFadeMap.Idle[0].fadeInMs, 400)
    assert.equal(normalized.model.hitAreaMotionMap.Head, 'TapHead')
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('Wave 22 hardening: ignores __MACOSX AppleDouble files, blocks prototype-pollution color keys, culls multiplyColor alpha=0, and caches 2D deformer grid', async () => {
  // 1. __MACOSX / ._*.model3.json ignored in favor of real nested model
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-macosx-'))
  try {
    const macJunkDir = path.join(tmpRoot, '__MACOSX', 'Hero')
    const realDir = path.join(tmpRoot, 'Bundle', 'Hero')
    fs.mkdirSync(macJunkDir, { recursive: true })
    fs.mkdirSync(realDir, { recursive: true })
    fs.writeFileSync(path.join(macJunkDir, '._Hero.model3.json'), 'garbage binary')
    fs.writeFileSync(path.join(realDir, 'Hero.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: { Moc: 'Hero.moc3', Textures: ['tex.png'] }
    }))
    fs.writeFileSync(path.join(realDir, 'Hero.moc3'), 'MOC3')
    fs.writeFileSync(path.join(realDir, 'tex.png'), await createSolidPartPng(16, 16, { r: 200, g: 120, b: 140, alpha: 1 }))

    const detected = detectCommunityPetPack(tmpRoot)
    assert.ok(detected)
    assert.equal(detected.manifest.displayName, 'Hero')
    assert.ok(detected.sourceRoot.endsWith(path.join('Bundle', 'Hero')))
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }

  // 2. rig-schema skips prototype-pollution keys in expressions.*.multiplyColor/screenColor & pet-pack-schema skips in normalizeOptionalMap
  const rig = buildLive2DOpenRig({
    layers: [{ id: 'face', image: 'layers/face.png', x: 80, y: 60, width: 100, height: 100 }],
    canvas: { width: 256, height: 256 }
  })
  const exprMul = JSON.parse('{"face":[0.5,0.5,0.5,1],"__proto__":[0,0,0,0],"constructor":[0,0,0,0]}')
  rig.expressions.testTint = { multiplyColor: exprMul }
  const validated = validateRigDocument(rig)
  assert.equal(validated.ok, true)
  assert.deepEqual(Object.keys(validated.rig.expressions.testTint.multiplyColor), ['face'])
  assert.equal(({}).polluted, undefined)

  const unsafePack = normalizePetPackManifest({
    schemaVersion: 2,
    renderMode: 'live2d-cubism',
    id: 'safe-map-test',
    displayName: 'Safe Map',
    version: '1.0.0',
    model: {
      modelJson: 'Hero.model3.json',
      hitAreaMotionMap: JSON.parse('{"Head":"TapHead","__proto__":"Evil","prototype":"Bad"}')
    },
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', kind: 'idle', loop: true }]
  })
  assert.deepEqual(Object.keys(unsafePack.model.hitAreaMotionMap), ['Head'])

  // 3. Evaluator culls parts whose multiplyColor alpha multiplies to 0 & caches interpolate2DDeformerGrid consistently
  rig.parts[0].multiplyColor = [1, 1, 1, 0]
  const ev = createRigEvaluator(rig)
  assert.equal(ev.step({ timeMs: 0, actionId: 'idle' }).drawList.length, 0)

  const { interpolate2DDeformerGrid } = require('../../apps/desktop/src/stage/rig-evaluator.js')
  const grid = [
    { x: -1, y: -1, offsetX: -10, offsetY: -20 },
    { x: 1, y: -1, offsetX: 10, offsetY: -20 },
    { x: -1, y: 1, offsetX: -10, offsetY: 20 },
    { x: 1, y: 1, offsetX: 10, offsetY: 20 }
  ]
  const p1 = interpolate2DDeformerGrid(grid, 0, 0)
  const p2 = interpolate2DDeformerGrid(grid, 0.5, -0.5)
  const p3 = interpolate2DDeformerGrid(grid, 0, 0)
  assert.equal(p1.offsetX, 0)
  assert.equal(p1.offsetY, 0)
  assert.equal(p2.offsetX, 5)
  assert.equal(p2.offsetY, -10)
  assert.deepEqual(p3, p1)
})

test('Wave 23: poseGroups schema, auto-rigger variant grouping, RigEvaluator pose/opacity/expressionIntensity, and 16-gate QA', async () => {
  // 1. auto-rigger builds poseGroups when >= 2 layers share a poseGroup tag
  const partBuffers = {
    'layers/body.png': await createSolidPartPng(80, 80, { r: 100, g: 150, b: 200, alpha: 1 }),
    'layers/face.png': await createSolidPartPng(80, 80, { r: 240, g: 200, b: 180, alpha: 1 }),
    'layers/outfit_a.png': await createSolidPartPng(64, 64, { r: 220, g: 80, b: 90, alpha: 1 }),
    'layers/outfit_b.png': await createSolidPartPng(64, 64, { r: 80, g: 180, b: 110, alpha: 1 })
  }
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 88, y: 120, width: 80, height: 80 },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 80 },
      { id: 'outfit_a', image: 'layers/outfit_a.png', x: 96, y: 128, width: 64, height: 64, poseGroup: 'Outfit' },
      { id: 'outfit_b', image: 'layers/outfit_b.png', x: 96, y: 128, width: 64, height: 64, poseGroup: 'Outfit' }
    ],
    canvas: { width: 256, height: 256 }
  })
  assert.ok(Array.isArray(rig.poseGroups) && rig.poseGroups.length === 1)
  assert.equal(rig.poseGroups[0].id, 'outfit')
  assert.deepEqual(rig.poseGroups[0].partIds, ['outfit_a', 'outfit_b'])

  // 2. Reject invalid poseGroups (missing partId, < 2 entries, forbidden key)
  const badMissing = structuredClone(rig)
  badMissing.poseGroups = [{ id: 'bad', partIds: ['outfit_a', 'missing_part'] }]
  assert.equal(validateRigDocument(badMissing).ok, false)

  const badShort = structuredClone(rig)
  badShort.poseGroups = [{ id: 'short', partIds: ['outfit_a'] }]
  assert.equal(validateRigDocument(badShort).ok, false)

  const badProto = structuredClone(rig)
  badProto.poseGroups = [{ id: '__proto__', partIds: ['outfit_a', 'outfit_b'] }]
  assert.equal(validateRigDocument(badProto).ok, false)

  // 3. Evaluator smooth pose crossfade, partOpacityOverrides, and expressionIntensity
  rig.expressions.smile = { parameters: { ParamMouthForm: 1 } }
  const ev = createRigEvaluator(rig)
  const e0 = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle', expression: 'smile', expressionIntensity: 0 })
  const eHalf = ev.step({ timeMs: 16.67, dtMs: 16.67, actionId: 'idle', expression: 'smile', expressionIntensity: 0.5 })
  const eFull = ev.step({ timeMs: 33.34, dtMs: 16.67, actionId: 'idle', expression: 'smile', expressionIntensity: 1 })
  assert.ok(Math.abs(e0.parameters.ParamMouthForm) < 1e-6)
  assert.ok(Math.abs(eHalf.parameters.ParamMouthForm - 0.5) < 1e-4)
  assert.ok(Math.abs(eFull.parameters.ParamMouthForm - 1) < 1e-4)

  let switched = null
  for (let i = 0; i < 20; i += 1) {
    switched = ev.step({
      timeMs: 50 + i * 16.67,
      dtMs: 16.67,
      actionId: 'idle',
      poseSelections: { outfit: 'outfit_b' }
    })
  }
  assert.equal(switched.poseGroups[0].activePartId, 'outfit_b')
  assert.equal(switched.drawList.some((d) => d.id === 'outfit_b'), true)
  assert.equal(switched.drawList.some((d) => d.id === 'outfit_a'), false)

  const overridden = ev.step({
    timeMs: 400,
    dtMs: 16.67,
    actionId: 'idle',
    partOpacityOverrides: { face: 0 }
  })
  assert.equal(overridden.drawList.some((d) => d.id === 'face'), false)

  // 4. 16-gate QA passes with poseGroup branch
  const qa = await evaluateRigQa({ rig, partBuffers, sampleSize: 96 })
  assert.equal(qa.ok, true, JSON.stringify(qa.gates))
  assert.equal(qa.gates.length, 16)
  assert.equal(qa.metrics.poseSwitchOk, true)
  assert.equal(qa.metrics.cameraFramingOk, true)
  assert.match(qa.gates.find((g) => g.id === 'part-opacity-and-pose-switching')?.detail || '', /mode=poseGroup/)
})

test('Wave 24: live2d-presets sanitizer/validator enforces bounds & prototype safety, and Spine importer extracts RGB multiplyColor tinting', () => {
  const {
    sanitizeLive2dStagePreset,
    sanitizeLive2dPackPresets,
    validateLive2dPackPresetsInput
  } = require('../../packages/shared/runtime/rig/live2d-presets.cjs')
  const { importSpineToOpenRig } = require('../../packages/shared/runtime/rig/spine-importer.cjs')

  // 1. Preset clamping and forbidden key rejection
  const cleaned = sanitizeLive2dStagePreset(JSON.parse(JSON.stringify({
    camera: { zoom: 9, offsetX: -3, offsetY: 0.4 },
    expression: '  smile  ',
    expressionIntensity: 2,
    facing: -1,
    posture: 'sitting',
    poseParts: { 'pose-group-0': 'PartArmB', __proto__: 'evil' },
    partOpacityOverrides: { face: 1.5, body: -0.2, constructor: 0.5 },
    physicsTuning: { stiffnessScale: 10, dampingScale: 0.1, gravityScale: 5, windStrength: -5 },
    parameterOverrides: { ParamAngleX: 5000, prototype: 1 },
    runtimeOptions: { autoBlink: false, physicsEnabled: true, lookAtEnabled: false, autonomousMicroLife: true, debugOverlay: true }
  })))
  assert.deepEqual(cleaned.camera, { zoom: 2.5, offsetX: -1, offsetY: 0.4 })
  assert.equal(cleaned.expression, 'smile')
  assert.equal(cleaned.expressionIntensity, 1)
  assert.equal(cleaned.facing, -1)
  assert.equal(cleaned.posture, 'sitting')
  assert.deepEqual(cleaned.poseParts, { 'pose-group-0': 'PartArmB' })
  assert.deepEqual(cleaned.partOpacityOverrides, { face: 1, body: 0 })
  assert.deepEqual(cleaned.physicsTuning, { stiffnessScale: 3, dampingScale: 0.25, gravityScale: 2.5, windStrength: -2 })
  assert.deepEqual(cleaned.parameterOverrides, { ParamAngleX: 1000 })
  assert.deepEqual(cleaned.runtimeOptions, { autoBlink: false, physicsEnabled: true, lookAtEnabled: false, autonomousMicroLife: true })

  // 2. Pack presets validation & null deletion semantics
  const okCheck = validateLive2dPackPresetsInput({
    'hero-pack': { camera: { zoom: 1.2 }, facing: -1 },
    'old-pack': null
  })
  assert.equal(okCheck.ok, true)
  assert.deepEqual(okCheck.value, { 'hero-pack': { camera: { zoom: 1.2 }, facing: -1 } })
  assert.equal(validateLive2dPackPresetsInput({ '../bad': {} }).ok, false)
  assert.equal(validateLive2dPackPresetsInput(JSON.parse('{"__proto__":{}}')).ok, false)
  const tooMany = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`pack-${i}`, { facing: 1 }]))
  assert.equal(validateLive2dPackPresetsInput(tooMany).ok, false)
  assert.deepEqual(sanitizeLive2dPackPresets({ 'valid-1': { facing: -1 }, 'bad/id': { facing: 1 } }), { 'valid-1': { facing: -1 } })

  // 3. Spine slot RGB tinting keeps multiplyColor RGB separate from opacity alpha
  const spineResult = importSpineToOpenRig({
    skeletonJson: {
      skeleton: { width: 256, height: 256, spine: '4.1' },
      bones: [{ name: 'root' }],
      slots: [
        { name: 'tinted', bone: 'root', attachment: 'body', color: '8040c080' },
        { name: 'white', bone: 'root', attachment: 'body', color: 'ffffff80' }
      ],
      skins: [{ name: 'default', attachments: { tinted: { body: { width: 64, height: 64 } }, white: { body: { width: 64, height: 64 } } } }],
      animations: {}
    },
    atlasText: 'atlas.png\nsize: 64,64\nbody\n bounds: 0, 0, 64, 64\n'
  })
  assert.equal(spineResult.interopReport.importedTintedSlots, 1)
  const tintedPart = spineResult.rig.parts.find((p) => p.id === 'tinted')
  const whitePart = spineResult.rig.parts.find((p) => p.id === 'white')
  assert.ok(tintedPart.multiplyColor)
  assert.equal(tintedPart.multiplyColor[3], 1, 'multiplyColor alpha stays 1 while opacity carries slot alpha')
  assert.ok(Math.abs(tintedPart.multiplyColor[0] - 0x80 / 255) < 0.01)
  assert.ok(Math.abs(tintedPart.opacity - 0x80 / 255) < 0.01)
  assert.equal(whitePart.multiplyColor, undefined)
})

test('Wave 25: Spine animated slot RGB & attachment step timelines and Cubism importer userDataFile/motionSoundMap', () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const { detectCommunityPetPack } = require('../../packages/shared/runtime/rig/pet-pack-importers.cjs')
  const { normalizeModelDescriptor } = require('../../packages/shared/runtime/pet-pack-schema.cjs')

  // 1. Evaluator animated slot rgb (no double-alpha) and attachment step visibility
  const rig = {
    rigType: 'skeleton-spine',
    canvas: { width: 128, height: 128 },
    bones: [{ id: 'root', parentId: null, x: 64, y: 64, length: 0 }],
    parameters: [],
    parts: [{
      id: 'badge',
      slot: 'badge_slot',
      image: 'badge.png',
      x: 64,
      y: 64,
      width: 32,
      height: 32,
      pivotX: 0.5,
      pivotY: 0.5,
      zIndex: 0,
      visible: true,
      opacity: 0.6,
      parentBoneId: 'root'
    }],
    expressions: {},
    animations: {
      flash: {
        durationMs: 1000,
        loop: false,
        slots: {
          badge_slot: {
            rgb: [
              { timeMs: 0, color: 'ff000080' },
              { timeMs: 500, color: '0000ff80' }
            ],
            attachment: [
              { timeMs: 0, name: 'badge' },
              { timeMs: 600, name: null }
            ]
          }
        }
      }
    }
  }
  const ev = createRigEvaluator(rig)
  const s0 = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'flash' })
  assert.equal(s0.drawList.length, 1)
  assert.ok(Math.abs(s0.drawList[0].multiplyColor[0] - 1) < 1e-3)
  assert.ok(Math.abs(s0.drawList[0].multiplyColor[2] - 0) < 1e-3)
  assert.equal(s0.drawList[0].multiplyColor[3], 1, 'slot RGB timeline must not double-multiply alpha')
  assert.ok(Math.abs(s0.drawList[0].opacity - 0.6) < 1e-3)

  const sMid = ev.step({ timeMs: 250, dtMs: 16.67, actionId: 'flash' })
  assert.equal(sMid.drawList.length, 1)
  assert.ok(Math.abs(sMid.drawList[0].multiplyColor[0] - 0.5) < 0.02)
  assert.ok(Math.abs(sMid.drawList[0].multiplyColor[2] - 0.5) < 0.02)

  const sHidden = ev.step({ timeMs: 650, dtMs: 16.67, actionId: 'flash' })
  assert.equal(sHidden.drawList.length, 0, 'attachment=null hides slot')

  // 2. Community Cubism importer extracts safe userDataFile & motionSoundMap, schema preserves them
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-w25-imp-'))
  try {
    fs.writeFileSync(path.join(tmpDir, 'Cat.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: {
        Moc: 'Cat.moc3',
        Textures: ['tex.png'],
        UserData: 'Cat.userdata3.json',
        Motions: {
          Wave: [
            { File: 'motions/wave.motion3.json', Sound: 'sounds/wave.wav' },
            { File: 'motions/wave2.motion3.json', Sound: '../escape.wav' }
          ]
        }
      }
    }))
    const detected = detectCommunityPetPack(tmpDir)
    assert.equal(detected.manifest.model.userDataFile, 'Cat.userdata3.json')
    assert.deepEqual(detected.manifest.model.motionSoundMap, { Wave: ['sounds/wave.wav', ''] })

    const normalized = normalizeModelDescriptor(detected.manifest.model, 'live2d-cubism')
    assert.equal(normalized.userDataFile, 'Cat.userdata3.json')
    assert.deepEqual(normalized.motionSoundMap, { Wave: ['sounds/wave.wav', ''] })
    assert.throws(() => normalizeModelDescriptor({ modelJson: 'a.model3.json', userDataFile: '../evil.json' }, 'live2d-cubism'))
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Wave 26: Spine 3.8/4.x transformConstraints (local/world/relative), multi-skin rig.skins & runtime skin switching, and live2d-presets skin/soundVolume', () => {
  const { sanitizeLive2dStagePreset } = require('../../packages/shared/runtime/rig/live2d-presets.cjs')
  const atlasText = [
    'sheet.png',
    'size: 256,256',
    'body',
    '  xy: 0, 0',
    '  size: 64, 64',
    'hat_default',
    '  xy: 64, 0',
    '  size: 32, 32',
    'hat_royal',
    '  xy: 96, 0',
    '  size: 48, 36'
  ].join('\n')

  // Spine 4.x transform constraint (world) + multi-skin
  const skel4x = {
    skeleton: { spine: '4.1.0', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'target', parent: 'root', x: 40, y: 10, rotation: 30 },
      { name: 'follower', parent: 'root', x: 0, y: 0, rotation: 0 }
    ],
    transform: [
      {
        name: 'follow_head',
        order: 0,
        bones: ['follower'],
        target: 'target',
        mixRotate: 1,
        mixX: 0.5,
        mixY: 0.5,
        mixScaleX: 0,
        mixScaleY: 0,
        mixShearY: 0,
        local: false,
        relative: false
      }
    ],
    slots: [
      { name: 'body_slot', bone: 'root', attachment: 'body' },
      { name: 'hat_slot', bone: 'follower', attachment: 'hat' }
    ],
    skins: [
      { name: 'default', attachments: { body_slot: { body: { width: 64, height: 64 } }, hat_slot: { hat: { path: 'hat_default', width: 32, height: 32 } } } },
      { name: 'royal', attachments: { hat_slot: { hat: { path: 'hat_royal', width: 48, height: 36 } } } }
    ],
    animations: { idle: {} }
  }
  const res4x = importSpineToOpenRig({ skeletonJson: skel4x, atlasText })
  assert.equal(validateRigDocument(res4x.rig).ok, true)
  assert.equal(res4x.interopReport.importedTransformConstraints, 1)
  assert.ok(Array.isArray(res4x.rig.transformConstraints) && res4x.rig.transformConstraints.length === 1)
  assert.ok(res4x.rig.skins && res4x.rig.skins.default && res4x.rig.skins.royal)
  assert.equal(res4x.interopReport.warnings.some((w) => /transform-constraints/i.test(w)), false)

  const edgeWidth = (item) => Math.hypot(item.vertices[2] - item.vertices[0], item.vertices[3] - item.vertices[1])
  const ev4x = createRigEvaluator(res4x.rig)
  const evalDefault = ev4x.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  assert.ok(evalDefault.bonesWorld.follower.x > evalDefault.bonesWorld.root.x + 15, 'transformConstraint mixX=0.5 moves follower toward target')
  assert.equal(evalDefault.activeSkin, 'default')
  const hatDefault = evalDefault.drawList.find((d) => d.id === 'hat_slot')
  assert.ok(Math.abs(edgeWidth(hatDefault) - 32) < 1e-3)
  assert.ok(Math.abs(hatDefault.vertices[3] - hatDefault.vertices[1]) > 10, 'transformConstraint mixRotate=1 rotates follower')

  const evalRoyal = ev4x.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle', skin: 'royal' })
  assert.equal(evalRoyal.activeSkin, 'royal')
  const hatRoyal = evalRoyal.drawList.find((d) => d.id === 'hat_slot')
  assert.ok(Math.abs(edgeWidth(hatRoyal) - 48) < 1e-3)

  // Spine 3.8 transform constraint (local & relative)
  const skel38 = {
    skeleton: { spine: '3.8.99', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'target', parent: 'root', x: 20, y: 0, rotation: 15 },
      { name: 'follower', parent: 'root', x: 5, y: 0, rotation: 10 }
    ],
    transform: [
      {
        name: 'local_rel',
        order: 1,
        bones: ['follower'],
        target: 'target',
        rotateMix: 1,
        translateMix: 1,
        scaleMix: 0,
        shearMix: 0,
        local: true,
        relative: true
      }
    ],
    slots: [{ name: 'body_slot', bone: 'root', attachment: 'body' }],
    skins: { default: { body_slot: { body: { width: 64, height: 64 } } } },
    animations: { idle: {} }
  }
  const res38 = importSpineToOpenRig({ skeletonJson: skel38, atlasText })
  assert.equal(validateRigDocument(res38.rig).ok, true)
  assert.equal(res38.interopReport.importedTransformConstraints, 1)
  assert.equal(res38.rig.transformConstraints[0].local, true)
  assert.equal(res38.rig.transformConstraints[0].relative, true)
  const ev38 = createRigEvaluator(res38.rig)
  const eval38 = ev38.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  assert.ok(eval38.bonesWorld.follower.x > eval38.bonesWorld.root.x + 20, 'relative local transformConstraint adds target offset')

  // Preset sanitization for skin and soundVolume
  const preset = sanitizeLive2dStagePreset({ skin: '  royal  ', soundVolume: 1.4 })
  assert.equal(preset.skin, 'royal')
  assert.equal(preset.soundVolume, 1)
  assert.equal(sanitizeLive2dStagePreset({ skin: '__proto__', soundVolume: -0.5 }).soundVolume, 0)
  assert.equal(sanitizeLive2dStagePreset({ skin: '__proto__' }), null)
})

test('Wave 27: Spine pathConstraints (open/closed cubic Bezier), slot.dark + animated rgba2/rgb2, bone inherit modes, and live2d-presets timeScale', () => {
  const { sanitizeLive2dStagePreset } = require('../../packages/shared/runtime/rig/live2d-presets.cjs')
  const { normalizeRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
  const atlasText = [
    'sheet.png',
    'size: 128,128',
    'seg',
    '  xy: 0, 0',
    '  size: 32, 32'
  ].join('\n')

  // Open cubic Bezier path constraint + bone inherit + static slot.dark + animated rgba2/rgb2
  const skel = {
    skeleton: { spine: '4.2.10', width: 256, height: 256 },
    bones: [
      { name: 'root', x: 0, y: 0, rotation: 20, scaleX: 2, scaleY: 2 },
      { name: 'only_t', parent: 'root', x: 10, y: 0, rotation: 0, inherit: 'onlyTranslation' },
      { name: 'no_s', parent: 'root', x: 10, y: 0, rotation: 0, inherit: 'noScale' },
      { name: 'p0', parent: 'root', x: 0, y: 0, length: 25 },
      { name: 'p1', parent: 'root', x: 0, y: 0, length: 25 }
    ],
    slots: [
      { name: 'body_slot', bone: 'root', attachment: 'seg', color: 'ffeeddff', dark: '204060' },
      { name: 'path_slot', bone: 'root', attachment: 'curve' }
    ],
    path: [
      {
        name: 'ribbon_path',
        bones: ['p0', 'p1'],
        target: 'path_slot',
        positionMode: 'percent',
        spacingMode: 'proportional',
        rotateMode: 'tangent',
        position: 0,
        spacing: 0.5,
        mixRotate: 1,
        mixX: 1,
        mixY: 1
      }
    ],
    skins: {
      default: {
        body_slot: { seg: { width: 32, height: 32 } },
        path_slot: {
          curve: {
            type: 'path',
            closed: false,
            constantSpeed: true,
            vertexCount: 6,
            // 2 knots (3 control points each): knot0 at (0,0)->out(30,0), knot1 in(70,40)->at(100,40)
            vertices: [0, 0, 0, 0, 30, 0, 70, 40, 100, 40, 100, 40]
          }
        }
      }
    },
    animations: {
      tint: {
        slots: {
          body_slot: {
            rgba2: [
              { time: 0, light: 'ffffffff', dark: '000000' },
              { time: 1, light: 'ffffff80', dark: 'ff0080' }
            ]
          }
        }
      }
    }
  }
  const res = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(res.rig).ok, true)
  assert.equal(res.interopReport.importedPathConstraints, 1)
  assert.equal(res.interopReport.importedTwoColorSlots, 1)
  assert.equal(res.interopReport.unsupportedFeatures.includes('path-constraints'), false)
  // Path slot should NOT produce a fake rectangle part
  assert.equal(res.rig.parts.some((p) => p.id === 'path_slot'), false)
  assert.equal(res.rig.bones.find((b) => b.id === 'only_t')?.inherit, 'onlyTranslation')
  assert.equal(res.rig.bones.find((b) => b.id === 'no_s')?.inherit, 'noScale')
  assert.ok(Array.isArray(res.rig.parts[0].screenColor))
  assert.ok(Array.isArray(res.rig.animations.tint.slots.body_slot.dark))

  const ev = createRigEvaluator(res.rig)
  const s0 = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'tint' })
  // onlyTranslation ignores parent rotation (20deg) and scale (2x)
  assert.ok(Math.abs(s0.bonesWorld.only_t.matrix[0] - 1) < 1e-4)
  // noScale keeps unit basis magnitude despite parent scaleX=2
  assert.ok(Math.abs(Math.hypot(s0.bonesWorld.no_s.matrix[0], s0.bonesWorld.no_s.matrix[1]) - 1) < 1e-4)
  // Path bones p0 & p1 sit at distinct positions along the Bezier curve
  const dist01 = Math.hypot(s0.bonesWorld.p1.x - s0.bonesWorld.p0.x, s0.bonesWorld.p1.y - s0.bonesWorld.p0.y)
  assert.ok(dist01 > 20, `expected p1 separated from p0 along curve, got ${dist01}`)

  const sEnd = ev.step({ timeMs: 900, dtMs: 16.67, actionId: 'tint' })
  const bodyEnd = sEnd.drawList.find((d) => d.id === 'body_slot')
  assert.ok(bodyEnd.screenColor[0] > 0.85, 'animated rgba2 dark red channel blended into screenColor')

  // Closed path constraint with fixed position mode
  const closedRig = normalizeRigDocument({
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'skeleton-spine',
    canvas: { width: 256, height: 256 },
    parameters: [{ id: 'ParamBreath', min: 0, default: 0, max: 1 }],
    bones: [
      { id: 'root', parentId: null, x: 128, y: 128, rotation: 0, scaleX: 1, scaleY: 1 },
      { id: 'runner', parentId: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }
    ],
    pathConstraints: [{
      id: 'loop_path',
      bones: ['runner'],
      vertices: [0, 0, 0, 0, 50, 0, 50, 0, 100, 0, 100, 50, 100, 100, 100, 100, 50, 100, 50, 100, 0, 100, 0, 50],
      closed: true,
      positionMode: 'fixed',
      spacingMode: 'fixed',
      position: 50,
      spacing: 0,
      rotateMix: 1,
      translateMix: 1
    }],
    parts: [{ id: 'seg', image: 'seg.png', x: 0, y: 0, width: 10, height: 10, parentBoneId: 'runner' }],
    animations: { idle: { durationMs: 1000, loop: true } }
  })
  const closedEv = createRigEvaluator(closedRig)
  const closedState = closedEv.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  assert.ok(Number.isFinite(closedState.bonesWorld.runner.x) && closedState.bonesWorld.runner.x > 0)

  // live2d-presets timeScale clamping
  assert.equal(sanitizeLive2dStagePreset({ timeScale: 1.5 }).timeScale, 1.5)
  assert.equal(sanitizeLive2dStagePreset({ timeScale: 99 }).timeScale, 4)
  assert.equal(sanitizeLive2dStagePreset({ timeScale: 0.01 }).timeScale, 0.1)
})

test('Wave 28: Spine 4.2 physics, linkedmesh, boundingbox polygon hitTest, point skip, clipping maskOnly, multi-skin alignment & stageTint preset sanitization', () => {
  const { sanitizeLive2dStagePreset } = require('../../packages/shared/runtime/rig/live2d-presets.cjs')
  const { validateRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
  const { importSpineToOpenRig } = require('../../packages/shared/runtime/rig/spine-importer.cjs')
  const { createRigEvaluator } = require('../../apps/desktop/src/stage/rig-evaluator.js')

  const atlasText = [
    'sheet.png',
    'size: 256, 256',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'repeat: none',
    'body',
    '  xy: 0, 0',
    '  size: 64, 64',
    '  orig: 64, 64',
    '  offset: 0, 0',
    'body_alt',
    '  xy: 64, 0',
    '  size: 64, 64',
    '  orig: 64, 64',
    '  offset: 0, 0'
  ].join('\n')

  const skel = {
    skeleton: { spine: '4.2.0', width: 512, height: 512 },
    bones: [
      { name: 'root' },
      { name: 'tail', parent: 'root', x: 0, y: 20, length: 30 }
    ],
    physics: [
      { name: 'tail_phys', bone: 'tail', strength: 80, damping: 0.4, gravity: 0.8, wind: 0.5, inertia: 0.6, rotate: 1.2 }
    ],
    slots: [
      { name: 'point_slot', bone: 'root', attachment: 'muzzle_pt' },
      { name: 'bbox_slot', bone: 'root', attachment: 'diamond_box' },
      { name: 'clip_slot', bone: 'root', attachment: 'mask_poly' },
      { name: 'clipped_slot', bone: 'root', attachment: 'body_mesh' },
      { name: 'after_slot', bone: 'root', attachment: 'body_after' }
    ],
    skins: [
      {
        name: 'default',
        attachments: {
          point_slot: { muzzle_pt: { type: 'point', x: 10, y: 20 } },
          bbox_slot: {
            diamond_box: {
              type: 'boundingbox',
              vertexCount: 4,
              // Diamond centered at (0, 0), radius 40
              vertices: [0, 40, 40, 0, 0, -40, -40, 0]
            }
          },
          clip_slot: {
            mask_poly: {
              type: 'clipping',
              end: 'clipped_slot',
              vertexCount: 4,
              vertices: [-60, -60, 60, -60, 60, 60, -60, 60]
            }
          },
          clipped_slot: {
            body_mesh: {
              type: 'mesh',
              path: 'body',
              uvs: [0, 0, 1, 0, 1, 1, 0, 1],
              triangles: [0, 1, 2, 0, 2, 3],
              vertices: [-50, 50, 50, 50, 50, -50, -50, -50]
            }
          },
          after_slot: {
            body_after: { type: 'region', path: 'body', width: 40, height: 40 }
          }
        }
      },
      {
        name: 'alt',
        attachments: {
          clipped_slot: {
            body_mesh_alt: {
              type: 'linkedmesh',
              parent: 'body_mesh',
              skin: 'default',
              path: 'body_alt'
            }
          }
        }
      }
    ],
    animations: { idle: {} }
  }

  const res = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(res.rig).ok, true)
  assert.equal(res.interopReport.importedPhysicsConstraints, 1)
  assert.equal(res.interopReport.importedBoundingBoxes, 1)
  assert.equal(res.interopReport.importedClippingMasks, 1)
  assert.equal(res.interopReport.warnings.length, 0)
  assert.equal(res.rig.physics.length, 1)
  assert.equal(res.rig.physics[0].id, 'tail_phys')
  assert.equal(res.rig.physics[0].boneId, 'tail')
  assert.equal(res.rig.parts.some((p) => p.id === 'point_slot'), false)
  assert.equal(res.rig.parts.some((p) => p.id === 'bbox_slot'), false)

  const clipPart = res.rig.parts.find((p) => p.id === '__clip_clip_slot')
  assert.ok(clipPart && clipPart.maskOnly === true)
  const clippedPart = res.rig.parts.find((p) => p.id === 'clipped_slot')
  const afterPart = res.rig.parts.find((p) => p.id === 'after_slot')
  assert.deepEqual(clippedPart.clippingMask, ['__clip_clip_slot'])
  assert.equal(afterPart.clippingMask, undefined)

  // Multi-skin alignment: alt skin aligns by slotName and resolves linkedmesh
  assert.ok(res.rig.skins && res.rig.skins.alt)
  assert.equal(res.rig.skins.alt.point_slot, undefined)
  assert.equal(res.rig.skins.alt.bbox_slot, undefined)
  assert.equal(res.rig.skins.alt.clip_slot, undefined)
  assert.ok(res.rig.skins.alt.clipped_slot)
  assert.ok(res.rig.skins.alt.clipped_slot.mesh.vertices.length === 8)

  // Default-skin linkedmesh import counter check
  const skelLinked = JSON.parse(JSON.stringify(skel))
  skelLinked.slots[3].attachment = 'body_link'
  skelLinked.skins[0].attachments.clipped_slot.body_link = {
    type: 'linkedmesh',
    parent: 'body_mesh',
    skin: 'default',
    path: 'body_alt'
  }
  const linkedRes = importSpineToOpenRig({ skeletonJson: skelLinked, atlasText })
  assert.equal(linkedRes.interopReport.importedLinkedMeshes, 1)
  assert.equal(linkedRes.interopReport.warnings.length, 0)

  // Polygon hitArea evaluation & maskOnly exclusion in hitTest
  const ev = createRigEvaluator(res.rig)
  const st = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  const area = st.hitAreasWorld.find((a) => a.id === 'diamond_box')
  assert.ok(area && Array.isArray(area.polygon) && area.polygon.length === 8)
  const cx = area.x + area.width * 0.5
  const cy = area.y + area.height * 0.5
  const hitInside = ev.hitTest(cx, cy)
  assert.equal(hitInside.hit, true)
  assert.equal(hitInside.areaId, 'diamond_box')
  // Top-left corner of diamond's AABB is inside clipped_slot quad (50x50), NOT inside diamond polygon!
  const hitCorner = ev.hitTest(area.x + 2, area.y + 2)
  assert.equal(hitCorner.areaId, '')

  // rig-schema rejects odd/short/invalid polygon
  assert.equal(validateRigDocument({
    ...res.rig,
    hitAreas: [{ id: 'bad', x: 0, y: 0, width: 10, height: 10, polygon: [0, 0, 10] }]
  }).ok, false)

  // live2d-presets stageTint sanitization
  const tintPreset = sanitizeLive2dStagePreset({
    stageTint: { opacity: 0.72, multiplyColor: '#ff8040', screenColor: [0.1, 2, -0.5] }
  })
  assert.equal(tintPreset.stageTint.opacity, 0.72)
  assert.deepEqual(tintPreset.stageTint.multiplyColor, [1, 0.502, 0.251])
  assert.deepEqual(tintPreset.stageTint.screenColor, [0.1, 1, 0])
  assert.equal(sanitizeLive2dStagePreset({ stageTint: { opacity: 0.01 } }).stageTint.opacity, 0.1)
  assert.equal(sanitizeLive2dStagePreset({ stageTint: { multiplyColor: 'nope' } }), null)
})

test('Wave 29: Spine explicit bounds auto-framing, clipping bind visibility, empty-default skin auto-select, cross-skin linkedmesh, chained pathConstraints, and complex MIT fixtures QA', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const { loadPetPackFromDirectory } = require('../../packages/shared/runtime/pet-pack-loader.cjs')
  const { evaluateRigQa } = require('../../packages/shared/runtime/rig/rig-qa.cjs')
  const { validatePackModelAssets, buildRigSummary } = require('../../apps/desktop/src/services/pet-pack/pack-validation.js')

  const atlasText = [
    'sheet.png',
    'size: 128,128',
    'limb',
    '  bounds: 0, 0, 32, 64'
  ].join('\n')

  // 1) Explicit skeleton.x/y/width/height framing + inactive clipping slot + empty-default multi-skin auto-select + cross-skin linkedmesh + out-of-order path chainScale
  const skel = {
    skeleton: { spine: '4.2.22', x: -100, y: -20, width: 200, height: 300 },
    bones: [
      { name: 'root' },
      { name: 'c1', parent: 'root', y: 100, rotation: -90, length: 40 },
      { name: 'c2', parent: 'c1', x: 40, length: 40 },
      { name: 'c3', parent: 'c2', x: 40, length: 40 }
    ],
    path: [
      { name: 'chain_p', bones: ['c1', 'c3', 'c2'], target: 'p_slot', spacingMode: 'percent', rotateMode: 'chainScale', position: 0, spacing: 0.333 }
    ],
    slots: [
      { name: 'p_slot', bone: 'root', attachment: 'p_att' },
      { name: 'clip_idle_off', bone: 'root', attachment: null },
      { name: 'body', bone: 'c1', attachment: 'body' },
      { name: 'extra', bone: 'root', attachment: 'extra' }
    ],
    skins: [
      {
        name: 'default',
        attachments: {
          p_slot: { p_att: { type: 'path', vertexCount: 6, vertices: [0, 200, 0, 150, 0, 100, 0, 50, 0, 0, 0, -50] } },
          clip_idle_off: { portal: { type: 'clipping', vertexCount: 4, vertices: [-10, -10, 10, -10, 10, 10, -10, 10] } }
        }
      },
      {
        name: 'base-meshes',
        attachments: {
          body: {
            body: { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 0, 2, 3], vertices: [-20, 40, 20, 40, 20, -40, -20, -40] }
          }
        }
      },
      {
        name: 'full-skins/hero',
        attachments: {
          body: {
            body: { type: 'linkedmesh', parent: 'body', skin: 'base-meshes', path: 'limb' }
          }
        }
      }
    ],
    animations: { idle: {} }
  }
  const imported = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(imported.rig).ok, true)
  // Auto-padded 8% bounds: 200+32=232, 300+48=348 (min 256)
  assert.equal(imported.rig.canvas.width, 256)
  assert.equal(imported.rig.canvas.height, 348)
  // Empty default skin auto-selects full-skins/hero
  assert.equal(imported.rig.activeSkin, 'full-skins/hero')
  // Inactive clipping mask stays hidden at bind pose
  assert.equal(imported.rig.parts.find((p) => p.id === '__clip_clip_idle_off')?.visible, false)
  // Unused accessory slot 'extra' stays hidden with zero bogus full-atlas quad in skins
  assert.equal(imported.rig.parts.find((p) => p.id === 'extra')?.visible, false)
  assert.equal(imported.rig.skins.default.extra?.visible, false)
  // Cross-skin linkedmesh with same name resolves cleanly
  assert.equal(imported.interopReport.importedLinkedMeshes, 1)
  assert.equal(imported.interopReport.warnings.length, 0)
  // Path constraint places c1, c3, c2 smoothly without NaN or parent-child explosion
  const ev = createRigEvaluator(imported.rig)
  const st = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  for (const id of ['c1', 'c2', 'c3']) {
    assert.ok(Number.isFinite(st.bonesWorld[id].x) && Number.isFinite(st.bonesWorld[id].y))
    assert.ok(st.bonesWorld[id].y > 0 && st.bonesWorld[id].y < imported.rig.canvas.height)
  }

  // 2) Both new complex MIT-original showcase fixtures pass validation, interop, and all 16 Rig QA gates
  const fixRoot = path.resolve(__dirname, '../fixtures/rig-packs')
  const openDir = path.join(fixRoot, 'live2d-open-complex-vtuber')
  const openPack = loadPetPackFromDirectory(openDir)
  validatePackModelAssets(openPack)
  const openRig = JSON.parse(fs.readFileSync(path.join(openDir, 'rig.json'), 'utf8'))
  const partBuffers = {}
  for (const part of openRig.parts) {
    if (!partBuffers[part.image]) partBuffers[part.image] = fs.readFileSync(path.join(openDir, part.image))
  }
  const qa = await evaluateRigQa({ rig: openRig, partBuffers, sampleSize: 160 })
  assert.equal(qa.ok, true, `Expected 16/16 QA pass on live2d-open-complex-vtuber, failed: ${JSON.stringify(qa.gates.filter((g) => !g.ok))}`)
  assert.equal(qa.gates.length, 16)
  assert.ok(openRig.parts.length >= 24)
  assert.ok(openRig.bones.length >= 18)

  const spDir = path.join(fixRoot, 'community-spine-42-complex')
  const spPack = loadPetPackFromDirectory(spDir, { allowCommunityAutoDetect: true })
  assert.equal(spPack.synthesizedManifest, true)
  validatePackModelAssets(spPack)
  const spSummary = buildRigSummary(spPack)
  assert.equal(spSummary.interopReport.warnings.length, 0)
  assert.ok(spSummary.interopReport.importedPathConstraints >= 1)
  assert.ok(spSummary.interopReport.importedPhysicsConstraints >= 2)
  assert.ok(spSummary.interopReport.importedBoundingBoxes >= 2)
  assert.ok(spSummary.interopReport.importedClippingMasks >= 2)
  assert.ok(spSummary.interopReport.importedIkTimelines >= 1)
  assert.ok(spSummary.interopReport.availableSkins.includes('acc/star-brooch'))
})

test('Wave 30: combinatorial multi-skin own-slot merging, IK softness/compress/stretch/uniform + timelines, and preset skins sanitization', () => {
  const { sanitizeLive2dStagePreset } = require('../../packages/shared/runtime/rig/live2d-presets.cjs')
  const spDir = path.resolve(__dirname, '../fixtures/rig-packs/community-spine-42-complex')
  const imported = importSpineToOpenRig({
    skeletonJson: JSON.parse(fs.readFileSync(path.join(spDir, 'astral.json'), 'utf8')),
    atlasText: fs.readFileSync(path.join(spDir, 'astral.atlas'), 'utf8')
  })
  assert.equal(imported.rig.skins['acc/star-brooch'].brooch_slot.own, true)
  assert.equal(imported.rig.skins['acc/star-brooch'].torso_slot.own, false)
  const armIk = imported.rig.ikConstraints.find((ik) => ik.id === 'arm_ik')
  assert.ok(armIk)
  assert.equal(armIk.softness, 8)
  assert.equal(armIk.compress, true)
  assert.equal(armIk.stretch, true)
  assert.ok(Array.isArray(imported.rig.animations.casting.ik.arm_ik))

  // Combinatorial multi-skin keeps torso (from starlight) AND shows brooch (from acc/star-brooch) without clobbering!
  const ev = createRigEvaluator(imported.rig)
  const singleStar = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle', skin: 'starlight' })
  assert.equal(singleStar.drawList.some((d) => d.id === 'brooch_slot' && d.visible !== false), false)
  const combined = ev.step({ timeMs: 450, dtMs: 16.67, actionId: 'casting', skins: ['default', 'starlight', 'acc/star-brooch'] })
  assert.equal(combined.drawList.some((d) => d.id === 'torso_slot' && d.visible !== false), true)
  assert.equal(combined.drawList.some((d) => d.id === 'brooch_slot' && d.visible !== false), true)
  assert.ok(Number.isFinite(combined.bonesWorld.arm_u.x) && Number.isFinite(combined.bonesWorld.arm_l.y))

  // Direct solveTwoBoneIk stretch/compress/uniform/softness checks
  const { solveTwoBoneIk } = require('../../apps/desktop/src/stage/rig-evaluator.js')
  const stretched = solveTwoBoneIk({ rootX: 0, rootY: 0, len1: 50, len2: 50, targetX: 150, targetY: 0, stretch: true, uniform: true })
  assert.ok(stretched.scaleX1 > 1.4 && stretched.scaleY1 > 1.4 && stretched.scaleX2 > 1.4)
  const compressed = solveTwoBoneIk({ rootX: 0, rootY: 0, len1: 80, len2: 40, targetX: 10, targetY: 0, compress: true })
  assert.ok(compressed.scaleX1 < 1)
  const soft = solveTwoBoneIk({ rootX: 0, rootY: 0, len1: 50, len2: 50, targetX: 99, targetY: 0, softness: 12 })
  assert.ok(Math.hypot(soft.midX, soft.midY) <= 50.01)

  // live2d-presets skins sanitization (dedupe, max 16, prototype guards)
  const sanitized = sanitizeLive2dStagePreset({
    skins: ['skin-base', '__proto__', 'eyes/violet', 'skin-base', 'constructor', 'hair/pink']
  })
  assert.deepEqual(sanitized.skins, ['skin-base', 'eyes/violet', 'hair/pink'])
})

test('Wave 31: Spine 4.2 split-axis bones, attachments FFD deform (unweighted & weighted), animated transform/path/physics, skin-scoped constraints, and stacked overlayExpressions', () => {
  const { sanitizeLive2dStagePreset } = require('../../packages/shared/runtime/rig/live2d-presets.cjs')
  const spDir = path.resolve(__dirname, '../fixtures/rig-packs/community-spine-42-complex')
  const imported = importSpineToOpenRig({
    skeletonJson: JSON.parse(fs.readFileSync(path.join(spDir, 'astral.json'), 'utf8')),
    atlasText: fs.readFileSync(path.join(spDir, 'astral.atlas'), 'utf8')
  })
  assert.equal(imported.interopReport.warnings.length, 0)
  assert.ok(imported.interopReport.importedTransformTimelines >= 1)
  assert.ok(imported.interopReport.importedPathTimelines >= 1)
  assert.ok(imported.interopReport.importedPhysicsTimelines >= 1)
  assert.ok(imported.interopReport.deformTimelinesCount >= 2)
  assert.ok(Array.isArray(imported.rig.animations.wave.bones.head.translateX))
  assert.ok(Array.isArray(imported.rig.animations.wave.bones.head.translateY))
  assert.ok(Array.isArray(imported.rig.animations.casting.transform.orb_follow))
  assert.ok(Array.isArray(imported.rig.animations.casting.path.scarf_path.position))
  assert.ok(Array.isArray(imported.rig.animations.casting.physics.cape_phys.wind))

  const ev = createRigEvaluator(imported.rig)
  const w0 = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'wave', physicsEnabled: false })
  const wMid = ev.step({ timeMs: 500, dtMs: 16.67, actionId: 'wave', physicsEnabled: false })
  assert.notDeepEqual(w0.bonesWorld.head.matrix, wMid.bonesWorld.head.matrix)

  const c0 = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'casting' })
  let cMid = c0
  for (let i = 1; i <= 27; i += 1) {
    cMid = ev.step({ timeMs: i * 16.67, dtMs: 16.67, actionId: 'casting' })
  }
  assert.notDeepEqual(c0.bonesWorld.scarf_1.matrix, cMid.bonesWorld.scarf_1.matrix)
  assert.ok(Number.isFinite(cMid.physicsState.cape_phys.angle))

  // Weighted mesh Spine 4.2 attachments.deform + skin-scoped transform constraint
  const weightedAtlas = ['p.png', 'size: 64, 64', 'cloth', '  bounds: 0, 0, 32, 32', ''].join('\n')
  const weightedSkel = {
    skeleton: { spine: '4.2.22', width: 128, height: 128 },
    bones: [
      { name: 'root' },
      { name: 'b1', parent: 'root', x: 0, y: 0, rotation: 90 },
      { name: 'target', parent: 'root', x: 40, y: 20 }
    ],
    transform: [
      { name: 'skin_tc', bones: ['b1'], target: 'target', mixX: 1, mixY: 1, mixRotate: 0, skin: true }
    ],
    slots: [{ name: 'cloth_slot', bone: 'b1', attachment: 'cloth' }],
    skins: [
      {
        name: 'default',
        attachments: {
          cloth_slot: {
            cloth: {
              type: 'mesh',
              uvs: [0, 0, 1, 0, 1, 1, 0, 1],
              triangles: [0, 1, 2, 0, 2, 3],
              vertices: [
                1, 1, -10, 10, 1,
                1, 1, 10, 10, 1,
                1, 1, 10, -10, 1,
                1, 1, -10, -10, 1
              ]
            }
          }
        }
      },
      { name: 'special', transform: ['skin_tc'], attachments: {} }
    ],
    animations: {
      billow: {
        attachments: {
          default: {
            cloth_slot: {
              cloth: {
                deform: [
                  { time: 0, offset: 0, vertices: [0, 0] },
                  { time: 0.5, offset: 2, vertices: [10, 0] },
                  { time: 1.0, offset: 0, vertices: [0, 0] }
                ]
              }
            }
          }
        }
      }
    }
  }
  const wImp = importSpineToOpenRig({ skeletonJson: weightedSkel, atlasText: weightedAtlas })
  assert.equal(wImp.interopReport.deformTimelinesCount, 1)
  assert.deepEqual(wImp.rig.transformConstraints[0].skins, ['special'])
  const wEv = createRigEvaluator(wImp.rig)
  const offSkin = wEv.step({ timeMs: 0, dtMs: 16.67, actionId: 'billow', skin: 'default' })
  const onSkin = wEv.step({ timeMs: 0, dtMs: 16.67, actionId: 'billow', skin: 'special' })
  assert.ok(Math.abs(onSkin.bonesWorld.b1.x - offSkin.bonesWorld.b1.x) > 10, 'skin-scoped transform constraint activates only with owning skin')
  const defMid = wEv.step({ timeMs: 500, dtMs: 16.67, actionId: 'billow', skin: 'default' })
  assert.ok(Math.abs(defMid.drawList[0].vertices[3] - offSkin.drawList[0].vertices[3]) > 5, 'weighted Spine 4.2 deform rotates delta into bind-world space')

  // RigEvaluator stacked overlayExpressions
  const exprRig = structuredClone(imported.rig)
  exprRig.parameters.push({ id: 'ParamCheek', min: 0, default: 0, max: 1 }, { id: 'ParamMouthForm', min: -1, default: 0, max: 1 })
  exprRig.expressions.happy = { parameters: { ParamMouthForm: 0.8 } }
  exprRig.expressions.blush = { parameters: { ParamCheek: 0.9 } }
  const exprEv = createRigEvaluator(exprRig)
  const stacked = exprEv.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle', expression: 'happy', overlayExpressions: ['blush', 'happy', '__proto__'] })
  assert.equal(stacked.parameters.ParamMouthForm, 0.8)
  assert.equal(stacked.parameters.ParamCheek, 0.9)

  // live2d-presets overlayExpressions sanitization
  const preset = sanitizeLive2dStagePreset({ overlayExpressions: ['blush', '__proto__', 'wink', 'blush'] })
  assert.deepEqual(preset.overlayExpressions, ['blush', 'wink'])
})

test('Spine 4.2 absolute Bezier curves within [0,1] time span evaluate smoothly and negate handles on negated channels', () => {
  const atlasText = [
    'sheet.png',
    'size: 256,256',
    'board',
    '  xy: 0, 0',
    '  size: 64, 32',
    '  orig: 64, 32'
  ].join('\n')
  const skel = {
    skeleton: { spine: '4.2.22', width: 512, height: 512 },
    bones: [
      { name: 'root' },
      { name: 'hoverboard-controller', parent: 'root', x: 0, y: 0 }
    ],
    slots: [
      { name: 'board_slot', bone: 'hoverboard-controller', attachment: 'board' }
    ],
    skins: [
      {
        name: 'default',
        attachments: {
          board_slot: { board: { width: 64, height: 32 } }
        }
      }
    ],
    animations: {
      hoverboard: {
        bones: {
          'hoverboard-controller': {
            translate: [
              { time: 0, x: 309, y: 10, curve: [0.064, 319.55, 0.2, 347.85, 0.064, 16.34, 0.2, 9.67] },
              { time: 0.2667, x: 357, y: 20 }
            ],
            rotate: [
              { time: 0, value: 5, curve: [0.064, 12, 0.2, 22] },
              { time: 0.2667, value: 30 },
              { time: 0.5333, value: 30, curve: [0.35, 42, 0.45, 42] },
              { time: 0.8, value: 30 }
            ]
          }
        }
      }
    }
  }

  const imported = importSpineToOpenRig({ skeletonJson: skel, atlasText })
  assert.equal(validateRigDocument(imported.rig).ok, true)
  const trKf0 = imported.rig.animations.hoverboard.bones['hoverboard-controller'].translate[0]
  assert.equal(trKf0.curveAbsolute, true)
  assert.deepEqual(trKf0.curveHandles, [0.064, 319.55, 0.2, 347.85, 0.064, -16.34, 0.2, -9.67])

  const rotKf0 = imported.rig.animations.hoverboard.bones['hoverboard-controller'].rotate[0]
  assert.equal(rotKf0.curveAbsolute, true)
  assert.deepEqual(rotKf0.curveHandles, [0.064, -12, 0.2, -22])

  const rotKfBump = imported.rig.animations.hoverboard.bones['hoverboard-controller'].rotate[2]
  assert.equal(rotKfBump.curveAbsolute, true)
  assert.deepEqual(rotKfBump.curveHandles, [0.35, -42, 0.45, -42])

  const ev = createRigEvaluator(imported.rig)
  const rootPos = ev.step({ timeMs: 0, dtMs: 16.67, actionId: 'hoverboard' }).bonesWorld.root
  const mid = ev.step({ timeMs: 133, dtMs: 16.67, actionId: 'hoverboard' })
  const relX = mid.bonesWorld['hoverboard-controller'].x - rootPos.x
  const relY = mid.bonesWorld['hoverboard-controller'].y - rootPos.y
  assert.ok(relX >= 309 && relX <= 357, `expected smooth X in [309, 357], got ${relX}`)
  assert.ok(relY >= -20 && relY <= -9, `expected smooth negated Y in [-20, -9], got ${relY}`)

  const bump = ev.step({ timeMs: 666, dtMs: 16.67, actionId: 'hoverboard' })
  const bumpAngleDeg = Math.atan2(bump.bonesWorld['hoverboard-controller'].matrix[1], bump.bonesWorld['hoverboard-controller'].matrix[0]) * (180 / Math.PI)
  assert.ok(bumpAngleDeg < -32 && bumpAngleDeg > -45, `expected y0===y1 curved bump angle in (-45, -32), got ${bumpAngleDeg}`)
})

test('Wave 32: Spine 4.2 1-bone IK, signed/split-axis target-local transform constraints, weighted paths, interleaved order, and spine42 multi-DOF physics', () => {
  const atlasText = [
    'sheet.png',
    'size: 256,256',
    'part',
    '  xy: 0, 0',
    '  size: 32, 32'
  ].join('\n')

  // 1) 1-bone IK aiming + stretch + reflection guard
  const skelIk1 = {
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'aim', parent: 'root', x: 0, y: 0, length: 50 },
      { name: 'target', parent: 'root', x: 0, y: 100 }
    ],
    ik: [
      { name: 'aim_ik', bones: ['aim'], target: 'target', mix: 1, stretch: true }
    ],
    slots: [{ name: 's0', bone: 'aim', attachment: 'part' }],
    skins: [{ name: 'default', attachments: { s0: { part: { width: 32, height: 32 } } } }],
    animations: { idle: {} }
  }
  const resIk1 = importSpineToOpenRig({ skeletonJson: skelIk1, atlasText })
  assert.equal(validateRigDocument(resIk1.rig).ok, true)
  assert.equal(resIk1.interopReport.importedIk, 1)
  assert.equal(resIk1.interopReport.importedOneBoneIk, 1)
  const evIk1 = createRigEvaluator(resIk1.rig)
  const stIk1 = evIk1.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  const aimM = stIk1.bonesWorld.aim.matrix
  const aimDeg = Math.atan2(aimM[1], aimM[0]) * (180 / Math.PI)
  assert.ok(Math.abs(aimDeg - (-90)) < 0.5, `expected 1-bone IK aim straight up (-90deg), got ${aimDeg}`)
  const aimScaleX = Math.hypot(aimM[0], aimM[1])
  assert.ok(Math.abs(aimScaleX - 2.0) < 0.05, `expected stretch scaleX=2.0 for dist 100 / len 50, got ${aimScaleX}`)

  // 2) Signed negative mix + split-axis mixY + target-local rotated offset
  const skelTc = {
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'target', parent: 'root', x: 0, y: 0, rotation: 90 },
      { name: 'follower', parent: 'root', x: 10, y: 0 }
    ],
    transform: [
      { name: 'rot_off', bones: ['follower'], target: 'target', x: 40, y: 0, mixRotate: 0, mixX: 1, mixY: 0, mixScaleX: 0, mixScaleY: 0, mixShearY: 0 }
    ],
    slots: [{ name: 's0', bone: 'follower', attachment: 'part' }],
    skins: [{ name: 'default', attachments: { s0: { part: { width: 32, height: 32 } } } }],
    animations: { idle: {} }
  }
  const resTc = importSpineToOpenRig({ skeletonJson: skelTc, atlasText })
  assert.equal(resTc.rig.transformConstraints[0].translateMix, 1)
  assert.equal(resTc.rig.transformConstraints[0].translateMixY, 0)
  const evTc = createRigEvaluator(resTc.rig)
  const stTc = evTc.step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  // Rotated target (90deg Spine CCW = -90deg canvas) maps local (40, 0) to world delta (0, -40)
  assert.ok(Math.abs(stTc.bonesWorld.follower.x - stTc.bonesWorld.root.x) < 0.5, 'target-local rotated offset X should equal root X')
  assert.ok(Math.abs(stTc.bonesWorld.follower.y - stTc.bonesWorld.root.y) < 0.5, 'mixY=0 keeps follower Y unchanged')

  // Negative mixX = -0.5 drives opposite direction
  const skelNeg = structuredClone(skelTc)
  skelNeg.bones[1].rotation = 0
  skelNeg.transform[0] = { name: 'neg', bones: ['follower'], target: 'target', x: 30, y: 0, mixRotate: 0, mixX: -0.5, mixY: 0, mixScaleX: 0, mixScaleY: 0, mixShearY: 0 }
  const resNeg = importSpineToOpenRig({ skeletonJson: skelNeg, atlasText })
  assert.equal(resNeg.rig.transformConstraints[0].translateMix, -0.5)
  const stNeg = createRigEvaluator(resNeg.rig).step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  assert.ok(Math.abs((stNeg.bonesWorld.follower.x - stNeg.bonesWorld.root.x) - 0) < 0.5, '10 + (30 - 10) * (-0.5) = 0')

  // 3) Weighted path constraint bends dynamically with driving bone + interleaved constraint order + spine42 physics
  const skelWPath = {
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'driver', parent: 'root', x: 0, y: 0 },
      { name: 'seg', parent: 'root', x: 0, y: 0, length: 40 },
      { name: 'phys_bone', parent: 'driver', x: 0, y: 10, length: 30 }
    ],
    path: [
      { name: 'wp', bones: ['seg'], target: 'wp_slot', positionMode: 'percent', spacingMode: 'fixed', rotateMode: 'tangent', position: 0.9, spacing: 20, order: 1 }
    ],
    physics: [
      { name: 'sway', bone: 'phys_bone', x: 0.6, y: 0.4, rotate: 1, inertia: 1, strength: 80, damping: 0.85, wind: 2, order: 2 }
    ],
    slots: [
      { name: 'wp_slot', bone: 'root', attachment: 'curve' },
      { name: 's0', bone: 'phys_bone', attachment: 'part' }
    ],
    skins: [{
      name: 'default',
      attachments: {
        wp_slot: {
          curve: {
            type: 'path',
            vertexCount: 6,
            vertices: [
              1, 0, 0, 0, 1,
              1, 0, 20, 0, 1,
              1, 0, 40, 0, 1,
              1, 1, 60, 0, 1,
              1, 1, 80, 0, 1,
              1, 1, 100, 0, 1
            ]
          }
        },
        s0: { part: { width: 32, height: 32 } }
      }
    }],
    animations: {
      shift: {
        bones: {
          driver: { translate: [{ time: 0, x: 0, y: 0 }, { time: 0.5, x: 0, y: 40 }, { time: 1.0, x: 0, y: 0 }] }
        }
      }
    }
  }
  const resWPath = importSpineToOpenRig({ skeletonJson: skelWPath, atlasText })
  assert.equal(validateRigDocument(resWPath.rig).ok, true)
  assert.equal(resWPath.interopReport.importedWeightedPaths, 1)
  assert.equal(resWPath.rig.physics[0].mode, 'spine42')
  assert.equal(resWPath.rig.pathConstraints[0].order, 1)
  assert.equal(resWPath.rig.physics[0].order, 2)
  const evWPath = createRigEvaluator(resWPath.rig)
  const w0 = evWPath.step({ timeMs: 0, dtMs: 16.67, actionId: 'shift' })
  const w1 = evWPath.step({ timeMs: 500, dtMs: 16.67, actionId: 'shift' })
  assert.ok(w1.bonesWorld.seg.y < w0.bonesWorld.seg.y - 20, 'weighted path constraint should bend upward with driver bone')
  assert.ok(Number.isFinite(w1.physicsState.sway.swayX) && Math.abs(w1.physicsState.sway.swayX) > 0, 'spine42 multi-DOF physics should produce finite swayX')

  // 4) Omitted Spine constraint order defaults to 0 (runs before order: 1)
  const skelOrder0 = {
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'thigh', parent: 'root', x: 0, y: 80, length: 40, rotation: -90 },
      { name: 'shin', parent: 'thigh', x: 40, y: 0, length: 40 },
      { name: 'ik_target', parent: 'root', x: 40, y: 40 },
      { name: 'follower', parent: 'root', x: 0, y: 0, length: 20 }
    ],
    ik: [
      // order omitted -> defaults to 0 in Spine JSON
      { name: 'leg_ik', bones: ['thigh', 'shin'], target: 'ik_target', mix: 1 }
    ],
    path: [
      { name: 'follow_shin', bones: ['follower'], target: 'p_slot', positionMode: 'percent', spacingMode: 'fixed', rotateMode: 'tangent', position: 0.9, spacing: 10, order: 1 }
    ],
    slots: [
      { name: 'p_slot', bone: 'root', attachment: 'p' },
      { name: 's0', bone: 'follower', attachment: 'part' }
    ],
    skins: [{
      name: 'default',
      attachments: {
        p_slot: {
          p: {
            type: 'path',
            vertexCount: 6,
            vertices: [
              1, 2, 0, 0, 1,
              1, 2, 10, 0, 1,
              1, 2, 20, 0, 1,
              1, 2, 30, 0, 1,
              1, 2, 40, 0, 1,
              1, 2, 40, 0, 1
            ]
          }
        },
        s0: { part: { width: 16, height: 16 } }
      }
    }],
    animations: { idle: {} }
  }
  const resOrder0 = importSpineToOpenRig({ skeletonJson: skelOrder0, atlasText })
  assert.equal(validateRigDocument(resOrder0.rig).ok, true)
  assert.equal(resOrder0.rig.ikConstraints[0].order, 0, 'omitted IK order must default to 0 when other constraints specify order')
  const stOrder0 = createRigEvaluator(resOrder0.rig).step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  // With leg_ik (order 0) running before follow_shin (order 1), follower tracks the IK-solved shin tip (x ~ root.x + 40, y ~ root.y - 40)
  const expectedTipX = stOrder0.bonesWorld.ik_target.x
  const expectedTipY = stOrder0.bonesWorld.ik_target.y
  assert.ok(Math.abs(stOrder0.bonesWorld.follower.x - expectedTipX) < 6, `follower X (${stOrder0.bonesWorld.follower.x}) should track IK-solved target X (${expectedTipX})`)
  assert.ok(Math.abs(stOrder0.bonesWorld.follower.y - expectedTipY) < 6, `follower Y (${stOrder0.bonesWorld.follower.y}) should track IK-solved target Y (${expectedTipY})`)

  // 5) bone.inherit = 'noRotationOrReflection' bind-pose parity in spine-importer.cjs
  const skelInherit = {
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [
      { name: 'root' },
      { name: 'parent_rot', parent: 'root', x: 0, y: 0, rotation: -45, length: 40 },
      { name: 'flat_child', parent: 'parent_rot', x: 40, y: 0, rotation: 0, length: 60, inherit: 'noRotationOrReflection' }
    ],
    slots: [{ name: 'foot_slot', bone: 'flat_child', attachment: 'foot_mesh' }],
    skins: [{
      name: 'default',
      attachments: {
        foot_slot: {
          foot_mesh: {
            type: 'mesh',
            uvs: [0, 0, 1, 0, 1, 1],
            triangles: [0, 1, 2],
            vertices: [
              1, 2, 0, 0, 1,
              1, 2, 60, 0, 1,
              1, 2, 30, 0, 1
            ]
          }
        }
      }
    }],
    animations: { idle: {} }
  }
  const resInherit = importSpineToOpenRig({ skeletonJson: skelInherit, atlasText })
  assert.equal(validateRigDocument(resInherit.rig).ok, true)
  const footPart = resInherit.rig.parts.find((p) => p.id === 'foot_slot')
  const stInherit = createRigEvaluator(resInherit.rig).step({ timeMs: 0, dtMs: 16.67, actionId: 'idle' })
  const childWorldY = stInherit.bonesWorld.flat_child.y
  // Vertex 1 (local 60,0) must sit horizontally aligned with flat_child Y, not tilted 45deg down
  assert.ok(Math.abs(footPart.mesh.vertices[3] - childWorldY) < 1, `bind vertex Y (${footPart.mesh.vertices[3]}) should match horizontal flat_child Y (${childWorldY})`)
  const drawFoot = stInherit.drawList.find((d) => d.id === 'foot_slot')
  assert.ok(Math.abs(drawFoot.vertices[3] - childWorldY) < 1, `evaluated vertex Y (${drawFoot.vertices[3]}) should stay horizontal at flat_child Y (${childWorldY})`)
})

test('Wave 33: 2-bone IK bendPositive sign & reflected parent safety, multi-attachment slot swapping with deform binding, and standalone alpha timelines', () => {
  const atlasText = [
    'sheet.png',
    'size: 256,256',
    'orb_a',
    '  xy: 0, 0',
    '  size: 32, 32',
    'orb_b',
    '  xy: 40, 0',
    '  size: 48, 48'
  ].join('\n')

  // 1) 2-bone IK bendPositive true vs false (non-reflected) & reflected parent (scaleX: -1)
  const makeIkSkel = (bendPositive, parentScaleX = 1) => ({
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [
      { name: 'root', scaleX: parentScaleX },
      { name: 'thigh', parent: 'root', x: 0, y: 100, length: 50, rotation: -90 },
      { name: 'shin', parent: 'thigh', x: 50, y: 0, length: 50 },
      { name: 'target', parent: 'root', x: 0, y: 20 }
    ],
    ik: [
      { name: 'leg_ik', bones: ['thigh', 'shin'], target: 'target', bendPositive, mix: 1 }
    ],
    slots: [{ name: 's0', bone: 'thigh', attachment: 'orb_a' }],
    skins: [{ name: 'default', attachments: { s0: { orb_a: { width: 32, height: 32 } } } }],
    animations: { idle: {} }
  })
  const impPos = importSpineToOpenRig({ skeletonJson: makeIkSkel(true), atlasText })
  const impNeg = importSpineToOpenRig({ skeletonJson: makeIkSkel(false), atlasText })
  assert.equal(impPos.rig.ikConstraints[0].bendDirection, 1, 'Spine bendPositive:true maps to bendDirection:1')
  assert.equal(impNeg.rig.ikConstraints[0].bendDirection, -1, 'Spine bendPositive:false maps to bendDirection:-1')
  const stPos = createRigEvaluator(impPos.rig).step({ actionId: 'idle', timeMs: 0, dtMs: 16.67 })
  const stNeg = createRigEvaluator(impNeg.rig).step({ actionId: 'idle', timeMs: 0, dtMs: 16.67 })
  assert.ok(stPos.bonesWorld.shin.x < stPos.bonesWorld.thigh.x - 15, `bendPositive:true (Y-down bend=+1) knee bends left (-X), got shin.x=${stPos.bonesWorld.shin.x} thigh.x=${stPos.bonesWorld.thigh.x}`)
  assert.ok(stNeg.bonesWorld.shin.x > stNeg.bonesWorld.thigh.x + 15, `bendPositive:false (Y-down bend=-1, forward knee) knee bends right (+X), got shin.x=${stNeg.bonesWorld.shin.x} thigh.x=${stNeg.bonesWorld.thigh.x}`)

  // Reflected parent (scaleX: -1) still reaches IK target cleanly
  const impRef = importSpineToOpenRig({ skeletonJson: makeIkSkel(false, -1), atlasText })
  const stRef = createRigEvaluator(impRef.rig).step({ actionId: 'idle', timeMs: 0, dtMs: 16.67 })
  assert.ok(Number.isFinite(stRef.bonesWorld.shin.x) && Number.isFinite(stRef.bonesWorld.shin.y), 'reflected 2-bone IK must remain finite')
  const shinM = stRef.bonesWorld.shin.matrix
  const endX = shinM[4] + shinM[0] * 50
  const endY = shinM[5] + shinM[1] * 50
  assert.ok(Math.hypot(endX - stRef.bonesWorld.target.x, endY - stRef.bonesWorld.target.y) < 1.5, `reflected 2-bone IK tip should hit target, err=${Math.hypot(endX - stRef.bonesWorld.target.x, endY - stRef.bonesWorld.target.y)}`)

  // 2) Multi-attachment slot swapping + deform track binding + null hide + standalone alpha timeline
  const skelSwap = {
    skeleton: { spine: '4.2.22', width: 256, height: 256 },
    bones: [{ name: 'root' }],
    slots: [{ name: 'orb_slot', bone: 'root', attachment: 'orb_a' }],
    skins: [{
      name: 'default',
      attachments: {
        orb_slot: {
          orb_a: {
            type: 'mesh',
            uvs: [0, 0, 1, 0, 1, 1, 0, 1],
            triangles: [0, 1, 2, 0, 2, 3],
            vertices: [-16, 16, 16, 16, 16, -16, -16, -16]
          },
          orb_b: {
            type: 'mesh',
            uvs: [0, 0, 1, 0, 1, 1, 0, 1],
            triangles: [0, 1, 2, 0, 2, 3],
            vertices: [-24, 24, 24, 24, 24, -24, -24, -24]
          }
        }
      }
    }],
    animations: {
      fx: {
        slots: {
          orb_slot: {
            attachment: [
              { time: 0, name: 'orb_a' },
              { time: 0.4, name: 'orb_b' },
              { time: 0.8, name: null }
            ],
            alpha: [
              { time: 0, value: 1 },
              { time: 0.5, value: 0.5 },
              { time: 1.0, value: 1 }
            ]
          }
        },
        deform: {
          default: {
            orb_slot: {
              orb_b: [
                { time: 0, offset: 0, vertices: [0, 0, 0, 0, 0, 0, 0, 0] },
                { time: 0.5, offset: 0, vertices: [10, 0, 10, 0, 10, 0, 10, 0] },
                { time: 1.0, offset: 0, vertices: [0, 0, 0, 0, 0, 0, 0, 0] }
              ]
            }
          }
        }
      }
    }
  }
  const impSwap = importSpineToOpenRig({ skeletonJson: skelSwap, atlasText })
  assert.equal(validateRigDocument(impSwap.rig).ok, true)
  assert.ok(impSwap.interopReport.importedSlotAttachments >= 1, 'should record imported alternate slot attachments')
  const evSwap = createRigEvaluator(impSwap.rig)
  const s0 = evSwap.step({ actionId: 'fx', timeMs: 0, dtMs: 16.67 })
  const d0 = s0.drawList.find((d) => d.id === 'orb_slot')
  assert.ok(d0 && Math.abs((d0.vertices[2] - d0.vertices[0]) - 32) < 0.5, 't=0 should render orb_a (width 32)')
  assert.ok(Math.abs(d0.opacity - 1) < 0.05)

  const s1 = evSwap.step({ actionId: 'fx', timeMs: 500, dtMs: 16.67 })
  const d1 = s1.drawList.find((d) => d.id === 'orb_slot')
  assert.ok(d1 && Math.abs((d1.vertices[2] - d1.vertices[0]) - 48) < 0.5, 't=500ms should swap to orb_b (width 48)')
  assert.ok(Math.abs(d1.opacity - 0.5) < 0.05, `standalone alpha timeline should yield ~0.5 opacity at t=500ms, got ${d1.opacity}`)
  const rootX = s1.bonesWorld.root.x
  // orb_b vertex 0 starts at -24 and deforms +10 -> -14 relative to rootX
  assert.ok(Math.abs((d1.vertices[0] - rootX) - (-14)) < 1.0, `deform track for orb_b should apply after swap, got ${d1.vertices[0] - rootX}`)

  const s2 = evSwap.step({ actionId: 'fx', timeMs: 850, dtMs: 16.67 })
  assert.equal(s2.drawList.find((d) => d.id === 'orb_slot'), undefined, 'attachment:null should hide slot at t=850ms')
})
