const fs = require('node:fs')
const path = require('node:path')

const { REQUIRED_CHECKS, loadReport, validateReport } = require('./validate-resident-desktop-attach-acceptance-report')

const DEFAULT_OUTPUT_SUFFIX = '-runbook.md'
const inline = (value, fallback = 'unknown') => String(value ?? fallback)
  .replace(/[\r\n]+/g, ' ')
  .replace(/`/g, '′')
  .replace(/\|/g, '&#124;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')

const createRunbook = (report) => {
  const artifact = inline(report.artifact?.appPath || report.artifact?.installer, '(recorded in report)')
  const alias = inline(report.remote?.sshAlias, '<operator-supplied-alias>')
  const rows = REQUIRED_CHECKS.map((check, index) => {
    const instructions = [
      'Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths.',
      index === 0 ? `Confirm artifact ${artifact} was built from ${inline(report.source?.branch, 'the reviewed branch')}@${inline(report.source?.commit, '<commit>')}.` : '',
      index === 1 ? `Confirm the operator entered SSH alias ${alias}; reject the retired gz-cvm alias.` : '',
      index === 2 ? 'Check the resident host health as ready/resident over the intended loopback/SSH path.' : '',
      index === 3 ? 'Save the Desktop session with the accepted credential and record only HTTP status plus a redacted success observation.' : '',
      index === 4 ? 'Repeat with a rejected credential and record only the refusal status/category; never record either credential.' : '',
      index === 5 ? 'Call one authenticated API endpoint through the Desktop session and record status/path only.' : '',
      index === 6 ? 'Trigger one typed Shell reverse-channel request and record the request kind and safe result only.' : '',
      index === 7 ? 'Search renderer state, logs, screenshots, stdout/stderr, and report files for the credential; set nonDisclosureConfirmed only after review.' : '',
      index === 8 ? 'End the session, confirm resident session revocation/cleanup, and record the safe result.' : ''
    ].filter(Boolean).join(' ')
    return `| ${index + 1} | ${check.id} | pending | ${instructions} |`
  }).join('\n')

  return `# Resident Desktop Attach Acceptance Runbook

> Generated from the acceptance report contract. This is an operator packet, not proof of acceptance.

## Scope

- Source: \`${inline(report.source?.branch)}@${inline(report.source?.commit)}\`
- Target: \`${inline(report.platform)}-${inline(report.arch)}\`
- Remote alias: \`${alias}\`
- Host port: \`${inline(report.remote?.hostPort)}\`
- Artifact: \`${artifact}\`

Do not write the resident session credential, rejected credential, provider key, Bearer header, session token, or absolute private path into this runbook, the report, screenshots, logs, or transcripts. Host ready/resident health is a host observation and does not prove Desktop Shell attachment.

## Preflight

1. Use the exact packaged artifact named above on the target OS.
2. Confirm the operator supplied a live SSH alias in Service settings; \`gz-cvm\` is retired.
3. Use a dedicated acceptance profile and keep the resident credential in the Shell-owned secret store.
4. Keep evidence paths relative to the repository/evidence archive.

## Required observations

| # | Check | Status | Operator instruction |
| ---: | --- | --- | --- |
${rows}

## Readiness gate

Run:

\`\`\`bash
npm run validate-resident-desktop-attach-acceptance-report -- <report.json>
\`\`\`

The validator passes only when all ${REQUIRED_CHECKS.length} checks pass, \`credentialPolicy.recorded\` is false, and \`credentialPolicy.nonDisclosureConfirmed\` is true. Use \`--allow-pending\` for an in-progress packet; that mode cannot support an acceptance claim.
`
}

const writeRunbook = ({ report, outputPath, fsImpl = fs }) => {
  const absoluteOutputPath = path.resolve(outputPath)
  fsImpl.mkdirSync(path.dirname(absoluteOutputPath), { recursive: true })
  fsImpl.writeFileSync(absoluteOutputPath, createRunbook(report), 'utf8')
  return absoluteOutputPath
}

const parseArgs = (argv) => {
  const options = { reportPath: '', outputPath: '', help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--output') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error('--output requires a value')
      options.outputPath = value
      index += 1
    } else if (!options.reportPath) options.reportPath = arg
    else throw new Error(`Unexpected argument at position ${index + 1}`)
  }
  if (!options.reportPath && !options.help) throw new Error('Report path is required')
  return options
}

const main = () => {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) return console.log('Usage: node scripts/create-resident-desktop-attach-acceptance-runbook.js <report.json> [--output <runbook.md>]')
  const { report } = loadReport(options.reportPath)
  const validation = validateReport(report, { allowPending: true })
  if (!validation.ok) throw new Error(`Report is not structurally valid: ${validation.errors.join('; ')}`)
  const outputPath = options.outputPath || `${path.resolve(options.reportPath, '..')}/${path.basename(options.reportPath, path.extname(options.reportPath))}${DEFAULT_OUTPUT_SUFFIX}`
  writeRunbook({ report, outputPath })
  console.log('Resident Desktop attach runbook created.')
}

if (require.main === module) {
  try { main() } catch (error) { console.error(error.message || error); process.exit(1) }
}

module.exports = { createRunbook, parseArgs, writeRunbook }
