let SR = 44100
let FPS = 60
let END_MIN = -60, END_MAX = 60, AUTO_MAX_FRAMES = 1800
let SHAKE_AMP = 0.03
let SLOPE_BAR_PUSH = 0.65
let STICK_BAND = 0.1
let STICK_ESCAPE = 2
let NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

function midiFreq(m) { return 440*Math.pow(2, (m-69)/12) }
function noteName(m) { return `${NOTE_NAMES[((m%12)+12)%12]}${Math.floor(m/12)-1}` }
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v }
function shakeRand(n) {
  n = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b)
  n ^= n >>> 13
  n = Math.imul(n, 0xc2b2ae35)
  n ^= n >>> 16
  return (n >>> 0)/4294967296
}
function fmtTime(s) { let m = Math.floor(s/60), r = Math.floor(s%60); return `${m}:${r < 10 ? '0'+r : r}` }
function pct(sorted, p) { let i = Math.floor(p*(sorted.length-1)); return sorted[i < 0 ? 0 : i >= sorted.length ? sorted.length-1 : i] }
function hexRgb(h) {
  h = h.replace('#', '')
  if (h.length == 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2]
  let n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mixHex(a, b, t) {
  let A = hexRgb(a), B = hexRgb(b)
  let c = A.map((v, i) => Math.round(v+(B[i]-v)*t))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}

function boombarApplyAccent(el, color) {
  if (!el) return
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) color = '#ff8000'
  let r = hexRgb(color)
  let lum = (0.299*r[0]+0.587*r[1]+0.114*r[2])/255
  el.style.setProperty('--accent', color)
  el.style.setProperty('--accent-hi', mixHex(color, '#ffffff', 0.18))
  el.style.setProperty('--accent-bright', mixHex(color, '#ffffff', 0.42))
  el.style.setProperty('--accent-dark', mixHex(color, '#000000', 0.25))
  el.style.setProperty('--accent-soft', `rgba(${r[0]}, ${r[1]}, ${r[2]}, .12)`)
  el.style.setProperty('--accent-faint', `rgba(${r[0]}, ${r[1]}, ${r[2]}, .06)`)
  el.style.setProperty('--accent-line', `rgba(${r[0]}, ${r[1]}, ${r[2]}, .45)`)
  el.style.setProperty('--accent-ink', lum > 0.58 ? '#1c0c01' : '#fff8f2')
}

function bandEnvelope(x, sr, f0, q) {
  let n = x.length, hop = sr/FPS
  let nFrames = Math.ceil(n/hop)
  let w0 = 2*Math.PI*f0/sr
  let alpha = Math.sin(w0)/(2*q)
  let a0 = 1+alpha
  let b0 = alpha/a0, b2 = -alpha/a0, a1 = -2*Math.cos(w0)/a0, a2 = (1-alpha)/a0
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  let u1 = 0, u2 = 0, v1 = 0, v2 = 0
  let out = new Float32Array(nFrames)
  let pos = 0
  for (let k = 0; k < nFrames; k++) {
    let end = Math.min(n, Math.round((k+1)*hop))
    let cnt = end-pos, sum = 0
    for (let i = pos; i < end; i++) {
      let xv = x[i]
      let y = b0*xv+b2*x2-a1*y1-a2*y2
      x2 = x1
      x1 = xv
      y2 = y1
      y1 = y
      let v = b0*y+b2*u2-a1*v1-a2*v2
      u2 = u1
      u1 = y
      v2 = v1
      v1 = v
      sum += v*v
    }
    out[k] = cnt > 0 ? Math.sqrt(sum/cnt) : 0
    pos = end
  }
  return out
}

function analyzeRaw(pcm, sr, lowMidi, count, q) {
  let raw = []
  for (let b = 0; b < count; b++) raw.push(bandEnvelope(pcm, sr, midiFreq(lowMidi+b), q))
  return raw
}

function bandStats(cur, pLo, pHi) {
  let n = cur.length, mx = 0
  for (let k = 0; k < n; k++) if (cur[k] > mx) mx = cur[k]
  if (mx <= 1e-12) return [0, 0]
  let bins = 1024, hist = new Int32Array(bins), sc = (bins-1)/mx
  for (let k = 0; k < n; k++) hist[(cur[k]*sc)|0]++
  let iLo = Math.floor(pLo*(n-1)), iHi = Math.floor(pHi*(n-1)), iMid = Math.floor(0.5*(n-1))
  let acc = 0, vLo = mx, vHi = mx, vMid = mx, gotLo = false, gotMid = false
  for (let i = 0; i < bins; i++) {
    acc += hist[i]
    let edge = i*mx/(bins-1)
    if (!gotLo && acc > iLo) { vLo = edge; gotLo = true }
    if (!gotMid && acc > iMid) { vMid = edge; gotMid = true }
    if (acc > iHi) { vHi = (i+1)*mx/(bins-1); break }
  }
  return [vLo, vHi > mx ? mx : vHi, vMid]
}

function processRaw(raw, nFrames, st) {
  let B = raw.length
  let lvl = st.level/100, iso = st.iso/100, amb = (st.amb || 0)/100
  let cA = 1-Math.exp(-1000/(st.attack*FPS)), cR = 1-Math.exp(-1000/(st.release*FPS))
  let lo = new Float64Array(B), inv = new Float64Array(B), hi = new Float64Array(B), gf = new Float64Array(B), invMed = new Float64Array(B), tg = new Float64Array(B)
  let sf = new Float32Array(nFrames*B)
  let globalHi = 0
  for (let b = 0; b < B; b++) {
    let r = raw[b], s = 0, cur = new Float32Array(nFrames)
    for (let k = 0; k < nFrames; k++) {
      let e = r[k]
      s += (e-s)*(e > s ? cA : cR)
      cur[k] = s
      sf[k*B+b] = s
    }
    let stt = bandStats(cur, st.floorPct/100, st.topPct/100)
    let hib = stt[1]
    let lob = Math.min(stt[0], hib*0.12)
    lo[b] = lob
    hi[b] = hib
    inv[b] = hib-lob > 1e-9 ? 1/(hib-lob) : 0
    invMed[b] = stt[2] > 1e-12 ? 1/stt[2] : 0
    if (hib > globalHi) globalHi = hib
  }
  let topDb = 20*Math.log10(globalHi+1e-12)
  for (let b = 0; b < B; b++) {
    let g = (20*Math.log10(hi[b]+1e-12)-(topDb-st.gate))/6
    gf[b] = g <= 0 ? 0 : g >= 1 ? 1 : g*g*(3-2*g)
  }
  let sv = new Float64Array(B), cv = new Float64Array(B), pre = new Float64Array(B+1)
  let act = new Float64Array(B), tn = new Float64Array(B)
  let W = 6
  for (let k = 0; k < nFrames; k++) {
    let base = k*B, run = 0
    for (let b = 0; b < B; b++) { let s = sf[base+b]; sv[b] = s; run += s; pre[b+1] = run }
    for (let b = 0; b < B; b++) {
      let s = sv[b]
      if (s <= hi[b]*0.08) continue
      let l = b-W < 0 ? 0 : b-W, hh = b+W >= B ? B-1 : b+W
      let bg = (pre[hh+1]-pre[l]-s)/(hh-l)
      act[b]++
      if (bg <= 1e-9 || s > bg*2.5) tn[b]++
    }
  }
  for (let b = 0; b < B; b++) {
    let tf = act[b] > 0 ? tn[b]/act[b] : 0
    let g = clamp01((tf-0.02)/0.15)
    tg[b] = g*g*(3-2*g)
  }
  let out = new Float32Array(nFrames*B)
  let kC = iso*0.9, pExp = iso*2.2, invG = globalHi > 1e-12 ? 1/globalHi : 0
  for (let k = 0; k < nFrames; k++) {
    let base = k*B, run = 0
    for (let b = 0; b < B; b++) { let s = sf[base+b]; sv[b] = s; run += s; pre[b+1] = run }
    for (let b = 0; b < B; b++) {
      let s = sv[b], l = b-W < 0 ? 0 : b-W, hh = b+W >= B ? B-1 : b+W
      let bg = (pre[hh+1]-pre[l]-s)/(hh-l)
      let c = s-kC*bg
      cv[b] = c > 0 ? c : 0
    }
    for (let b = 0; b < B; b++) {
      let s = sv[b], c = cv[b], m = 0
      if (b > 0 && cv[b-1] > m) m = cv[b-1]
      if (b > 1 && cv[b-2] > m) m = cv[b-2]
      if (b < B-1 && cv[b+1] > m) m = cv[b+1]
      if (b < B-2 && cv[b+2] > m) m = cv[b+2]
      let w = c >= m ? 1 : Math.pow(c/(m+1e-15), pExp)
      let mask = s > 1e-12 ? w*c/s : 0
      let norm = clamp01((s-lo[b])*inv[b])
      let flat = clamp01(s*invG)
      let rf = gf[b]*tg[b]*(lvl*norm+(1-lvl)*flat)*mask
      let av = 0
      if (invMed[b] > 0 && amb > 0) {
        let r = s*invMed[b]
        av = amb*(0.12+0.88*clamp01(0.5+Math.log2(r > 1e-6 ? r : 1e-6)/6))
      }
      out[base+b] = rf+av*(1-rf)
    }
  }
  return out
}

