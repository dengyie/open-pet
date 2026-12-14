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

const findFirstMatchingFile = (rootPath, matcher, maxDepth = 1) => {
  const queue = [{ dir: rootPath, depth: 0 }]
  while (queue.length > 0) {
    const { dir, depth } = queue.shift()
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isFile() && matcher(entry.name, fullPath)) {
        return { fullPath, parentDir: dir }
      }
      if (entry.isDirectory() && depth < maxDepth) {
        queue.push({ dir: fullPath, depth: depth + 1 })
      }
    }
  }
  return null
}

const detectLive2DCubismDirectory = (rootPath) => {
  const hit = findFirstMatchingFile(rootPath, (name) => /\.model3\.json$/i.test(name), 1)
  if (!hit) return null

  const sourceRoot = hit.parentDir
  const relModelJson = path.relative(sourceRoot, hit.fullPath).replace(/\\/g, '/')
  const raw = JSON.parse(fs.readFileSync(hit.fullPath, 'utf-8'))
  const fileRefs = raw.FileReferences || {}
  const baseName = path.basename(hit.fullPath).replace(/\.model3\.json$/i, '')
  const textures = Array.isArray(fileRefs.Textures) ? fileRefs.Textures.filter((t) => typeof t === 'string') : []
  const motions = fileRefs.Motions && typeof fileRefs.Motions === 'object' ? fileRefs.Motions : {}
  const motionGroups = Object.keys(motions)
  const actions = [
    {
      id: 'idle',
      label: 'Idle',
      kind: 'idle',
      loop: true,
      ...(motionGroups.includes('Idle') ? { motionGroup: 'Idle', motionIndex: 0 } : motionGroups[0] ? { motionGroup: motionGroups[0], motionIndex: 0 } : {})
    },
    {
      id: 'click',
      label: 'React',
      kind: 'click',
      loop: false,
      ...(motionGroups.find((g) => /tap|click|flick/i.test(g))
        ? { motionGroup: motionGroups.find((g) => /tap|click|flick/i.test(g)), motionIndex: 0 }
        : {})
    }
  ]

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
        cubismVersion: Number(raw.Version || 4),
        canvasWidth: 512,
        canvasHeight: 512,
        ...(textures[0] ? { preview: textures[0].replace(/\\/g, '/') } : {})
      },
      defaultAction: 'idle',
      clickAction: 'click',
      actions
    }
  }
}

const detectSpineDirectory = (rootPath) => {
  const atlasHit = findFirstMatchingFile(rootPath, (name) => /\.atlas(\.txt)?$/i.test(name), 1)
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
