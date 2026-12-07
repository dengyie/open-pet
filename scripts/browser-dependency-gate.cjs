'use strict'

function assertBrowserModules(modules) {
  const normalized = [...modules].map((id) => String(id).replaceAll('\\', '/'))
  const forbiddenZod = normalized.filter((id) => /(?:^|\/)node_modules\/(?:.*\/)?zod(?:\/|$)/.test(id))
  if (forbiddenZod.length) throw new Error(`Production browser graph contains zod:\n${forbiddenZod.join('\n')}`)
  const forbiddenDemo = normalized.filter((id) => /(?:^|\/)demo-control-center-api(?:\.[cm]?[jt]s)?$/.test(id))
  if (forbiddenDemo.length) throw new Error(`Production browser graph contains demo-control-center-api:\n${forbiddenDemo.join('\n')}`)
  const forbiddenApiDemo = normalized.filter((id) => /(?:^|\/)api\/demo\//.test(id))
  if (forbiddenApiDemo.length) throw new Error(`Production browser graph contains api/demo/:\n${forbiddenApiDemo.join('\n')}`)
}

function browserDependencyGate() {
  return {
    name: 'openpet-browser-dependency-gate',
    apply: 'build',
    generateBundle() {
      const modules = [...this.getModuleIds()]
      assertBrowserModules(modules)
      const normalizedCwd = process.cwd().replaceAll('\\', '/')
      const modulesRelative = modules.map((id) => id.replaceAll('\\', '/').replace(normalizedCwd, '.'))
      this.emitFile({ type: 'asset', fileName: 'module-graph.json', source: JSON.stringify({ zodModules: 0, modules: modulesRelative }, null, 2) })
    },
  }
}

module.exports = { assertBrowserModules, browserDependencyGate }
