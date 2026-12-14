const bridge = require('./lib/psd2live-bridge')

function activate (ctx = {}) {
  const readConfig = () => (typeof ctx.config?.get === 'function' ? ctx.config.get() : (ctx.config || {}))

  return {
    'check-runtime': async (payload = {}) => bridge.checkRuntime({
      ...(payload || {}),
      config: readConfig()
    }),
    'export-cubism': async (payload = {}) => bridge.exportCubism({
      ...(payload || {}),
      config: readConfig()
    })
  }
}

module.exports = Object.assign(activate, {
  activate,
  ...bridge
})
