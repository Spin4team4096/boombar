#!/usr/bin/env node
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawn, spawnSync} from 'node:child_process'
import {randomBytes, createHash} from 'node:crypto'

let __dirname = path.dirname(fileURLToPath(import.meta.url))
let ROOT = path.resolve(__dirname, '..')
let INDEX = path.join(ROOT, 'index.html')
let VERSION = fs.readFileSync(path.join(ROOT, 'shared', 'version.js'), 'utf8').match(/'([^']+)'/)[1]
let argv = process.argv.slice(2)
let argVal = (name, def) => { let i = argv.indexOf(name); return i >= 0 && i+1 < argv.length ? argv[i+1] : def }
let PORT = parseInt(argVal('--port', process.env.BOOMBAR_PORT || '17777'), 10)
let FFMPEG = argVal('--ffmpeg', process.env.FFMPEG || 'ffmpeg')
let OUT_DIR = path.resolve(argVal('--out', path.join(os.homedir(), 'Downloads')))
let PRESETS = ['fast', 'medium', 'slow', 'veryslow']
let AOM_CPU = {fast: 8, medium: 6, slow: 4, veryslow: 2}
let SVT_PRESET = {fast: 10, medium: 8, slow: 6, veryslow: 4}
let encoders = {h264: false, hevc: false, av1_svt: false, av1_aom: false}
let ffVersion = null
let jobs = new Map()

function probeFfmpeg() {
  try {
    let v = spawnSync(FFMPEG, ['-hide_banner', '-version'], {encoding: 'utf8'})
    if (v.status != 0 || !v.stdout) return false
    ffVersion = v.stdout.split('\n')[0]
    let e = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], {encoding: 'utf8'})
    let txt = (e.stdout || '') + (e.stderr || '')
    encoders.h264 = /\blibx264\b/.test(txt)
    encoders.hevc = /\blibx265\b/.test(txt)
    encoders.av1_svt = /\blibsvtav1\b/.test(txt)
    encoders.av1_aom = /\blibaom-av1\b/.test(txt)
    return true
  } catch (e) { return false }
}

let ffOk = probeFfmpeg()
try { fs.mkdirSync(OUT_DIR, {recursive: true}) } catch (e) {}

function json(res, code, obj) {
  let b = Buffer.from(JSON.stringify(obj))
  res.writeHead(code, {'Content-Type': 'application/json', 'Content-Length': b.length, 'Cache-Control': 'no-store'})
  res.end(b)
}