function initLiveFilters() {
  let sr = audioCtx.sampleRate
  let B = S.bars, low = S.lowNote, q = S.q
  let coef = new Float32Array(B*4)
  for (let b = 0; b < B; b++) {
    let f0 = midiFreq(low+b), w0 = 2*Math.PI*f0/sr, alpha = Math.sin(w0)/(2*q), a0 = 1+alpha
    coef[b*4] = alpha/a0
    coef[b*4+1] = -alpha/a0
    coef[b*4+2] = -2*Math.cos(w0)/a0
    coef[b*4+3] = (1-alpha)/a0
  }
  live.B = B
  live.coef = coef
  live.st = new Float64Array(B*8)
  live.env = new Float32Array(B)
  live.hi = new Float32Array(B)
  live.fl = new Float32Array(B)
  live.med = new Float32Array(B)
  live.sv = new Float32Array(B)
  live.cv = new Float32Array(B)
  live.bars = new Float32Array(B)
  live.raw = new Float32Array(B)
  live.mat2 = new Float32Array(B*2)
  live.pulse2 = new Float32Array(2)
  live.prevH = new Float32Array(B)
  live.vw = new Float32Array(3)
  live.hw = new Float32Array(3)
  live.frameSum = new Float64Array(B)
  live.frameCnt = 0
  live.hop = Math.max(1, Math.round(sr/FPS))
  live.envV = 0
  live.envH = 0
  live.peakV = 0
  live.peakH = 0
  live.hiDecay = Math.exp(-1/(1.8*FPS))
  live.peakDecay = Math.exp(-1/(2.5*FPS))
  live.pulseA = 1-Math.exp(-1000/(18*FPS))
  live.pulseR = 1-Math.exp(-1000/(260*FPS))
}

function liveAudio(e) {
  if (!live) return
  let ch = e.inputBuffer.getChannelData(0)
  let B = live.B, coef = live.coef, st = live.st, sum = live.frameSum, hop = live.hop
  for (let i = 0; i < ch.length; i++) {
    let xv = ch[i]
    for (let b = 0; b < B; b++) {
      let o = b*4, s = b*8
      let b0 = coef[o], b2 = coef[o+1], a1 = coef[o+2], a2 = coef[o+3]
      let y = b0*xv+b2*st[s+1]-a1*st[s+2]-a2*st[s+3]
      st[s+1] = st[s]
      st[s] = xv
      st[s+3] = st[s+2]
      st[s+2] = y
      let v = b0*y+b2*st[s+5]-a1*st[s+6]-a2*st[s+7]
      st[s+5] = st[s+4]
      st[s+4] = y
      st[s+7] = st[s+6]
      st[s+6] = v
      sum[b] += v*v
    }
    live.frameCnt++
    if (live.frameCnt >= hop) {
      let inv = 1/hop
      for (let b = 0; b < B; b++) {
        live.raw[b] = Math.sqrt(sum[b]*inv)
        sum[b] = 0
      }
      live.frameCnt = 0
      liveFrame()
    }
  }
}

function liveFrame() {
  let B = live.B, raw = live.raw
  let cA = 1-Math.exp(-1000/(S.attack*FPS)), cR = 1-Math.exp(-1000/(S.release*FPS))
  let env = live.env, hi = live.hi, fl = live.fl, med = live.med, sv = live.sv
  for (let b = 0; b < B; b++) {
    let r = raw[b], s = env[b]
    s += (r-s)*(r > s ? cA : cR)
    env[b] = s
    sv[b] = s
    if (s > hi[b]) hi[b] = s
    else hi[b] *= live.hiDecay
    if (s < fl[b]) fl[b] = s
    else fl[b] += (s-fl[b])*0.0015
    if (med[b] <= 1e-9) med[b] = s
    else med[b] += (s-med[b])*0.0206
  }
  let gHi = 0
  for (let b = 0; b < B; b++) if (hi[b] > gHi) gHi = hi[b]
  let topDb = 20*Math.log10(gHi+1e-12)
  let iso = S.iso/100, lvl = S.level/100, amb = S.amb/100
  let kC = iso*0.9, pExp = iso*2.2
  let cv = live.cv
  for (let b = 0; b < B; b++) {
    let l = b-6 < 0 ? 0 : b-6, hh = b+6 >= B ? B-1 : b+6
    let sum = 0
    for (let j = l; j <= hh; j++) if (j != b) sum += sv[j]
    let bg = sum/(hh-l)
    let c = sv[b]-kC*bg
    cv[b] = c > 0 ? c : 0
  }
  let bars = live.bars
  for (let b = 0; b < B; b++) {
    let s = sv[b], c = cv[b], m = 0
    if (b > 0 && cv[b-1] > m) m = cv[b-1]
    if (b > 1 && cv[b-2] > m) m = cv[b-2]
    if (b < B-1 && cv[b+1] > m) m = cv[b+1]
    if (b < B-2 && cv[b+2] > m) m = cv[b+2]
    let w = c >= m ? 1 : Math.pow(c/(m+1e-15), pExp)
    let mask = s > 1e-12 ? w*c/s : 0
    let hiB = hi[b]
    let loB = Math.min(fl[b], hiB*0.12)
    let rng = hiB-loB
    let norm = rng > 1e-9 ? clamp01((s-loB)/rng) : 0
    let flat = gHi > 1e-12 ? clamp01(s/gHi) : 0
    let gf = gHi > 1e-12 ? clamp01((20*Math.log10(hiB+1e-12)-(topDb-S.gate))/6) : 0
    gf = gf*gf*(3-2*gf)
    let rf = gf*(lvl*norm+(1-lvl)*flat)*mask
    let md = med[b]
    let av = md > 1e-12 && amb > 0 ? amb*(0.12+0.88*clamp01(0.5+Math.log2(Math.max(s/md, 1e-6))/6)) : 0
    bars[b] = rf+av*(1-rf)
  }
  live.mat2.set(bars, 0)
  live.mat2.set(bars, B)
  let prevH = live.prevH, curve = S.curve, mv = 0, mh = 0
  for (let b = 0; b < B; b++) {
    let vv = (bars[b]-0.012)/0.988
    let h = vv > 0 ? Math.pow(vv, curve) : 0
    let d = Math.abs(h-prevH[b])-0.015
    if (d > 0) mv += d
    mh += h
    prevH[b] = h
  }
  mv /= B
  mh /= B
  let vw = live.vw, hw = live.hw
  vw[2] = vw[1]
  vw[1] = vw[0]
  vw[0] = mv
  hw[2] = hw[1]
  hw[1] = hw[0]
  hw[0] = mh
  let xv = (vw[0]+vw[1]+vw[2])/3, xh = (hw[0]+hw[1]+hw[2])/3
  live.envV += (xv-live.envV)*(xv > live.envV ? live.pulseA : live.pulseR)
  live.envH += (xh-live.envH)*(xh > live.envH ? live.pulseA : live.pulseR)
  live.peakV = Math.max(live.envV, live.peakV*live.peakDecay)
  live.peakH = Math.max(live.envH, live.peakH*live.peakDecay)
  let vn = live.peakV > 1e-9 ? Math.pow(clamp01(live.envV/(live.peakV*0.9)), 1.2) : 0
  let hn = live.peakH > 1e-9 ? clamp01(live.envH/(live.peakH*0.9)) : 0
  let mix = S.pulseMix/100
  live.pulse2[0] = live.pulse2[1]
  live.pulse2[1] = (1-mix)*vn+mix*hn
  if (S.water && live.waterEngine) live.waterEngine.frame()
}

