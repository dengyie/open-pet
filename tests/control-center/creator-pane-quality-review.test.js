const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (relativePath) => fs.readFileSync(path.resolve(__dirname, '../../', relativePath), 'utf8')

function readCreatorPaneSurface() {
  const creatorPaneDir = path.resolve(__dirname, '../../apps/control-center/src/panes/creator')
  const parts = [read('apps/control-center/src/panes/CreatorPane.tsx')]
  const childFiles = fs.readdirSync(creatorPaneDir)
    .filter((fileName) => fileName.endsWith('.tsx'))
    .sort()
  for (const fileName of childFiles) {
    parts.push(fs.readFileSync(path.join(creatorPaneDir, fileName), 'utf8'))
  }
  return parts.join('\n')
}

test('creator pane renders the mandatory canonical identity review contract', () => {
  const source = readCreatorPaneSurface()
  assert.match(source, /awaiting_identity_review/)
  assert.match(source, /canonical-candidates/)
  assert.match(source, /creator-identity-review/)
  assert.match(source, /candidateId/)
  assert.match(source, /sha256/)
  assert.match(source, /选择此候选|仍然选择此候选/)
  assert.match(source, /重新生成身份候选|retryCreatorIdentity/)
})

test('creator pane renders recommended, warned, selected, and technically unusable paid identity assets with retry guidance', () => {
  const source = readCreatorPaneSurface()
  assert.match(source, /identity-generation-failed/)
  assert.match(source, /身份候选生成失败/)
  assert.match(source, /identityGenerationFailed\s*\?\s*\(progress\.failureReason/)
  assert.match(source, /passingCandidateCount/)
  assert.match(source, /推荐使用/)
  assert.match(source, /未达推荐标准，但可以选择/)
  assert.match(source, /已由你选择/)
  assert.match(source, /技术上不可用/)
  assert.match(source, /duplicateOfCandidateId/)
  assert.match(source, /付费|已保留/)
  assert.match(source, /acceptancePending/)
  assert.match(source, /重新生成身份候选/)
  assert.match(source, /creator-retry-identity-candidates/)
})

test('creator pane offers an identity retry when planner failure occurred before quality-first state existed', () => {
  const source = readCreatorPaneSurface()
  assert.match(source, /creator-planning-failed/)
  assert.match(source, /progress\?\.runStatus === 'failed' && !progress\.qualityFirst/)
  assert.match(source, /creator-retry-planning/)
  assert.match(source, /重试规划并生成主形象/)
})

test('creator pane treats quality as advice while reserving hard disablement for technical failures', () => {
  const source = readCreatorPaneSurface()
  const hook = read('apps/control-center/src/hooks/useCreatorPane.ts')
  assert.match(source, /未达推荐标准，但可以选择/)
  assert.match(source, /推荐使用/)
  assert.match(source, /已由你选择/)
  assert.match(source, /技术上不可用/)
  assert.match(source, /qualityWarningCodes/)
  assert.match(source, /technicalEligible/)
  assert.match(source, /creator-quality-override-confirmation/)
  assert.doesNotMatch(source, /disabled=\{[^}]*!candidate\.eligible/)
  assert.match(hook, /qualityOverride/)
  assert.match(hook, /acknowledgedWarningCodes/)
})

test('creator pane lets owners compare and select retained action candidates without retry generation', () => {
  const source = readCreatorPaneSurface()
  const hook = read('apps/control-center/src/hooks/useCreatorPane.ts')
  const contracts = read('packages/shared/src/openpet-contracts.ts')
  assert.match(source, /creator-action-candidate-review/)
  assert.match(source, /复用已有资产/)
  assert.match(source, /重新生成会产生新的图片请求/)
  assert.match(source, /onAcceptCreatorActionCandidate/)
  assert.match(hook, /creatorApi\.acceptActionCandidate/)
  assert.match(contracts, /CreatorAcceptActionCandidateRequest/)
  assert.match(source, /result\.failureCode/)
  assert.match(source, /状态原因/)
})

test('creator pane surfaces final package quality warnings after a human override', () => {
  const source = readCreatorPaneSurface()
  const contracts = read('packages/shared/src/openpet-contracts.ts')
  assert.match(source, /最终包未达推荐标准，但已保留给你复查/)
  assert.match(source, /packageReview/)
  assert.match(contracts, /packageReview/)
  assert.match(contracts, /qualityWarningCodes/)
})

test('creator pane exposes bounded final-package repair progress and consumed-round state', () => {
  const source = readCreatorPaneSurface()
  const contracts = read('packages/shared/src/openpet-contracts.ts')
  assert.match(source, /最终包返修进行中/)
  assert.match(source, /最终包返修已完成/)
  assert.match(source, /最终包返修已中断/)
  assert.match(source, /本轮已消耗/)
  assert.match(contracts, /finalPackageRepair/)
})

test('creator pane exposes recovery bundle guidance for idle failure', () => {
  const source = readCreatorPaneSurface()
  assert.match(source, /recovery-required/)
  assert.match(source, /creator-export-recovery/)
  assert.match(source, /资产恢复包|恢复包/)
  assert.match(source, /保留|付费资产|坏资产/)
})

test('creator pane gives archived paid retry assets their own review surface', () => {
  const source = readCreatorPaneSurface()
  assert.match(source, /repair-archive/)
  assert.match(source, /creator-repair-assets/)
  assert.match(source, /历史重试资产|历史付费产物/)
  assert.match(source, /archivedPromptAssets/)
  assert.match(source, /查看历史提示词/)
  assert.match(source, /复制历史提示词/)
  assert.match(source, /重新生成|资产审查台/)
})

test('identity acceptance is hash-bound through the Creator backend API', () => {
  const contracts = read('packages/shared/src/openpet-contracts.ts')
  const channels = read('apps/desktop/src/shared/ipc-channels.js')
  const channelsTs = read('apps/desktop/src/shared/ipc-channels.ts')
  const preload = read('apps/desktop/control-center-preload.js')
  const ipc = read('apps/desktop/src/ipc/register-creator-ipc.js')
  const hook = read('apps/control-center/src/hooks/useCreatorPane.ts')
  for (const source of [contracts, hook]) {
    assert.match(source, /accept.*identity|ACCEPT_IDENTITY|acceptCreatorIdentity/i)
  }
  assert.match(contracts, /sha256: string/)
  assert.doesNotMatch(preload, /CREATOR_ACCEPT_IDENTITY|acceptCreatorIdentity/)
  assert.doesNotMatch(ipc, /CREATOR_ACCEPT_IDENTITY|acceptCreatorIdentity/)
  assert.match(channels, /CREATOR_PICK_REFERENCE_IMAGE/)
  assert.match(channelsTs, /CREATOR_PICK_REFERENCE_IMAGE/)
  assert.match(hook, /creatorApi\.acceptIdentity/)
})

test('public quality-first diagnostics expose candidates and next action without absolute paths', () => {
  const facade = read('apps/desktop/src/services/creator-workflow-service.js')
  const candidates = read('apps/desktop/src/services/creator-workflow/candidates.js')
  const progress = read('apps/desktop/src/services/creator-workflow/progress.js')
  const sources = `${facade}\n${candidates}\n${progress}`
  assert.match(sources, /canonicalCandidates/)
  assert.match(sources, /nextAction/)
  assert.match(sources, /candidateRecordRelativePath|relativePath/)
  assert.match(sources, /awaiting_identity_review/)
  assert.match(sources, /recovery-required/)
  assert.match(sources, /stripPreviewDataUrlsFromValue|sanitizeProgressReason/)
})