function sanitizeName(s) {
  let out = String(s == null ? '' : s).replace(/[\x00-\x1f\x7f\/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  if (out.length > 120) out = out.slice(0, 120).trim()
  return out || 'boombar'
}

function uniqueOutput(base) {
  let p = path.join(OUT_DIR, `${base}-boombar-${VERSION}.mp4`)
  let n = 2
  while (fs.existsSync(p)) { p = path.join(OUT_DIR, `${base}-boombar-${VERSION}-${n}.mp4`); n++ }
  return p
}

function cleanErr(s) {
  let t = String(s || '').trim().split('\n').filter(Boolean)
  return t.slice(-4).join(' | ').slice(0, 600)
}

function randomId() { return randomBytes(8).toString('hex') }

function codecError(meta) {
  if (!ffOk) return 'ffmpeg was not found on PATH — install ffmpeg or pass --ffmpeg /path/to/ffmpeg'
  if (meta.codec == 'h264' && !encoders.h264) return 'this ffmpeg build has no libx264 encoder'
  if (meta.codec == 'hevc' && !encoders.hevc) return 'this ffmpeg build has no libx265 encoder'
  if (meta.codec == 'av1' && meta.chroma == '444' && !encoders.av1_aom) return 'AV1 4:4:4 needs libaom-av1 in ffmpeg'
  if (meta.codec == 'av1' && meta.chroma == '420' && !encoders.av1_svt && !encoders.av1_aom) return 'this ffmpeg build has no AV1 encoder'
  return null
}

function validMeta(m) {
  if (!m || typeof m != 'object' || Array.isArray(m)) return 'invalid job metadata'
  let W = Number(m.W), H = Number(m.H), frames = Number(m.frames), fps = Number(m.fps), crf = Number(m.crf)
  if (!Number.isInteger(W) || !Number.isInteger(H) || W < 16 || H < 16 || W > 7680 || H > 4320 || W % 2 || H % 2) return 'invalid video size'
  if (!Number.isInteger(frames) || frames < 1 || frames > 2000000) return 'invalid frame count'
  if (fps != 60) return 'invalid frame rate'
  if (!['h264', 'hevc', 'av1'].includes(m.codec)) return 'invalid codec'
  if (!PRESETS.includes(m.preset)) return 'invalid preset'
  if (!['420', '444'].includes(m.chroma)) return 'invalid chroma'
  if (!isFinite(crf) || crf < 0 || crf > 63) return 'invalid CRF'
  let ce = codecError(m)
  if (ce) return ce
  return null
}

function buildArgs(m, wavPath, outTmp) {
  let W = Number(m.W), H = Number(m.H), fps = Number(m.fps), frames = Number(m.frames), crf = Math.round(Number(m.crf))
  let pix = m.chroma == '444' ? 'yuv444p' : 'yuv420p'
  let a = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', `${fps}`, '-c:v', 'png', '-i', 'pipe:0', '-i', wavPath,
    '-vf', `scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=${pix}`,
    '-map', '0:v:0', '-map', '1:a:0']
  if (m.codec == 'h264') {
    a.push('-c:v', 'libx264', '-preset', m.preset, '-crf', String(crf), '-tune', 'animation', '-pix_fmt', pix)
  } else if (m.codec == 'hevc') {
    a.push('-c:v', 'libx265', '-preset', m.preset, '-crf', String(crf), '-pix_fmt', pix, '-tag:v', 'hvc1', '-x265-params', 'log-level=error')
  } else if (m.codec == 'av1') {
    if (pix == 'yuv444p' || !encoders.av1_svt) {
      a.push('-c:v', 'libaom-av1', '-crf', String(crf), '-b:v', '0', '-cpu-used', String(AOM_CPU[m.preset] || 6), '-row-mt', '1', '-pix_fmt', pix)
    } else {
      a.push('-c:v', 'libsvtav1', '-preset', String(SVT_PRESET[m.preset] || 8), '-crf', String(crf), '-pix_fmt', 'yuv420p')
    }
  }
  a.push('-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2', '-frames:v', String(frames), '-movflags', '+faststart',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-f', 'mp4', outTmp)
  return a
}

function cleanupFiles(job) {
  for (let p of [job.wavPath, job.outTmp]) { if (p) { try { fs.unlinkSync(p) } catch (e) {} } }
}

function scheduleDelete(job) {
  if (job.delTimer) clearTimeout(job.delTimer)
  job.delTimer = setTimeout(() => {
    cleanupFiles(job)
    jobs.delete(job.id)
  }, 120000)
  if (job.delTimer.unref) job.delTimer.unref()
}

function failJob(job, msg) {
  if (!job) return
  if (job.state != 'error') { job.state = 'error'; job.error = msg }
  try { fs.unlinkSync(job.outTmp) } catch (e) {}
  try { fs.unlinkSync(job.wavPath) } catch (e) {}
  if (job.ff && !job.closed) { try { job.ff.kill('SIGKILL') } catch (e) {} }
  if (job.res && !job.res.writableEnded) json(job.res, 500, {ok: false, error: job.error})
  if (job.ws) wsSendJson(job.ws, {ok: false, error: job.error})
  job.res = null
  job.req = null
  scheduleDelete(job)
}

function createJob(meta, wav) {
  let err = validMeta(meta)
  if (err) throw new Error(err)
  if (wav.length < 44 || wav.toString('ascii', 0, 4) != 'RIFF' || wav.toString('ascii', 8, 12) != 'WAVE') throw new Error('audio payload must be WAV')
  let sr = wav.readUInt32LE(24), ch = wav.readUInt16LE(22), bits = wav.readUInt16LE(34)
  if (sr != 48000 || ch != 2 || bits != 16) throw new Error('audio must be 48 kHz stereo 16-bit WAV')
  let now = Date.now()
  for (let j of jobs.values()) {
    if (j.state != 'ready' && j.state != 'encoding') continue
    if (now - j.lastActivity > 30000) { failJob(j, 'render timed out waiting for frames'); continue }
    throw new Error('a render is already running in the helper')
  }
  let id = randomId()
  let base = sanitizeName(meta.name)
  let final = uniqueOutput(base)
  let outTmp = path.join(OUT_DIR, `.boombar-${id}.part.mp4`)
  let wavPath = path.join(os.tmpdir(), `boombar-${id}.wav`)
  fs.writeFileSync(wavPath, wav)
  let ffArgs = buildArgs(meta, wavPath, outTmp)
  let job = {id, meta, ff: null, wavPath, outTmp, final, stderr: '', state: 'starting', error: null, result: null, framesGot: 0, framesTotal: Number(meta.frames), closed: false, res: null, req: null, ws: null, finalWaiting: false, t0: now, lastActivity: now, delTimer: null}
  jobs.set(id, job)
  let ff
  try { ff = spawn(FFMPEG, ffArgs, {stdio: ['pipe', 'ignore', 'pipe']}) } catch (e) {
    cleanupFiles(job)
    jobs.delete(id)
    throw new Error('Could not start ffmpeg: ' + e.message)
  }
  job.ff = ff
  ff.stderr.on('data', d => { job.stderr = (job.stderr + d.toString()).slice(-4000) })
  ff.stdin.on('error', () => {})
  ff.on('error', e => { if (job.state == 'starting' || job.state == 'encoding') failJob(job, 'Could not start ffmpeg: ' + e.message) })
  ff.on('close', code => {
    job.closed = true
    try { fs.unlinkSync(job.wavPath) } catch (e) {}
    if (code == 0 && job.state == 'encoding' && job.framesGot == job.framesTotal) {
      try {
        fs.renameSync(job.outTmp, job.final)
        let st = fs.statSync(job.final)
        job.state = 'done'
        job.result = {ok: true, id: job.id, name: path.basename(job.final), path: job.final, bytes: st.size, elapsedMs: Date.now() - job.t0}
        if (job.res && !job.res.writableEnded) json(job.res, 200, job.result)
        else if (job.ws) wsSendJson(job.ws, job.result)
      } catch (e) {
        failJob(job, 'Could not save output: ' + e.message)
      }
    } else if (job.state != 'error') {
      let msg = `ffmpeg exited with code ${code}${job.stderr ? ': ' + cleanErr(job.stderr) : ''}`
      failJob(job, msg)
    } else {
      try { fs.unlinkSync(job.outTmp) } catch (e) {}
    }
    job.res = null
    job.req = null
    scheduleDelete(job)
  })
  return new Promise((resolve, reject) => {
    let done = false
    ff.once('spawn', async () => {
      if (done) return
      done = true
      await new Promise(r => setTimeout(r, 150))
      if (job.state == 'error') { reject(new Error(job.error || 'ffmpeg failed to start')); return }
      if (job.state == 'starting') { job.state = 'ready'; resolve(job) }
      else if (job.state == 'done' || job.state == 'closed') resolve(job)
    })
    ff.once('error', e => {
      if (done) return
      done = true
      cleanupFiles(job)
      jobs.delete(id)
      reject(new Error('Could not start ffmpeg: ' + e.message))
    })
  })
}

function readJobBody(req) {
  return new Promise((resolve, reject) => {
    let bufs = [], total = 0
    req.on('data', d => {
      bufs.push(d)
      total += d.length
      if (total > 400*1024*1024) { reject(new Error('request too large')); try { req.destroy() } catch (e) {} }
    })
    req.on('end', () => {
      try {
        let b = Buffer.concat(bufs)
        if (b.length < 6) throw new Error('missing job header')
        let hl = b.readUInt32BE(0)
        if (hl <= 0 || hl > 65536 || 4+hl > b.length) throw new Error('invalid job header length')
        let meta = JSON.parse(b.subarray(4, 4+hl).toString('utf8'))
        resolve({meta, wav: b.subarray(4+hl)})
      } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })
}

function wsFrame(opcode, payload) {
  let head = opcode == 8 ? 0x88 : opcode == 9 ? 0x89 : opcode == 10 ? 0x8a : 0x81
  let len = payload.length
  if (len < 126) return Buffer.concat([Buffer.from([head, len]), payload])
  if (len < 65536) { let h = Buffer.alloc(4); h[0] = head; h[1] = 126; h.writeUInt16BE(len, 2); return Buffer.concat([h, payload]) }
  let h = Buffer.alloc(10); h[0] = head; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2)
  return Buffer.concat([h, payload])
}

function wsSendJson(sock, obj) {
  if (!sock || sock.destroyed) return
  try { sock.write(wsFrame(1, Buffer.from(JSON.stringify(obj)))) } catch (e) {}
}

function wsClose(sock, code) {
  if (!sock || sock.destroyed) return
  try {
    let b = Buffer.alloc(2)
    b.writeUInt16BE(code || 1000, 0)
    sock.write(wsFrame(8, b))
    sock.end()
  } catch (e) {}
}

function handleFrameMessage(job, sock, buf) {
  if (!job || job.finalWaiting) return
  if (job.state != 'ready' && job.state != 'encoding') { wsSendJson(sock, {ok: false, error: job.error || 'job not ready'}); return }
  if (buf.length < 8 || buf[0] != 0x89 || buf[1] != 0x50 || buf[2] != 0x4E || buf[3] != 0x47 || buf[4] != 0x0D || buf[5] != 0x0A || buf[6] != 0x1A || buf[7] != 0x0A) {
    failJob(job, 'frame payload is not a PNG')
    wsSendJson(sock, {ok: false, error: job.error})
    return
  }
  if (job.framesGot >= job.framesTotal) { failJob(job, 'received more frames than expected'); wsSendJson(sock, {ok: false, error: job.error}); return }
  if (job.state == 'ready') { job.state = 'encoding'; job.t0 = Date.now() }
  job.framesGot++
  job.lastActivity = Date.now()
  let final = job.framesGot == job.framesTotal
  let ok = true
  try { ok = job.ff.stdin.write(buf) } catch (e) { failJob(job, 'ffmpeg pipe error: ' + e.message); wsSendJson(sock, {ok: false, error: job.error}); return }
  let after = () => {
    if (job.state == 'error' || job.state == 'done') return
    if (final) {
      job.finalWaiting = true
      try { job.ff.stdin.end() } catch (e) { failJob(job, 'ffmpeg pipe error: ' + e.message); wsSendJson(sock, {ok: false, error: job.error}) }
    } else wsSendJson(sock, {ok: true, frame: job.framesGot, total: job.framesTotal})
  }
  if (ok) after()
  else job.ff.stdin.once('drain', after)
}

function createWsParser(sock, job) {
  let hdr = Buffer.alloc(0), active = false, plen = 0, got = 0, parts = [], mkey = null, need = 2
  let fin = false, opcode = 0
  let fragOp = 0, fragParts = []
  let frameDone = () => {
    let payload = parts.length == 1 ? parts[0] : Buffer.concat(parts)
    if (opcode == 9) { try { sock.write(wsFrame(10, payload)) } catch (e) {} ; return }
    if (opcode == 8) { try { wsClose(sock, 1000) } catch (e) {} ; return }
    if (opcode == 10) return
    if (opcode == 1 || opcode == 2) { fragOp = opcode; fragParts = [payload] }
    else if (opcode == 0) fragParts.push(payload)
    else return
    if (!fin) return
    let msg = fragParts.length == 1 ? fragParts[0] : Buffer.concat(fragParts)
    let op = fragOp
    fragOp = 0
    fragParts = []
    if (op == 2) handleFrameMessage(job, sock, msg)
  }
  return data => {
    let off = 0
    while (off < data.length) {
      if (!active) {
        while (off < data.length) {
          hdr = Buffer.concat([hdr, data.subarray(off, off+1)])
          off++
          if (hdr.length == 2) {
            let l7 = hdr[1] & 127
            need = 2 + (l7 == 126 ? 2 : l7 == 127 ? 8 : 0) + ((hdr[1] & 128) ? 4 : 0)
          }
          if (hdr.length >= need) break
        }
        if (hdr.length < need) return
        let b0 = hdr[0], b1 = hdr[1]
        fin = (b0 & 0x80) != 0
        opcode = b0 & 15
        let l7 = b1 & 127, p = 2
        plen = l7 < 126 ? l7 : l7 == 126 ? hdr.readUInt16BE(2) : Number(hdr.readBigUInt64BE(2))
        if (l7 == 126) p += 2
        else if (l7 == 127) p += 8
        mkey = (b1 & 0x80) ? hdr.subarray(p, p+4) : null
        hdr = Buffer.alloc(0)
        if (plen > 200*1024*1024) { wsClose(sock, 1009); return }
        active = true; got = 0; parts = []
        if (plen == 0) { active = false; frameDone() }
      } else {
        let n = Math.min(plen - got, data.length - off)
        let c = Buffer.allocUnsafe(n)
        if (mkey) { for (let i = 0; i < n; i++) c[i] = data[off+i] ^ mkey[(got+i)&3] }
        else data.copy(c, 0, off, off+n)
        parts.push(c)
        got += n; off += n
        if (got == plen) { active = false; frameDone() }
      }
    }
  }
}

function handleUpgrade(req, sock) {
  let u = new URL(req.url, 'http://127.0.0.1')
  let key = req.headers['sec-websocket-key'], origin = req.headers.origin
  if (origin && origin != `http://127.0.0.1:${PORT}` && origin != `http://localhost:${PORT}`) { sock.destroy(); return }
  if (u.pathname != '/ws' || !key) { sock.destroy(); return }
  let accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  let job = jobs.get(u.searchParams.get('id') || '')
  if (!job) { wsSendJson(sock, {ok: false, error: 'job not found'}); setTimeout(() => wsClose(sock, 1008), 50); return }
  if (job.ws) { wsSendJson(sock, {ok: false, error: 'job already connected'}); setTimeout(() => wsClose(sock, 1008), 50); return }
  if (job.state != 'ready') { wsSendJson(sock, {ok: false, error: job.error || 'job is not ready'}); setTimeout(() => wsClose(sock, 1008), 50); return }
  job.ws = sock
  let feed = createWsParser(sock, job)
  sock.on('data', d => feed(d))
  sock.on('error', () => {})
  sock.on('close', () => {
    if (job.ws != sock) return
    job.ws = null
    if (job.state == 'ready' || job.state == 'encoding') {
      if (job.framesGot < job.framesTotal) failJob(job, 'browser disconnected')
    }
  })
}

let server = http.createServer(async (req, res) => {
  let u = new URL(req.url, 'http://127.0.0.1')
  let origin = req.headers.origin
  if (req.method == 'POST' && origin && origin != `http://127.0.0.1:${PORT}` && origin != `http://localhost:${PORT}`) {
    json(res, 403, {ok: false, error: 'cross-origin requests are not allowed'})
    return
  }
  if (req.method == 'GET' && (u.pathname == '/' || u.pathname == '/index.html')) {
    try {
      let b = fs.readFileSync(INDEX)
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store'})
      res.end(b)
    } catch (e) { json(res, 500, {ok: false, error: 'index.html not found'}) }
    return
  }
  if (req.method == 'GET' && u.pathname.startsWith('/shared/')) {
    let name = u.pathname.slice('/shared/'.length)
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) { res.writeHead(404); res.end(); return }
    let f = path.join(ROOT, 'shared', name)
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return }
    let ext = path.extname(f)
    let ct = ext == '.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
    let b = fs.readFileSync(f)
    res.writeHead(200, {'Content-Type': ct, 'Content-Length': b.length, 'Cache-Control': 'no-store'})
    res.end(b)
    return
  }
  if (req.method == 'GET' && u.pathname == '/favicon.ico') { res.writeHead(204); res.end(); return }
  if (req.method == 'GET' && u.pathname == '/api/health') {
    json(res, 200, {ok: true, ffmpeg: ffOk, version: ffVersion, encoders, outDir: OUT_DIR, port: PORT, error: ffOk ? null : 'ffmpeg not found — install ffmpeg or pass --ffmpeg /path/to/ffmpeg'})
    return
  }
  if (req.method == 'POST' && u.pathname == '/api/job') {
    try {
      let {meta, wav} = await readJobBody(req)
      let job = await createJob(meta, wav)
      json(res, 200, {ok: true, id: job.id, name: path.basename(job.final)})
    } catch (e) {
      json(res, 400, {ok: false, error: e && e.message ? e.message : String(e)})
    }
    return
  }
  let m = u.pathname.match(/^\/api\/job\/([a-f0-9]+)(\/cancel)?$/)
  if (m) {
    let job = jobs.get(m[1])
    if (!m[2] && req.method == 'GET') {
      if (!job) return json(res, 404, {ok: false, error: 'job not found'})
      return json(res, 200, {ok: true, id: job.id, state: job.state, error: job.error, result: job.result, framesGot: job.framesGot, framesTotal: job.framesTotal})
    }
    if (m[2] == '/cancel' && req.method == 'POST') {
      if (job) {
        if (job.state == 'ready' || job.state == 'encoding') failJob(job, 'render cancelled')
        else cleanupFiles(job)
      }
      return json(res, 200, {ok: true})
    }
  }
  json(res, 404, {ok: false, error: 'not found'})
})

server.on('upgrade', (req, sock) => { handleUpgrade(req, sock) })

server.on('error', e => {
  console.error(e && e.code == 'EADDRINUSE' ? `Port ${PORT} is already in use — try --port ${PORT+1}` : `Server error: ${e.message}`)
  process.exit(1)
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Boombar FFmpeg helper: http://127.0.0.1:${PORT}`)
  console.log(ffOk ? `ffmpeg: ${ffVersion}` : `ffmpeg not found (${FFMPEG}) — install ffmpeg or pass --ffmpeg`)
  if (ffOk) console.log('encoders: ' + Object.keys(encoders).filter(k => encoders[k]).join(', '))
  console.log(`output folder: ${OUT_DIR}`)
})

function shutdown() {
  for (let j of jobs.values()) {
    try { if (j.ff && !j.closed) j.ff.kill('SIGKILL') } catch (e) {}
    cleanupFiles(j)
  }
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 200).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