function createLiveWaterEngine() {
  let SW = 1920, SH = 1080, padX = 0
  let barZoneH = SW/3, botPx = SH, plotH = barZoneH
  let plotW = SW
  let wres = waterResolution(S.waterCols, S.waterRows, S.dropSize), cols = wres.cols, rows = wres.rows
  let push = S.waterPush
  let speed = S.waterSpeed != null ? Math.max(0.1, Math.min(4, S.waterSpeed)) : 1
  let grav = Math.max(0, S.waterGrav/100)
  let sideGain = S.waterSide != null ? Math.max(0, S.waterSide/100) : 1
  let slopeMode = S.waterPhys != 'bars'
  let comb = Math.max(0, Math.min(1, S.combine/100))
  let nSub = speed > 1 ? Math.ceil(speed-1e-9) : 1
  let r = speed/nSub, r2 = r*r
  let ds = plotW/cols, h = 2.4*ds, dt = 1/60, dtS = dt*r
  let ref = plotW/96
  let N = cols*rows
  let g = 55*ref*grav, kP = 0.06, kN = 0.26, visc = 0.03*ref/ds, drag = Math.exp(-0.6*dtS), restF = 1.1
  let inset = 0.2*ds, wallPad = 0.35*ds, topWall = 3, maxV = 90*ref, maxD = Math.min(0.35*ref, 0.5*ds)*r2
  let stickBand = STICK_BAND*ds, stickEsc = STICK_ESCAPE*ref
  let pf = (1+push)*speed-1
  if (pf < 0) pf = 0
  let rho0 = waterLattice(ds, h)*restF
  let B = live.B
  let x = new Float32Array(N), y = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N)
  let ox = new Float32Array(N), oy = new Float32Array(N)
  let dxA = new Float32Array(N), dyA = new Float32Array(N)
  let rho = new Float32Array(N), rhoN = new Float32Array(N)
  let newTops = new Float32Array(B), prevTops = new Float32Array(B), curTops = new Float32Array(B), barPrevTops = new Float32Array(B), initTops = new Float32Array(B)
  let curCp1 = new Float32Array(B-1), curCp2 = new Float32Array(B-1), prevCp1 = new Float32Array(B-1), prevCp2 = new Float32Array(B-1)
  let smCurTops = new Float32Array(B), smPrevTops = new Float32Array(B), initSmTops = new Float32Array(B)
  let contact = new Uint8Array(N)
  let slot = plotW/B
  let terrainTop = px => {
    if (slopeMode) return slopeYAt(px-padX, initSmTops, curCp1, curCp2, B, slot)
    let bi = Math.floor((px-padX)/slot)
    bi = bi < 0 ? 0 : bi >= B ? B-1 : bi
    return initSmTops[bi]
  }
  let seed = 123456789
  let rnd = () => { seed = (seed*1664525+1013904223) >>> 0; return seed/4294967296 }
  for (let b = 0; b < B; b++) {
    let vv = (live.bars[b]-0.012)/0.988
    initTops[b] = botPx-(vv > 0 ? Math.pow(vv, S.curve || 1)*plotH : 0)
  }
  slopeBuild(initTops, B, comb, initSmTops, curCp1, curCp2)
  prevCp1.set(curCp1)
  prevCp2.set(curCp2)
  smCurTops.set(initSmTops)
  smPrevTops.set(initSmTops)
  for (let c = 0; c < cols; c++) {
    let xc = padX+(c+0.5)*ds
    let yb = terrainTop(xc)-0.52*ds
    for (let rr = 0; rr < rows; rr++) {
      let i = rr*cols+c
      x[i] = Math.max(padX+wallPad, Math.min(SW-padX-wallPad, xc+(rnd()-0.5)*0.22*ds))
      y[i] = yb-rr*ds*0.97+(rnd()-0.5)*0.22*ds
    }
  }
  let cellSize = h, gx0 = padX
  let cellsX = Math.ceil(plotW/cellSize)+1, cellsY = Math.ceil(botPx/cellSize)+1
  let cellHead = new Int32Array(cellsX*cellsY), next = new Int32Array(N)
  let maxPairs = N*26
  let pI = new Int32Array(maxPairs), pJ = new Int32Array(maxPairs), pQ = new Float32Array(maxPairs), pNX = new Float32Array(maxPairs), pNY = new Float32Array(maxPairs)
  let nPairs = 0
  let buildGrid = () => {
    cellHead.fill(-1)
    for (let i = 0; i < N; i++) {
      let cx = Math.floor((x[i]-gx0)/cellSize), cy = Math.floor(y[i]/cellSize)
      cx = cx < 0 ? 0 : cx >= cellsX ? cellsX-1 : cx
      cy = cy < 0 ? 0 : cy >= cellsY ? cellsY-1 : cy
      let id = cy*cellsX+cx
      next[i] = cellHead[id]
      cellHead[id] = i
    }
  }
  let buildPairs = () => {
    nPairs = 0
    let h2 = h*h
    for (let i = 0; i < N; i++) {
      let cx = Math.floor((x[i]-gx0)/cellSize), cy = Math.floor(y[i]/cellSize)
      cx = cx < 0 ? 0 : cx >= cellsX ? cellsX-1 : cx
      cy = cy < 0 ? 0 : cy >= cellsY ? cellsY-1 : cy
      let y0 = cy > 0 ? cy-1 : 0, y1 = cy < cellsY-1 ? cy+1 : cellsY-1
      let x0 = cx > 0 ? cx-1 : 0, x1 = cx < cellsX-1 ? cx+1 : cellsX-1
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        for (let j = cellHead[yy*cellsX+xx]; j >= 0; j = next[j]) {
          if (j <= i) continue
          let ddx = x[i]-x[j], ddy = y[i]-y[j], r2v = ddx*ddx+ddy*ddy
          if (r2v >= h2 || r2v < 1e-12) continue
          if (nPairs >= maxPairs) continue
          let rv = Math.sqrt(r2v)
          pI[nPairs] = i
          pJ[nPairs] = j
          pQ[nPairs] = rv/h
          pNX[nPairs] = ddx/rv
          pNY[nPairs] = ddy/rv
          nPairs++
        }
      }
    }
  }
  let runStep = () => {
    for (let i = 0; i < N; i++) { vy[i] += g*dtS; vx[i] *= drag; vy[i] *= drag }
    for (let i = 0; i < N; i++) { ox[i] = x[i]; oy[i] = y[i]; x[i] += vx[i]*dtS; y[i] += vy[i]*dtS }
    buildGrid()
    buildPairs()
    rho.fill(0)
    rhoN.fill(0)
    for (let p = 0; p < nPairs; p++) {
      let i = pI[p], j = pJ[p], w = 1-pQ[p], w2 = w*w, w3 = w2*w
      rho[i] += w2
      rho[j] += w2
      rhoN[i] += w3
      rhoN[j] += w3
    }
    dxA.fill(0)
    dyA.fill(0)
    for (let p = 0; p < nPairs; p++) {
      let i = pI[p], j = pJ[p], w = 1-pQ[p]
      let d = ref*r2*(kP*((rho[i]-rho0)+(rho[j]-rho0))*w+kN*(rhoN[i]+rhoN[j])*w*w)
      d = d < -maxD ? -maxD : d > maxD ? maxD : d
      let nx = pNX[p]*d, ny = pNY[p]*d
      dxA[i] += nx
      dyA[i] += ny
      dxA[j] -= nx
      dyA[j] -= ny
    }
    for (let i = 0; i < N; i++) { x[i] += dxA[i]; y[i] += dyA[i] }
    for (let i = 0; i < N; i++) {
      if (x[i] < padX+wallPad) x[i] = padX+wallPad
      else if (x[i] > SW-padX-wallPad) x[i] = SW-padX-wallPad
      if (y[i] < topWall) y[i] = topWall
      else if (y[i] > botPx-inset) y[i] = botPx-inset
      if (slopeMode) {
        let f = slopeYAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
        let delta = y[i]-(f-inset)
        let s = slopeDAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
        let den = 1+s*s
        let fPrev = slopeYAt(x[i]-padX, smPrevTops, prevCp1, prevCp2, B, slot)
        let rise = fPrev-f
        let upSpeed = -vy[i]
        let stuck = contact[i] != 0 && upSpeed <= stickEsc
        if (!stuck && delta <= 0 && -delta <= stickBand && upSpeed <= stickEsc) stuck = true
        contact[i] = stuck ? 1 : 0
        if (delta > 0) {
          let extra = rise > 0 ? rise*pf*sideGain : 0
          x[i] += s*(delta+extra)/den
          y[i] -= (delta+extra)/den
          if (x[i] < padX+wallPad) x[i] = padX+wallPad
          else if (x[i] > SW-padX-wallPad) x[i] = SW-padX-wallPad
          let f2 = slopeYAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
          if (y[i] > f2-inset) y[i] = f2-inset
          let kb = Math.floor((x[i]-padX)/slot)
          kb = kb < 0 ? 0 : kb >= B ? B-1 : kb
          let br = barPrevTops[kb]-curTops[kb]
          if (br > 0) {
            y[i] -= br*pf*SLOPE_BAR_PUSH
            if (y[i] < topWall) y[i] = topWall
          }
          contact[i] = 1
        } else if (stuck) {
          x[i] += s*delta/den
          y[i] -= delta/den
          if (x[i] < padX+wallPad) x[i] = padX+wallPad
          else if (x[i] > SW-padX-wallPad) x[i] = SW-padX-wallPad
          let f2 = slopeYAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
          if (y[i] > f2-inset) y[i] = f2-inset
        }
        continue
      }
      let bi = Math.floor((x[i]-padX)/slot)
      if (bi < 0 || bi >= B) continue
      let topC = smCurTops[bi]
      if (y[i] > topC-inset) {
        let barX0 = padX+bi*slot, barX1 = padX+(bi+1)*slot
        if (ox[i] < barX0 || ox[i] > barX1) {
          x[i] = ox[i] < barX0 ? barX0-inset : barX1+inset
        } else {
          let rise = smPrevTops[bi]-topC
          if (rise > 0) {
            y[i] = Math.min(y[i], topC-inset-rise*pf)
            if (sideGain > 0) {
              let rl = bi > 0 ? smPrevTops[bi-1]-smCurTops[bi-1] : 0
              let rr = bi < B-1 ? smPrevTops[bi+1]-smCurTops[bi+1] : 0
              let lat = rr-rl
              if (lat != 0) {
                let nx = x[i]+lat*sideGain*(1+pf)
                if (nx < padX+wallPad) nx = padX+wallPad
                else if (nx > SW-padX-wallPad) nx = SW-padX-wallPad
                let nbi = Math.floor((nx-padX)/slot)
                if (nbi >= 0 && nbi < B && nbi != bi && y[i] > smCurTops[nbi]-inset) nx = nbi > bi ? padX+(bi+1)*slot-inset : padX+bi*slot+inset
                x[i] = nx
              }
            }
          } else y[i] = Math.min(y[i], topC-inset)
        }
      }
    }
    for (let i = 0; i < N; i++) {
      let nvx = (x[i]-ox[i])/dtS, nvy = (y[i]-oy[i])/dtS
      let sp = Math.hypot(nvx, nvy)
      if (sp > maxV) { nvx *= maxV/sp; nvy *= maxV/sp }
      vx[i] = nvx
      vy[i] = nvy
    }
    for (let p = 0; p < nPairs; p++) {
      let i = pI[p], j = pJ[p], f = visc*(1-pQ[p])*r
      if (f > 0.5) f = 0.5
      let ddx = vx[j]-vx[i], ddy = vy[j]-vy[i]
      vx[i] += ddx*f
      vx[j] -= ddx*f
      vy[i] += ddy*f
      vy[j] -= ddy*f
    }
  }
  prevTops.set(initTops)
  curTops.set(initTops)
  barPrevTops.set(initTops)
  slopeBuild(curTops, B, comb, smCurTops, curCp1, curCp2)
  slopeBuild(barPrevTops, B, comb, smPrevTops, prevCp1, prevCp2)
  for (let w = 0; w < Math.ceil(30/r); w++) runStep()
  let water = {xs: new Uint16Array(2*N), ys: new Uint16Array(2*N), n: N, frames: 2, cols, rows}
  let writePos = shift => {
    if (shift) {
      water.xs.copyWithin(0, N, 2*N)
      water.ys.copyWithin(0, N, 2*N)
    }
    for (let i = 0; i < N; i++) {
      let qx = Math.round(x[i]/SW*65535), qy = Math.round(y[i]/SH*65535)
      qx = qx < 0 ? 0 : qx > 65535 ? 65535 : qx
      qy = qy < 0 ? 0 : qy > 65535 ? 65535 : qy
      water.xs[N+i] = qx
      water.ys[N+i] = qy
      if (!shift) {
        water.xs[i] = qx
        water.ys[i] = qy
      }
    }
  }
  writePos(false)
  let frame = () => {
    for (let b = 0; b < B; b++) {
      let vv = (live.bars[b]-0.012)/0.988
      newTops[b] = botPx-(vv > 0 ? Math.pow(vv, S.curve || 1)*plotH : 0)
    }
    for (let sb = 1; sb <= nSub; sb++) {
      let f1 = sb/nSub, f0 = (sb-1)/nSub
      for (let b = 0; b < B; b++) {
        let d = newTops[b]-prevTops[b]
        curTops[b] = prevTops[b]+d*f1
        barPrevTops[b] = prevTops[b]+d*f0
      }
      slopeBuild(curTops, B, comb, smCurTops, curCp1, curCp2)
      slopeBuild(barPrevTops, B, comb, smPrevTops, prevCp1, prevCp2)
      runStep()
    }
    prevTops.set(newTops)
    writePos(true)
  }
  return {water, frame}
}

