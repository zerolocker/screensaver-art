#!/usr/bin/env node
// One-off backfill (already run, 2026-12-14): re-cut every `thumb` that wasn't
// made from its clip.
//
// A tile shows its thumb, then swaps to the clip on hover. publish-piece.mjs
// used to make the thumb from the 4K still, which for a real painting is the
// whole painting on the dark wall, while its clip is Omni's 16:9 or 9:16 crop.
// So the art jumped in size on hover (on the website and in the app). Some AI
// clips also start on a different framing from their still.
//
// This makes `<clip stem>_640w.webp` from frame 0 of each such clip, the way
// publish-piece.mjs now does (a portrait frame centred on the dark wall),
// uploads it under that new key, and points `thumb` at it. Existing objects
// are never touched.
//
// Run:
//   node scripts/backfill-clip-thumbs.mjs --dry-run           # cut only, no upload
//   node scripts/backfill-clip-thumbs.mjs --limit 3           # smoke test
//   node scripts/backfill-clip-thumbs.mjs                     # the real run
//   node scripts/backfill-clip-thumbs.mjs --resume            # after an interrupted run
//
// Requires: ffmpeg, and CLOUDFLARE_API_TOKEN via curation/with-secrets.sh.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const GALLERY = path.join(ROOT, 'gallery.json')
const BUCKET = 'screensaver-assets'
const BASE = 'https://screensaver-assets.living-art-asset.com/'
// Outside the repo: media must never land in git.
const WORK = path.join(process.env.TMPDIR || '/tmp', 'lart-clip-thumbs')
const CONCURRENCY = 6

const WALL = readFileSync(path.join(ROOT, 'packages/constants/src/video.ts'), 'utf8')
  .match(/export const PORTRAIT_WALL = '#([0-9a-f]{6})'/i)[1]
// Same as publish-piece.mjs.
const FILTER = 'scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,' +
  `pad=640:360:(ow-iw)/2:(oh-ih)/2:color=0x${WALL}`

const args = process.argv.slice(2)
const DRY = args.includes('--dry-run')
const RESUME = args.includes('--resume')
const LIMIT = args.includes('--limit') ? parseInt(args[args.indexOf('--limit') + 1], 10) : Infinity

const items = JSON.parse(readFileSync(GALLERY, 'utf8'))
const keyOf = (it) => `gallery/${it.src.split('/').pop().replace(/\.mp4$/i, '')}_640w.webp`
const todo = items.filter((it) => it.thumb !== BASE + keyOf(it)).slice(0, LIMIT)

function run(cmd, argv) {
  return new Promise((resolve) => {
    const p = spawn(cmd, argv)
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => resolve({ ok: code === 0, out }))
  })
}

const wrangler = (argv) => run('bash', [
  path.join(ROOT, 'curation/with-secrets.sh'), 'CLOUDFLARE_API_TOKEN', '--',
  'npx', '--yes', 'wrangler', 'r2', 'object', ...argv,
])

async function one(it) {
  const key = keyOf(it)
  const file = path.join(WORK, path.basename(key))
  if (!existsSync(file)) {
    const r = await run('ffmpeg', ['-v', 'error', '-y', '-i', it.src, '-frames:v', '1', '-vf', FILTER, '-quality', '82', file])
    if (!r.ok || !existsSync(file) || statSync(file).size === 0) throw new Error(`ffmpeg: ${r.out.slice(-200)}`)
  }
  if (DRY) return
  if ((await wrangler(['get', `${BUCKET}/${key}`, '--file=/dev/null', '--remote'])).ok) {
    // An interrupted run may have uploaded it without saving gallery.json.
    if (!RESUME) throw new Error(`${key} already exists on R2 (--resume to use it)`)
  } else {
    const r = await wrangler(['put', `${BUCKET}/${key}`, `--file=${file}`, '--remote',
      '--cache-control', 'public, max-age=31536000, immutable', '--content-type', 'image/webp'])
    if (!r.ok) throw new Error(`upload: ${r.out.slice(-300)}`)
  }
  it.thumb = BASE + key
}

mkdirSync(WORK, { recursive: true })
process.stdout.write(`${todo.length} thumbs to re-cut into ${WORK}${DRY ? ' (dry run: no upload)' : ''}\n`)

let next = 0, done = 0
const fails = []
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < todo.length) {
    const it = todo[next++]
    try { await one(it) } catch (e) { fails.push(`${keyOf(it)}: ${e.message}`) }
    if (++done % 20 === 0 || done === todo.length) {
      process.stdout.write(`  ${done}/${todo.length} · ${fails.length} failed\n`)
      // Save as we go, so an interrupted run keeps what it uploaded.
      if (!DRY) writeFileSync(GALLERY, JSON.stringify(items, null, 2) + '\n')
    }
  }
}))

if (!DRY) writeFileSync(GALLERY, JSON.stringify(items, null, 2) + '\n')
process.stdout.write(`${DRY ? 'DRY RUN — ' : ''}${todo.length - fails.length} ok, ${fails.length} failed\n`)
if (fails.length) process.stdout.write(`failures:\n  ${fails.join('\n  ')}\n`)
