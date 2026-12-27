#!/usr/bin/env node
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import {fileURLToPath} from 'node:url'
import {spawn, spawnSync} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
import {setTimeout as sleep} from 'node:timers/promises'

let __dirname = path.dirname(fileURLToPath(import.meta.url))
let ROOT = path.resolve(__dirname, '..')
let INDEX = path.join(ROOT, 'index.html')
let BATCH = path.join(ROOT, 'batch.html')
let SHARED = path.join(ROOT, 'shared')
let VERSION = vm.runInNewContext(fs.readFileSync(path.join(SHARED, 'version.js'), 'utf8') + '\n;BOOMBOAR_VERSION', {})
let THUMB_SNAPSHOT_PATH = path.join(SHARED, 'thumbnail-snapshot.json')
let THUMB_SNAPSHOT = fs.existsSync(THUMB_SNAPSHOT_PATH) ? fs.readFileSync(THUMB_SNAPSHOT_PATH, 'utf8') : null
let CACHE_DIR = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'boombar', 'thumbs')
let CHROMIUM = process.env.BOOMBOAR_CHROMIUM || '/usr/bin/chromium'
let argv = process.argv.slice(2)
let argVal = (name, def) => { let i = argv.indexOf(name); return i >= 0 && i+1 < argv.length ? argv[i+1] : def }
let NO_OPEN = argv.includes('--no-open')
let THUMB_FRAME_DEFAULT = 9160
let PORT_ARG = parseInt(argVal('--port', process.env.BOOMBAR_BATCH_PORT || '17778'), 10)

let schemaSrc = fs.readFileSync(path.join(SHARED, 'schema.js'), 'utf8')
let schema = vm.runInNewContext(schemaSrc + '\n;({BOOMBOAR_DEFAULTS, BOOMBOAR_CONTROLS, BOOMBOAR_COLOR_KEYS, BOOMBOAR_SIM_KEYS, boombarBatchDefaults, boombarCoerceSettings, boombarSimKey, boombarParseColor})', {})

let puppeteer = null
try {
  let req = createRequire(import.meta.url)
  puppeteer = req('puppeteer-core')
} catch (e) {
  console.error('puppeteer-core is required for batch rendering (not found in node_modules).')
}

function parseArgs() {
  let files = []
  let outDir = argVal('--out', null)
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    if (a == '--out' || a == '--port' || a == '--files') { if (a == '--out' || a == '--port') i++; continue }
    if (a.startsWith('--')) continue
    files.push(a)
  }
  return {files, outDir}
}
let args = parseArgs()
let FILES = args.files.filter(f => fs.existsSync(f) && !fs.statSync(f).isDirectory())
let OUT_DIR = args.outDir

function zenityPick(argsList) {
  if (!NO_OPEN && process.env.DISPLAY) {
    let r = spawnSync('zenity', argsList, {encoding: 'utf8'})
    if (r.status == 0 && r.stdout) return r.stdout.trim()
  }
  return ''
}

if (!FILES.length) {
  let sel = zenityPick(['--file-selection', '--multiple', '--separator=\n', '--title=Boombar — Choose songs', '--file-filter=Audio | *.mp3 *.wav *.flac *.ogg *.opus *.m4a *.aac *.wma'])
  if (sel) FILES = sel.split('\n').filter(f => f && fs.existsSync(f))
}
if (!FILES.length) {
  console.error('No input files. Usage: boombar-batch [--out DIR] [--port N] [--no-open] song1.mp3 song2.wav ...')
  process.exit(1)
}
if (!OUT_DIR) {
  OUT_DIR = zenityPick(['--file-selection', '--directory', '--title=Boombar — Output folder', '--filename=' + path.dirname(FILES[0]) + '/'])
}
if (!OUT_DIR) OUT_DIR = path.dirname(FILES[0])
OUT_DIR = path.resolve(OUT_DIR)
try { fs.mkdirSync(OUT_DIR, {recursive: true}) } catch (e) {}

function probeDuration(p) {
  try {
    let r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', p], {encoding: 'utf8', timeout: 15000})
    let v = parseFloat((r.stdout || '').trim())
    return isFinite(v) ? v : 0
  } catch (e) { return 0 }
}

