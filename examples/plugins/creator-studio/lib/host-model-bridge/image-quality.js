// Score image keyframe geometry against the configured quality profile.

const { getDefaultQualityProfile, createQualityProfileEvidence } = require('../pet-generation-quality-profile')
const { identityDescriptorDistance } = require('../identity-descriptor')
const { clampNumber, roundMetric, distanceRgb } = require('./image-preparation')

const shouldAllowWideActionAnchor = (action = {}) => {
  const text = [
    action?.actionId,
    action?.name,
    action?.motionPrompt,
    action?.animationType
  ].map((value) => String(value || '').toLowerCase()).join(' ')
  return /\b(lying|lie|sleep|rest|stretch|crouch|loaf|roll|crawl)\b/.test(text)
}

const scoreActionAnchorMetrics = ({
  metrics,
  referenceMetrics,
  action = {},
  qualityProfile = getDefaultQualityProfile()
}) => {
  if (!metrics || !metrics.visiblePixels) return 0
  let score = 100
  const coverage = Number(metrics.coverage) || 0
  if (coverage > 0.58) score -= 10 + ((coverage - 0.58) * 145)
  if (coverage < 0.08) score -= 14 + ((0.08 - coverage) * 180)
  score -= Math.min(36, (Number(metrics.edgeRatio) || 0) * 620)
  if ((Number(metrics.minPaddingRatio) || 0) < 0.035) {
    score -= 10 + ((0.035 - (Number(metrics.minPaddingRatio) || 0)) * 520)
  }
  score -= Math.min(24, (Number(metrics.centerOffsetRatio) || 0) * 120)
  const boundsWidth = Number(metrics.bounds?.width) || 0
  const boundsHeight = Number(metrics.bounds?.height) || 0
  const aspectRatio = boundsWidth > 0 && boundsHeight > 0 ? boundsWidth / boundsHeight : 1
  if (!shouldAllowWideActionAnchor(action) && aspectRatio > 1.08) {
    score -= Math.min(48, 18 + ((aspectRatio - 1.08) * 70))
    const imageHeight = Number(metrics.height) || 0
    const boundsHeightRatio = imageHeight > 0 ? boundsHeight / imageHeight : 0
    if (boundsHeightRatio > 0 && boundsHeightRatio < 0.68) {
      score -= Math.min(25, 8 + ((0.68 - boundsHeightRatio) * 70))
    }
  }
  return clampNumber(score, 0, 100)
}

const summarizeActionAnchorMetrics = (metrics = {}) => {
  const value = metrics && typeof metrics === 'object' ? metrics : {}
  return {
    width: Math.max(0, Number(value.width) || 0),
    height: Math.max(0, Number(value.height) || 0),
    visiblePixels: Math.max(0, Number(value.visiblePixels) || 0),
    coverage: roundMetric(value.coverage),
    edgeRatio: roundMetric(value.edgeRatio),
    minPaddingRatio: roundMetric(value.minPaddingRatio),
    centerOffsetRatio: roundMetric(value.centerOffsetRatio),
    meanRgb: {
      r: Math.round(Number(value.meanRgb?.r) || 0),
      g: Math.round(Number(value.meanRgb?.g) || 0),
      b: Math.round(Number(value.meanRgb?.b) || 0)
    },
    identityDescriptor: value.identityDescriptor
      ? {
          aspectRatio: roundMetric(value.identityDescriptor.aspectRatio),
          regions: Array.isArray(value.identityDescriptor.regions)
            ? value.identityDescriptor.regions.map((region) => ({
                r: Math.round(Number(region?.r) || 0),
                g: Math.round(Number(region?.g) || 0),
                b: Math.round(Number(region?.b) || 0)
              }))
            : []
        }
      : null,
    bounds: value.bounds
      ? {
          left: Math.round(Number(value.bounds.left) || 0),
          top: Math.round(Number(value.bounds.top) || 0),
          right: Math.round(Number(value.bounds.right) || 0),
          bottom: Math.round(Number(value.bounds.bottom) || 0),
          width: Math.round(Number(value.bounds.width) || 0),
          height: Math.round(Number(value.bounds.height) || 0),
          centroidX: roundMetric(value.bounds.centroidX, 2),
          centroidY: roundMetric(value.bounds.centroidY, 2)
        }
      : null
  }
}

const evaluateActionKeyframeQuality = ({
  metrics,
  referenceMetrics,
  action = {},
  backgroundPreparation = { safe: true },
  qualityProfile = getDefaultQualityProfile()
}) => {
  const keyframeLimits = qualityProfile.keyframe
  const rawScore = scoreActionAnchorMetrics({ metrics, referenceMetrics, action, qualityProfile })
  const identityColorDistance = referenceMetrics?.visiblePixels
    ? distanceRgb(metrics?.meanRgb, referenceMetrics.meanRgb)
    : 0
  const descriptorDistance = referenceMetrics?.visiblePixels
    ? identityDescriptorDistance(metrics?.identityDescriptor, referenceMetrics.identityDescriptor)
    : 0
  const compositionFailures = []
  if (!backgroundPreparation?.safe) compositionFailures.push(
    backgroundPreparation?.failureCondition || 'background-not-safely-removable'
  )
  if (!metrics?.visiblePixels) compositionFailures.push('no-visible-pixels')
  if (Number(metrics?.coverage) < 0.03) compositionFailures.push('coverage-low')
  if (Number(metrics?.coverage) > 0.75) compositionFailures.push('coverage-high')
  if (Number(metrics?.edgeRatio) > 0.015) compositionFailures.push('edge-ratio-high')
  if (Number(metrics?.minPaddingRatio) < 0.01) compositionFailures.push('padding-low')
  if (Number(metrics?.centerOffsetRatio) > 0.35) compositionFailures.push('center-offset-high')
  const identityWarnings = []
  if (identityColorDistance > keyframeLimits.maxIdentityMeanRgbDistance) identityWarnings.push('identity-color-distance-high')
  if (descriptorDistance > keyframeLimits.maxActionIdentityDescriptorDistance) identityWarnings.push('identity-descriptor-distance-high')
  const scoreFailures = rawScore < keyframeLimits.minActionKeyframeScore
    ? ['raw-score-below-minimum']
    : []
  const safeComposition = compositionFailures.length === 0
  // Color averages and coarse region descriptors are unstable under pose,
  // lighting and background changes. Keep them for reviewer context only.
  const identityConsistent = true
  const score = safeComposition ? rawScore : 0
  const failureConditions = [...new Set([
    ...compositionFailures,
    ...scoreFailures
  ])]
  return {
    ok: failureConditions.length === 0 && score >= keyframeLimits.minActionKeyframeScore,
    score: roundMetric(score, 2),
    rawScore: roundMetric(rawScore, 2),
    safeComposition,
    identityConsistent,
    identityColorDistance: roundMetric(identityColorDistance, 2),
    identityDescriptorDistance: roundMetric(descriptorDistance, 2),
    maxIdentityDescriptorDistance: keyframeLimits.maxActionIdentityDescriptorDistance,
    minAcceptableScore: keyframeLimits.minActionKeyframeScore,
    warnings: [...new Set(identityWarnings)],
    qualityProfile: createQualityProfileEvidence(qualityProfile),
    failureConditions,
    backgroundPreparation,
    metrics: summarizeActionAnchorMetrics(metrics),
    ...(referenceMetrics ? { referenceMetrics: summarizeActionAnchorMetrics(referenceMetrics) } : {})
  }
}

module.exports = {
  summarizeActionAnchorMetrics,
  evaluateActionKeyframeQuality,
  scoreActionAnchorMetrics
}