function restartLiveEngine() {
  if (!live) return
  initLiveFilters()
  live.waterEngine = S.water ? createLiveWaterEngine() : null
  dirty = true
  drawNow()
}

function waterSettingsChanged() {
  if (live) {
    live.waterEngine = S.water ? createLiveWaterEngine() : null
    dirty = true
    drawNow()
    return
  }
  if (S.water) queueWater(0)
}

async function startMicMode() {
  if (live) { stopMicMode(); return }
  if (micStarting || rendering || analysisBusy || waterBusy) return
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setStatus('Microphone is not supported here.', true); return }
  let prevStatus = byId('status').textContent, prevInfo = byId('songInfo').textContent
  let prevOverlayHidden = byId('dropOverlay').classList.contains('hidden')
  micStarting = true
  updateControls()
  setStatus('Requesting microphone…')
  let ac = ensureAudio()
  let stream = null
  try { stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}}) }
  catch (e) {
    try { stream = await navigator.mediaDevices.getUserMedia({audio: true}) }
    catch (e2) {
      micStarting = false
      setStatus(`Microphone unavailable: ${e2 && e2.message ? e2.message : e2}`, true)
      updateControls()
      return
    }
  }
  micStarting = false
  if (rendering) {
    stream.getTracks().forEach(t => t.stop())
    updateControls()
    return
  }
  if (playing) { killSrc(); playing = false }
  let src = ac.createMediaStreamSource(stream)
  let proc = ac.createScriptProcessor(512, 1, 1)
  let mute = ac.createGain()
  mute.gain.value = 0
  live = {stream, src, proc, mute, prevStatus, prevInfo, prevOverlayHidden}
  byId('dropOverlay').classList.add('hidden')
  initLiveFilters()
  live.waterEngine = S.water ? createLiveWaterEngine() : null
  proc.onaudioprocess = liveAudio
  src.connect(proc)
  proc.connect(mute)
  mute.connect(ac.destination)
  setText('songInfo', 'Live microphone')
  setStatus('LIVE · make some noise!')
  setText('timeLabel', 'LIVE')
  dirty = true
  updateControls()
  drawNow()
}

function stopMicMode() {
  if (!live) return
  let l = live
  live = null
  micStarting = false
  try { l.proc.onaudioprocess = null } catch (e) {}
  try { l.proc.disconnect() } catch (e) {}
  try { l.src.disconnect() } catch (e) {}
  try { l.mute.disconnect() } catch (e) {}
  try { l.stream.getTracks().forEach(t => t.stop()) } catch (e) {}
  if (!l.prevOverlayHidden) byId('dropOverlay').classList.remove('hidden')
  setText('songInfo', l.prevInfo)
  setStatus(l.prevStatus)
  dirty = true
  updateControls()
  updateTimeUI(currentTime())
  drawNow()
}

function computePulse(mat, B, nFrames, curve, mix) {
  let out = new Float32Array(nFrames)
  if (!mat || !B || !nFrames) return out
  if (mix == null) mix = 0.5
  let prev = new Float32Array(B), cur = new Float32Array(B), mv = new Float32Array(nFrames), mh = new Float32Array(nFrames)
  for (let k = 0; k < nFrames; k++) {
    let base = k*B, sum = 0, hs = 0
    for (let b = 0; b < B; b++) {
      let vv = (mat[base+b]-0.012)/0.988
      let h = vv > 0 ? Math.pow(vv, curve) : 0
      cur[b] = h
      hs += h
      if (k > 0) {
        let d = Math.abs(h-prev[b])-0.015
        if (d > 0) sum += d
      }
    }
    mv[k] = k > 0 ? sum/B : 0
    mh[k] = hs/B
    let t = prev
    prev = cur
    cur = t
  }
  let win = 3, cA = 1-Math.exp(-1000/(18*FPS)), cR = 1-Math.exp(-1000/(260*FPS))
  let envV = 0, envH = 0, runV = 0, runH = 0
  let smV = new Float32Array(nFrames), smH = new Float32Array(nFrames)
  for (let k = 0; k < nFrames; k++) {
    runV += mv[k]
    runH += mh[k]
    if (k >= win) {
      runV -= mv[k-win]
      runH -= mh[k-win]
    }
    let cnt = Math.min(k+1, win)
    let xv = runV/cnt, xh = runH/cnt
    envV += (xv-envV)*(xv > envV ? cA : cR)
    envH += (xh-envH)*(xh > envH ? cA : cR)
    smV[k] = envV
    smH[k] = envH
  }
  let vS = smV.slice(), hS = smH.slice()
  vS.sort()
  hS.sort()
  let loV = vS[Math.floor(0.30*(nFrames-1))], hiV = vS[Math.floor(0.995*(nFrames-1))]
  let loH = hS[Math.floor(0.10*(nFrames-1))], hiH = hS[Math.floor(0.995*(nFrames-1))]
  let invV = hiV-loV > 1e-9 ? 1/(hiV-loV) : 0
  let invH = hiH-loH > 1e-9 ? 1/(hiH-loH) : 0
  let wV = 1-mix
  for (let k = 0; k < nFrames; k++) {
    let vn = invV > 0 ? clamp01((smV[k]-loV)*invV) : 0
    vn = Math.pow(vn, 1.2)
    let hn = invH > 0 ? clamp01((smH[k]-loH)*invH) : 0
    out[k] = wV*vn+mix*hn
  }
  return out
}

function waterResolution(cols, rows, dropSize) {
  let scale = Math.max(0.25, Math.min(2, (dropSize != null ? dropSize : 100)/100))
  let c = Math.round((cols || 64)/scale), r = Math.round((rows || 6)/scale)
  c = Math.max(16, Math.min(512, c))
  r = Math.max(2, Math.min(128, r))
  let n = c*r
  if (n > 16000) {
    let k = Math.sqrt(16000/n)
    c = Math.max(16, Math.floor(c*k))
    r = Math.max(2, Math.floor(r*k))
  }
  return {cols: c, rows: r}
}

function waterLattice(ds, h) {
  let rho = 0, rmax = Math.ceil(h/ds)
  for (let dy = -rmax; dy <= rmax; dy++) for (let dx = -rmax; dx <= rmax; dx++) {
    if (dx == 0 && dy == 0) continue
    let r = Math.hypot(dx, dy)*ds
    if (r < h) { let w = 1-r/h; rho += w*w }
  }
  return rho
}

let SLOPE_SIGMA = 4
function slopeControls(tops, B, c, cp1, cp2) {
  let m = new Float32Array(B)
  if (c > 0) {
    let d = new Float32Array(B > 1 ? B-1 : 0)
    for (let i = 0; i < B-1; i++) d[i] = tops[i+1]-tops[i]
    for (let i = 1; i < B-1; i++) {
      let a = d[i-1], b = d[i]
      if (a*b > 0) m[i] = c*2*a*b/(a+b)
    }
  }
  for (let i = 0; i < B-1; i++) {
    cp1[i] = tops[i]+m[i]/3
    cp2[i] = tops[i+1]-m[i+1]/3
  }
}

function slopeBuild(raw, B, c, tops, cp1, cp2) {
  if (c <= 0) {
    tops.set(raw)
  } else {
    let sig = c*SLOPE_SIGMA
    let rad = Math.ceil(sig*3)
    let w = new Float32Array(rad+1), sum = 0
    for (let d = 0; d <= rad; d++) {
      w[d] = Math.exp(-d*d/(2*sig*sig))
      sum += d == 0 ? w[d] : 2*w[d]
    }
    for (let i = 0; i < B; i++) {
      let s = w[0]*raw[i]
      for (let d = 1; d <= rad; d++) {
        let j0 = i-d < 0 ? 0 : i-d, j1 = i+d >= B ? B-1 : i+d
        s += w[d]*(raw[j0]+raw[j1])
      }
      tops[i] = s/sum
    }
  }
  if (B > 1) slopeControls(tops, B, c, cp1, cp2)
}

function slopeYAt(x, tops, cp1, cp2, B, slot) {
  let fx = x/slot-0.5
  if (fx <= 0) return tops[0]
  if (fx >= B-1) return tops[B-1]
  let i = Math.floor(fx), t = fx-i, u = 1-t
  return u*u*u*tops[i]+3*u*u*t*cp1[i]+3*u*t*t*cp2[i]+t*t*t*tops[i+1]
}

function slopeDAt(x, tops, cp1, cp2, B, slot) {
  let fx = x/slot-0.5
  if (fx <= 0 || fx >= B-1) return 0
  let i = Math.floor(fx), t = fx-i, u = 1-t
  return (3*u*u*(cp1[i]-tops[i])+6*u*t*(cp2[i]-cp1[i])+3*t*t*(tops[i+1]-cp2[i]))/slot
}