function sanitizeName(s) {
  let out = String(s == null ? '' : s).replace(/[\x00-\x1f\x7f\/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  if (out.length > 120) out = out.slice(0, 120).trim()
  return out || 'boombar'
}

let toHex = b => createHash('sha1').update(b).digest('hex')

let TOKEN = randomBytes(12).toString('hex')
let SONGS = FILES.map((p, i) => {
  let abs = path.resolve(p)
  let st = fs.statSync(abs)
  return {id: 's' + i, path: abs, name: path.basename(abs), size: st.size, mtimeMs: st.mtimeMs, duration: probeDuration(abs)}
})
let ORIGIN = ''
let usedOutNames = new Set()
function reserveOutPath(song) {
  let base = sanitizeName(song.name.replace(/\.[^.]+$/, '')) + '-boombar-' + VERSION
  let name = base + '.mp4'
  let n = 2
  while (usedOutNames.has(name) || fs.existsSync(path.join(OUT_DIR, name))) { name = base + '-' + n + '.mp4'; n++ }
  usedOutNames.add(name)
  return path.join(OUT_DIR, name)
}

function releaseOutNames() { usedOutNames.clear() }

let thumbs = new Map()
let thumbWanted = new Map()
let thumbMeta = new Map()
let thumbRunning = false
let activeThumbs = new Map()
let activeBrowsers = new Set()
let THUMB_WORKERS = 2
let renderRun = null
let shuttingDown = false

function json(res, code, obj) {
  let b = Buffer.from(JSON.stringify(obj))
  res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store'})
  res.end(b)
}

function effectiveFor(songId, global, overrides) {
  let ov = overrides && overrides[songId] ? overrides[songId] : {}
  return schema.boombarCoerceSettings({...schema.BOOMBOAR_DEFAULTS, dropSize: 25, enc: 'av1', ...(global || {}), ...ov}, schema.BOOMBOAR_DEFAULTS)
}

function thumbCachePath(cacheKey) { return path.join(CACHE_DIR, cacheKey + '.json') }

function syncThumbs(body) {
  let global = body.global || {}
  let overrides = body.overrides || {}
  let frame = body.thumbFrame != null ? Math.max(0, body.thumbFrame|0) : THUMB_FRAME_DEFAULT
  let wanted = new Map()
  for (let song of SONGS) {
    let eff = effectiveFor(song.id, global, overrides)
    let simKey = schema.boombarSimKey(eff, frame)
    let full = toHex(song.path + ':' + song.size + ':' + song.mtimeMs + ':' + simKey)
    let key = full.slice(0, 16)
    let req = {songId: song.id, name: song.name, settings: eff, frame, key, cacheKey: full, cachePath: thumbCachePath(full)}
    wanted.set(song.id, req)
    thumbMeta.set(song.id, req)
    let cur = thumbs.get(song.id)
    if (fs.existsSync(req.cachePath)) {
      if (!cur || cur.key != key || cur.state != 'ready') thumbs.set(song.id, {state: 'ready', key, progress: 1, error: null})
      continue
    }
    if (cur && cur.key == key && (cur.state == 'queued' || cur.state == 'simulating')) continue
    if (cur && cur.state == 'simulating' && cur.key != key) cancelThumb(song.id)
    thumbs.set(song.id, {state: 'queued', key, progress: 0, error: null})
  }
  thumbWanted = wanted
  kickThumbLoop()
}

function cancelThumb(songId) {
  for (let [id, rec] of activeThumbs) {
    if (songId && id != songId) continue
    rec.cancel = true
    try {
      if (rec.client) rec.client.send('Runtime.evaluate', {expression: 'window.__bbCancelThumb=true'}).catch(() => {})
      else if (rec.page) rec.page.evaluate(() => { window.__bbCancelThumb = true }).catch(() => {})
    } catch (e) {}
  }
}
function cancelCurrentThumb() { cancelThumb(null) }

async function launchBrowser() {
  if (!puppeteer) throw new Error('puppeteer-core not available')
  return puppeteer.launch({
    executablePath: CHROMIUM,
    headless: 'new',
    protocolTimeout: 86400000,
    args: ['--window-size=1500,950', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
  })
}

async function processThumb(req) {
  let wantNow = thumbWanted.get(req.songId)
  if (!wantNow || wantNow.key != req.key) return
  if (fs.existsSync(req.cachePath)) {
    thumbs.set(req.songId, {state: 'ready', key: req.key, progress: 1, error: null})
    return
  }
  thumbs.set(req.songId, {state: 'simulating', key: req.key, progress: 0, error: null})
  let browser = null, page = null, client = null
  let rec = {page: null, client: null, req, cancel: false, browser: null}
  activeThumbs.set(req.songId, rec)
  try {
    browser = await launchBrowser()
    rec.browser = browser
    activeBrowsers.add(browser)
    page = await browser.newPage()
    rec.page = page
    page.setDefaultTimeout(0)
    page.setDefaultNavigationTimeout(0)
    await page.exposeFunction('__bbProgress', data => {
      let cur = thumbWanted.get(req.songId)
      if (!cur || cur.key != req.key) return
      let th = thumbs.get(req.songId)
      if (!th || th.key != req.key || th.state != 'simulating') return
      if (data.stage == 'water' || /Simulating/.test(data.message || '')) {
        th.state = 'simulating'
        th.progress = Math.max(th.progress || 0, data.progress || 0)
      } else if (data.stage == 'error' || data.error) {
        th.error = data.message || 'Thumbnail failed'
      }
    })
    client = await page.createCDPSession()
    rec.client = client
    await page.goto(`${ORIGIN}/index.html?thumb=1&t=${TOKEN}`, {waitUntil: 'load', timeout: 0})
    await page.waitForFunction('!!window.BoombarBatch', {timeout: 0})
    if (rec.cancel) await page.evaluate(() => { window.__bbCancelThumb = true }).catch(() => {})
    let audioUrl = `${ORIGIN}/audio/${req.songId}?t=${TOKEN}`
    let out = await page.evaluate(async (audioUrl, name, settings, frame) => {
      return await window.BoombarBatch.makeThumbnailSnapshot({audioUrl, name, settings, frame})
    }, audioUrl, req.name, req.settings, req.frame)
    let curWanted = thumbWanted.get(req.songId)
    if (out && out.cancelled) {
      if (curWanted && curWanted.key == req.key) thumbs.set(req.songId, {state: 'queued', key: req.key, progress: 0, error: null})
      return
    }
    if (out && out.snapshot) {
      if (curWanted && curWanted.key == req.key) {
        fs.mkdirSync(CACHE_DIR, {recursive: true})
        let tmp = req.cachePath + '.tmp'
        fs.writeFileSync(tmp, JSON.stringify(out.snapshot))
        fs.renameSync(tmp, req.cachePath)
        thumbs.set(req.songId, {state: 'ready', key: req.key, progress: 1, error: null})
      }
    } else throw new Error('No snapshot returned')
  } catch (e) {
    if (rec.cancel) {
      if (thumbWanted.get(req.songId) && thumbWanted.get(req.songId).key == req.key) thumbs.set(req.songId, {state: 'queued', key: req.key, progress: 0, error: null})
    } else {
      let cur = thumbs.get(req.songId)
      if (cur && cur.key == req.key) thumbs.set(req.songId, {state: 'error', key: req.key, progress: 0, error: e && e.message ? e.message : String(e)})
    }
  } finally {
    if (activeThumbs.get(req.songId) == rec) activeThumbs.delete(req.songId)
    if (browser) activeBrowsers.delete(browser)
    if (page) { try { await page.close() } catch (e) {} }
    if (browser) { try { await browser.close() } catch (e) {} }
  }
}

async function thumbLoop() {
  if (thumbRunning) return
  thumbRunning = true
  try {
    while (!shuttingDown) {
      if (renderRun && renderRun.running) { await sleep(250); continue }
      let picked = []
      for (let [id, th] of thumbs) {
        if (activeThumbs.size >= THUMB_WORKERS) break
        if (th.state == 'queued') {
          let req = thumbWanted.get(id)
          if (req && req.key == th.key) { picked.push(req); processThumb(req).catch(e => console.error('thumb:', e && e.message ? e.message : e)) }
        }
      }
      await sleep(200)
      if (!picked.length) {
        let more = false
        for (let [id, th] of thumbs) {
          if (activeThumbs.size >= THUMB_WORKERS) { more = true; break }
          let req = thumbWanted.get(id)
          if (th.state == 'queued' && req && req.key == th.key) { more = true; break }
        }
        if (!more && activeThumbs.size == 0) {
          await sleep(300)
          let still = false
          for (let [id, th] of thumbs) { let req = thumbWanted.get(id); if (th.state == 'queued' && req && req.key == th.key) { still = true; break } }
          if (!still && activeThumbs.size == 0) break
        }
      }
    }
  } finally { thumbRunning = false }
}

function kickThumbLoop() {
  if (!thumbRunning) thumbLoop().catch(e => console.error('thumb loop:', e && e.message ? e.message : e))
}

function memAvailableMB() {
  try {
    let t = fs.readFileSync('/proc/meminfo', 'utf8')
    let m = t.match(/MemAvailable:\s+(\d+)\s+kB/)
    if (m) return Math.round(parseInt(m[1], 10) / 1024)
  } catch (e) {}
  return 99999
}

function noteJobProgress(job, stage, p, msg) {
  let now = Date.now()
  if (stage && job.stage != stage) {
    job.stage = stage
    job._samples = [{t: now, p: job.progress}]
  }
  if (msg) job.message = msg
  if (p == null) return
  p = Math.max(0, Math.min(1, p))
  if (!job._samples || !job._samples.length) job._samples = [{t: now, p: job.progress}]
  if (p > job.progress + 1e-6) {
    job.progress = p
    job._samples.push({t: now, p})
    while (job._samples.length > 2 && now - job._samples[0].t > 30000) job._samples.shift()
  }
}

function estimateJobRemaining(job, now) {
  if (job.state != 'running') return null
  if (job.progress >= 0.999) return 0
  let s = job._samples || []
  if (s.length < 2) return null
  let last = s[s.length-1], first = s[0]
  if (last.t - first.t < 3000 || last.p - first.p < 0.002) return null
  let rate = (last.p - first.p) / ((last.t - first.t) / 1000)
  if (!(rate > 0)) return null
  let finishAt = last.t + (1 - last.p) / rate * 1000
  return Math.max(0, (finishAt - now) / 1000)
}

function computeRunEtas(run, now) {
  let jobs = run.jobs || []
  let workers = Math.max(1, Math.min(run.workers || 1, jobs.length || 1))
  let running = jobs.filter(j => j.state == 'running')
  let queued = jobs.filter(j => j.state == 'queued')
  let doneDur = jobs.filter(j => j.state == 'done' && j.elapsedMs > 0).map(j => j.elapsedMs / 1000)
  let rems = new Map(), activeFull = []
  for (let j of running) {
    let rem = estimateJobRemaining(j, now)
    rems.set(j, rem)
    if (rem != null) activeFull.push(Math.max(0, (now - (j._t0 || now)) / 1000) + rem)
  }
  let avgD = doneDur.length ? doneDur.reduce((a, b) => a + b, 0) / doneDur.length
    : activeFull.length ? activeFull.reduce((a, b) => a + b, 0) / activeFull.length : null
  let slots = []
  for (let j of running) {
    let rem = rems.get(j)
    if (rem == null && avgD != null) rem = Math.max(0, avgD - Math.max(0, (now - (j._t0 || now)) / 1000))
    slots.push(rem)
  }
  while (slots.length < workers) slots.push(0)
  let out = new Map()
  for (let j of running) {
    let rem = rems.get(j)
    out.set(j, rem == null ? null : {sec: Math.max(0, rem), at: now + Math.max(0, rem) * 1000})
  }
  if (queued.length) {
    if (!slots.length) slots = Array.from({length: workers}, () => 0)
    for (let j of queued) {
      let si = -1
      for (let k = 0; k < slots.length; k++) if (slots[k] != null && (si < 0 || slots[k] < slots[si])) si = k
      if (si < 0) si = 0
      let start = slots[si]
      if (start != null && avgD != null) {
        let fin = start + avgD
        slots[si] = fin
        out.set(j, {sec: fin, at: now + fin * 1000})
      } else {
        slots[si] = null
        out.set(j, null)
      }
    }
  }
  let globalSec = null
  if (!run.running || jobs.every(j => j.state == 'done' || j.state == 'error')) globalSec = 0
  else if (slots.length && slots.every(x => x != null)) globalSec = Math.max(0, ...slots)
  for (let j of jobs) {
    if (j.state == 'done') out.set(j, {sec: 0, at: now})
    else if (j.state == 'error') out.set(j, null)
  }
  return {out, globalSec}
}

async function runOneRender(run, job) {
  let t0 = Date.now()
  job.state = 'running'
  job.stage = 'Queued'
  job.message = 'Waiting for memory…'
  job._t0 = t0
  job.startedAt = t0
  job._samples = []
  for (let i = 0; i < 600 && !run.aborted; i++) {
    if (memAvailableMB() >= 1100) break
    await sleep(2000)
  }
  if (run.aborted) {
    job.state = 'stopped'
    job.stage = 'Stopped'
    job.error = null
    job.message = 'Stopped'
    job.elapsedMs = Date.now() - t0
    return
  }
  job.stage = 'Starting'
  let browser = null, page = null, client = null
  let staging = fs.mkdtempSync(path.join(OUT_DIR, '.boombar-stage-'))
  try {
    browser = await launchBrowser()
    activeBrowsers.add(browser)
    if (run.aborted) throw new Error('Stopped')
    page = await browser.newPage()
    page.setDefaultTimeout(0)
    page.setDefaultNavigationTimeout(0)
    await page.exposeFunction('__bbProgress', data => {
      let msg = data.message || data.rec || ''
      let p = Math.max(0, Math.min(1, data.progress != null ? data.progress : 0))
      if (data.stage == 'decoding' || /^Decoding/.test(msg)) {
        noteJobProgress(job, 'Analyzing', 0.10*p, p > 0 ? 'Analyzing audio…' : msg)
      } else if (data.stage == 'water' || /Simulating|Auto-settling/.test(msg)) {
        noteJobProgress(job, 'Simulating water', 0.10+0.35*p, msg)
      } else if (data.stage == 'encoding' || /Rendering MP4/.test(msg)) {
        noteJobProgress(job, 'Encoding video', 0.45+0.53*p, msg)
      } else if (data.stage == 'done' || /^Rendered/.test(msg)) {
        noteJobProgress(job, 'Finishing', 0.985, msg)
      } else if (data.error || data.recError || data.stage == 'error') { job.message = msg || data.error || 'Error' }
    })
    client = await page.createCDPSession()
    let dl = {guid: null, name: null, done: false, failed: null}
    let dlResolve, dlReject
    let dlPromise = new Promise((resolve, reject) => { dlResolve = resolve; dlReject = reject })
    client.on('Browser.downloadWillBegin', e => { if (!dl.guid) { dl.guid = e.guid; dl.name = e.suggestedFilename || null } })
    client.on('Browser.downloadProgress', e => {
      if (e.guid != dl.guid) return
      if (e.state == 'completed') { dl.done = true; dlResolve(dl.name) }
      else if (e.state == 'canceled') { dl.failed = 'Download was cancelled'; dlReject(new Error(dl.failed)) }
    })
    await client.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: staging, eventsEnabled: true})
    await page.goto(`${ORIGIN}/index.html?worker=1&t=${TOKEN}`, {waitUntil: 'load', timeout: 0})
    await page.waitForFunction('!!window.BoombarBatch', {timeout: 0})
    let audioUrl = `${ORIGIN}/audio/${job.id}?t=${TOKEN}`
    let res = await page.evaluate(async (settings, audioUrl, name) => {
      let BB = window.BoombarBatch
      BB.applySettingsQuiet(settings)
      await BB.loadAudioUrl(audioUrl, name)
      return await BB.renderBatch()
    }, job.settings, audioUrl, job.song.name)
    if (run.aborted) throw new Error('Stopped')
    noteJobProgress(job, 'Finishing', 0.985, 'Writing file…')
    if (!dl.guid) {
      let f = null
      for (let i = 0; i < 150 && !f; i++) {
        let names = fs.readdirSync(staging).filter(x => x.endsWith('.mp4') && !x.endsWith('.crdownload'))
        if (names.length) { f = path.join(staging, names[0]); break }
        await sleep(200)
      }
      if (!f) throw new Error('Render finished but no download was captured')
      if (run.aborted) throw new Error('Stopped')
      fs.renameSync(f, job.outPath)
    } else {
      let name = await Promise.race([dlPromise, sleep(30000).then(() => { throw new Error('Timed out waiting for download') })])
      let src = path.join(staging, name || dl.name || 'render.mp4')
      for (let i = 0; i < 50 && !fs.existsSync(src); i++) await sleep(100)
      if (!fs.existsSync(src)) {
        let names = fs.readdirSync(staging).filter(x => !x.endsWith('.crdownload'))
        if (names.length) src = path.join(staging, names[0])
      }
      if (run.aborted) throw new Error('Stopped')
      fs.renameSync(src, job.outPath)
    }
    job.outPath = job.outPath
    job.outName = path.basename(job.outPath)
    job.state = 'done'
    job.stage = 'Done'
    job.progress = 1
    job.message = job.outName
    job._samples = []
    job.elapsedMs = Date.now() - t0
  } catch (e) {
    if (run.aborted) {
      job.state = 'stopped'
      job.stage = 'Stopped'
      job.error = null
      job.message = 'Stopped'
    } else {
      job.state = 'error'
      job.stage = 'Failed'
      job.error = e && e.message ? e.message : String(e)
      job.message = job.error
    }
    job._samples = []
    job.etaAt = null
    job.etaSeconds = null
    job.elapsedMs = Date.now() - t0
  } finally {
    if (browser) activeBrowsers.delete(browser)
    if (page) { try { await page.close() } catch (e) {} }
    if (browser) { try { await browser.close() } catch (e) {} }
    try { fs.rmSync(staging, {recursive: true, force: true}) } catch (e) {}
  }
}

async function runRenderPool(run) {
  let next = 0
  let workerCount = Math.max(1, Math.min(run.workers, run.jobs.length))
  async function worker() {
    while (true) {
      if (run.aborted) break
      let i = next++
      if (i >= run.jobs.length) break
      await runOneRender(run, run.jobs[i])
    }
  }
  await Promise.all(Array.from({length: workerCount}, () => worker()))
  if (run.aborted) for (let j of run.jobs) if (j.state == 'queued' || j.state == 'running') {
    j.state = 'stopped'
    j.stage = 'Stopped'
    j.error = null
    j.message = 'Stopped'
    j._samples = []
    j.etaAt = null
    j.etaSeconds = null
  }
  run.running = false
  run.endedAt = Date.now()
  kickThumbLoop()
}

function cancelRenderRun() {
  if (!renderRun || !renderRun.running) return false
  renderRun.aborted = true
  for (let j of renderRun.jobs) if (j.state == 'queued') {
    j.state = 'stopped'
    j.stage = 'Stopped'
    j.error = null
    j.message = 'Stopped'
    j._samples = []
  }
  for (let b of [...activeBrowsers]) {
    try {
      let pr = b.process()
      if (pr && pr.pid) process.kill(pr.pid, 'SIGKILL')
    } catch (e) {}
    try { Promise.resolve().then(() => b.close()).catch(() => {}) } catch (e) {}
  }
  return true
}

function startRender(body) {
  if (renderRun && renderRun.running) throw new Error('A batch render is already running')
  if (!SONGS.length) throw new Error('No songs in this session')
  let workers = Math.max(1, Math.min(4, parseInt(body.workers, 10) || 2))
  let global = body.global || {}
  let overrides = body.overrides || {}
  releaseOutNames()
  let jobs = SONGS.map(song => {
    let eff = effectiveFor(song.id, global, overrides)
    if (eff.enc == 'ffmpeg') eff.enc = 'av1'
    let outPath = reserveOutPath(song)
    return {id: song.id, song, settings: eff, state: 'queued', progress: 0, stage: 'Queued', message: '', error: null, outPath, outName: path.basename(outPath), elapsedMs: 0, startedAt: 0, etaAt: null, etaSeconds: null, _t0: 0, _samples: []}
  })
  renderRun = {running: true, jobs, workers, aborted: false, startedAt: Date.now()}
  cancelCurrentThumb()
  runRenderPool(renderRun).catch(e => { console.error('render pool:', e && e.message ? e.message : e); renderRun.running = false })
  return {ok: true, jobs: jobs.length, workers}
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let bufs = [], total = 0
    req.on('data', d => { bufs.push(d); total += d.length; if (total > 20*1024*1024) { reject(new Error('body too large')); req.destroy() } })
    req.on('end', () => resolve(Buffer.concat(bufs)))
    req.on('error', reject)
  })
}

