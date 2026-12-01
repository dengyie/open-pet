const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const scriptPath = path.resolve(__dirname, '../../scripts/prune-verified-creator-evidence-duplicate.js')

const fixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-duplicate-evidence-'))
  const dataDir = path.join(root, 'data')
  const runDir = path.join(dataDir, 'runs/2026-11-13-doro')
  const target = 'repairs/repair-1/candidates/jumping'
  const duplicate = path.join(runDir, target, 'candidate.json')
  const recovery = path.join(runDir, 'candidates/jumping/candidate-1/candidate.json')
  fs.mkdirSync(path.dirname(duplicate), { recursive: true })
  fs.mkdirSync(path.dirname(recovery), { recursive: true })
  fs.writeFileSync(duplicate, '{"score":72}\n')
  fs.writeFileSync(recovery, '{"score":72}\n')
  const record = {
    source: path.relative(runDir, duplicate),
    recovery: path.relative(runDir, recovery),
    bytes: fs.statSync(duplicate).size,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(duplicate)).digest('hex')
  }
  const inventoryPath = path.join(root, 'inventory.json')
  fs.writeFileSync(inventoryPath, JSON.stringify({ matches: [{ target, bytes: record.bytes, fileCount: 1, files: [record] }] }))
  return { root, dataDir, runDir, target, duplicate, recovery, inventoryPath }
}

test('duplicate cleanup removes exactly one fully verified subtree and retains its source', (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, [scriptPath, f.dataDir, f.inventoryPath, f.target], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(fs.existsSync(path.join(f.runDir, f.target)), false)
  assert.equal(fs.existsSync(f.recovery), true)
  assert.match(result.stdout, /"retainedSourcesVerified":true/)
})

test('duplicate cleanup refuses changed retained source bytes without removing the duplicate', (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  fs.writeFileSync(f.recovery, 'changed')
  const result = spawnSync(process.execPath, [scriptPath, f.dataDir, f.inventoryPath, f.target], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /hash changed/)
  assert.equal(fs.existsSync(f.duplicate), true)
})

test('duplicate cleanup refuses a target outside the inventoried repair subtree', (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, [scriptPath, f.dataDir, f.inventoryPath, '../candidates/jumping'], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.equal(fs.existsSync(f.duplicate), true)
})

test('duplicate cleanup refuses unlisted files in the target subtree', (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  const uniqueEvidence = path.join(f.runDir, f.target, 'unique-receipt.json')
  fs.writeFileSync(uniqueEvidence, 'unique evidence')
  const result = spawnSync(process.execPath, [scriptPath, f.dataDir, f.inventoryPath, f.target], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.equal(fs.existsSync(uniqueEvidence), true)
})

test('duplicate cleanup refuses a recovery source inside its deletion target', (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  const inventory = JSON.parse(fs.readFileSync(f.inventoryPath, 'utf8'))
  inventory.matches[0].files[0].recovery = inventory.matches[0].files[0].source
  fs.writeFileSync(f.inventoryPath, JSON.stringify(inventory))
  const result = spawnSync(process.execPath, [scriptPath, f.dataDir, f.inventoryPath, f.target], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.equal(fs.existsSync(f.duplicate), true)
})
