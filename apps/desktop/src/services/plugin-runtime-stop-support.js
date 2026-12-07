const createPluginRuntimeStopSupport = ({
  killProcess = process.kill,
  signalProcessTree = () => false,
  platform = process.platform
} = {}) => {
  const stopDetachedProcess = (runtime, signal = 'SIGTERM') => {
    const pid = Number(runtime?.pid) || 0
    if (pid > 0) {
      let groupSignaled = false
      try {
        killProcess(-pid, signal)
        groupSignaled = true
      } catch (_) {}
      let treeSignaled = false
      if (!groupSignaled || platform !== 'win32') {
        try {
          treeSignaled = Boolean(signalProcessTree(pid, signal))
        } catch (_) {}
      }
      if (groupSignaled || treeSignaled) return
    }
    runtime.child?.kill?.(signal)
  }

  const stopRuntimeProcessWithFallback = (runtime, signal = 'SIGTERM') => {
    const pid = Number(runtime?.pid) || 0
    if (pid > 0) {
      try {
        if (signalProcessTree(pid, signal)) return
      } catch (_) {}
    }
    runtime.child?.kill?.(signal)
  }

  return {
    forceStopDetachedProcess: stopDetachedProcess,
    stopDetachedProcess,
    stopRuntimeProcessWithFallback
  }
}

module.exports = {
  createPluginRuntimeStopSupport
}