function contentType(p) {
  let e = path.extname(p).toLowerCase()
  return {'.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wma': 'audio/x-ms-wma'}[e] || 'application/octet-stream'
}

let server = http.createServer(async (req, res) => {
  try {
    let u = new URL(req.url, 'http://127.0.0.1')
    let p = u.pathname
    if (p == '/favicon.ico') { res.writeHead(204); res.end(); return }
    if (/^\/audio\/s\d+$/.test(p)) {
      if (u.searchParams.get('t') != TOKEN) return json(res, 403, {error: 'bad token'})
      let song = SONGS.find(s => s.id == p.split('/')[2])
      if (!song || !fs.existsSync(song.path)) return json(res, 404, {error: 'not found'})
      let st = fs.statSync(song.path)
      res.writeHead(200, {'Content-Type': contentType(song.path), 'Content-Length': st.size, 'Cache-Control': 'no-store'})
      fs.createReadStream(song.path).pipe(res)
      return
    }
    if (p.startsWith('/api/')) {
      if (u.searchParams.get('t') != TOKEN && req.headers['x-bb-token'] != TOKEN) return json(res, 403, {error: 'bad token'})
      if (req.method == 'GET' && p == '/api/session') {
        return json(res, 200, {
          files: SONGS.map(s => ({id: s.id, name: s.name, duration: s.duration, size: s.size})),
          outDir: OUT_DIR,
          defaults: schema.boombarBatchDefaults(),
          thumbFrame: THUMB_FRAME_DEFAULT,
          schema: {sections: schema.BOOMBOAR_SECTIONS, defaults: schema.BOOMBOAR_DEFAULTS, colorKeys: schema.BOOMBOAR_COLOR_KEYS, simKeys: schema.BOOMBOAR_SIM_KEYS}
        })
      }
      if (req.method == 'POST' && p == '/api/thumbs/sync') {
        await readBody(req)
        return json(res, 200, {ok: true})
      }
      if (req.method == 'GET' && p == '/api/thumbnail-snapshot') {
        if (!THUMB_SNAPSHOT) return json(res, 404, {error: 'thumbnail snapshot missing'})
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(THUMB_SNAPSHOT), 'Cache-Control': 'no-store'})
        res.end(THUMB_SNAPSHOT)
        return
      }
      if (req.method == 'POST' && p == '/api/render') {
        let body = JSON.parse((await readBody(req)).toString('utf8') || '{}')
        try {
          let r = startRender(body)
          return json(res, 200, r)
        } catch (e) { return json(res, 409, {error: e.message}) }
      }
      if (req.method == 'POST' && p == '/api/cancel') {
        let ok = cancelRenderRun()
        return json(res, 200, {ok, running: !!(renderRun && renderRun.running)})
      }
      if (req.method == 'POST' && p == '/api/shutdown') {
        json(res, 200, {ok: true})
        setTimeout(shutdown, 100)
        return
      }
      if (req.method == 'GET' && p == '/api/status') {
        let now = Date.now()
        let etas = renderRun ? computeRunEtas(renderRun, now) : null
        let jobs = renderRun ? renderRun.jobs.map(j => {
          let e = etas ? etas.out.get(j) : null
          let elapsedMs = j.state == 'running' && j._t0 ? now - j._t0 : j.elapsedMs
          return {id: j.id, name: j.song.name, state: j.state, stage: j.stage, progress: j.progress, message: j.message, error: j.error, outName: j.outName, outPath: j.outPath, elapsedMs, etaAt: e ? e.at : null, etaSeconds: e ? e.sec : null}
        }) : []
        let globalEta = etas && etas.globalSec != null ? {etaAt: now + etas.globalSec * 1000, etaSeconds: etas.globalSec} : {etaAt: null, etaSeconds: null}
        return json(res, 200, {running: !!(renderRun && renderRun.running), jobs, thumbs: {}, startedAt: renderRun ? renderRun.startedAt : null, endedAt: renderRun ? renderRun.endedAt : null, now, ...globalEta})
      }
      return json(res, 404, {error: 'not found'})
    }
    let file = null
    if (p == '/' || p == '/batch.html') file = BATCH
    else if (p == '/index.html') file = INDEX
    else if (p.startsWith('/shared/')) {
      let name = p.slice('/shared/'.length)
      if (/^[A-Za-z0-9_.-]+$/.test(name)) file = path.join(SHARED, name)
    }
    if (!file || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return }
    let ext = path.extname(file)
    let ct = ext == '.html' ? 'text/html; charset=utf-8' : ext == '.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
    let b = fs.readFileSync(file)
    res.writeHead(200, {'Content-Type': ct, 'Content-Length': b.length, 'Cache-Control': 'no-store'})
    res.end(b)
  } catch (e) {
    try { json(res, 500, {error: e && e.message ? e.message : String(e)}) } catch (x) {}
  }
})

