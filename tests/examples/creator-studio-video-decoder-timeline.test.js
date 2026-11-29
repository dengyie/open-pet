const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const sharp = require('sharp')
const { extractVideoFrames } = require('../../examples/plugins/creator-studio/lib/video-decoder')

test('120-frame decode includes the final second of a six-second source', async t => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0 || spawnSync('ffprobe', ['-version']).status !== 0) {
    t.skip('ffmpeg and ffprobe are required for actual timeline verification')
    return
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-timeline-'))
  const videoPath = path.join(dataDir, 'timeline.mkv')
  const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=32x32:r=24:d=6',
    '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill:enable='gte(t,5)'", '-c:v', 'ffv1', videoPath], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  const result = await extractVideoFrames({ dataDir, videoPath, outputDir: 'frames', fps: 24, maxFrames: 120 })
  assert.equal(result.frameCount, 120)
  const first = await sharp(result.framePaths[0]).raw().toBuffer()
  const last = await sharp(result.framePaths.at(-1)).raw().toBuffer()
  assert.ok(first[2] > first[0] + 100, 'clip begins with blue')
  assert.ok(last[0] > last[2] + 100, 'clip must include the red final second instead of truncating it')
})
