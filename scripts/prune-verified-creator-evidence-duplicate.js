const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const [dataDirArg, inventoryPathArg, targetRelativePath] = process.argv.slice(2)
if (!dataDirArg || !inventoryPathArg || !targetRelativePath) {
  throw new Error('Usage: node prune-verified-creator-evidence-duplicate.js <data-dir> <inventory.json> <exact-target-relative-path>')
}

const dataDir = fs.realpathSync(dataDirArg)
const runDir = path.join(dataDir, 'runs', '2026-11-13-doro')
const repairsDir = path.join(runDir, 'repairs')
const inventory = JSON.parse(fs.readFileSync(inventoryPathArg, 'utf8'))
const entry = inventory.matches.find((item) => item.target === targetRelativePath)
if (!entry || !Array.isArray(entry.files) || !entry.files.length) throw new Error('Target is not covered by the duplicate inventory')

const currentUid = typeof process.getuid === 'function' ? process.getuid() : null
const targetPath = path.resolve(runDir, targetRelativePath)
const targetStat = fs.lstatSync(targetPath)
if (fs.realpathSync(targetPath) !== targetPath || !targetPath.startsWith(`${repairsDir}${path.sep}`) ||
    targetStat.isSymbolicLink() || !targetStat.isDirectory() || (currentUid !== null && targetStat.uid !== currentUid)) {
  throw new Error('Target path, type, or ownership changed')
}

const hashFile = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
let verifiedBytes = 0
const verifiedTargets = new Set()
for (const file of entry.files) {
  if (!Number.isSafeInteger(file.bytes) || file.bytes < 0 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('Inventory file record is invalid')
  const duplicatePath = path.resolve(runDir, file.source)
  const recoveryPath = path.resolve(runDir, file.recovery)
  if (recoveryPath.startsWith(`${targetPath}${path.sep}`)) throw new Error('Retained source cannot be inside the removal target')
  for (const filePath of [duplicatePath, recoveryPath]) {
    const stat = fs.lstatSync(filePath)
    if (fs.realpathSync(filePath) !== filePath || stat.isSymbolicLink() || !stat.isFile() || (currentUid !== null && stat.uid !== currentUid)) {
      throw new Error('A duplicate or retained source file changed type, ownership, or path')
    }
    if (stat.size !== file.bytes || hashFile(filePath) !== file.sha256) throw new Error('A duplicate or retained source hash changed')
  }
  if (!duplicatePath.startsWith(`${targetPath}${path.sep}`)) throw new Error('Inventory includes a file outside the exact target')
  const relativeTarget = path.relative(targetPath, duplicatePath)
  if (verifiedTargets.has(relativeTarget)) throw new Error('Inventory contains a duplicate target file')
  verifiedTargets.add(relativeTarget)
  verifiedBytes += file.bytes
}

if (verifiedBytes !== entry.bytes || entry.fileCount !== entry.files.length) throw new Error('Inventory totals do not match verified files')
const actualTargets = new Set()
const visit = directory => {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, item.name)
    if (item.isSymbolicLink()) throw new Error('Removal target contains a symlink')
    if (item.isDirectory()) visit(filePath)
    else if (item.isFile()) actualTargets.add(path.relative(targetPath, filePath))
    else throw new Error('Removal target contains an unsupported filesystem entry')
  }
}
visit(targetPath)
if (actualTargets.size !== verifiedTargets.size || [...actualTargets].some(file => !verifiedTargets.has(file))) {
  throw new Error('Inventory does not cover every file in the exact removal target')
}
fs.rmSync(targetPath, { recursive: true })
if (fs.existsSync(targetPath)) throw new Error('Target remains after removal')
console.log(JSON.stringify({ removed: targetRelativePath, bytes: verifiedBytes, files: entry.fileCount, retainedSourcesVerified: true }))
