"use strict"

const crypto = require("node:crypto")

function createActionsSidecarBridge({
  actionService,
  actionImportService,
  petService,
  dialog,
  BrowserWindow = null,
  showOpenDialogForEvent = null,
  getPetWindow = () => null,
  getActivePackId = () => "",
  reloadAndSendAnimations = () => {},
  refreshTriggerRuleRuntime = () => {},
  getTriggerRuntimeDiagnostics = () => ({ currentState: { actionId: "" }, decisions: [] }),
  selectionTtlMs = 10 * 60 * 1000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  allowDirectPath = false,
} = {}) {
  if (!actionService || !actionImportService || !petService) throw new TypeError("Actions Shell authority services are required")

  const selections = new Map()
  const viewState = (animations = null) => ({
    ...(animations || petService.getPreviewAnimations()),
    triggerRuntimeDiagnostics: getTriggerRuntimeDiagnostics(),
  })
  const selectionId = () => `action-selection:${crypto.randomUUID()}`
  const deleteSelection = (id) => {
    const selection = selections.get(id)
    if (!selection) return false
    clearTimeoutImpl(selection.timer)
    selections.delete(id)
    return true
  }
  const rememberSelection = (id, sourceDir, packId) => {
    const timer = setTimeoutImpl(() => deleteSelection(id), selectionTtlMs)
    timer?.unref?.()
    selections.set(id, { sourceDir, packId, timer })
  }
  const stripSensitivePathFields = (result) => {
    if (!result || typeof result !== "object") return result
    const { sourceDir: _sourceDir, path: _path, ...rest } = result
    return rest
  }
  const openDirectoryPicker = async (event = null) => {
    const options = { title: "选择动作帧文件夹", properties: ["openDirectory"] }
    if (typeof showOpenDialogForEvent === "function") {
      return showOpenDialogForEvent(event, options)
    }
    if (typeof dialog?.showOpenDialog !== "function") throw new Error("Shell dialog unavailable")
    const parentWindow = event?.sender && BrowserWindow?.fromWebContents?.(event.sender)
    if (parentWindow && !parentWindow.isDestroyed?.()) {
      return dialog.showOpenDialog(parentWindow, options)
    }
    return dialog.showOpenDialog(options)
  }

  const inspectAndRemember = async ({ sourceDir, actionId }) => {
    const packId = getActivePackId()
    const result = await actionImportService.inspectActionFrames({ sourceDir, actionId })
    if (packId !== getActivePackId()) {
      throw Object.assign(new Error("Active pet pack changed during inspection"), { code: "CONFLICT" })
    }
    const id = selectionId()
    rememberSelection(id, sourceDir, packId)
    return { canceled: false, selectionId: id, ...stripSensitivePathFields(result) }
  }

  const inspectFromIpc = async (event, payload = {}) => {
    const safePayload = payload && typeof payload === "object" ? payload : {}
    if (safePayload.path !== undefined) {
      throw Object.assign(
        new Error("Renderer-supplied frame paths are forbidden; use the native picker"),
        { code: "VALIDATION_FAILED" }
      )
    }
    const selected = await openDirectoryPicker(event)
    if (selected?.canceled || !selected?.filePaths?.[0]) return { canceled: true }
    return inspectAndRemember({ sourceDir: selected.filePaths[0], actionId: safePayload.actionId })
  }

  const inspectFrames = async (payload = {}) => {
    const safePayload = payload && typeof payload === "object" ? payload : {}
    let sourceDir = safePayload.path
    if (sourceDir !== undefined && (typeof sourceDir !== "string" || !sourceDir.trim())) {
      throw Object.assign(new Error("Invalid frame path"), { code: "VALIDATION_FAILED" })
    }
    if (!sourceDir) {
      const selected = await openDirectoryPicker(null)
      if (selected?.canceled || !selected?.filePaths?.[0]) return { canceled: true }
      sourceDir = selected.filePaths[0]
    }
    return inspectAndRemember({ sourceDir, actionId: safePayload.actionId })
  }

  const resolveSelection = (id) => {
    if (typeof id !== "string" || !id || !selections.has(id)) {
      throw Object.assign(new Error("Action frame selection does not exist"), { code: "NOT_FOUND" })
    }
    const selection = selections.get(id)
    if (selection.packId !== getActivePackId()) {
      throw Object.assign(new Error("Active pet pack changed; select the frame folder again"), { code: "CONFLICT" })
    }
    return selection
  }

  const handle = async ({ operation, payload = {} } = {}) => {
    switch (operation) {
      case "get":
        return viewState()
      case "save-config": {
		if (payload.triggerProposal) {
			const triggerProposal = actionService.acceptTriggerProposal(payload.triggerProposal)
			const animations = triggerProposal.applied
				? reloadAndSendAnimations(getPetWindow, petService)
				: viewState()
			if (triggerProposal.applied || triggerProposal.triggerRule) refreshTriggerRuleRuntime()
			return { animations: viewState(animations), triggerProposal }
		}
        const animations = actionService.applyCreatorActionMutation(payload)
        const reloaded = reloadAndSendAnimations(getPetWindow, petService)
        refreshTriggerRuleRuntime()
        return { animations: viewState(reloaded || animations) }
      }
      case "preview-proposal":
        return actionService.previewTriggerProposal(payload)
      case "submit-proposal":
        {
          const result = actionService.submitTriggerProposal(payload)
          return { ...result, animations: viewState(result.animations) }
        }
      case "accept-proposal": {
        const result = actionService.acceptTriggerProposalItem(payload.proposalId)
        const animations = result.triggerProposal?.applied
          ? reloadAndSendAnimations(getPetWindow, petService)
          : result.animations
        if (result.triggerProposal?.applied || result.triggerProposal?.triggerRule) refreshTriggerRuleRuntime()
        return { ...result, animations: viewState(animations) }
      }
      case "reject-proposal":
        {
          const result = actionService.rejectTriggerProposalItem(payload.proposalId, payload.reason || "")
          return { ...result, animations: viewState(result.animations) }
        }
      case "update-rule": {
        const result = actionService.updateTriggerRule(payload.ruleId, {
          ...(payload.status !== undefined ? { status: payload.status } : {}),
          ...(payload.ruleSpec !== undefined ? { ruleSpec: payload.ruleSpec } : {}),
        })
        refreshTriggerRuleRuntime()
        return { ...result, animations: viewState(result.animations) }
      }
      case "delete-rule": {
        const result = actionService.deleteTriggerRule(payload.ruleId)
        refreshTriggerRuleRuntime()
        return { ...result, animations: viewState(result.animations) }
      }
      case "inspect-frames":
        return inspectFrames(payload)
      case "reinspect-frames": {
        const selected = resolveSelection(payload?.selectionId)
        const result = await actionImportService.inspectActionFrames({
          sourceDir: selected.sourceDir,
          actionId: payload?.actionId,
        })
        if (selected.packId !== getActivePackId()) {
          throw Object.assign(new Error("Active pet pack changed; select the frame folder again"), { code: "CONFLICT" })
        }
        return { canceled: false, selectionId: payload.selectionId, ...stripSensitivePathFields(result) }
      }
      case "clear-selection":
        deleteSelection(payload?.selectionId)
        return { ok: true }
      case "import-frames": {
        if (payload?.path !== undefined && !allowDirectPath) {
          throw Object.assign(new Error("Direct frame paths are forbidden; use a selectionId"), { code: "VALIDATION_FAILED" })
        }
        const hasSelectionId = Boolean(payload?.selectionId)
        const selected = hasSelectionId
          ? resolveSelection(payload.selectionId)
          : (allowDirectPath && typeof payload?.path === "string" && payload.path.trim()
              ? { sourceDir: payload.path, packId: getActivePackId() }
              : resolveSelection(payload?.selectionId))
        if (!selected?.sourceDir) {
          throw Object.assign(new Error("Action frame selection does not exist"), { code: "NOT_FOUND" })
        }
        const inspectionResult = await actionImportService.inspectActionFrames({
          sourceDir: selected.sourceDir,
          actionId: payload?.actionId,
        })
        if (hasSelectionId) {
          resolveSelection(payload.selectionId)
        } else if (selected.packId !== getActivePackId()) {
          throw Object.assign(new Error("Active pet pack changed; select the frame folder again"), { code: "CONFLICT" })
        }
        if (!inspectionResult?.inspection?.valid) {
          return {
            ok: false,
            inspectionResult: {
              canceled: false,
              ...(hasSelectionId ? { selectionId: payload.selectionId } : {}),
              ...stripSensitivePathFields(inspectionResult),
            },
          }
        }
        let result
        try {
          result = await actionImportService.importActionFrames({
            sourceDir: selected.sourceDir,
            actionId: payload.actionId,
            label: payload.label,
          })
        } finally {
          if (hasSelectionId) deleteSelection(payload.selectionId)
        }
        const animations = reloadAndSendAnimations(getPetWindow, petService)
        refreshTriggerRuleRuntime()
        return { ok: true, canceled: false, result, animations: viewState(animations) }
      }
      case "delete-action": {
        const result = await actionImportService.deleteAction(payload.actionId)
        const animations = reloadAndSendAnimations(getPetWindow, petService)
        refreshTriggerRuleRuntime()
        return { animations: viewState(animations), result }
      }
      default:
        throw new Error(`Unsupported Actions bridge operation: ${String(operation || "")}`)
    }
  }

  return { handle, inspectFromIpc }
}

module.exports = { createActionsSidecarBridge }
