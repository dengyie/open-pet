const fs = require('fs')
const path = require('path')

const slugifyPackId = (raw, fallback = 'community-pet') => {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[^a-z0-9]+/, '')
  return cleaned || fallback
}

const SKIPPED_SCAN_DIRS = new Set(['__MACOSX', 'node_modules'])

const findFirstMatchingFile = (rootPath, matcher, maxDepth = 1, maxDirs = 256) => {
  const queue = [{ dir: rootPath, depth: 0 }]
  let visitedDirs = 0
  while (queue.length > 0 && visitedDirs < maxDirs) {
    const { dir, depth } = queue.shift()
    visitedDirs += 1
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    } catch (_) {
      continue
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink?.()) continue
      const fullPath = path.join(dir, entry.name)
      if (entry.isFile() && matcher(entry.name, fullPath)) {
        return { fullPath, parentDir: dir }
      }
      if (entry.isDirectory() && depth < maxDepth && !SKIPPED_SCAN_DIRS.has(entry.name)) {
        queue.push({ dir: fullPath, depth: depth + 1 })
      }
    }
  }
  return null
}

const sanitizeSafeRelPath = (rawPath) => {
  if (typeof rawPath !== 'string') return ''
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\.\//, '')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  ) {
    return ''
  }
  return normalized
}

const inferCubismActionKind = (group, id) => {
  const probe = `${group} ${id}`
  if (/idle|stand|breath/i.test(probe)) return 'idle'
  if (/tap|click|flick|touch|poke|eat/i.test(probe)) return 'click'
  if (/wave|hello|greet/i.test(probe)) return 'greeting'
  if (/think/i.test(probe)) return 'thinking'
  if (/work|run/i.test(probe)) return 'working'
  if (/wait/i.test(probe)) return 'waiting'
  if (/success|done|ok/i.test(probe)) return 'success'
  if (/fail|error|broken/i.test(probe)) return 'failure'
  return 'custom'
}

const inferHitAreaMotionMap = (hitAreaMap, motionGroups) => {
  const result = {}
  const groups = Array.isArray(motionGroups) ? motionGroups : []
  if (!groups.length || !hitAreaMap || typeof hitAreaMap !== 'object') return result
  const findGroup = (patterns) => {
    for (const pat of patterns) {
      const hit = groups.find((g) => pat.test(g))
      if (hit) return hit
    }
    return ''
  }
  for (const [name, id] of Object.entries(hitAreaMap)) {
    const probe = `${name} ${id}`.toLowerCase()
    let matched = ''
    if (/head|face|hair/.test(probe)) {
      matched = findGroup([/^taphead$/i, /^flickhead$/i, /^tap.*head/i, /^flick.*head/i, /^flick$/i, /^tap$/i])
    } else if (/body|chest|torso|hand|arm/.test(probe)) {
      matched = findGroup([/^tapbody$/i, /^tap.*body/i, /^tap$/i, /^flickbody$/i, /^flick$/i])
    } else {
      matched = findGroup([/^tap$/i, /^flick$/i])
    }
    if (matched) {
      if (id && !result[id]) result[id] = matched
      if (name && !result[name]) result[name] = matched
    }
  }
  return result
}