async function simulateWater(mat, B, nFrames, opt, progress, cancelled) {
  if (!nFrames) return {xs: new Uint16Array(0), ys: new Uint16Array(0), n: 0, frames: 0}
  let SW = 1920, SH = 1080, padX = 0
  let barZoneH = SW/3, botPx = SH, plotH = barZoneH
  let plotW = SW
  let wres = waterResolution(opt.cols, opt.rows, opt.dropSize), cols = wres.cols, rows = wres.rows
  let push = opt.push != null ? opt.push : 1
  let curve = opt.curve != null ? opt.curve : 1
  let slopeMode = opt.phys != 'bars'
  let comb = Math.max(0, Math.min(1, opt.combine != null ? opt.combine : 0))
  let speed = opt.speed != null ? Math.max(0.1, Math.min(4, opt.speed)) : 1
  let grav = opt.grav != null ? Math.max(0, opt.grav) : 1
  let sideGain = opt.side != null ? Math.max(0, opt.side) : 1
  let nSub = speed > 1 ? Math.ceil(speed-1e-9) : 1
  let r = speed/nSub, r2 = r*r
  let ds = plotW/cols, h = 2.4*ds, dt = 1/60, dtS = dt*r
  let ref = plotW/96
  let N = cols*rows
  let g = 55*ref*grav, kP = 0.06, kN = 0.26, visc = 0.03*ref/ds, drag = Math.exp(-0.6*dtS), restF = 1.1
  let inset = 0.2*ds, wallPad = 0.35*ds, topWall = 3, maxV = 90*ref, maxD = Math.min(0.35*ref, 0.5*ds)*r2
  let stickBand = STICK_BAND*ds, stickEsc = STICK_ESCAPE*ref
  let pf = (1+push)*speed-1
  if (pf < 0) pf = 0
  let rho0 = waterLattice(ds, h)*restF
  let curTops = new Float32Array(B), barPrevTops = new Float32Array(B)
  let curCp1 = new Float32Array(B-1), curCp2 = new Float32Array(B-1), prevCp1 = new Float32Array(B-1), prevCp2 = new Float32Array(B-1)
  let smCurTops = new Float32Array(B), smPrevTops = new Float32Array(B), initSmTops = new Float32Array(B)
  let contact = new Uint8Array(N)
  let x = new Float32Array(N), y = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N)
  let ox = new Float32Array(N), oy = new Float32Array(N)
  let dxA = new Float32Array(N), dyA = new Float32Array(N)
  let rho = new Float32Array(N), rhoN = new Float32Array(N)
  let slot = plotW/B
  let tops = new Float32Array(B), prevTops = new Float32Array(B), initTops = new Float32Array(B)
  let computeTops = (k, arr) => {
    let base = k*B
    for (let b = 0; b < B; b++) {
      let vv = (mat[base+b]-0.012)/0.988
      arr[b] = botPx-(vv > 0 ? Math.pow(vv, curve)*plotH : 0)
    }
  }
  computeTops(0, initTops)
  slopeBuild(initTops, B, comb, initSmTops, curCp1, curCp2)
  prevCp1.set(curCp1)
  prevCp2.set(curCp2)
  smCurTops.set(initSmTops)
  smPrevTops.set(initSmTops)
  let terrainTop = px => {
    if (slopeMode) return slopeYAt(px-padX, initSmTops, curCp1, curCp2, B, slot)
    let bi = Math.floor((px-padX)/slot)
    bi = bi < 0 ? 0 : bi >= B ? B-1 : bi
    return initSmTops[bi]
  }
  let seed = 123456789
  let rnd = () => { seed = (seed*1664525+1013904223) >>> 0; return seed/4294967296 }
  for (let c = 0; c < cols; c++) {
    let xc = padX+(c+0.5)*ds
    let yb = terrainTop(xc)-0.52*ds
    for (let r = 0; r < rows; r++) {
      let i = r*cols+c
      x[i] = Math.max(padX+wallPad, Math.min(SW-padX-wallPad, xc+(rnd()-0.5)*0.22*ds))
      y[i] = yb-r*ds*0.97+(rnd()-0.5)*0.22*ds
    }
  }
  let cellSize = h, gx0 = padX
  let cellsX = Math.ceil(plotW/cellSize)+1, cellsY = Math.ceil(botPx/cellSize)+1
  let cellHead = new Int32Array(cellsX*cellsY), next = new Int32Array(N)
  let maxPairs = N*26
  let pI = new Int32Array(maxPairs), pJ = new Int32Array(maxPairs), pQ = new Float32Array(maxPairs), pNX = new Float32Array(maxPairs), pNY = new Float32Array(maxPairs)
  let nPairs = 0
  let buildGrid = () => {
    cellHead.fill(-1)
    for (let i = 0; i < N; i++) {
      let cx = Math.floor((x[i]-gx0)/cellSize), cy = Math.floor(y[i]/cellSize)
      cx = cx < 0 ? 0 : cx >= cellsX ? cellsX-1 : cx
      cy = cy < 0 ? 0 : cy >= cellsY ? cellsY-1 : cy
      let id = cy*cellsX+cx
      next[i] = cellHead[id]
      cellHead[id] = i
    }
  }
  let buildPairs = () => {
    nPairs = 0
    let h2 = h*h
    for (let i = 0; i < N; i++) {
      let cx = Math.floor((x[i]-gx0)/cellSize), cy = Math.floor(y[i]/cellSize)
      cx = cx < 0 ? 0 : cx >= cellsX ? cellsX-1 : cx
      cy = cy < 0 ? 0 : cy >= cellsY ? cellsY-1 : cy
      let y0 = cy > 0 ? cy-1 : 0, y1 = cy < cellsY-1 ? cy+1 : cellsY-1
      let x0 = cx > 0 ? cx-1 : 0, x1 = cx < cellsX-1 ? cx+1 : cellsX-1
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        for (let j = cellHead[yy*cellsX+xx]; j >= 0; j = next[j]) {
          if (j <= i) continue
          let ddx = x[i]-x[j], ddy = y[i]-y[j], r2 = ddx*ddx+ddy*ddy
          if (r2 >= h2 || r2 < 1e-12) continue
          if (nPairs >= maxPairs) continue
          let r = Math.sqrt(r2)
          pI[nPairs] = i
          pJ[nPairs] = j
          pQ[nPairs] = r/h
          pNX[nPairs] = ddx/r
          pNY[nPairs] = ddy/r
          nPairs++
        }
      }
    }
  }
  let step = (xs, ys, base) => {
    for (let i = 0; i < N; i++) { vy[i] += g*dtS; vx[i] *= drag; vy[i] *= drag }
    for (let i = 0; i < N; i++) { ox[i] = x[i]; oy[i] = y[i]; x[i] += vx[i]*dtS; y[i] += vy[i]*dtS }
    buildGrid()
    buildPairs()
    rho.fill(0)
    rhoN.fill(0)
    for (let p = 0; p < nPairs; p++) {
      let i = pI[p], j = pJ[p], w = 1-pQ[p], w2 = w*w, w3 = w2*w
      rho[i] += w2
      rho[j] += w2
      rhoN[i] += w3
      rhoN[j] += w3
    }
    dxA.fill(0)
    dyA.fill(0)
    for (let p = 0; p < nPairs; p++) {
      let i = pI[p], j = pJ[p], w = 1-pQ[p]
      let d = ref*r2*(kP*((rho[i]-rho0)+(rho[j]-rho0))*w+kN*(rhoN[i]+rhoN[j])*w*w)
      d = d < -maxD ? -maxD : d > maxD ? maxD : d
      let nx = pNX[p]*d, ny = pNY[p]*d
      dxA[i] += nx
      dyA[i] += ny
      dxA[j] -= nx
      dyA[j] -= ny
    }
    for (let i = 0; i < N; i++) { x[i] += dxA[i]; y[i] += dyA[i] }
    for (let i = 0; i < N; i++) {
      if (x[i] < padX+wallPad) x[i] = padX+wallPad
      else if (x[i] > SW-padX-wallPad) x[i] = SW-padX-wallPad
      if (y[i] < topWall) y[i] = topWall
      else if (y[i] > botPx-inset) y[i] = botPx-inset
      if (slopeMode) {
        let f = slopeYAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
        let delta = y[i]-(f-inset)
        let s = slopeDAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
        let den = 1+s*s
        let fPrev = slopeYAt(x[i]-padX, smPrevTops, prevCp1, prevCp2, B, slot)
        let rise = fPrev-f
        let upSpeed = -vy[i]
        let stuck = contact[i] != 0 && upSpeed <= stickEsc
        if (!stuck && delta <= 0 && -delta <= stickBand && upSpeed <= stickEsc) stuck = true
        contact[i] = stuck ? 1 : 0
        if (delta > 0) {
          let extra = rise > 0 ? rise*pf*sideGain : 0
          x[i] += s*(delta+extra)/den
          y[i] -= (delta+extra)/den
          if (x[i] < padX+wallPad) x[i] = padX+wallPad
          else if (x[i] > SW-padX-wallPad) x[i] = SW-padX-wallPad
          let f2 = slopeYAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
          if (y[i] > f2-inset) y[i] = f2-inset
          let kb = Math.floor((x[i]-padX)/slot)
          kb = kb < 0 ? 0 : kb >= B ? B-1 : kb
          let br = barPrevTops[kb]-curTops[kb]
          if (br > 0) {
            y[i] -= br*pf*SLOPE_BAR_PUSH
            if (y[i] < topWall) y[i] = topWall
          }
          contact[i] = 1
        } else if (stuck) {
          x[i] += s*delta/den
          y[i] -= delta/den
          if (x[i] < padX+wallPad) x[i] = padX+wallPad
          else if (x[i] > SW-padX-wallPad) x[i] = SW-padX-wallPad
          let f2 = slopeYAt(x[i]-padX, smCurTops, curCp1, curCp2, B, slot)
          if (y[i] > f2-inset) y[i] = f2-inset
        }
        continue
      }
      let bi = Math.floor((x[i]-padX)/slot)
      if (bi < 0 || bi >= B) continue
      let topC = smCurTops[bi]
      if (y[i] > topC-inset) {
        let barX0 = padX+bi*slot, barX1 = padX+(bi+1)*slot
        if (ox[i] < barX0 || ox[i] > barX1) {
          x[i] = ox[i] < barX0 ? barX0-inset : barX1+inset
        } else {
          let rise = smPrevTops[bi]-topC
          if (rise > 0) {
            y[i] = Math.min(y[i], topC-inset-rise*pf)
            if (sideGain > 0) {
              let rl = bi > 0 ? smPrevTops[bi-1]-smCurTops[bi-1] : 0
              let rr = bi < B-1 ? smPrevTops[bi+1]-smCurTops[bi+1] : 0
              let lat = rr-rl
              if (lat != 0) {
                let nx = x[i]+lat*sideGain*(1+pf)
                if (nx < padX+wallPad) nx = padX+wallPad
                else if (nx > SW-padX-wallPad) nx = SW-padX-wallPad
                let nbi = Math.floor((nx-padX)/slot)
                if (nbi >= 0 && nbi < B && nbi != bi && y[i] > smCurTops[nbi]-inset) nx = nbi > bi ? padX+(bi+1)*slot-inset : padX+bi*slot+inset
                x[i] = nx
              }
            }
          } else y[i] = Math.min(y[i], topC-inset)
        }
      }
    }
    for (let i = 0; i < N; i++) {
      let nvx = (x[i]-ox[i])/dtS, nvy = (y[i]-oy[i])/dtS
      let sp = Math.hypot(nvx, nvy)
      if (sp > maxV) { nvx *= maxV/sp; nvy *= maxV/sp }
      vx[i] = nvx
      vy[i] = nvy
    }
    for (let p = 0; p < nPairs; p++) {
      let i = pI[p], j = pJ[p], f = visc*(1-pQ[p])*r
      if (f > 0.5) f = 0.5
      let ddx = vx[j]-vx[i], ddy = vy[j]-vy[i]
      vx[i] += ddx*f
      vx[j] -= ddx*f
      vy[i] += ddy*f
      vy[j] -= ddy*f
    }
    if (xs) for (let i = 0; i < N; i++) {
      let qx = Math.round(x[i]/SW*65535), qy = Math.round(y[i]/SH*65535)
      xs[base+i] = qx < 0 ? 0 : qx > 65535 ? 65535 : qx
      ys[base+i] = qy < 0 ? 0 : qy > 65535 ? 65535 : qy
    }
  }
  computeTops(0, tops)
  curTops.set(tops)
  barPrevTops.set(tops)
  prevTops.set(tops)
  curTops.set(initTops)
  barPrevTops.set(initTops)
  for (let w = 0; w < Math.ceil(30/r); w++) step(null, null, 0)
  let capFrom = opt.captureFrom != null ? Math.max(0, Math.min(nFrames-1, opt.captureFrom|0)) : 0
  let capTo = opt.captureTo != null ? Math.max(capFrom, Math.min(nFrames-1, opt.captureTo|0)) : nFrames-1
  let xs = new Uint16Array((capTo-capFrom+1)*N), ys = new Uint16Array((capTo-capFrom+1)*N)
  computeTops(0, prevTops)
  let rest = opt.rest || null
  let restFrom = rest ? Math.max(0, rest.from | 0) : 0
  let restHold = rest ? Math.max(1, rest.hold | 0) : 0
  let restMargin = rest ? Math.max(0, rest.margin | 0) : 0
  let streak = 0, settleFrame = -1, storedFrames = nFrames
  let seen = rest ? new Uint8Array(N) : null, stack = rest ? new Int32Array(N) : null
  let connected = () => {
    buildGrid()
    seen.fill(0)
    let sp = 0, count = 0
    seen[0] = 1
    stack[sp++] = 0
    let h2 = h*h
    while (sp > 0) {
      let i = stack[--sp]
      count++
      let cx = Math.floor((x[i]-gx0)/cellSize), cy = Math.floor(y[i]/cellSize)
      cx = cx < 0 ? 0 : cx >= cellsX ? cellsX-1 : cx
      cy = cy < 0 ? 0 : cy >= cellsY ? cellsY-1 : cy
      let y0 = cy > 0 ? cy-1 : 0, y1 = cy < cellsY-1 ? cy+1 : cellsY-1
      let x0 = cx > 0 ? cx-1 : 0, x1 = cx < cellsX-1 ? cx+1 : cellsX-1
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        for (let j = cellHead[yy*cellsX+xx]; j >= 0; j = next[j]) {
          if (seen[j]) continue
          let ddx = x[i]-x[j], ddy = y[i]-y[j]
          if (ddx*ddx+ddy*ddy < h2) { seen[j] = 1; stack[sp++] = j }
        }
      }
    }
    return count == N
  }
  for (let k = 0; k < nFrames; k++) {
    computeTops(k, tops)
    for (let sb = 1; sb <= nSub; sb++) {
      let f1 = sb/nSub, f0 = (sb-1)/nSub
      for (let b = 0; b < B; b++) {
        let d = tops[b]-prevTops[b]
        curTops[b] = prevTops[b]+d*f1
        barPrevTops[b] = prevTops[b]+d*f0
      }
      slopeBuild(curTops, B, comb, smCurTops, curCp1, curCp2)
      slopeBuild(barPrevTops, B, comb, smPrevTops, prevCp1, prevCp2)
      let inCap = k >= capFrom && k <= capTo
      step(sb == nSub && inCap ? xs : null, sb == nSub && inCap ? ys : null, (k-capFrom)*N)
    }
    prevTops.set(tops)
    if (rest && k >= restFrom) {
      if (connected()) streak++
      else streak = 0
      if (streak >= restHold && settleFrame < 0) settleFrame = k
      if (settleFrame >= 0 && k >= settleFrame + restMargin) { storedFrames = k+1; break }
    }
    if (k%120 == 119 || k == nFrames-1) {
      if (cancelled && cancelled()) return null
      if (progress) progress(0.02+0.98*(k+1)/nFrames)
      await new Promise(r => setTimeout(r, 0))
    }
  }
  let capFrames = capFrom == 0 && capTo == nFrames-1 ? storedFrames : Math.max(0, Math.min(storedFrames, capTo+1)-capFrom)
  return {xs, ys, n: N, frames: capFrames, cols, rows, settleFrame, k0: capFrom}
}

