import {
  cloneActionsConfig,
  cloneCreatorReference,
  clonePetPacks
} from '../../lib/defaults.ts'
import { stripFileExtension } from '@openpet/shared/src/cursor-library.ts'
import type {
  ActionTriggerProposalInboxStatus,
  ActionTriggerProposalType,
  ActionTriggerRuleSpec,
  ActionTriggerRuleSpecInput,
  ActionsConfigViewState,
  CompletedActionFrameInspectionResult,
  CreatorReferenceTargetType,
  CreatorReferenceViewState,
  CreatorWorkflowProgressViewState,
  CreatorWorkflowResult,
  CustomCursorRecord,
  JsonObject,
  PetPackInspectionResult,
  PetPackSummary,
  PetPacksViewState,
  PluginCommandRunResultViewState
} from '@openpet/shared/src/openpet-contracts.ts'

export const demoPetPackSelectionId = 'demo-pet-pack-selection'
export const demoActionFrameSelectionId = 'demo-selection'
export const defaultDemoCreatorReferencePickerPath = '/demo/creator/reference.png'

export const demoPreviewPngDataUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

export const demoCursorAssetUrl = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <path d="M9 5l23 21h-11l8 17-6 3-8-17-8 8z" fill="#111827"/>
  <path d="M9 5l23 21h-11l8 17-6 3-8-17-8 8z" fill="none" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>
</svg>
`)}`.trim()

export const createDemoCustomCursorRecord = (): CustomCursorRecord => ({
  id: 'demo-cursor',
  type: 'custom',
  source: 'uploaded',
  name: stripFileExtension('demo-cursor.png'),
  assetPath: '/demo/cursors/demo-cursor.png',
  assetUrl: demoCursorAssetUrl,
  fileName: 'demo-cursor.png',
  width: 32,
  height: 32,
  byteSize: 2048,
  hotspotX: 0,
  hotspotY: 0,
  createdAt: '2026-06-19T10:00:00.000Z'
})

export const createDemoInspection = (actionId = 'wave'): CompletedActionFrameInspectionResult => ({
  canceled: false,
  selectionId: demoActionFrameSelectionId,
  folderName: 'demo-wave',
  actionId,
  inspection: {
    valid: true,
    frameCount: 2,
    maxWidth: 8,
    maxHeight: 8,
    frames: [
      { fileName: '01_no_bg.png', width: 8, height: 8, hasAlpha: true },
      { fileName: '02_no_bg.png', width: 8, height: 8, hasAlpha: true }
    ],
    skippedFiles: [],
    errors: [],
    warnings: []
  }
})

export const cloneDemoInspectionResult = (
  source: CompletedActionFrameInspectionResult,
  selectionIdOverride?: string
): CompletedActionFrameInspectionResult => ({
  ...source,
  ...(selectionIdOverride !== undefined ? { selectionId: selectionIdOverride } : {}),
  inspection: {
    ...source.inspection,
    frames: source.inspection.frames.map((frame) => ({ ...frame })),
    skippedFiles: [...source.inspection.skippedFiles],
    errors: [...source.inspection.errors],
    warnings: [...source.inspection.warnings]
  }
})

export const createDemoPetPackInspectionPack = (): PetPackSummary => ({
  id: 'demo-imported-cat',
  displayName: 'Demo Imported Cat',
  version: '1.0.0',
  source: 'local',
  rootPath: '/demo/imports/demo-imported-cat',
  active: false,
  actionCount: 5,
  defaultAction: 'idle',
  clickAction: 'wave'
})

export const createDemoPetPackInspectionResult = (): PetPackInspectionResult => ({
  canceled: false,
  selectionId: demoPetPackSelectionId,
  folderName: 'demo-imported-cat',
  valid: true,
  errors: [],
  warnings: [],
  pack: createDemoPetPackInspectionPack()
})

export const cloneDemoPetPackInspectionResult = (
  source: PetPackInspectionResult
): PetPackInspectionResult => ({
  ...source,
  pack: source.pack ? { ...source.pack } : undefined,
  errors: [...(source.errors || [])],
  warnings: [...(source.warnings || [])]
})