const detectLive2DCubismDirectory = (rootPath) => {
  const hit = findFirstMatchingFile(rootPath, (name) => /\.model3\.json$/i.test(name), 3)
  if (!hit) return null

  const sourceRoot = hit.parentDir
  const relModelJson = path.relative(sourceRoot, hit.fullPath).replace(/\\/g, '/')
  const raw = JSON.parse(fs.readFileSync(hit.fullPath, 'utf-8'))
  const fileRefs = raw.FileReferences && typeof raw.FileReferences === 'object' ? raw.FileReferences : {}
  const baseName = path.basename(hit.fullPath).replace(/\.model3\.json$/i, '')
  const textures = Array.isArray(fileRefs.Textures)
    ? fileRefs.Textures.map(sanitizeSafeRelPath).filter(Boolean)
    : []

  const expressionMap = {}
  if (Array.isArray(fileRefs.Expressions)) {
    for (const item of fileRefs.Expressions) {
      const relFile = sanitizeSafeRelPath(item?.File)
      if (!relFile) continue
      const exprName = typeof item?.Name === 'string' && item.Name.trim()
        ? item.Name.trim()
        : path.posix.basename(relFile).replace(/\.(exp3\.json|json)$/i, '')
      if (exprName) expressionMap[exprName] = relFile
    }
  }

  const motions = fileRefs.Motions && typeof fileRefs.Motions === 'object' && !Array.isArray(fileRefs.Motions)
    ? fileRefs.Motions
    : {}
  const userDataFile = sanitizeSafeRelPath(fileRefs.UserData)
  const motionMap = {}
  const motionFadeMap = {}
  const motionSoundMap = {}
  const rawGroups = Object.keys(motions)
  for (const group of rawGroups) {
    const entries = motions[group]
    if (!Array.isArray(entries)) continue
    const files = []
    const fades = []
    const sounds = []
    for (const entry of entries) {
      const relFile = sanitizeSafeRelPath(typeof entry === 'string' ? entry : entry?.File)
      if (!relFile) continue
      files.push(relFile)
      sounds.push(entry && typeof entry === 'object' ? sanitizeSafeRelPath(entry.Sound) : '')
      const fadeInSec = Number(entry?.FadeInTime)
      const fadeOutSec = Number(entry?.FadeOutTime)
      const fadeMeta = {}
      if (entry && typeof entry === 'object') {
        if (entry.FadeInTime !== undefined && Number.isFinite(fadeInSec) && fadeInSec >= 0) {
          fadeMeta.fadeInMs = Math.round(fadeInSec * 1000)
        }
        if (entry.FadeOutTime !== undefined && Number.isFinite(fadeOutSec) && fadeOutSec >= 0) {
          fadeMeta.fadeOutMs = Math.round(fadeOutSec * 1000)
        }
      }
      fades.push(fadeMeta)
    }
    if (files.length > 0) {
      motionMap[group] = files
      if (fades.some((f) => f.fadeInMs !== undefined || f.fadeOutMs !== undefined)) {
        motionFadeMap[group] = fades
      }
      if (sounds.some(Boolean)) {
        motionSoundMap[group] = sounds
      }
    }
  }

  const hitAreaMap = {}
  const rawHitAreas = Array.isArray(raw.HitAreas)
    ? raw.HitAreas
    : (Array.isArray(fileRefs.HitAreas) ? fileRefs.HitAreas : [])
  for (const area of rawHitAreas) {
    const areaId = typeof (area?.Id ?? area?.id) === 'string' ? (area.Id ?? area.id).trim() : ''
    const areaName = typeof (area?.Name ?? area?.name) === 'string' ? (area.Name ?? area.name).trim() : ''
    const key = areaName || areaId
    const value = areaId || areaName
    if (key && value) hitAreaMap[key] = value
  }

  let selectedGroups = rawGroups
  if (selectedGroups.length > 24) {
    const idleGroup = selectedGroups.find((g) => /^idle$/i.test(g)) || selectedGroups.find((g) => /idle/i.test(g))
    const clickGroup = selectedGroups.find((g) => /tap|click|flick/i.test(g))
    const priority = [...new Set([idleGroup, clickGroup].filter(Boolean))]
    const rest = selectedGroups.filter((g) => !priority.includes(g))
    selectedGroups = [...priority, ...rest].slice(0, 24)
  }

  const usedActionIds = new Set()
  const actions = selectedGroups.map((group, idx) => {
    const baseId = slugifyPackId(group, `motion-${idx + 1}`)
    let actionId = baseId
    let suffix = 2
    while (usedActionIds.has(actionId)) {
      actionId = `${baseId}-${suffix}`
      suffix += 1
    }
    usedActionIds.add(actionId)
    const entries = Array.isArray(motions[group]) ? motions[group] : []
    const firstEntry = entries[0]
    const loop = typeof firstEntry?.Loop === 'boolean'
      ? firstEntry.Loop
      : /idle|loop|stand|walk|run|breath/i.test(group)
    return {
      id: actionId,
      label: group,
      kind: inferCubismActionKind(group, actionId),
      loop,
      motionGroup: group,
      motionIndex: 0
    }
  })

  if (actions.length === 0) {
    actions.push({
      id: 'idle',
      label: 'Idle',
      kind: 'idle',
      loop: true
    })
  }

  const defaultAction = (
    actions.find((a) => a.id === 'idle') ||
    actions.find((a) => a.kind === 'idle') ||
    actions[0]
  ).id
  const clickAction = (
    actions.find((a) => a.kind === 'click' || /tap|click|flick/i.test(a.motionGroup || a.id)) ||
    actions.find((a) => a.id !== defaultAction) ||
    actions[0]
  ).id

  const parsedVersion = Math.round(Number(raw.Version || 4))
  const cubismVersion = Number.isInteger(parsedVersion)
    ? Math.min(5, Math.max(2, parsedVersion))
    : 4

  const hitAreaMotionMap = inferHitAreaMotionMap(hitAreaMap, Object.keys(motionMap))
  const id = slugifyPackId(baseName || path.basename(sourceRoot), 'live2d-cubism-pet')
  return {
    detectedFormat: 'live2d-cubism-community',
    sourceRoot,
    manifest: {
      schemaVersion: 2,
      renderMode: 'live2d-cubism',
      id,
      displayName: baseName || id,
      version: '1.0.0',
      provenance: {
        originalFormat: 'live2d-cubism-model3'
      },
      model: {
        modelJson: relModelJson,
        cubismVersion,
        canvasWidth: 512,
        canvasHeight: 512,
        ...(textures[0] ? { preview: textures[0] } : {}),
        ...(Object.keys(expressionMap).length > 0 ? { expressionMap } : {}),
        ...(Object.keys(motionMap).length > 0 ? { motionMap } : {}),
        ...(Object.keys(motionFadeMap).length > 0 ? { motionFadeMap } : {}),
        ...(Object.keys(motionSoundMap).length > 0 ? { motionSoundMap } : {}),
        ...(userDataFile ? { userDataFile } : {}),
        ...(Object.keys(hitAreaMap).length > 0 ? { hitAreaMap } : {}),
        ...(Object.keys(hitAreaMotionMap).length > 0 ? { hitAreaMotionMap } : {})
      },
      defaultAction,
      clickAction,
      actions
    }
  }
}