function barPath(g, x, y, w, h, r) {
  g.beginPath()
  if (r < 0.5) { g.rect(x, y, w, h); return }
  g.moveTo(x, y+h)
  g.lineTo(x, y+r)
  g.quadraticCurveTo(x, y, x+r, y)
  g.lineTo(x+w-r, y)
  g.quadraticCurveTo(x+w, y, x+w, y+r)
  g.lineTo(x+w, y+h)
  g.closePath()
}

let shakeScene = null, shakeSceneCtx = null
function drawFrame(g, mat, B, k, W, H, o) {
  let intensity = o.shake != null ? o.shake : 0
  let sp = o.shakeVal != null ? clamp01(o.shakeVal) : (o.shakePulse && o.shakePulse.length ? clamp01(o.shakePulse[k] || 0) : 0)
  let amp = intensity > 0 && sp > 0 ? intensity*sp*SHAKE_AMP*Math.min(W, H) : 0
  if (amp > 0.01) {
    if (!shakeScene || shakeScene.width != W || shakeScene.height != H) {
      shakeScene = document.createElement('canvas')
      shakeScene.width = W
      shakeScene.height = H
      shakeSceneCtx = shakeScene.getContext('2d')
    }
    let sg = shakeSceneCtx
    sg.setTransform(1, 0, 0, 1, 0, 0)
    sg.clearRect(0, 0, W, H)
    drawFrameScene(sg, mat, B, k, W, H, o)
    let seed = (o.shakeSeed != null ? o.shakeSeed : k) | 0
    let dx = amp*(shakeRand(seed*2)*2-1), dy = amp*(shakeRand(seed*2+1)*2-1)
    let z = 1+2*amp/H
    g.save()
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, W, H)
    g.imageSmoothingEnabled = true
    g.imageSmoothingQuality = 'high'
    g.translate(W/2+dx, H/2+dy)
    g.scale(z, z)
    g.translate(-W/2, -H/2)
    g.drawImage(shakeScene, 0, 0)
    g.restore()
    return
  }
  g.setTransform(1, 0, 0, 1, 0, 0)
  drawFrameScene(g, mat, B, k, W, H, o)
}

