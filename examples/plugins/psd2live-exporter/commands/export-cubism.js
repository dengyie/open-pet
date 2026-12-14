const { exportCubism, runCliEntrypoint } = require('../lib/psd2live-bridge')

if (require.main === module) {
  runCliEntrypoint(async ({ payload, config, flags }) => exportCubism({
    cliPath: flags['cli-path'] ?? payload.cliPath,
    psdPath: flags['psd-path'] ?? flags.psd ?? flags.input ?? payload.psdPath,
    packDir: flags['pack-dir'] ?? payload.packDir,
    rigPath: flags['rig-path'] ?? payload.rigPath,
    outputDir: flags['output-dir'] ?? flags.output ?? payload.outputDir,
    modelName: flags['model-name'] ?? payload.modelName,
    scale: flags.scale ?? payload.scale,
    fps: flags.fps ?? payload.fps,
    timeoutMs: flags['timeout-ms'] ?? payload.timeoutMs,
    keepTempPsd: flags['keep-temp-psd'] ?? payload.keepTempPsd,
    config
  }), { booleanFlags: ['keep-temp-psd', 'json'] })
}

module.exports = { exportCubism }
