const { checkRuntime, runCliEntrypoint } = require('../lib/psd2live-bridge')

if (require.main === module) {
  runCliEntrypoint(async ({ payload, config, flags }) => checkRuntime({
    cliPath: flags['cli-path'] ?? payload.cliPath,
    probeArg: flags['probe-arg'] ?? payload.probeArg,
    timeoutMs: flags['timeout-ms'] ?? payload.timeoutMs,
    config
  }), { booleanFlags: ['json'] })
}

module.exports = { checkRuntime }