export const createDemoImportedAction = (
  actionId = 'wave',
  label = actionId
): ActionsConfigViewState['actions'][number] => ({
  id: actionId,
  label,
  kind: 'manual',
  frameCount: 2,
  frameWidth: 8,
  frameHeight: 8,
  frameMs: 120,
  loop: false
})

export const createDemoPetPacks = (): PetPacksViewState => clonePetPacks({
  activePackId: 'legacy-cat',
  packs: [
    {
      id: 'legacy-cat',
      displayName: 'Legacy Cat',
      version: '1.0.0',
      source: 'built-in',
      rootPath: '/demo/pet-packs/legacy-cat',
      active: true,
      actionCount: 3,
      defaultAction: 'idle',
      clickAction: 'wave'
    },
    {
      id: 'citrus-cat',
      displayName: 'Citrus Cat',
      version: '1.2.0',
      source: 'local',
      rootPath: '/demo/pet-packs/citrus-cat',
      active: false,
      actionCount: 4,
      defaultAction: 'idle',
      clickAction: 'wave'
    }
  ]
})

export const normalizeDemoPetPacks = (petPacks: Partial<PetPacksViewState> | null | undefined): PetPacksViewState => {
  const fallback = createDemoPetPacks()
  const nextPetPacks = clonePetPacks(petPacks || fallback)
  const availablePackIds = new Set(nextPetPacks.packs.map((pack) => pack.id))
  const activePackId = availablePackIds.has(nextPetPacks.activePackId)
    ? nextPetPacks.activePackId
    : fallback.activePackId
  return clonePetPacks({
    ...nextPetPacks,
    activePackId,
    packs: nextPetPacks.packs.map((pack) => ({ ...pack, active: pack.id === activePackId }))
  })
}

export const createDemoActionsConfig = (): ActionsConfigViewState => cloneActionsConfig({
  defaultAction: 'idle',
  clickAction: 'wave',
  triggerProposalInbox: [],
  triggerRules: [],
  actions: [
    { id: 'idle', label: 'Idle', kind: 'idle', loop: true, frameCount: 1, frameMs: 120, frameWidth: 8, frameHeight: 8 },
    { id: 'wave', label: 'Wave', kind: 'click', loop: false, frameCount: 1, frameMs: 100, frameWidth: 8, frameHeight: 8 },
    { id: 'sleep', label: 'Sleep', kind: 'idle', loop: true, frameCount: 1, frameMs: 140, frameWidth: 8, frameHeight: 8 }
  ]
})

export const createDemoCreatorStudioImportResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const runId = typeof payload?.runId === 'string' && payload.runId.trim()
    ? payload.runId.trim()
    : '2026-06-19-creator-studio-pet-008'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'import-approved-pet',
    exitCode: 0,
    result: {
      ok: true,
      message: `Imported run ${runId}`,
      run: {
        runId,
        status: 'imported',
        currentStep: 'imported',
        importedPackId: 'creator-studio-pet',
        artifacts: {
          outputDir: `/tmp/openpet/runs/${runId}/outputs`,
          bundle: `/tmp/openpet/runs/${runId}/outputs/creator-studio-pet.codex-pet.zip`
        }
      },
      imported: {
        pack: {
          id: 'creator-studio-pet'
        }
      }
    }
  }
}

export const createDemoCreatorStudioActionImportResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const runId = typeof payload?.runId === 'string' && payload.runId.trim()
    ? payload.runId.trim()
    : '2026-06-19-creator-studio-action-008'
  const failedTriggerHandoff = payload?.triggerProposalFailure === true || runId === 'run-demo-action-trigger-handoff-fail'
  const missingTriggerHandoffRecord = payload?.triggerProposalMissingRecord === true || runId === 'run-demo-action-trigger-handoff-missing'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'import-approved-action',
    exitCode: 0,
    result: {
      ok: true,
      message: `Imported action shy-spin from run ${runId}`,
      run: {
        runId,
        status: 'imported',
        currentStep: 'imported',
        importedActionId: 'shy-spin',
        artifacts: {
          actionFrames: {
            framesDir: `/tmp/openpet/runs/${runId}/frames/actions/shy-spin`
          }
        }
      },
      imported: {
        ok: true,
        result: {
          importedAction: {
            id: 'shy-spin'
          }
        }
      },
      ...(!missingTriggerHandoffRecord
        ? {
            triggerProposalSubmission: failedTriggerHandoff
              ? {
                  ok: false,
                  error: 'proposal write failed via OPENPET_BRIDGE_TOKEN=bridge-secret at /Users/mango/private/proposal.json from http://127.0.0.1:8787/creator/trigger-proposals/submit'
                }
              : {
                  ok: true,
                  proposal: {
                    id: 'proposal:click:shy-spin:test'
                  }
                }
          }
        : {})
    }
  }
}

export const createDemoCreatorStudioDraftTaskResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const prompt = typeof payload?.prompt === 'string' && payload.prompt.trim()
    ? payload.prompt.trim()
    : '给当前猫猫新增一个害羞转圈动作'
  const runId = /触发.*交接.*失败|trigger.*handoff.*fail/i.test(prompt)
    ? 'run-demo-action-trigger-handoff-fail'
    : /触发.*交接.*缺失|trigger.*handoff.*missing/i.test(prompt)
      ? 'run-demo-action-trigger-handoff-missing'
      : /失败|高级详情/i.test(prompt)
        ? 'run-demo-action-fail'
        : 'run-demo-action-123'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'draft-task',
    exitCode: 0,
    result: {
      ok: true,
      message: `Drafted task ${runId}`,
      run: {
        runId,
        status: 'draft',
        taskStatus: 'needs_input',
        currentStep: 'task_questions',
        backend: 'provider',
        input: {
          prompt,
          originalPrompt: prompt,
          backend: 'provider'
        },
        generationTask: {
          mode: 'single-action',
          characterBrief: '保持当前宠物的风格和比例',
          actions: [
            {
              actionId: 'shy-spin',
              name: '害羞转圈',
              motionPrompt: '先停顿一下，然后害羞地转一圈，最后回到站立姿势',
              loop: false,
              triggerProposal: { type: 'unbound' }
            }
          ],
          questions: [
            {
              id: 'trigger',
              title: 'Trigger',
              options: ['manual', 'click', 'random', 'state', 'event', 'unbound']
            }
          ]
        }
      }
    }
  }
}

export const createDemoCreatorStudioAnswerResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const runId = typeof payload?.runId === 'string' && payload.runId.trim() ? payload.runId.trim() : 'run-demo-action-123'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'answer-question',
    exitCode: 0,
    result: {
      ok: true,
      message: 'Answered task question trigger',
      run: {
        runId,
        status: 'draft',
        taskStatus: 'ready_for_confirmation',
        currentStep: 'task_preview',
        backend: 'provider',
        generationTask: {
          mode: 'single-action',
          actions: [
            {
              actionId: 'shy-spin',
              name: '害羞转圈',
              motionPrompt: '先停顿一下，然后害羞地转一圈，最后回到站立姿势',
              loop: false,
              triggerProposal: {
                type: 'manual',
                notes: 'User selected manual trigger.'
              }
            }
          ],
          questions: []
        }
      }
    }
  }
}

export const createDemoCreatorStudioConfirmResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const runId = typeof payload?.runId === 'string' && payload.runId.trim() ? payload.runId.trim() : 'run-demo-action-123'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'confirm-task',
    exitCode: 0,
    result: {
      ok: true,
      message: `Confirmed task ${runId}`,
      run: {
        runId,
        status: 'draft',
        taskStatus: 'confirmed',
        currentStep: 'confirmed',
        backend: 'provider',
        generationTask: {
          mode: 'single-action',
          actions: [
            {
              actionId: 'shy-spin',
              name: '害羞转圈',
              motionPrompt: '先停顿一下，然后害羞地转一圈，最后回到站立姿势',
              loop: false,
              triggerProposal: {
                type: 'manual',
                notes: 'User selected manual trigger.'
              }
            }
          ],
          questions: []
        }
      }
    }
  }
}

export const createDemoCreatorStudioGenerateResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const runId = typeof payload?.runId === 'string' && payload.runId.trim() ? payload.runId.trim() : 'run-demo-action-123'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'run-step',
    exitCode: 0,
    result: {
      ok: true,
      message: `Generated pet output for ${runId}`,
      run: {
        runId,
        status: 'ready_for_review',
        taskStatus: 'confirmed',
        currentStep: 'review',
        backend: 'provider',
        artifacts: {
          actionFrames: {
            actionId: 'shy-spin',
            name: '害羞转圈',
            framesDir: `/tmp/openpet/runs/${runId}/frames/actions/shy-spin`,
            triggerProposal: {
              type: 'manual',
              notes: 'User selected manual trigger.'
            }
          }
        }
      }
    }
  }
}

export const createDemoCreatorStudioApproveResult = (payload?: JsonObject): PluginCommandRunResultViewState => {
  const runId = typeof payload?.runId === 'string' && payload.runId.trim() ? payload.runId.trim() : 'run-demo-action-123'
  return {
    ok: true,
    pluginId: 'openpet.creator-studio',
    commandId: 'approve-run',
    exitCode: 0,
    result: {
      ok: true,
      message: `Approved run ${runId}`,
      run: {
        runId,
        status: 'approved',
        taskStatus: 'confirmed',
        currentStep: 'approved',
        backend: 'provider',
        artifacts: {
          actionFrames: {
            actionId: 'shy-spin',
            name: '害羞转圈',
            framesDir: `/tmp/openpet/runs/${runId}/frames/actions/shy-spin`,
            triggerProposal: {
              type: 'manual',
              notes: 'User selected manual trigger.'
            }
          }
        }
      }
    }
  }
}

export const getDemoCreatorStudioRun = (result: PluginCommandRunResultViewState | null | undefined) => {
  const candidate = result?.result
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate) && candidate.run && typeof candidate.run === 'object'
    ? candidate.run as Record<string, unknown>
    : null
}

export const getDemoCreatorStudioRunId = (run: Record<string, unknown> | null) => String(run?.runId || '').trim()

export const getDemoCreatorStudioQuestions = (run: Record<string, unknown> | null) => {
  const generationTask = run?.generationTask
  const questions = generationTask && typeof generationTask === 'object' && !Array.isArray(generationTask)
    ? (generationTask as Record<string, unknown>).questions
    : null
  return Array.isArray(questions) ? questions as Array<Record<string, unknown>> : []
}

export const resolveDemoCreatorStudioAutoAnswer = (question: Record<string, unknown>) => (
  String(question.id || '') === 'trigger' ? 'manual' : ''
)

export const createDemoRigQaReport = (
  creationMode: 'live2d-rig' | 'skeleton-spine',
  decomposeBackend = 'fixture'
) => {
  const rigType = creationMode === 'skeleton-spine' ? 'skeleton-spine' : 'live2d-open'
  const renderMode = rigType
  return {
    ok: true,
    creationMode,
    decomposeBackend,
    renderMode,
    rigType,
    contactSheetRelativePath: 'qa/contact-sheet.png',
    metrics: {
      partsCount: 16,
      bonesCount: rigType === 'skeleton-spine' ? 14 : 9,
      coverage: 0.44
    },
    gates: [
      { id: 'schema-valid', ok: true, detail: 'openpet-rig-v1 valid' },
      { id: 'mesh-integrity', ok: true, detail: '16 parts loaded' },
      { id: 'alpha-coverage', ok: true, detail: 'coverage=44.00% nan=false' },
      { id: 'motion-distinctness', ok: true, detail: 'lookDiff=3.12% poseDiff=5.40%' },
      { id: 'physics-stability', ok: true, detail: 'maxAngleDeg=14.20' },
      { id: 'ik-validity', ok: true, detail: `${rigType === 'skeleton-spine' ? 14 : 9} bones finite` },
      { id: 'hit-areas-valid', ok: true, detail: 'centerHit=true(head) outsideHit=false' }
    ]
  }
}

