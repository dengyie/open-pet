// This is an operator-declared acceptance baseline, not a build attestation.
const sourceIdentityErrors = (identity) => {
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
    return ['sourceIdentity must be an object']
  }
  const errors = []
  if (typeof identity.branch !== 'string' || !identity.branch.trim() || /[\x00-\x1f\x7f]/.test(identity.branch)) {
    errors.push('sourceIdentity.branch must be a non-empty single-line string')
  }
  if (typeof identity.commit !== 'string' || !/^[0-9a-f]{7,64}$/i.test(identity.commit)) {
    errors.push('sourceIdentity.commit must be a hexadecimal commit')
  }
  return errors
}

const createSourceIdentity = ({ branch = '', commit = '' } = {}) => {
  if (branch === '' && commit === '') return undefined
  const identity = { branch, commit }
  const errors = sourceIdentityErrors(identity)
  if (errors.length) throw new Error(errors.join('; '))
  return identity
}

const validateSourceIdentity = ({ report, errors, required = false }) => {
  if (!Object.hasOwn(report, 'sourceIdentity')) {
    if (required) errors.push('sourceIdentity object is required when --require-source-identity is used')
    return
  }
  errors.push(...sourceIdentityErrors(report.sourceIdentity))
}

const sourceIdentityLabel = (identity) => identity
  ? `${identity.branch.replace(/[&<>`|\\]/g, (char) => `&#${char.charCodeAt(0)};`)}@${identity.commit}`
  : 'Not recorded; regenerate a pending report with --source-branch and --source-commit'

module.exports = { createSourceIdentity, validateSourceIdentity, sourceIdentityLabel }
