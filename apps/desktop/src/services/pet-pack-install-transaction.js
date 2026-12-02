const fs = require('node:fs')
const path = require('node:path')
const { renameWithWindowsRetrySync, rmSyncWithWindowsRetry } = require('./json-file-utils')

// Staging and rollback live beside the install so every rename stays on the
// same filesystem. Only paths allocated by this transaction are cleaned up.
const installPetPackDirectory = ({ sourceDir, targetDir, validateStaging, commit, rollbackCommit }) => {
  const stagingDir = fs.mkdtempSync(path.join(path.dirname(targetDir), `.${path.basename(targetDir)}.staging-`))
  const backupDir = `${stagingDir}.backup-${process.pid}`
  let backupCreated = false
  let promoted = false
  let commitAttempted = false
  let result
  try {
    fs.cpSync(sourceDir, stagingDir, { recursive: true })
    validateStaging(stagingDir)
    if (fs.existsSync(targetDir)) {
      const stat = fs.lstatSync(targetDir)
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Pet pack install target must be a regular directory')
      renameWithWindowsRetrySync(targetDir, backupDir, { maxRetries: 6 })
      backupCreated = true
    }
    renameWithWindowsRetrySync(stagingDir, targetDir, { maxRetries: 6 })
    promoted = true
    commitAttempted = true
    result = commit()
  } catch (error) {
    const rollbackErrors = []
    const recover = operation => {
      try { operation() } catch (failure) { rollbackErrors.push(failure) }
    }
    // Move the failed new install aside before restoring the old directory.
    // If restoration itself fails, retain both versions for recovery.
    if (promoted) recover(() => renameWithWindowsRetrySync(targetDir, stagingDir, { maxRetries: 6 }))
    if (backupCreated) recover(() => renameWithWindowsRetrySync(backupDir, targetDir, { maxRetries: 6 }))
    if (commitAttempted) recover(rollbackCommit)
    if (!rollbackErrors.length) recover(() => rmSyncWithWindowsRetry(stagingDir))
    if (rollbackErrors.length) error.rollbackErrors = rollbackErrors
    throw error
  }
  // The new install and settings are committed. A cleanup failure must never
  // start rollback after some of the previous version has already been removed.
  if (backupCreated) {
    try { rmSyncWithWindowsRetry(backupDir) } catch (_) {
      console.warn('Pet pack update committed; previous-version cleanup is pending')
    }
  }
  return result
}

module.exports = { installPetPackDirectory }