export const createDemoCreatorDiagnostics = (
  hatchPetAgent: {
    mode: string
    status: string
    code: string
    decision: string
    decisionId: string
  },
  extraProgress?: CreatorWorkflowProgressViewState
) => ({
  runStatus: 'completed',
  currentStep: 'complete',
  reviewStatus: 'approved',
  importStatus: 'completed',
  backend: 'provider',
  backendState: 'completed',
  attemptStatus: 'completed',
  outputCount: 1,
  generatedAt: '2026-07-15T00:00:00.000Z',
  failedAt: '',
  failureReason: '',
  conditioning: null,
  ...(extraProgress ? { progress: extraProgress } : {}),
  hatchPetAgent
})

export const getDemoCreatorReferenceKey = (targetType: CreatorReferenceTargetType, targetId: string) =>
  `${targetType}:${targetId}`

export const createDemoCreatorReferenceFromSourcePath = ({
  targetType,
  targetId,
  sourcePath,
  previous = null
}: {
  targetType: CreatorReferenceTargetType
  targetId: string
  sourcePath: string
  previous?: CreatorReferenceViewState | null
}) => {
  const now = new Date().toISOString()
  return cloneCreatorReference({
    targetType,
    targetId,
    assetPath: sourcePath,
    assetUrl: sourcePath,
    fileName: sourcePath.split('/').pop() || 'reference.png',
    width: 1024,
    height: 1024,
    contentHash: `demo-${targetType}-${targetId}`,
    createdAt: previous?.createdAt || now,
    updatedAt: now
  })
}

export const isUnsupportedDemoDefaultPathReference = (referencePath: string) => (
  /(全面|多视图|三视图|拼图|multi-view|three-view|collage)/i.test(String(referencePath || '').trim())
)

export const createUnsupportedDemoCreatorWorkflowResult = ({
  reference = null
}: {
  reference?: CreatorReferenceViewState | null
} = {}): CreatorWorkflowResult => ({
  ok: true,
  state: 'missing-input',
  code: 'unsupported_reference_image',
  message: '默认一键生成暂只支持单张干净正面图，请改用一张清晰的正面图，不要使用拼图、三视图或多视图合成图。',
  run: null,
  reference,
  activePet: null,
  importedAction: null,
  clickAction: '',
  clickActionChange: null,
  basicActions: null,
  diagnostics: null
})

export const createDemoNewCharacterBasicActions = () => ({
  baseIdentityCoverage: true,
  requiredRealActionIds: [],
  realActionIds: [],
  fallbackActionIds: ['idle', 'waving', 'waiting', 'failed'],
  missingRequiredActionIds: [],
  requiredOfficialActionIds: ['idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review'],
  previewFallbackActionIds: ['idle', 'waving', 'waiting', 'failed'],
  missingRequiredOfficialActionIds: ['idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review'],
  rows: [
    { actionId: 'idle', sourceActionId: 'base-pose', sourceRelativePath: 'demo/base.png', fallback: true, quality: 'base-preview' },
    { actionId: 'waving', sourceActionId: 'base-pose', sourceRelativePath: 'demo/base.png', fallback: true, quality: 'synthesized-preview' },
    { actionId: 'waiting', sourceActionId: 'base-pose', sourceRelativePath: 'demo/base.png', fallback: true, quality: 'synthesized-preview' },
    { actionId: 'failed', sourceActionId: 'base-pose', sourceRelativePath: 'demo/base.png', fallback: true, quality: 'synthesized-preview' }
  ]
})

