const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')

const CURRENT_DOC_FILES = [
  'README.md',
  'HANDOFF.md',
  'TODO.md',
  'development-workflow.md',
  'testing-strategy.md',
  'jishuwendang.md',
  'project-context.json',
  'release-checklist.md',
  'release-evidence/README.md',
  'deployment/openpet-mesh-backend.md',
  'pet-character-generation.md',
  'muse-video-api-contract.md',
  'refactor/03-api-contract.md',
  'refactor/15-channel-retirement.md'
]

const LIVE_DOC_FILES = [
  ...new Set([
    ...CURRENT_DOC_FILES,
    'development-summary.md',
    'project-status-review.md',
    'project-documentation-design.md',
    'openpet-current-todo-architecture.md'
  ])
]

const usage = () => [
  'Usage: node scripts/check-docs-drift.js [--docs-root <dir>] [--json]',
  '',
  'Checks current documentation ownership, source paths, commands, and links.'
].join('\n')

const parseArgs = (argv) => {
  const options = { docsRoot: path.join(ROOT, 'docs'), json: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') options.json = true
    else if (arg === '--docs-root') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`)
      options.docsRoot = path.resolve(value)
      index += 1
    } else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`Unexpected argument: ${arg}`)
  }
  return options
}

const isIsoDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const readText = (root, relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')

const makeCheck = (id, description, run, failure) => ({ id, description, run, failure })

const checkLocalMarkdownLinks = (absolutePath, content, { docsRoot, projectRoot }) => {
  const failures = []
  for (const match of content.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const rawTarget = match[1].trim().split(/\s+/)[0]
    if (!rawTarget || /^(?:[a-z]+:|#)/i.test(rawTarget)) continue
    let target
    try {
      target = decodeURIComponent(rawTarget.split('#')[0])
    } catch {
      failures.push(rawTarget)
      continue
    }
    if (!target) continue
    const resolved = path.resolve(path.dirname(absolutePath), target)
    if (fs.existsSync(resolved)) continue

    const docsRelative = path.relative(docsRoot, resolved)
    const remainsInsideDocsRoot = docsRelative !== '..' &&
      !docsRelative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(docsRelative)
    const repositoryTarget = remainsInsideDocsRoot
      ? path.resolve(projectRoot, 'docs', docsRelative)
      : path.resolve(projectRoot, path.relative(path.dirname(docsRoot), resolved))
    if (!fs.existsSync(repositoryTarget)) failures.push(rawTarget)
  }
  return failures
}

const checkDocsDrift = ({ docsRoot, projectRoot = ROOT }) => {
  const missingFiles = LIVE_DOC_FILES.filter((relativePath) => {
    try {
      return !fs.statSync(path.join(docsRoot, relativePath)).isFile()
    } catch {
      return true
    }
  })
  if (missingFiles.length) {
    return {
      ok: false,
      docsRoot,
      checks: [],
      errors: missingFiles.map((file) => `Missing live doc: ${file}`)
    }
  }

  let context
  try {
    context = JSON.parse(readText(docsRoot, 'project-context.json'))
  } catch (error) {
    return {
      ok: false,
      docsRoot,
      checks: [],
      errors: [`Invalid live doc JSON: project-context.json: ${error.message || error}`]
    }
  }

  const packageJson = JSON.parse(readText(projectRoot, 'package.json'))
  const docs = Object.fromEntries(LIVE_DOC_FILES.map((file) => [file, readText(docsRoot, file)]))
  const rootReadme = readText(projectRoot, 'README.md')
  const rootReadmeZh = readText(projectRoot, 'README.zh-CN.md')
  const agents = readText(projectRoot, 'AGENTS.md')
  const currentDocs = CURRENT_DOC_FILES.map((file) => docs[file]).join('\n')
  const knownArchitecturePaths = [
    'apps/desktop/main.js',
    'apps/desktop/src/services/',
    'apps/desktop/src/sidecar/',
    'apps/desktop/src/services/pet-service.js',
    'apps/control-center/',
    'apps/web-control/',
    'services/backend/index.js',
    'packages/contracts/',
    'packages/shared/runtime/'
  ]

  const validContext = context.updated && isIsoDate(context.updated) &&
    context.project === 'OpenPet' && context.architecture && context.docs && context.validation

  const architecturePathsExist = validContext && knownArchitecturePaths.every((sourcePath) =>
    fs.existsSync(path.join(projectRoot, sourcePath)) &&
    Object.values(context.architecture).includes(sourcePath)
  )

  const expectedScripts = [
    'start', 'dev:control-center', 'dev:web-control', 'test:core', 'test:core:all',
    'test:backend', 'test:tools', 'test:control-center', 'test:web-control',
    'test:resilience', 'test:all', 'check:syntax', 'build:contracts',
    'check:api-contract', 'check:channel-retirement', 'check:docs-drift'
  ]
  const packageScriptsExist = expectedScripts.every((name) => typeof packageJson.scripts?.[name] === 'string')
  const referencedCommands = [...currentDocs, rootReadme, rootReadmeZh, agents].join('\n')
    .matchAll(/\bnpm run ([a-z0-9:-]+)/gi)
  const missingCommands = [...referencedCommands]
    .map((match) => match[1])
    .filter((name) => typeof packageJson.scripts?.[name] !== 'string')

  const markdownFiles = [
    [path.join(projectRoot, 'README.md'), rootReadme],
    [path.join(projectRoot, 'README.zh-CN.md'), rootReadmeZh],
    ...CURRENT_DOC_FILES.map((file) => [path.join(docsRoot, file), docs[file]]),
    [
      path.join(docsRoot, 'deployment/openpet-mesh-backend.md'),
      docs['deployment/openpet-mesh-backend.md'].split('\n## Historical Deployment Records')[0]
    ]
  ]
  const brokenLinks = markdownFiles.flatMap(([filePath, content]) =>
    checkLocalMarkdownLinks(filePath, content, { docsRoot, projectRoot })
      .map((target) => `${path.relative(projectRoot, filePath)} -> ${target}`)
  )
  const apiSnapshot = context.apiSnapshot || {}
  const apiLedger = docs['refactor/03-api-contract.md']
  const apiSnapshotMatchesLedger = Number.isInteger(apiSnapshot.registeredRestRoutes) &&
    Number.isInteger(apiSnapshot.documentedRouteRows) &&
    apiSnapshot.asOf &&
    apiLedger.includes(`${apiSnapshot.registeredRestRoutes} 条已注册路由、${apiSnapshot.documentedRouteRows} 条契约路由行`) &&
    apiLedger.includes(`截至 ${apiSnapshot.asOf}`)

  const checks = [
    makeCheck(
      'project-context-schema',
      'Machine-readable project context has the current schema and a valid update date.',
      () => validContext && context.schemaVersion === 2,
      'project-context.json must use schemaVersion 2 and a valid updated date.'
    ),
    makeCheck(
      'source-architecture-paths',
      'Machine context paths exist in the repository and cover the current runtime layers.',
      () => Boolean(architecturePathsExist),
      'project-context.json architecture paths do not match the source tree.'
    ),
    makeCheck(
      'package-entry-and-workspaces',
      'Documented desktop entry and npm workspaces match package.json.',
      () => packageJson.main === context.architecture?.desktopEntry &&
        ['apps/*', 'services/*', 'packages/*'].every((workspace) => packageJson.workspaces?.includes(workspace)),
      'package.json main/workspaces no longer match project-context.json.'
    ),
    makeCheck(
      'expected-package-scripts',
      'Documented validation and development entrypoints exist in package.json.',
      () => packageScriptsExist,
      `package.json is missing one or more required scripts: ${expectedScripts.filter((name) => !packageJson.scripts?.[name]).join(', ')}`
    ),
    makeCheck(
      'documented-commands-exist',
      'Commands mentioned by current documentation are valid npm scripts.',
      () => missingCommands.length === 0,
      `Unknown npm scripts in current docs: ${[...new Set(missingCommands)].join(', ')}`
    ),
    makeCheck(
      'current-paths-and-ownership',
      'Current docs name the new app paths and do not describe the retired Control Center location.',
      () => knownArchitecturePaths.every((sourcePath) => currentDocs.includes(sourcePath)) &&
        !currentDocs.includes('src/control-center/'),
      'Current docs must describe apps/desktop, apps/control-center, apps/web-control, Backend, and shared packages.'
    ),
    makeCheck(
      'single-active-queue',
      'The doc map and maintainer pages define TODO.md as the sole active queue.',
      () => /only active project queue/i.test(docs['TODO.md']) &&
        /only active work queue/i.test(docs['README.md']) &&
        /active (?:project )?work queue.{0,40}TODO\.md/i.test(docs['HANDOFF.md']),
      'Current docs no longer identify TODO.md as the only active queue.'
    ),
    makeCheck(
      'legacy-summaries-demoted',
      'Legacy summary pages route readers to current authority.',
      () => /legacy alias/i.test(docs['development-summary.md']) &&
        /HANDOFF\.md/i.test(docs['development-summary.md']) &&
        /legacy alias/i.test(docs['project-status-review.md']) &&
        /TODO\.md/i.test(docs['project-status-review.md']),
      'Development/status summaries must be marked as legacy aliases and link to current sources.'
    ),
    makeCheck(
      'historical-plans-demoted',
      'Old governance and TODO architecture docs are explicitly historical.',
      () => /Historical governance\/design record/i.test(docs['project-documentation-design.md']) &&
        /Historical planning snapshot/i.test(docs['openpet-current-todo-architecture.md']),
      'Historical governance and TODO design docs must not present themselves as current truth.'
    ),
    makeCheck(
      'security-and-state-boundaries',
      'Current architecture and maintainer guidance preserve pet-state and secret ownership.',
      () => /PetService[\s\S]*single source of truth/i.test(docs['jishuwendang.md']) &&
        /separately forked child process/i.test(docs['jishuwendang.md']) &&
        !/in-process child/i.test(docs['jishuwendang.md']) &&
        /credentials[\s\S]*Shell/i.test(docs['jishuwendang.md']) &&
        /Windows command processes use (?:the )?Windows Job Object runner/i.test(docs['jishuwendang.md']) &&
        /local HTTP and MCP[\s\S]*loopback-only[\s\S]*disabled by default/i.test(docs['HANDOFF.md']),
      'Current architecture docs must keep PetService, secret, plugin, and loopback boundaries explicit.'
    ),
    makeCheck(
      'canonical-doc-map',
      'The documentation map links to all current authorities.',
      () => ['HANDOFF.md', 'TODO.md', 'project-context.json', 'jishuwendang.md',
        'development-workflow.md', 'testing-strategy.md', 'release-evidence/README.md',
        'deployment/openpet-mesh-backend.md', '../services/backend/README.md']
        .every((file) => docs['README.md'].includes(file)),
      'docs/README.md is missing one or more current authority links.'
    ),
    makeCheck(
      'remote-backend-deployment-boundary',
      'Current deployment notes distinguish host health from Shell session readiness and describe the Shell-owned resident credential flow.',
      () => {
        const currentDeployment = docs['deployment/openpet-mesh-backend.md'].split('\n## Historical Deployment Records')[0]
        return /`tencent-lh`.*`10\.144\.144\.1`/.test(currentDeployment) &&
          /new and migrated settings leave this field empty/i.test(currentDeployment) &&
          /do not prove that the Desktop Shell can attach a session/i.test(currentDeployment) &&
          /OPENPET_HOST_SESSION_TOKEN/.test(currentDeployment) &&
          /Shell-owned SecretService/.test(currentDeployment) &&
          /authenticated `POST \/__openpet\/session` handshake/.test(currentDeployment)
      },
      'deployment/openpet-mesh-backend.md must name the current host, explain the empty migrated SSH default, and preserve the resident-session authentication boundary.'
    ),
    makeCheck(
      'api-ledger-snapshot',
      'The current API ledger matches the machine-readable route snapshot.',
      () => apiSnapshotMatchesLedger,
      'docs/refactor/03-api-contract.md must match route counts and date in project-context.json.'
    ),
    makeCheck(
      'current-local-links',
      'Local links in entry docs resolve to existing repository files.',
      () => brokenLinks.length === 0,
      `Broken local links: ${brokenLinks.join('; ')}`
    )
  ].map((check) => ({ id: check.id, description: check.description, ok: check.run(), failure: check.failure }))

  return {
    ok: checks.every((check) => check.ok),
    docsRoot,
    checks,
    errors: checks.filter((check) => !check.ok).map((check) => check.failure)
  }
}

const printResult = (result) => {
  console.log(`Docs root: ${result.docsRoot}`)
  for (const check of result.checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.id}: ${check.description}`)
  for (const error of result.errors) console.error(`Error: ${error}`)
}

const main = () => {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(usage())
    return
  }
  const result = checkDocsDrift({ docsRoot: options.docsRoot })
  if (options.json) console.log(JSON.stringify(result, null, 2))
  else printResult(result)
  if (!result.ok) process.exit(1)
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    console.error(error.message || error)
    process.exit(1)
  }
}

module.exports = { LIVE_DOC_FILES, CURRENT_DOC_FILES, parseArgs, checkDocsDrift }