function drawFrameScene(g, mat, B, k, W, H, o) {
  let padX = 0, barZoneH = W/3, zoneTop = H-barZoneH
  let topPx = zoneTop, botPx = H
  let plotW = W-padX*2, plotH = botPx-topPx
  if (o.matte) { g.fillStyle = o.bg1; g.fillRect(0, 0, W, H) }
  else if (o.bgMode == 'transparent') g.clearRect(0, 0, W, H)
  else if (o.bgMode == 'pulse') {
    let p = o.pulse && o.pulse.length ? clamp01((o.pulse[k] || 0)*(o.pulseGain != null ? o.pulseGain : 1)) : 0
    let loB = o.pulseMin != null ? o.pulseMin : 0, hiB = o.pulseMax != null ? o.pulseMax : 1
    let pv = loB+p*(hiB-loB)
    let c1 = hexRgb(o.pulseCol || '#c2410c'), c0 = hexRgb(o.pulseCol0 || o.pulseCol || '#c2410c')
    let cr = Math.round((c0[0]+(c1[0]-c0[0])*p)*pv), cg = Math.round((c0[1]+(c1[1]-c0[1])*p)*pv), cb = Math.round((c0[2]+(c1[2]-c0[2])*p)*pv)
    g.fillStyle = `rgb(${cr}, ${cg}, ${cb})`
    g.fillRect(0, 0, W, H)
  }
  else if (o.bgMode == 'solid') { g.fillStyle = o.bg1; g.fillRect(0, 0, W, H) }
  else {
    let gr = g.createLinearGradient(0, 0, 0, H)
    gr.addColorStop(0, o.bg1)
    gr.addColorStop(1, o.bg2)
    g.fillStyle = gr
    g.fillRect(0, 0, W, H)
  }
  if (o.water) drawWater(g, o.water, k, W, H, o, mat, B)
  let paint
  if (o.barMode == 'solid') paint = o.bar1
  else if (o.barMode == 'hgrad') {
    let gr = g.createLinearGradient(padX, 0, W-padX, 0)
    gr.addColorStop(0, o.bar1)
    gr.addColorStop(1, o.bar2)
    paint = gr
  } else {
    let gr = g.createLinearGradient(0, botPx, 0, topPx)
    gr.addColorStop(0, o.bar1)
    gr.addColorStop(1, o.bar2)
    paint = gr
  }
  g.save()
  g.fillStyle = paint
  let glowPx = (o.glow || 0)*(W/1920)
  if (glowPx > 0.1) {
    g.shadowColor = o.barMode == 'solid' ? o.bar1 : mixHex(o.bar1, o.bar2, 0.5)
    g.shadowBlur = glowPx
  }
  let slot = plotW/B, bw = slot
  let base = mat ? k*B : 0
  let raw = new Float32Array(B), tops = new Float32Array(B), cp1 = new Float32Array(B > 1 ? B-1 : 0), cp2 = new Float32Array(B > 1 ? B-1 : 0)
  for (let i = 0; i < B; i++) {
    let v = mat ? (mat[base+i]-0.012)/0.988 : 0
    let h = v > 0 ? Math.pow(v, o.curve || 1)*plotH : 0
    raw[i] = botPx-h
  }
  slopeBuild(raw, B, o.combine != null ? o.combine : 0, tops, cp1, cp2)
  if (o.shape == 'slope') {
    let x0 = padX+slot*0.5, sub = Math.max(6, Math.min(16, Math.ceil(slot/2.5)))
    g.beginPath()
    g.moveTo(x0, tops[0])
    for (let i = 0; i < B-1; i++) {
      let xa = x0+i*slot, p0 = tops[i], p1 = cp1[i], p2 = cp2[i], p3 = tops[i+1]
      for (let s = 1; s <= sub; s++) {
        let t = s/sub, u = 1-t
        let y = u*u*u*p0+3*u*u*t*p1+3*u*t*t*p2+t*t*t*p3
        g.lineTo(xa+slot*t, y)
      }
    }
    g.lineTo(padX+plotW, tops[B-1])
    g.lineTo(padX+plotW, botPx)
    g.lineTo(padX, botPx)
    g.lineTo(padX, tops[0])
    g.closePath()
    g.fill()
  } else {
    for (let i = 0; i < B; i++) {
      let h = botPx-tops[i]
      if (h < 0.5) continue
      let x = padX+i*slot
      let r = Math.min(bw*(o.radius || 0), bw/2, h)
      barPath(g, x, botPx-h, bw, h, r)
      g.fill()
    }
  }
  g.restore()
}

let WATER_CORNERS = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]
let WATER_VS1 = `attribute vec2 aPos;
attribute vec2 aLocal;
attribute float aDrop;
attribute vec2 aCenter;
varying vec2 vLocal;
varying float vDrop;
varying vec2 vCenter;
void main() {
  vLocal = aLocal;
  vDrop = aDrop;
  vCenter = aCenter;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`
let WATER_TERRAIN = `uniform float uH;
uniform float uPadX;
uniform float uSlot;
uniform float uBotPx;
uniform float uBars;
uniform float uShape;
uniform float uTerrW;
uniform sampler2D uTerrain;
float terrainTop(float x) {
  if (uShape > 0.5) {
    float u = clamp((x-uPadX)/(uSlot*uBars), 0.0, 1.0);
    float tx = (u*(uTerrW-1.0)+0.5)/uTerrW;
    vec2 tv = texture2D(uTerrain, vec2(tx, 0.5)).rg;
    return (tv.r*65280.0+tv.g*255.0)/65535.0*uH;
  }
  float fx = (x-uPadX)/uSlot;
  float cell = floor(fx);
  float c01 = clamp(cell, 0.0, uBars-1.0);
  vec2 tv = texture2D(uTerrain, vec2((c01+0.5)/uBars, 0.5)).rg;
  float top = (tv.r*65280.0+tv.g*255.0)/65535.0*uH;
  float inRange = step(0.0, cell)*step(cell, uBars-1.0);
  return mix(uBotPx, top, inRange);
}`
let WATER_FS1 = `precision highp float;
varying vec2 vLocal;
varying float vDrop;
varying vec2 vCenter;
uniform float uStep;
uniform float uPow;
${WATER_TERRAIN}
void main() {
  float w = 1.0+vDrop*0.36*vLocal.x;
  vec2 q = vec2(vLocal.x, vLocal.y/max(w, 0.35));
  float d2 = dot(q, q);
  float f = max(0.0, 1.0-d2);
  f = pow(f, uPow);
  if (f <= 0.0) discard;
  vec2 P = vec2(gl_FragCoord.x, uH-gl_FragCoord.y);
  if (P.y > terrainTop(P.x)+0.8) discard;
  float c0 = floor((vCenter.x-uPadX)/uSlot);
  float c1 = floor((P.x-uPadX)/uSlot);
  if (c0 != c1) {
    vec2 dv = P-vCenter;
    float len = length(dv);
    if (len > 0.5) {
      float steps = ceil(len/uStep);
      for (int k = 1; k <= 16; k++) {
        if (float(k) > steps) break;
        vec2 s = vCenter+dv*(float(k)/steps);
        if (s.y > terrainTop(s.x)+0.8) discard;
      }
    }
  }
  gl_FragColor = vec4(f, 0.0, 0.0, 0.0);
}`
let WATER_VS2 = `attribute vec2 aQuad;
varying vec2 vUv;
void main() {
  vUv = aQuad*0.5+0.5;
  gl_Position = vec4(aQuad, 0.0, 1.0);
}`
let WATER_FS2 = `precision highp float;
varying vec2 vUv;
uniform sampler2D uField;
uniform vec3 uColor;
uniform float uAlpha;
uniform vec2 uTexel;
uniform float uTh;
uniform float uSoft;
uniform float uW;
${WATER_TERRAIN}
float fieldAt(vec2 uv) { return texture2D(uField, uv).r; }
void main() {
  float f = fieldAt(vUv);
  vec2 P = vec2(vUv.x*uW, (1.0-vUv.y)*uH);
  float topX = terrainTop(P.x);
  float fL = (P.y <= terrainTop(P.x-1.0)+0.8) ? fieldAt(vUv-vec2(uTexel.x, 0.0)) : f;
  float fR = (P.y <= terrainTop(P.x+1.0)+0.8) ? fieldAt(vUv+vec2(uTexel.x, 0.0)) : f;
  float fUp = ((P.y-1.0) <= topX+0.8) ? fieldAt(vUv+vec2(0.0, uTexel.y)) : f;
  float fDn = ((P.y+1.0) <= topX+0.8) ? fieldAt(vUv-vec2(0.0, uTexel.y)) : f;
  float shade = clamp(1.0+(fR-fL)*0.55+(fDn-fUp)*0.55, 0.84, 1.2);
  float a = smoothstep(uTh-uSoft, uTh+uSoft, f)*uAlpha;
  gl_FragColor = vec4(uColor*shade*a, a);
}`

function waterShader(gl, type, src) {
  let s = gl.createShader(type)
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.log('water shader:', gl.getShaderInfoLog(s)); return null }
  return s
}

function waterProgram(gl, vsSrc, fsSrc) {
  let vs = waterShader(gl, gl.VERTEX_SHADER, vsSrc), fs = waterShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  if (!vs || !fs) return null
  let p = gl.createProgram()
  gl.attachShader(p, vs)
  gl.attachShader(p, fs)
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.log('water link:', gl.getProgramInfoLog(p)); return null }
  return p
}

function createWaterGL(W, H) {
  let cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  let gl = cv.getContext('webgl', {alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true})
  if (!gl) return null
  let p1 = waterProgram(gl, WATER_VS1, WATER_FS1), p2 = waterProgram(gl, WATER_VS2, WATER_FS2)
  if (!p1 || !p2) return null
  let vbo = gl.createBuffer(), quad = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, quad)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
  let tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  let fbo = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) return null
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  let terr = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, terr)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  let g1 = n => gl.getUniformLocation(p1, n), g2 = n => gl.getUniformLocation(p2, n)
  return {cv, gl, W, H, p1, p2, vbo, quad, tex, fbo, terr, vdata: null, vcap: 0, texData: null, tcap: 0,
    a1Pos: gl.getAttribLocation(p1, 'aPos'), a1Local: gl.getAttribLocation(p1, 'aLocal'), a1Drop: gl.getAttribLocation(p1, 'aDrop'), a1Center: gl.getAttribLocation(p1, 'aCenter'),
    a2Quad: gl.getAttribLocation(p2, 'aQuad'),
    u1: {step: g1('uStep'), pow: g1('uPow'), h: g1('uH'), padX: g1('uPadX'), slot: g1('uSlot'), botPx: g1('uBotPx'), bars: g1('uBars'), shape: g1('uShape'), terrW: g1('uTerrW'), terrain: g1('uTerrain')},
    u2: {field: g2('uField'), color: g2('uColor'), alpha: g2('uAlpha'), texel: g2('uTexel'), th: g2('uTh'), soft: g2('uSoft'), w: g2('uW'), h: g2('uH'), padX: g2('uPadX'), slot: g2('uSlot'), botPx: g2('uBotPx'), bars: g2('uBars'), shape: g2('uShape'), terrW: g2('uTerrW'), terrain: g2('uTerrain')}}
}

