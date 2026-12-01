// Safe failure evidence and user-facing failure descriptions.

const { sanitizeLogText } = require('../log-safety')
const { normalizeText, createUniqueTextList } = require('./values')
const { normalizeSafeRelativePath } = require('./paths')

const sanitizeProgressReason = (value) => sanitizeLogText(normalizeText(value), { maxChars: 180 })

const FAILURE_CODE_PLAIN_MESSAGES = Object.freeze({
  'identity-descriptor-distance-high': '角色身份特征偏离参考太多（轮廓/五官/配色不一致）',
  'identity-descriptor-distance': '角色身份特征偏离参考太多',
  identityDescriptorDistance: '角色身份特征偏离参考太多',
  'identity-drift': '角色身份漂移，和参考图不是同一只角色',
  identity_drift: '角色身份漂移，和参考图不是同一只角色',
  row_identity_shape_drift: '动作帧外形相对参考变化过大',
  row_identity_reference_mismatch: '动作帧与身份参考不匹配',
  row_identity_descriptor_mismatch: '动作帧身份描述符不匹配',
  'semantic-mismatch': '动作语义不清晰，看不出目标动作',
  semantic_mismatch: '动作语义不清晰，看不出目标动作',
  'static-motion': '几乎没有真正的动作变化（帧太静）',
  static_motion: '几乎没有真正的动作变化（帧太静）',
  'transform-only-motion': '只是平移/缩放/旋转，没有真实姿态变化',
  transform_only_motion: '只是平移/缩放/旋转，没有真实姿态变化',
  'edge-contact': '角色贴边或裁切，身体不完整',
  edge_contact: '角色贴边或裁切，身体不完整',
  'background-contamination': '背景不干净（有地面/阴影/场景/文字）',
  background_contamination: '背景不干净（有地面/阴影/场景/文字）',
  'baseline-instability': '落脚点/根部位置不稳定',
  baseline_instability: '落脚点/根部位置不稳定',
  'scale-instability': '角色比例在序列中忽大忽小',
  scale_instability: '角色比例在序列中忽大忽小',
  'direction-mismatch': '朝向与目标方向不一致',
  direction_mismatch: '朝向与目标方向不一致',
  action_failed: '动作生成失败',
  workflow_failed: '工作流失败',
  identity_repair_review_required: '身份修复后仍需复查',
  action_repair_review_required: '动作修复后仍需复查'
})

const describeFailureCode = (code) => {
  const normalized = normalizeText(code)
  if (!normalized) return ''
  if (FAILURE_CODE_PLAIN_MESSAGES[normalized]) return FAILURE_CODE_PLAIN_MESSAGES[normalized]
  const dashed = normalized.replace(/_/g, '-')
  if (FAILURE_CODE_PLAIN_MESSAGES[dashed]) return FAILURE_CODE_PLAIN_MESSAGES[dashed]
  const underscored = normalized.replace(/-/g, '_')
  if (FAILURE_CODE_PLAIN_MESSAGES[underscored]) return FAILURE_CODE_PLAIN_MESSAGES[underscored]
  return sanitizeProgressReason(normalized.replace(/[-_]+/g, ' '))
}

const describeFailureEvidence = (input = {}) => {
  const normalizedCode = normalizeText(input.code)
  const rawMessage = sanitizeProgressReason(input.message)
  const plain = describeFailureCode(normalizedCode)
  let plainMessage = plain
  if (rawMessage && plain && rawMessage.toLowerCase() !== normalizedCode.toLowerCase() && rawMessage !== plain) {
    if (!plain.includes(rawMessage) && rawMessage.length <= 80 && !/^[a-z0-9._-]+$/i.test(rawMessage)) {
      plainMessage = `${plain}（${rawMessage}）`
    }
  } else if (!plain && rawMessage) {
    plainMessage = rawMessage
  } else if (!plainMessage) {
    plainMessage = '动作未通过质量检查'
  }
  return {
    code: normalizedCode.slice(0, 80),
    message: plainMessage.slice(0, 180),
    score: Number.isFinite(Number(input.score)) ? Number(input.score) : null
  }
}

