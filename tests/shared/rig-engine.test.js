const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')

const { validateRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
const { parseSpineAtlas, importSpineToOpenRig } = require('../../packages/shared/runtime/rig/spine-importer.cjs')
const { buildLive2DOpenRig, buildSkeletonSpineRig } = require('../../packages/shared/runtime/rig/auto-rigger.cjs')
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