function drawWaterGL(g, w, wd, kk, W, H, o, mat, B) {
  let gl = w.gl, N = wd.n, xs = wd.xs, ys = wd.ys
  let need = N*42
  if (w.vcap < need) {
    w.vdata = new Float32Array(need)
    w.vcap = need
  }
  let vd = w.vdata
  let dsPx = W*0.96/wd.cols, sprR = dsPx*1.9*(o.blobSize != null ? o.blobSize : 1)
  let base = kk*N, pbase = (kk > 0 ? kk-1 : kk)*N
  let qx = W/65535, qy = H/65535, pi = 0
  for (let i = 0; i < N; i++) {
    let x = xs[base+i]*qx, y = ys[base+i]*qy
    let px = xs[pbase+i]*qx, py = ys[pbase+i]*qy
    let vx = (x-px)*FPS, vy = (y-py)*FPS
    let sp = Math.hypot(vx, vy)
    let vds = sp/Math.max(dsPx, 1)
    let stretch = 1+Math.min(0.75, vds*0.02)
    let perp = 1/Math.sqrt(stretch)
    let drop = Math.min(1, vds/32)
    let ux = sp > 1e-3 ? vx/sp : 1, uy = sp > 1e-3 ? vy/sp : 0
    let ax = ux*sprR*stretch, ay = uy*sprR*stretch, bx = -uy*sprR*perp, by = ux*sprR*perp
    let cxc = x*2/W-1, cyc = 1-y*2/H
    let aX = ax*2/W, aY = -ay*2/H, bX = bx*2/W, bY = -by*2/H
    for (let c = 0; c < 6; c++) {
      let lx = WATER_CORNERS[c*2], ly = WATER_CORNERS[c*2+1]
      vd[pi++] = cxc+lx*aX+ly*bX
      vd[pi++] = cyc+lx*aY+ly*bY
      vd[pi++] = lx
      vd[pi++] = ly
      vd[pi++] = drop
      vd[pi++] = x
      vd[pi++] = y
    }
  }
  let padX = 0, barZoneH = W/3, zoneTop = H-barZoneH
  let botPx = H, plotH = barZoneH
  let slot = W/B
  let slopeMode = o.shape == 'slope'
  let terrW = slopeMode ? 256 : B
  if (w.tcap < terrW*4) {
    w.texData = new Uint8Array(terrW*4)
    w.tcap = terrW*4
  }
  let td = w.texData
  let raw = new Float32Array(B), tops = new Float32Array(B), cp1 = new Float32Array(B > 1 ? B-1 : 0), cp2 = new Float32Array(B > 1 ? B-1 : 0)
  for (let b = 0; b < B; b++) {
    let vv = mat ? (mat[kk*B+b]-0.012)/0.988 : 0
    let bh = vv > 0 ? Math.pow(vv, o.curve || 1)*plotH : 0
    raw[b] = botPx-bh
  }
  slopeBuild(raw, B, o.combine != null ? o.combine : 0, tops, cp1, cp2)
  if (slopeMode) {
    for (let j = 0; j < terrW; j++) {
      let xx = j/(terrW-1)*W
      let top = Math.max(0, Math.min(H, slopeYAt(xx, tops, cp1, cp2, B, slot)))
      let v16 = Math.max(0, Math.min(65535, Math.round(top/H*65535)))
      td[j*4] = v16 >> 8
      td[j*4+1] = v16 & 255
      td[j*4+2] = 0
      td[j*4+3] = 255
    }
  } else {
    for (let b = 0; b < B; b++) {
      let top = Math.max(0, Math.min(H, tops[b]))
      let v16 = Math.max(0, Math.min(65535, Math.round(top/H*65535)))
      td[b*4] = v16 >> 8
      td[b*4+1] = v16 & 255
      td[b*4+2] = 0
      td[b*4+3] = 255
    }
  }
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, w.terr)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, slopeMode ? gl.LINEAR : gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, slopeMode ? gl.LINEAR : gl.NEAREST)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, terrW, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, td.subarray(0, terrW*4))
  gl.bindFramebuffer(gl.FRAMEBUFFER, w.fbo)
  gl.viewport(0, 0, W, H)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE)
  gl.useProgram(w.p1)
  gl.uniform1f(w.u1.step, slot*0.7)
  gl.uniform1f(w.u1.pow, 2/Math.max(0.01, o.blobby != null ? o.blobby : 1))
  gl.uniform1f(w.u1.h, H)
  gl.uniform1f(w.u1.padX, padX)
  gl.uniform1f(w.u1.slot, slot)
  gl.uniform1f(w.u1.botPx, botPx)
  gl.uniform1f(w.u1.bars, B)
  gl.uniform1f(w.u1.shape, slopeMode ? 1 : 0)
  gl.uniform1f(w.u1.terrW, terrW)
  gl.uniform1i(w.u1.terrain, 1)
  gl.bindBuffer(gl.ARRAY_BUFFER, w.vbo)
  gl.bufferData(gl.ARRAY_BUFFER, vd.subarray(0, need), gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(w.a1Pos)
  gl.vertexAttribPointer(w.a1Pos, 2, gl.FLOAT, false, 28, 0)
  gl.enableVertexAttribArray(w.a1Local)
  gl.vertexAttribPointer(w.a1Local, 2, gl.FLOAT, false, 28, 8)
  gl.enableVertexAttribArray(w.a1Drop)
  gl.vertexAttribPointer(w.a1Drop, 1, gl.FLOAT, false, 28, 16)
  gl.enableVertexAttribArray(w.a1Center)
  gl.vertexAttribPointer(w.a1Center, 2, gl.FLOAT, false, 28, 20)
  gl.drawArrays(gl.TRIANGLES, 0, N*6)
  gl.disableVertexAttribArray(w.a1Pos)
  gl.disableVertexAttribArray(w.a1Local)
  gl.disableVertexAttribArray(w.a1Drop)
  gl.disableVertexAttribArray(w.a1Center)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.viewport(0, 0, W, H)
  gl.disable(gl.BLEND)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(w.p2)
  gl.bindBuffer(gl.ARRAY_BUFFER, w.quad)
  gl.enableVertexAttribArray(w.a2Quad)
  gl.vertexAttribPointer(w.a2Quad, 2, gl.FLOAT, false, 0, 0)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, w.tex)
  gl.uniform1i(w.u2.field, 0)
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, w.terr)
  gl.uniform1i(w.u2.terrain, 1)
  let rgb = hexRgb(o.waterColor || '#ffb02e')
  gl.uniform3f(w.u2.color, rgb[0]/255, rgb[1]/255, rgb[2]/255)
  gl.uniform1f(w.u2.alpha, o.waterOpacity != null ? o.waterOpacity : 0.5)
  gl.uniform2f(w.u2.texel, 1/W, 1/H)
  gl.uniform1f(w.u2.th, 0.45)
  gl.uniform1f(w.u2.soft, 0.06)
  gl.uniform1f(w.u2.w, W)
  gl.uniform1f(w.u2.h, H)
  gl.uniform1f(w.u2.padX, padX)
  gl.uniform1f(w.u2.slot, slot)
  gl.uniform1f(w.u2.botPx, botPx)
  gl.uniform1f(w.u2.bars, B)
  gl.uniform1f(w.u2.shape, slopeMode ? 1 : 0)
  gl.uniform1f(w.u2.terrW, terrW)
  gl.drawArrays(gl.TRIANGLES, 0, 6)
  gl.disableVertexAttribArray(w.a2Quad)
  g.drawImage(w.cv, 0, 0)
}

function drawWater2D(g, wd, kk, W, H, o) {
  let rgb = hexRgb(o.waterColor || '#ffb02e')
  let alpha = o.waterOpacity != null ? o.waterOpacity : 0.5
  let dsPx = W*0.96/wd.cols, rr = dsPx*1.09*(o.blobSize != null ? o.blobSize : 1)
  let N = wd.n, xs = wd.xs, ys = wd.ys, base = kk*N, pbase = (kk > 0 ? kk-1 : kk)*N
  let qx = W/65535, qy = H/65535
  g.save()
  g.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
  for (let i = 0; i < N; i++) {
    let x = xs[base+i]*qx, y = ys[base+i]*qy
    let px = xs[pbase+i]*qx, py = ys[pbase+i]*qy
    let vx = (x-px)*FPS, vy = (y-py)*FPS, sp = Math.hypot(vx, vy)
    let stretch = 1+Math.min(0.75, sp/Math.max(dsPx, 1)*0.02)
    g.save()
    g.translate(x, y)
    if (sp > 1e-3) g.rotate(Math.atan2(vy, vx))
    g.scale(stretch, 1/Math.sqrt(stretch))
    g.beginPath()
    g.arc(0, 0, rr, 0, 6.2832)
    g.fill()
    g.restore()
  }
  g.restore()
}

function drawWater(g, wd, k, W, H, o, mat, B) {
  if (!wd || !wd.frames || !wd.n) return
  let kk = k < 0 ? 0 : k >= wd.frames ? wd.frames-1 : k
  if (!waterGL && !waterGLFailed) {
    waterGL = createWaterGL(W, H)
    if (!waterGL) waterGLFailed = true
  }
  if (waterGL && (waterGL.W != W || waterGL.H != H)) {
    waterGL = createWaterGL(W, H)
    if (!waterGL) waterGLFailed = true
  }
  if (waterGL) drawWaterGL(g, waterGL, wd, kk, W, H, o, mat, B)
  else drawWater2D(g, wd, kk, W, H, o)
}
