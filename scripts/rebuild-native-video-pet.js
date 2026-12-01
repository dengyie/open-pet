#!/usr/bin/env node
const fs = require('node:fs')
const crypto = require('node:crypto')
const { buildNativeVideoPet, resolveRetainedVideoSources } = require('../examples/plugins/creator-studio/lib/native-video-pet-builder')

const [dataDir, runId, manifestFile, outputRelativeDir, packId] = process.argv.slice(2)
if (!dataDir || !runId || !manifestFile || !outputRelativeDir) {
  console.error('Usage: node scripts/rebuild-native-video-pet.js <creator-data-dir> <run-id> <manifest.json> <output-relative-dir>')
  process.exit(1)
}
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
if (packId) manifest.id = packId
const candidateSelections = Object.fromEntries((manifest.creatorStudio?.sourceVideos || []).map(source => [source.actionId, source.candidateId]))
const sources = resolveRetainedVideoSources({ dataDir, runId, candidateSelections })
if (!sources) throw new Error('This run has no complete retained video source set')
buildNativeVideoPet({ dataDir, runId, manifest, sources, outputRelativeDir: outputRelativeDir || `runs/${runId}/native/${crypto.randomUUID()}` })
  .then(result => console.log(JSON.stringify(result, null, 2)))
  .catch(error => { console.error(error); process.exitCode = 1 })
