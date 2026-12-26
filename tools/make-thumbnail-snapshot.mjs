#!/usr/bin/env node
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'

let __dirname = path.dirname(fileURLToPath(import.meta.url))
let ROOT = path.resolve(__dirname, '..')
let argv = process.argv.slice(2)
let argVal = (name, def) => { let i = argv.indexOf(name); return i >= 0 && i+1 < argv.length ? argv[i+1] : def }
let song = path.resolve(argVal('--song', path.join(os.homedir(), 'Music', 'KIRA - New World _ House _ NCS - Copyright Free Music.mp3')))
let frame = parseInt(argVal('--frame', '9160'), 10)
let outPath = path.resolve(argVal('--out', path.join(ROOT, 'shared', 'thumbnail-snapshot.json')))
let CHROMIUM = process.env.BOOMBOAR_CHROMIUM || '/usr/bin/chromium'
let puppeteer = createRequire(import.meta.url)('puppeteer-core')
if (!fs.existsSync(song)) { console.error('Song not found: ' + song); process.exit(1) }

let server = http.createServer((req, res) => {
  let u = new URL(req.url, 'http://127.0.0.1')
  if (u.pathname == '/audio') {
    let st = fs.statSync(song)
    res.writeHead(200, {'Content-Type': 'audio/mpeg', 'Content-Length': st.size})
    fs.createReadStream(song).pipe(res)
    return
  }
  let rel = u.pathname == '/' ? 'index.html' : u.pathname.slice(1)
  let f = path.join(ROOT, rel)
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return }
  let ext = path.extname(f)
  let ct = ext == '.html' ? 'text/html; charset=utf-8' : ext == '.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
  let b = fs.readFileSync(f)
  res.writeHead(200, {'Content-Type': ct, 'Content-Length': b.length})
  res.end(b)
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
let port = server.address().port
let schema = {}
let vm = await import('node:vm')
let schemaSrc = fs.readFileSync(path.join(ROOT, 'shared', 'schema.js'), 'utf8')
let S = vm.runInNewContext(schemaSrc + '\n;({BOOMBOAR_DEFAULTS, boombarCoerceSettings, boombarBatchDefaults})', {})
let settings = S.boombarCoerceSettings({...S.BOOMBOAR_DEFAULTS, ...S.boombarBatchDefaults(), dropSize: 25, enc: 'av1'}, S.BOOMBOAR_DEFAULTS)
console.log(`Simulating ${path.basename(song)} at 25% droplets to frame ${frame}…`)
let browser = await puppeteer.launch({executablePath: CHROMIUM, headless: 'new', protocolTimeout: 3600000, args: ['--window-size=1500,950', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required']})
let page = await browser.newPage()
page.setDefaultTimeout(0)
await page.exposeFunction('__bbProgress', d => { if (d && d.progress != null && (d.stage == 'water' || /Simulating/.test(d.message || ''))) process.stdout.write(`\r${Math.round(d.progress*100)}%   `) })
await page.goto(`http://127.0.0.1:${port}/index.html?thumb=1`, {waitUntil: 'load', timeout: 0})
await page.waitForFunction('!!window.BoombarBatch', {timeout: 0})
let res = await page.evaluate(async (audioUrl, name, settings, frame) => await window.BoombarBatch.makeThumbnailSnapshot({audioUrl, name, settings, frame}), `http://127.0.0.1:${port}/audio`, path.basename(song), settings, frame)
console.log('')
await browser.close()
server.close()
if (!res || !res.snapshot) { console.error('No snapshot produced'); process.exit(1) }
fs.writeFileSync(outPath, JSON.stringify(res.snapshot))
console.log(`Saved ${outPath} (${fs.statSync(outPath).size} bytes, frame ${res.snapshot.frame})`)