export const createDemoPartialActionsImportWorkflowResult = (
  runId: string,
  hatchPetAgent: {
    mode: string
    status: string
    code: string
    decision: string
    decisionId: string
  }
): CreatorWorkflowResult => ({
  ok: true,
  state: 'completed',
  code: 'partial_actions_imported',
  message: '已导入可用动作（demo partial）：idle, running-right, running-left',
  run: {
    state: 'completed',
    mode: 'full-pet',
    runId,
    commandId: 'import-available-actions',
    message: 'demo partial import',
    importedActionId: '',
    importedPackId: 'demo-partial-pack',
    activatedPackId: 'demo-partial-pack'
  },
  activePet: {
    id: 'demo-partial-pack',
    displayName: 'Demo Partial Pack',
    version: '1.0.0-partial',
    defaultAction: 'idle',
    clickAction: 'idle',
    actionCount: 3,
    sourceType: 'directory',
    isActive: true,
    isBuiltIn: false
  } as unknown as NonNullable<CreatorWorkflowResult['activePet']>,
  completeness: 'partial',
  availableActionIds: ['idle', 'running-right', 'running-left'],
  failedActionIds: ['waving'],
  omittedActionIds: ['waving', 'jumping', 'failed', 'waiting', 'running', 'review'],
  importNotes: '失败未导入：waving',
  actionAssets: [],
  diagnostics: createDemoCreatorDiagnostics(hatchPetAgent)
})

export const createDemoTriggerPreviewText = (type = '', actionId = '') => {
  if (type === 'random') return `Random trigger rule can play ${actionId} from the host scheduler.`
  if (type === 'state') return `State trigger rule can play ${actionId} when a host state condition matches.`
  if (type === 'event') return `Event trigger rule can play ${actionId} when a host-owned event is received.`
  if (type === 'click') return `Click trigger will set clickAction to ${actionId}.`
  if (type === 'manual') return `Manual trigger keeps ${actionId} available from host UI without automatic scheduling.`
  return `Unbound trigger keeps ${actionId} imported without automatic scheduling.`
}

export const createDemoTriggerRuleSpec = (
  type: 'random' | 'state' | 'event',
  actionId: string,
  proposal: {
    binding?: string
    message?: string
    ruleSpec?: ActionTriggerRuleSpecInput
  } = {}
): ActionTriggerRuleSpec => {
  const ruleSpec = proposal.ruleSpec || {}
  const summary = typeof ruleSpec.summary === 'string' && ruleSpec.summary
    ? ruleSpec.summary
    : (proposal.message || createDemoTriggerPreviewText(type, actionId))
  if (type === 'random') {
    const schedule = ruleSpec.schedule || {}
    const mode = schedule.mode === 'interval' ? 'interval' : 'opportunistic'
    const intervalMs = Number(schedule.intervalMs)
    return {
      schemaVersion: 1,
      type,
      summary,
      schedule: {
        mode,
        ...(mode === 'interval' && Number.isFinite(intervalMs) && intervalMs > 0 ? { intervalMs } : {})
      }
    }
  }
  if (type === 'state') {
    const state = ruleSpec.state || {}
    return {
      schemaVersion: 1,
      type,
      summary,
      state: {
        predicate: typeof state.predicate === 'string' && state.predicate ? state.predicate : (proposal.binding || 'host.state.available'),
        source: typeof state.source === 'string' && state.source ? state.source : 'host'
      }
    }
  }
  const event = ruleSpec.event || {}
  return {
    schemaVersion: 1,
    type,
    summary,
    event: {
      name: typeof event.name === 'string' && event.name ? event.name : (proposal.binding || 'openpet.event'),
      source: typeof event.source === 'string' && event.source ? event.source : 'host'
    }
  }
}