function shutdown() {
  shuttingDown = true
  cancelCurrentThumb()
  for (let b of activeBrowsers) { try { let pr = b.process(); if (pr && pr.pid) process.kill(pr.pid, 'SIGKILL') } catch (e) {} }
  if (renderRun && renderRun.running) renderRun.aborted = true
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 800).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

let LOCK = path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'boombar-batch.lock')
try {
  if (fs.existsSync(LOCK)) {
    let pid = parseInt(fs.readFileSync(LOCK, 'utf8'), 10)
    let alive = false
    if (pid) { try { process.kill(pid, 0); alive = true } catch (e) {} }
    if (alive) {
      console.error(`Another Boombar batch session is already running (PID ${pid}). Close it first.`)
      process.exit(1)
    }
  }
  fs.writeFileSync(LOCK, String(process.pid))
} catch (e) {}
function releaseLock() { try { if (fs.existsSync(LOCK) && parseInt(fs.readFileSync(LOCK, 'utf8'), 10) == process.pid) fs.unlinkSync(LOCK) } catch (e) {} }
process.on('exit', releaseLock)

function listenOn(port) {
  return new Promise((resolve, reject) => {
    let onErr = e => { server.removeListener('listening', onOk); reject(e) }
    let onOk = () => { server.removeListener('error', onErr); resolve(server.address().port) }
    server.once('error', onErr)
    server.once('listening', onOk)
    server.listen(port, '127.0.0.1')
  })
}

let port = 0
try { port = await listenOn(PORT_ARG) } catch (e) {
  if (e && e.code == 'EADDRINUSE') port = await listenOn(0)
  else throw e
}
ORIGIN = `http://127.0.0.1:${port}`
let URL_BATCH = `${ORIGIN}/batch.html?t=${TOKEN}`
console.log(`Boombar batch: ${URL_BATCH}`)
console.log(`Songs: ${SONGS.length} · Output: ${OUT_DIR}`)
if (!puppeteer) console.warn('Warning: puppeteer-core not found; rendering/thumbnails will not work.')

if (!NO_OPEN) {
  let browserProc = null
  try {
    browserProc = spawn(CHROMIUM, [`--app=${URL_BATCH}`, '--window-size=1500,950', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'], {stdio: 'ignore'})
    browserProc.on('error', () => { try { spawn('xdg-open', [URL_BATCH], {stdio: 'ignore', detached: true}).unref() } catch (e) {} })
    browserProc.on('exit', () => shutdown())
  } catch (e) {
    try { spawn('xdg-open', [URL_BATCH], {stdio: 'ignore', detached: true}).unref() } catch (x) {}
  }
}