const detectSpineDirectory = (rootPath) => {
  const atlasHit = findFirstMatchingFile(rootPath, (name) => /\.atlas(\.txt)?$/i.test(name), 3)
  if (!atlasHit) return null

  const sourceRoot = atlasHit.parentDir
  const jsonEntries = fs.readdirSync(sourceRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.json$/i.test(entry.name) && entry.name !== 'pet.json')
    .map((entry) => entry.name)
    .sort()

  for (const jsonName of jsonEntries) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(sourceRoot, jsonName), 'utf-8'))
      if (parsed && typeof parsed === 'object' && parsed.skeleton && Array.isArray(parsed.bones)) {
        const animNames = Object.keys(parsed.animations || {})
        const actions = (animNames.length ? animNames : ['idle']).slice(0, 24).map((name) => ({
          id: slugifyPackId(name, 'idle'),
          label: name,
          kind: /idle/i.test(name) ? 'idle' : /walk/i.test(name) ? 'custom' : 'custom',
          loop: /idle|walk|run|loop/i.test(name),
          clipId: name
        }))
        const baseName = jsonName.replace(/\.json$/i, '')
        const id = slugifyPackId(baseName || path.basename(sourceRoot), 'spine-pet')
        return {
          detectedFormat: 'spine-community',
          sourceRoot,
          manifest: {
            schemaVersion: 2,
            renderMode: 'skeleton-spine',
            id,
            displayName: baseName || id,
            version: '1.0.0',
            provenance: {
              originalFormat: 'spine-json-atlas'
            },
            model: {
              format: 'spine-json',
              entry: jsonName,
              atlas: path.basename(atlasHit.fullPath),
              canvasWidth: Math.max(128, Math.round(Number(parsed.skeleton.width || 512))),
              canvasHeight: Math.max(128, Math.round(Number(parsed.skeleton.height || 512)))
            },
            defaultAction: actions[0].id,
            clickAction: actions[Math.min(1, actions.length - 1)].id,
            actions
          }
        }
      }
    } catch (_) {
      // Skip invalid/unrelated JSON
    }
  }
  return null
}

const detectCommunityPetPack = (rootPath) => {
  if (!rootPath || !fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) return null
  return detectLive2DCubismDirectory(rootPath) || detectSpineDirectory(rootPath)
}

module.exports = {
  detectCommunityPetPack,
  slugifyPackId
}