export const createDemoTriggerProposalPreview = (proposal: {
  id?: string
  actionId?: string
  type?: ActionTriggerProposalType
  binding?: string
  sourcePluginId?: string
  sourceRunId?: string
  sourceCommandId?: string
  message?: string
  ruleSpec?: ActionTriggerRuleSpecInput
}) => {
  const actionId = proposal.actionId || ''
  const type = proposal.type || 'unbound'
  const isRule = ['random', 'state', 'event'].includes(type)
  const triggerRuleId = isRule ? `preview:${type}:${actionId}` : undefined
  const triggerRule = isRule
    ? {
        id: triggerRuleId || '',
        actionId,
        type: type as 'random' | 'state' | 'event',
        status: 'active' as const,
        sourceProposalId: proposal.id || '',
        sourcePluginId: proposal.sourcePluginId || '',
        sourceRunId: proposal.sourceRunId || '',
        sourceCommandId: proposal.sourceCommandId || '',
        message: '',
        preview: createDemoTriggerPreviewText(type, actionId),
        ruleSpec: createDemoTriggerRuleSpec(type as 'random' | 'state' | 'event', actionId, {
          binding: proposal.binding,
          message: proposal.message,
          ruleSpec: proposal.ruleSpec
        }),
        createdAt: '2026-06-22T00:00:00.000Z',
        updatedAt: '2026-06-22T00:00:00.000Z'
      }
    : undefined
  return {
    ok: true,
    applied: type === 'click',
    actionId,
    type,
    binding: type === 'click' ? (proposal.binding || 'clickAction') : '',
    code: type === 'click' ? 'will_apply' as const : (isRule ? 'will_create_rule' as const : 'no_binding_required' as const),
    message: isRule
      ? `Preview: a host trigger rule would be created for action: ${actionId}`
      : (type === 'click'
          ? `Preview: clickAction would use action: ${actionId}`
          : `Preview: action trigger proposal does not require an automatic binding: ${actionId}`),
    ...(triggerRule ? { triggerRule, triggerRuleId } : {}),
    preview: createDemoTriggerPreviewText(type, actionId),
    sourcePluginId: proposal.sourcePluginId,
    sourceRunId: proposal.sourceRunId,
    sourceCommandId: proposal.sourceCommandId
  }
}

export const createDemoTriggerRuleFromProposal = (ruleProposal: {
  id?: string
  actionId: string
  type: ActionTriggerProposalType
  binding?: string
  message?: string
  notes?: string
  ruleSpec?: ActionTriggerRuleSpecInput
  sourcePluginId?: string
  sourceRunId?: string
  sourceCommandId?: string
}) => ({
  id: `demo-rule-${ruleProposal.type}-${ruleProposal.actionId}-${Date.now()}`,
  actionId: ruleProposal.actionId,
  type: ruleProposal.type as 'random' | 'state' | 'event',
  status: 'active' as const,
  sourceProposalId: ruleProposal.id || '',
  sourcePluginId: ruleProposal.sourcePluginId || '',
  sourceRunId: ruleProposal.sourceRunId || '',
  sourceCommandId: ruleProposal.sourceCommandId || '',
  message: ruleProposal.message || ruleProposal.notes || '',
  preview: `${ruleProposal.type} rule can play ${ruleProposal.actionId} after host validation.`,
  ruleSpec: createDemoTriggerRuleSpec(ruleProposal.type as 'random' | 'state' | 'event', ruleProposal.actionId, {
    binding: ruleProposal.binding,
    message: ruleProposal.message || ruleProposal.notes || '',
    ruleSpec: ruleProposal.ruleSpec
  }),
  createdAt: '2026-06-22T00:00:00.000Z',
  updatedAt: '2026-06-22T00:00:00.000Z'
})

export const createDemoTriggerProposalInboxItem = (
  proposal: {
    id?: string
    actionId: string
    type: ActionTriggerProposalType
    binding?: string
    sourcePluginId?: string
    sourceRunId?: string
    sourceCommandId?: string
    message?: string
    notes?: string
    ruleSpec?: ActionTriggerRuleSpecInput
  },
  preview: ReturnType<typeof createDemoTriggerProposalPreview>
) => ({
  id: proposal.id || `demo-proposal-${Date.now()}`,
  actionId: proposal.actionId,
  type: proposal.type,
  binding: proposal.type === 'click' ? (proposal.binding || 'clickAction') : '',
  sourcePluginId: proposal.sourcePluginId || '',
  sourceRunId: proposal.sourceRunId || '',
  sourceCommandId: proposal.sourceCommandId || '',
  message: proposal.message || proposal.notes || '',
  status: 'pending' as ActionTriggerProposalInboxStatus,
  triggerRuleId: '',
  preview: preview.preview || '',
  ...(preview.triggerRule?.ruleSpec ? { ruleSpec: preview.triggerRule.ruleSpec } : {}),
  resultCode: '',
  resultMessage: '',
  rejectionReason: '',
  createdAt: '2026-06-22T00:00:00.000Z',
  updatedAt: '2026-06-22T00:00:00.000Z',
  acceptedAt: '',
  rejectedAt: ''
})