const createFailureEvidenceList = (record = {}) => {
  const items = []
  const failureConditions = Array.isArray(record.failureConditions)
    ? record.failureConditions.map((item) => normalizeText(item)).filter(Boolean)
    : []
  for (const code of failureConditions.slice(0, 8)) {
    items.push(describeFailureEvidence({ code, message: code, score: null }))
  }
  const errorText = sanitizeProgressReason(record.error)
  if (errorText && !items.some((item) => item.message === errorText || item.code === errorText || item.code === normalizeText(record.error))) {
    items.unshift(describeFailureEvidence({
      code: failureConditions[0] || 'action_failed',
      message: errorText,
      score: null
    }))
  }
  const scoreCandidates = [
    record?.quality?.score,
    record?.row?.qualityScore,
    record?.score
  ]
  for (const candidate of scoreCandidates) {
    const score = Number(candidate)
    if (Number.isFinite(score) && items[0]) {
      items[0].score = score
      break
    }
  }
  return items
}

const createRunFailureReason = (run = {}) => {
  const status = normalizeText(run?.status)
  const backendState = normalizeText(run?.backendStatus?.state)
  const generatedFailure = run?.artifacts?.generatedImage?.failure?.message
  const rawFailure = generatedFailure || run?.error || (
    status === 'failed' || backendState === 'failed'
      ? run?.backendStatus?.message
      : ''
  )
  const normalizedFailure = normalizeText(rawFailure)
  if (normalizedFailure !== 'canonical_identity_candidates_unusable') {
    return sanitizeProgressReason(normalizedFailure)
  }
  const candidates = Array.isArray(run?.qualityFirst?.canonicalCandidates)
    ? run.qualityFirst.canonicalCandidates
    : []
  const returnedCandidateCount = candidates.filter((candidate) => (
    /^[a-f0-9]{64}$/i.test(normalizeText(candidate?.sha256)) &&
    Boolean(normalizeSafeRelativePath(candidate?.relativePath))
  )).length
  const candidateFailureCodes = candidates.map((candidate) => createUniqueTextList([
    ...(Array.isArray(candidate?.technicalFailureCodes) ? candidate.technicalFailureCodes : []),
    ...(Array.isArray(candidate?.failureCodes) ? candidate.failureCodes : [])
  ]))
  const providerFailureCodes = createUniqueTextList(candidateFailureCodes.flat())
    .filter((code) => /^provider_[a-z0-9_:-]+$/i.test(code))
    .slice(0, 4)
  const everyCandidateFailedAtProvider = candidates.length > 0 && candidateFailureCodes.every((codes) => (
    codes.some((code) => /^provider_[a-z0-9_:-]+$/i.test(code))
  ))
  if (returnedCandidateCount === 0 && everyCandidateFailedAtProvider) {
    return sanitizeProgressReason(
      `图片 Provider 未返回候选图片：${candidates.length}/${candidates.length} 次身份候选请求在传输或响应阶段失败（${providerFailureCodes.join('、') || 'provider_request_error'}）。已保留请求记录和提示词，但没有可预览或选择的图片；请稍后重新生成身份候选`
    )
  }
  if (returnedCandidateCount === 0) {
    return sanitizeProgressReason(
      `身份候选生成失败：${candidates.length || 0} 次请求均未形成可用图片。已保留请求记录和提示词，但没有可预览或选择的图片；请检查具体失败原因后重新生成身份候选`
    )
  }
  return sanitizeProgressReason(
    `没有身份候选达到技术可用条件；已返回的 ${returnedCandidateCount} 张候选图片和失败证据均已保留，可检查具体原因后重新生成身份候选`
  )
}

module.exports = {
  sanitizeProgressReason,
  describeFailureEvidence,
  createFailureEvidenceList,
  createRunFailureReason
}
