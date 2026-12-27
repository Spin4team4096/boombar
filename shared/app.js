let S = {...BOOMBOAR_DEFAULTS}
let DEFAULTS = {...S}

let song = null
let raw = null
let mat = null
let matB = 0
let nFrames = 0
let frameIdx = 0
let dirty = true
let analysisBusy = false
let anRunId = 0
let reprocPending = false
let seekDrag = false
let resumeAfterSeek = false
let audioCtx = null
let master = null
let monitor = null
let src = null
let playing = false
let playOffset = 0
let playStartCtx = 0
let rendering = false
let water = null
let waterBusy = false
let waterRunId = 0
let waterTimer = null
let waterGL = null
let waterGLFailed = false
let pulse = null
let baseMat = null
let baseFrames = 0
let autoHoldDone = false
let simPending = {bars: false, process: false, renderPct: false, endHold: false, water: false}
let totalDur = 0
let live = null
let micStarting = false
let helper = null
let helperError = null
let FF_CRF = {h264: 16, hevc: 18, av1: 20}

function byId(id) { return document.getElementById(id) }
function setText(id, t) { byId(id).textContent = t }
function fmtHold(v) { return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} s` }
let yieldChan = null
function yieldUI() {
  if (typeof window != 'undefined' && window.scheduler && scheduler.yield) return scheduler.yield()
  return new Promise(r => {
    if (typeof MessageChannel == 'undefined') { setTimeout(r, 0); return }
    if (!yieldChan) yieldChan = new MessageChannel()
    yieldChan.port1.onmessage = () => r()
    yieldChan.port2.postMessage(0)
  })
}

function refreshLabels() {
  setText('barsOut', S.bars)
  setText('lowNoteOut', noteName(S.lowNote))
  setText('qOut', S.q)
  setText('attackOut', `${S.attack} ms`)
  setText('releaseOut', `${S.release} ms`)
  setText('levelOut', `${S.level}%`)
  setText('isoOut', `${S.iso}%`)
  setText('gateOut', `${S.gate} dB`)
  setText('ambOut', `${S.amb}%`)
  setText('curveOut', S.curve.toFixed(2))
  setText('radiusOut', `${S.radius}%`)
  setText('combineOut', `${S.combine}%`)
  setText('glowOut', S.glow == 0 ? 'off' : `${S.glow} px`)
  setText('floorOut', `${S.floorPct}%`)
  setText('topOut', `${S.topPct}%`)
  setText('waterColsOut', S.waterCols)
  setText('waterRowsOut', S.waterRows)
  setText('dropSizeOut', `${S.dropSize}%`)
  setText('blobSizeOut', `${S.blobSize}%`)
  setText('blobbyOut', `${S.blobby}%`)
  let wres = waterResolution(S.waterCols, S.waterRows, S.dropSize)
  setText('waterInfo', `${wres.cols*wres.rows} drops · ${(1920/wres.cols).toFixed(1)} px spacing`)
  setText('waterOpacityOut', `${S.waterOpacity}%`)
  setText('waterOnOut', S.water ? 'On' : 'Off')
  setText('waterSpeedOut', `${S.waterSpeed.toFixed(2)}×`)
  setText('waterGravOut', `${S.waterGrav}%`)
  setText('waterVelXOut', `${S.waterVelX}%`)
  setText('waterVelYOut', `${S.waterVelY}%`)
  setText('waterStickOut', `${S.waterStick}%`)
  setText('endHoldOut', fmtHold(S.endHold))
  byId('endHold').value = S.endHold
  setText('renderPctOut', `${renderPctValue()}%`)
  setText('volOut', `${S.vol}%`)
  setText('pulseGainOut', `${S.pulseGain}%`)
  setText('pulseMixOut', `${S.pulseMix}%`)
  setText('shakeOut', S.shake == 0 ? 'Off' : `${S.shake}%`)
  setText('pulseRangeOut', `${S.pulseMin}–${S.pulseMax}%`)
  byId('pulseMin').value = S.pulseMin
  byId('pulseMax').value = S.pulseMax
  byId('pulseFill').style.left = `calc(${S.pulseMin}% + ${(6.5-0.13*S.pulseMin).toFixed(2)}px)`
  byId('pulseFill').style.width = `calc(${S.pulseMax-S.pulseMin}% - ${(0.13*(S.pulseMax-S.pulseMin)).toFixed(2)}px)`
  let f0 = midiFreq(S.lowNote), f1 = midiFreq(S.lowNote+S.bars-1)
  setText('spanInfo', `${noteName(S.lowNote)} – ${noteName(S.lowNote+S.bars-1)} · ${f0.toFixed(1)}–${Math.round(f1)} Hz · 1 bar = 1 semitone`)
}

function refreshWaterUI() {
  byId('waterOpts').classList.toggle('off', !S.water)
  byId('dropSizeRow').classList.toggle('off', !S.water)
  byId('waterOn').checked = S.water
}

function refreshEncoderUI() {
  let isFf = S.enc == 'ffmpeg' && !!helper
  byId('encFfOpt').disabled = !helper
  byId('qRow').style.display = isFf ? 'none' : ''
  byId('ffOpts').style.display = isFf ? '' : 'none'
  setText('ffCrfOut', S.ffCrf)
  let codecName = {h264: 'libx264', hevc: 'libx265', av1: S.ffChroma == '444' ? 'libaom-av1' : 'libsvtav1'}[S.ffCodec]
  setText('ffInfo', isFf ? `${codecName} · CRF ${S.ffCrf} · ${S.ffPreset} · ${S.ffChroma == '444' ? '4:4:4' : '4:2:0'} · AAC 320k · saves to ${helper.outDir}` : '')
  byId('ffInfo').style.display = isFf ? '' : 'none'
  setText('encHint', helper ? (isFf ? '' : 'FFmpeg helper connected — pick FFmpeg · local helper for x264 / x265 / AV1 with CRF.') : helperError ? `FFmpeg helper running, but ${helperError}.` : 'FFmpeg rendering runs locally: run node tools/render-server.mjs and open the http://127.0.0.1:17777 URL it prints.')
  setText('mp4Btn', isFf ? 'Render with FFmpeg' : 'Render MP4')
}

async function detectHelper() {
  helperError = null
  if (location.protocol == 'file:' || !['127.0.0.1', 'localhost', '::1'].includes(location.hostname)) {
    refreshEncoderUI()
    updateControls()
    return
  }
  try {
    let r = await fetch('/api/health', {cache: 'no-store'})
    if (!r.ok) throw 0
    let j = await r.json()
    if (j && j.ok && j.ffmpeg) helper = j
    else if (j && j.ok && j.error) helperError = j.error
  } catch (e) {}
  if (!helper && S.enc == 'ffmpeg') { S.enc = 'h264'; byId('enc').value = 'h264' }
  refreshEncoderUI()
  updateControls()
}

function refreshLook() {
  let slope = S.shape == 'slope'
  byId('combineRow').style.display = ''
  byId('radiusRow').style.display = slope ? 'none' : ''
  byId('bar2Box').classList.toggle('offctl', S.barMode == 'solid')
  setText('bar1Lab', S.barMode == 'solid' ? 'Colour' : S.barMode == 'vgrad' ? 'Bottom' : 'Bass')
  setText('bar2Lab', S.barMode == 'vgrad' ? 'Top' : 'Treble')
  let pulseMode = S.bgMode == 'pulse'
  byId('pulseRow').style.display = pulseMode ? '' : 'none'
  byId('pulseRangeRow').style.display = pulseMode ? '' : 'none'
  byId('pulseGainRow').style.display = pulseMode ? '' : 'none'
  byId('driverRow').style.display = pulseMode ? '' : 'none'
  byId('driverInfo').style.display = pulseMode ? '' : 'none'
  byId('bgColorsRow').style.display = pulseMode ? 'none' : ''
  byId('bg2Box').classList.toggle('offctl', S.bgMode != 'grad')
  setText('bg1Lab', S.bgMode == 'transparent' ? 'Matte' : S.bgMode == 'grad' ? 'Top' : 'Solid')
  setText('bgLabel', S.bgMode == 'transparent' ? 'Video export' : 'Colours')
  byId('canvasWrap').classList.toggle('checker', S.bgMode == 'transparent')
  setText('recNote', S.bgMode == 'transparent' ? 'Transparent shows live and in PNG stills — MP4 uses the matte colour.' : '')
}

function setStatus(t, err) {
  let e = byId('status')
  e.textContent = t
  e.classList.toggle('err', !!err)
}

function setRecStatus(t, err) {
  let e = byId('recStatus')
  e.textContent = t
  e.classList.toggle('err', !!err)
}

function setProgress(p) {
  byId('progressBar').style.width = `${Math.round(p*100)}%`
  byId('progress').classList.toggle('on', p > 0 && p < 1)
}

function applyRes() {
  let p = S.res.split('x')
  byId('view').width = +p[0]
  byId('view').height = +p[1]
  dirty = true
}

function lookOpts() {
  return {bgMode: S.bgMode, pulse: S.bgMode == 'pulse' ? pulse : null, shakePulse: pulse, shake: S.shake/100, shakeSeed: frameIdx, pulseCol0: S.pulseCol0, pulseCol: S.pulseCol, pulseGain: S.pulseGain/100, pulseMin: S.pulseMin/100, pulseMax: S.pulseMax/100, bg1: S.bg1, bg2: S.bg2, shape: S.shape, combine: S.combine/100, barMode: S.barMode, bar1: S.bar1, bar2: S.bar2, radius: S.radius/100, glow: S.glow, curve: S.curve, matte: rendering && S.bgMode == 'transparent', water: S.water && water ? water : null, waterColor: S.waterColor, waterOpacity: S.waterOpacity/100, blobSize: S.blobSize/100, blobby: S.blobby/100}
}

function drawNow() {
  let view = byId('view'), g = view.getContext('2d')
  if (live) {
    live.shakeSeed = (live.shakeSeed || 0) + 1
    let o = {...lookOpts(), water: S.water && live.waterEngine ? live.waterEngine.water : null, pulse: S.bgMode == 'pulse' ? live.pulse2 : null, shakePulse: null, shakeVal: live.pulse2[1], shakeSeed: live.shakeSeed}
    drawFrame(g, live.mat2, live.B, 1, view.width, view.height, o)
    dirty = false
    return
  }
  let F = Math.max(1, nFrames)
  let k = Math.max(0, Math.min(F-1, frameIdx))
  drawFrame(g, mat, mat ? matB : S.bars, k, view.width, view.height, lookOpts())
  dirty = false
}

function renderPctValue() {
  let v = Number(S.renderPct)
  if (!isFinite(v)) v = 100
  return Math.max(1, Math.min(100, v))
}

function timelineFrames() {
  if (!song) return 0
  let orig = baseFrames || Math.ceil(song.pcm.length/(SR/FPS))
  let pct = renderPctValue()
  if (pct < 100) return Math.max(1, Math.round(song.duration * pct/100 * FPS))
  let F = Math.round((song.duration + S.endHold)*FPS)
  if (F < 60) F = 60
  if (F > orig + 60*FPS) F = orig + 60*FPS
  return F
}

function buildTimelineMat(F) {
  let B = raw ? raw.length : (matB || S.bars)
  let out = new Float32Array(F*B)
  if (!baseMat || !baseFrames) return out
  let copyN = Math.min(F, baseFrames)
  out.set(baseMat.subarray(0, copyN*B), 0)
  if (F > baseFrames) {
    let decay = Math.exp(-1000/(S.release*FPS))
    let last = (baseFrames-1)*B
    for (let b = 0; b < B; b++) {
      let v = baseMat[last+b]
      for (let k = baseFrames; k < F; k++) {
        v *= decay
        out[k*B+b] = v
        if (v < 1e-4) break
      }
    }
  }
  return out
}

function findLastActive(mat, B, frames, curve) {
  if (!mat || !frames) return 0
  let prev = new Float32Array(B), cur = new Float32Array(B), last = 0
  for (let k = 0; k < frames; k++) {
    let base = k*B, mx = 0, mv = 0
    for (let b = 0; b < B; b++) {
      let vv = (mat[base+b]-0.012)/0.988
      let h = vv > 0 ? Math.pow(vv, curve) : 0
      cur[b] = h
      if (h > mx) mx = h
      if (k > 0) mv += Math.abs(h-prev[b])
    }
    mv /= B
    if (mx > 0.10 || mv > 0.03) last = k
    let t = prev
    prev = cur
    cur = t
  }
  return last
}

function buildTimelineAudio(F) {
  if (!song) return
  let sr = song.buffer.sampleRate
  let len = Math.max(1, Math.round(F/FPS*sr))
  let ch = Math.min(2, song.buffer.numberOfChannels)
  let buf = new AudioBuffer({numberOfChannels: ch, length: len, sampleRate: sr})
  for (let c = 0; c < ch; c++) {
    let src = song.buffer.getChannelData(c)
    let dst = buf.getChannelData(c)
    dst.set(src.subarray(0, Math.min(src.length, len)), 0)
  }
  song.tlBuffer = buf
}

function rebuildTimeline(reuseWater) {
  if (!song) return
  let F = timelineFrames()
  let B = raw ? raw.length : (matB || S.bars)
  nFrames = F
  totalDur = F/FPS
  mat = buildTimelineMat(F)
  matB = B
  pulse = computePulse(mat, B, F, S.curve, S.pulseMix/100)
  buildTimelineAudio(F)
  water = reuseWater || null
  if (frameIdx > F-1) frameIdx = F-1
  if (playOffset > totalDur) playOffset = totalDur
  setText('songInfo', `${song.name} · ${fmtTime(totalDur)}`)
  updateTimeUI(currentTime())
}

function applyEndHoldChange() {
  if (!song || !baseMat || analysisBusy || rendering) return
  if (renderPctValue() < 100) { refreshLabels(); updateControls(); return }
  if (playing) {
    killSrc()
    playing = false
  }
  playOffset = 0
  frameIdx = 0
  invalidateWater()
  rebuildTimeline(null)
  dirty = true
  updateControls()
  drawNow()
  updateTimeUI(0)
  if (S.water) queueWater(0)
  else setStatus(`Ready · ${matB} bars · hold ${fmtHold(S.endHold)}`)
}

async function autoHoldProbe(id, tAna, tProc) {
  let B = raw.length
  let extF = baseFrames + AUTO_MAX_FRAMES
  let extMat = buildTimelineMat(extF)
  let lastAct = findLastActive(baseMat, B, baseFrames, S.curve)
  setStatus('Auto-settling water…')
  setProgress(0.02)
  let t0 = performance.now()
  let probe = await simulateWater(extMat, B, extF, {curve: S.curve, combine: S.combine/100, phys: S.waterPhys, cols: S.waterCols, rows: S.waterRows, dropSize: S.dropSize, velX: S.waterVelX/100, velY: S.waterVelY/100, stick: S.waterStick/100, speed: S.waterSpeed, grav: S.waterGrav/100, rest: {from: lastAct+1, hold: Math.round(FPS/2), margin: 15}},
    p => { if (id == anRunId) setProgress(Math.max(0.02, Math.min(0.99, p))) },
    () => id != anRunId)
  if (id != anRunId) return
  autoHoldDone = true
  let settle = probe && probe.settleFrame >= 0 ? probe.settleFrame : extF-1
  let holdRaw = (settle+1)/FPS - song.duration
  S.endHold = Math.max(END_MIN, Math.min(END_MAX, Math.round(holdRaw*10)/10))
  refreshLabels()
  let F = timelineFrames()
  let reuse = null
  if (S.water && probe && F <= (probe.frames || 0)) reuse = {xs: probe.xs, ys: probe.ys, n: probe.n, cols: probe.cols, rows: probe.rows, frames: F}
  rebuildTimeline(reuse)
  let wtime = ((performance.now()-t0)/1000).toFixed(1)
  analysisBusy = false
  setProgress(0)
  setStatus(`Ready · ${B} bars · filter ${(tAna/1000).toFixed(1)} s · hold ${fmtHold(S.endHold)}${reuse ? ` · water ${wtime} s` : ''}`)
  dirty = true
  updateControls()
  drawNow()
  updateTimeUI(0)
  if (S.water && !reuse) queueWater(0)
}

function restartAnalysisForSettings() {
  if (!song || rendering) return
  anRunId++
  analysisBusy = false
  autoHoldDone = false
  invalidateWater()
  setProgress(0)
  if (playing) { killSrc(); playing = false }
  playOffset = 0
  frameIdx = 0
  runAnalysis(renderPctValue() >= 100)
}

function applyRenderPctChange() {
  if (!song || rendering) return
  S.renderPct = renderPctValue()
  refreshLabels()
  if (analysisBusy) { restartAnalysisForSettings(); return }
  if (!baseMat) return
  if (S.renderPct >= 100 && !autoHoldDone) { invalidateWater(); runAnalysis(true); return }
  if (playing) { killSrc(); playing = false }
  playOffset = 0
  frameIdx = 0
  invalidateWater()
  rebuildTimeline(null)
  dirty = true
  updateControls()
  drawNow()
  updateTimeUI(0)
  if (S.water) queueWater(0)
  else setStatus(`Ready · ${matB} bars · render ${S.renderPct}%${S.renderPct >= 100 ? ' · hold ' + fmtHold(S.endHold) : ''}`)
}

function scheduleReprocess() {
  if (!song || live) return
  markPending('process')
}

function invalidateWater() {
  waterRunId++
  water = null
  waterBusy = false
  if (waterTimer) {
    clearTimeout(waterTimer)
    waterTimer = null
  }
}

function queueWater(delay) {
  invalidateWater()
  if (!S.water || !mat || analysisBusy || rendering) {
    dirty = true
    updateControls()
    drawNow()
    return
  }
  waterBusy = true
  dirty = true
  updateControls()
  drawNow()
  waterTimer = setTimeout(() => {
    waterTimer = null
    runWater()
  }, delay == null ? 60 : delay)
}

async function runWater() {
  if (!S.water || !mat || analysisBusy || rendering) {
    waterBusy = false
    updateControls()
    return
  }
  let id = ++waterRunId
  waterBusy = true
  water = null
  updateControls()
  setStatus('Simulating water…')
  let t0 = performance.now()
  let res = await simulateWater(mat, matB, nFrames, {curve: S.curve, combine: S.combine/100, phys: S.waterPhys, cols: S.waterCols, rows: S.waterRows, dropSize: S.dropSize, velX: S.waterVelX/100, velY: S.waterVelY/100, stick: S.waterStick/100, speed: S.waterSpeed, grav: S.waterGrav/100},
    p => { if (id == waterRunId) setProgress(Math.max(0.01, Math.min(0.99, p))) },
    () => id != waterRunId || rendering)
  if (id != waterRunId) return
  water = res
  waterBusy = false
  setProgress(0)
  if (res) setStatus(`Ready · ${matB} bars · water ${((performance.now()-t0)/1000).toFixed(1)} s · ${res.n} drops · ${renderPctValue() < 100 ? `render ${renderPctValue()}%` : `hold ${fmtHold(S.endHold)}`}`)
  dirty = true
  updateControls()
  drawNow()
}

async function runAnalysis(auto, skipWater) {
  if (!song) return
  let id = ++anRunId
  invalidateWater()
  analysisBusy = true
  updateControls()
  let t0 = performance.now()
  let B = S.bars
  let nF = Math.ceil(song.pcm.length/(SR/FPS))
  let out = []
  for (let b = 0; b < B; b++) {
    if (id != anRunId) return
    out.push(bandEnvelope(song.pcm, SR, midiFreq(S.lowNote+b), S.q))
    if (b%2 == 1 || b == B-1) {
      setProgress((b+1)/B)
      await yieldUI()
    }
  }
  if (id != anRunId) return
  let tAna = performance.now()-t0
  let t1 = performance.now()
  let m = processRaw(out, nF, S)
  let tProc = performance.now()-t1
  raw = out
  baseFrames = nF
  baseMat = m
  matB = B
  if (auto && renderPctValue() >= 100) {
    await autoHoldProbe(id, tAna, tProc)
    return
  }
  rebuildTimeline(null)
  analysisBusy = false
  setProgress(0)
  setStatus(`Ready · ${B} bars · filter ${(tAna/1000).toFixed(1)} s · process ${Math.round(tProc)} ms · ${renderPctValue() < 100 ? `render ${renderPctValue()}%` : 'hold ' + fmtHold(S.endHold)}`)
  dirty = true
  updateControls()
  drawNow()
  updateTimeUI(currentTime())
  if (S.water && !skipWater) queueWater(0)
}

async function loadFile(file, opts) {
  if (!file || rendering) return
  if (live) stopMicMode()
  anRunId++
  analysisBusy = false
  invalidateWater()
  killSrc()
  playing = false
  playOffset = 0
  frameIdx = 0
  raw = null
  mat = null
  matB = 0
  nFrames = 0
  pulse = null
  baseMat = null
  baseFrames = 0
  autoHoldDone = false
  resetPending()
  totalDur = 0
  S.endHold = 0
  song = null
  refreshLabels()
  setRecStatus('')
  setStatus(`Decoding ${file.name}…`)
  setProgress(0)
  updateControls()
  drawNow()
  let buffer
  let keep = null
  try {
    let ab = await file.arrayBuffer()
    keep = ab.slice(0)
    let oac = new OfflineAudioContext(1, 1, SR)
    buffer = await oac.decodeAudioData(ab)
    if (!buffer.length || !buffer.duration) throw new Error('empty audio')
  } catch (e) {
    setStatus(`Couldn't decode ${file.name}`, true)
    setText('songInfo', 'No song loaded')
    byId('dropOverlay').classList.remove('hidden')
    updateControls()
    drawNow()
    return
  }
  let L = buffer.getChannelData(0)
  let R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L
  let pcm = new Float32Array(L.length)
  for (let i = 0; i < L.length; i++) pcm[i] = (L[i]+R[i])*0.5
  song = {name: file.name, buffer, pcm, duration: buffer.duration, bytes: keep}
  nFrames = Math.ceil(pcm.length/(SR/FPS))
  totalDur = buffer.duration
  frameIdx = 0
  playOffset = 0
  setText('songInfo', `${file.name} · ${fmtTime(song.duration)}`)
  byId('dropOverlay').classList.add('hidden')
  updateTimeUI(0)
  updateControls()
  dirty = true
  drawNow()
  await runAnalysis(opts && opts.skipAuto ? false : true, opts && opts.skipWater)
}

function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new AudioContext({sampleRate: SR}) } catch (e) { audioCtx = new AudioContext() }
    master = audioCtx.createGain()
    monitor = audioCtx.createGain()
    monitor.gain.value = S.vol/100
    master.connect(monitor)
    monitor.connect(audioCtx.destination)
  }
  if (audioCtx.state == 'suspended') audioCtx.resume()
  return audioCtx
}

function killSrc() {
  if (!src) return
  let s = src
  src = null
  s.onended = null
  try { s.stop() } catch (e) {}
  s.disconnect()
}

function launchSrc(offset) {
  killSrc()
  playOffset = offset
  playStartCtx = audioCtx.currentTime+0.03
  let s = audioCtx.createBufferSource()
  s.buffer = song.tlBuffer || song.buffer
  s.connect(master)
  s.onended = () => {
    if (src != s) return
    src = null
    playing = false
    playOffset = totalDur
    dirty = true
    updateTransport(playOffset)
  }
  src = s
  s.start(playStartCtx, offset)
}

function currentTime() {
  if (!song) return 0
  if (!playing) return playOffset
  let lat = audioCtx.outputLatency || audioCtx.baseLatency || 0
  let t = playOffset+(audioCtx.currentTime-playStartCtx)-lat
  return Math.max(playOffset, Math.min(totalDur, t))
}

function play() {
  if (!song || rendering || live) return
  ensureAudio()
  if (playOffset >= totalDur-0.02) playOffset = 0
  playing = true
  launchSrc(playOffset)
  updateTransport()
}

function pause() {
  if (!playing) return
  let t = currentTime()
  killSrc()
  playing = false
  playOffset = t
  dirty = true
  updateTransport()
  drawNow()
}

function seek(t) {
  if (!song) return
  t = Math.max(0, Math.min(totalDur, t))
  if (playing) {
    ensureAudio()
    launchSrc(t)
  } else {
    playOffset = t
    frameIdx = Math.min(Math.max(0, nFrames-1), Math.floor(t*FPS))
    dirty = true
    drawNow()
  }
  updateTransport(t)
}

function onSeekInput() {
  if (!song || rendering) return
  let t = byId('seek').value/1000*totalDur
  seekDrag = true
  if (playing) {
    resumeAfterSeek = true
    killSrc()
    playing = false
  }
  playOffset = t
  frameIdx = Math.min(Math.max(0, nFrames-1), Math.floor(t*FPS))
  dirty = true
  drawNow()
  updateTimeUI(t)
}

function onSeekChange() {
  seekDrag = false
  if (!song) return
  if (resumeAfterSeek && playOffset < totalDur-0.02) {
    ensureAudio()
    playing = true
    launchSrc(playOffset)
    updateTransport()
  } else updateTransport(playOffset)
  resumeAfterSeek = false
}

function updateTransport(t) {
  updateControls()
  updateTimeUI(t == null ? currentTime() : t)
}

function updateTimeUI(t) {
  let d = song ? totalDur : 0
  setText('timeLabel', `${fmtTime(t)} / ${fmtTime(d)}`)
  if (!seekDrag) byId('seek').value = d > 0 ? Math.round(t/d*1000) : 0
}

function anyPending() {
  return simPending.bars || simPending.process || simPending.renderPct || simPending.endHold || simPending.water
}

function updateSimButton() {
  let b = byId('simBtn')
  if (!b) return
  let on = !!song && !rendering && !live && anyPending()
  b.classList.toggle('pending', on)
  b.disabled = !on
  b.title = on ? 'Apply changed settings and simulate' : 'Change a setting to simulate'
}

function markPending(kind) {
  if (!song || live || rendering) return
  simPending[kind] = true
  updateSimButton()
  updateControls()
}

function clearPending(kind) {
  if (!simPending[kind]) return
  simPending[kind] = false
  updateSimButton()
  updateControls()
}

function resetPending() {
  simPending = {bars: false, process: false, renderPct: false, endHold: false, water: false}
  updateSimButton()
}

function runPendingSimulation() {
  if (!song || rendering || live) return
  let p = {...simPending}
  if (!p.bars && !p.process && !p.renderPct && !p.endHold && !p.water) return
  resetPending()
  if (analysisBusy) {
    anRunId++
    analysisBusy = false
    autoHoldDone = false
    invalidateWater()
    setProgress(0)
    if (playing) { killSrc(); playing = false }
    playOffset = 0
    frameIdx = 0
    runAnalysis(renderPctValue() >= 100)
    return
  }
  if (p.bars) {
    autoHoldDone = false
    if (playing) { killSrc(); playing = false }
    playOffset = 0
    frameIdx = 0
    invalidateWater()
    setProgress(0)
    runAnalysis(renderPctValue() >= 100)
    return
  }
  let processed = false
  if (p.process) {
    if (!raw) {
      autoHoldDone = false
      invalidateWater()
      runAnalysis(renderPctValue() >= 100)
      return
    }
    baseMat = processRaw(raw, baseFrames, S)
    processed = true
  }
  if (p.renderPct) { applyRenderPctChange(); return }
  if (p.endHold) { applyEndHoldChange(); return }
  if (processed) {
    rebuildTimeline(null)
    dirty = true
    updateControls()
    drawNow()
    updateTimeUI(currentTime())
    if (S.water) queueWater(0)
    else setStatus(`Ready · ${matB} bars · hold ${fmtHold(S.endHold)}`)
    return
  }
  if (p.water) {
    if (S.water) queueWater(0)
    else {
      invalidateWater()
      setProgress(0)
      dirty = true
      updateControls()
      drawNow()
    }
  }
}

function updateControls() {
  let hasSong = !!song, ready = !!mat
  let lock = rendering
  let liveOn = !!live
  for (let e of document.querySelectorAll('.panel input, .panel select, .panel button')) e.disabled = false
  byId('micBtn').disabled = micStarting || rendering || analysisBusy || waterBusy
  byId('playBtn').disabled = !hasSong || lock || liveOn || (analysisBusy && !mat)
  byId('seek').disabled = !hasSong || lock || liveOn || (analysisBusy && !mat)
  byId('openBtn').disabled = lock || liveOn
  byId('mp4Btn').disabled = !ready || analysisBusy || waterBusy || rendering || liveOn || anyPending()
  byId('pngBtn').disabled = ((!ready && !liveOn) || rendering || anyPending())
  for (let id of ['bars', 'lowNote', 'q', 'res', 'attack', 'release', 'level', 'iso', 'gate', 'amb', 'curve', 'floorPct', 'topPct', 'pulseGain', 'pulseMin', 'pulseMax', 'pulseMix', 'shake', 'shape', 'combine', 'waterOn', 'waterPhys', 'waterCols', 'waterRows', 'dropSize', 'blobSize', 'blobby', 'waterOpacity', 'waterColor', 'waterSpeed', 'waterGrav', 'waterVelX', 'waterVelY', 'waterStick', 'endHold', 'renderPct', 'enc', 'mp4q', 'ffCodec', 'ffPreset', 'ffCrf', 'ffChroma']) byId(id).disabled = lock
  if (liveOn) { byId('endHold').disabled = true; byId('renderPct').disabled = true }
  if (rendering) for (let e of document.querySelectorAll('.panel input, .panel select, .panel button')) e.disabled = true
  setText('micBtn', liveOn ? 'Stop mic' : 'Live mic')
  byId('micBtn').classList.toggle('mic-on', liveOn)
  setText('playBtn', playing ? '⏸' : '▶')
  updateSimButton()
  refreshEncoderUI()
}

function tick() {
  if (live) {
    drawNow()
    requestAnimationFrame(tick)
    return
  }
  if (song && playing) {
    let t = currentTime()
    let f = Math.min(Math.max(0, nFrames-1), Math.floor(t*FPS))
    if (f != frameIdx || dirty) {
      frameIdx = f
      drawNow()
    }
    updateTimeUI(t)
  } else if (dirty) drawNow()
  requestAnimationFrame(tick)
}

function savePng() {
  if ((!mat && !live) || rendering) return
  let name = live ? 'live-mic-frame.png' : `${song ? song.name.replace(/\.[^.]+$/, '') : 'visualiser'}-frame.png`
  byId('view').toBlob(b => {
    if (!b) return
    downloadBlob(b, name)
    setRecStatus(`Saved ${name}`)
  }, 'image/png')
}

function downloadBlob(blob, name) {
  let url = URL.createObjectURL(blob)
  let a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function loadSavedVol() {
  try {
    let v = parseFloat(localStorage.getItem('boombarVol'))
    if (isFinite(v) && v >= 0 && v <= 100) S.vol = v
  } catch (e) {}
}

function saveVol() {
  try { localStorage.setItem('boombarVol', String(S.vol)) } catch (e) {}
}

function pullNumericValues() {
  for (let id of ['bars', 'lowNote', 'q', 'attack', 'release', 'level', 'iso', 'gate', 'amb', 'curve', 'floorPct', 'topPct', 'pulseGain', 'pulseMin', 'pulseMax', 'pulseMix', 'shake', 'combine', 'radius', 'glow', 'waterCols', 'waterRows', 'dropSize', 'blobSize', 'blobby', 'waterOpacity', 'waterSpeed', 'waterGrav', 'waterVelX', 'waterVelY', 'waterStick', 'endHold', 'renderPct', 'ffCrf']) S[id] = parseFloat(byId(id).value)
}

function exportSettings() {
  let out = {...S}
  delete out.vol
  let blob = new Blob([JSON.stringify(out, null, 2)], {type: 'application/json'})
  downloadBlob(blob, 'visualizer-settings.json')
  setText('jsonStatus', 'Saved visualizer-settings.json')
}

function applyImportedSettings(data) {
  if (!data || typeof data != 'object' || Array.isArray(data)) throw new Error('not a settings object')
  for (let k of Object.keys(DEFAULTS)) {
    if (k == 'vol' || !(k in data)) continue
    let v = data[k]
    if (typeof v == typeof DEFAULTS[k] && (typeof v != 'number' || isFinite(v))) S[k] = v
  }
  if (!['bars', 'slope'].includes(S.shape)) S.shape = DEFAULTS.shape
  if (!['slope', 'bars'].includes(S.waterPhys)) S.waterPhys = DEFAULTS.waterPhys
  if (!['hgrad', 'vgrad', 'solid'].includes(S.barMode)) S.barMode = DEFAULTS.barMode
  if (!['pulse', 'solid', 'grad', 'transparent'].includes(S.bgMode)) S.bgMode = DEFAULTS.bgMode
  if (!['high', 'compact'].includes(S.mp4q)) S.mp4q = DEFAULTS.mp4q
  if (!['h264', 'av1', 'av1_420', 'ffmpeg'].includes(S.enc)) S.enc = DEFAULTS.enc
  if (S.enc == 'ffmpeg' && !helper) S.enc = 'h264'
  if (!['h264', 'hevc', 'av1'].includes(S.ffCodec)) S.ffCodec = DEFAULTS.ffCodec
  if (!['fast', 'medium', 'slow', 'veryslow'].includes(S.ffPreset)) S.ffPreset = DEFAULTS.ffPreset
  if (!['420', '444'].includes(S.ffChroma)) S.ffChroma = DEFAULTS.ffChroma
  if (!isFinite(S.ffCrf)) S.ffCrf = DEFAULTS.ffCrf
  if (!['1280x720', '1920x1080', '2400x1350', '2880x1620'].includes(S.res)) S.res = DEFAULTS.res
  S.waterVelX = Math.max(25, Math.min(400, isFinite(Number(S.waterVelX)) ? Number(S.waterVelX) : 100))
  S.waterVelY = Math.max(25, Math.min(400, isFinite(Number(S.waterVelY)) ? Number(S.waterVelY) : 100))
  S.waterStick = Math.max(0, Math.min(300, isFinite(Number(S.waterStick)) ? Number(S.waterStick) : 0))
  S.renderPct = Math.max(1, Math.min(100, isFinite(Number(S.renderPct)) ? Number(S.renderPct) : 100))
  for (let k of ['bar1', 'bar2', 'bg1', 'bg2', 'pulseCol0', 'pulseCol', 'waterColor']) if (!/^#[0-9a-f]{6}$/i.test(S[k])) S[k] = DEFAULTS[k]
  syncUI()
  pullNumericValues()
  if (S.pulseMin > S.pulseMax) S.pulseMin = S.pulseMax
  refreshLabels()
  refreshLook()
  refreshWaterUI()
  applyRes()
  resetPending()
  updateControls()
  if (live) restartLiveEngine()
  else if (song) runAnalysis(false)
  else { dirty = true; drawNow() }
}

async function importSettingsFile(file) {
  try {
    let data = JSON.parse(await file.text())
    applyImportedSettings(data)
    setText('jsonStatus', `Imported settings from ${file.name}`)
  } catch (e) {
    setText('jsonStatus', `Import failed: ${e && e.message ? e.message : e}`)
  }
}

function bindFast(id, key) {
  byId(id).addEventListener('input', () => {
    S[key] = parseFloat(byId(id).value)
    refreshLabels()
    if (!live) scheduleReprocess()
  })
}

function bindSlow(id, key) {
  byId(id).addEventListener('input', () => {
    S[key] = parseFloat(byId(id).value)
    refreshLabels()
  })
  byId(id).addEventListener('change', () => {
    S[key] = parseFloat(byId(id).value)
    refreshLabels()
    if (live) { restartLiveEngine(); return }
    if (song) markPending('bars')
    else { dirty = true; drawNow() }
  })
}

function bindLook(id, key) {
  byId(id).addEventListener('input', () => {
    S[key] = parseFloat(byId(id).value)
    refreshLabels()
    dirty = true
    drawNow()
  })
}

function bindColor(id, key) {
  byId(id).addEventListener('input', () => {
    S[key] = byId(id).value
    if (key == 'bar1') boombarApplyAccent(document.documentElement, S[key])
    refreshLook()
    dirty = true
    drawNow()
  })
}

function syncUI() {
  boombarApplyAccent(document.documentElement, S.bar1)
  byId('bars').value = S.bars
  byId('lowNote').value = S.lowNote
  byId('q').value = S.q
  byId('attack').value = S.attack
  byId('release').value = S.release
  byId('level').value = S.level
  byId('iso').value = S.iso
  byId('gate').value = S.gate
  byId('amb').value = S.amb
  byId('curve').value = S.curve
  byId('radius').value = S.radius
  byId('glow').value = S.glow
  byId('floorPct').value = S.floorPct
  byId('topPct').value = S.topPct
  byId('res').value = S.res
  byId('shape').value = S.shape
  byId('barMode').value = S.barMode
  byId('combine').value = S.combine
  byId('bgMode').value = S.bgMode
  byId('pulseCol0').value = S.pulseCol0
  byId('pulseCol').value = S.pulseCol
  byId('pulseGain').value = S.pulseGain
  byId('pulseMin').value = S.pulseMin
  byId('pulseMax').value = S.pulseMax
  byId('pulseMix').value = S.pulseMix
  byId('shake').value = S.shake
  byId('bar1').value = S.bar1
  byId('bar2').value = S.bar2
  byId('bg1').value = S.bg1
  byId('bg2').value = S.bg2
  byId('waterOn').checked = S.water
  byId('waterPhys').value = S.waterPhys
  byId('waterCols').value = S.waterCols
  byId('waterRows').value = S.waterRows
  byId('dropSize').value = S.dropSize
  byId('blobSize').value = S.blobSize
  byId('blobby').value = S.blobby
  byId('waterSpeed').value = S.waterSpeed
  byId('waterGrav').value = S.waterGrav
  byId('waterVelX').value = S.waterVelX
  byId('waterVelY').value = S.waterVelY
  byId('waterStick').value = S.waterStick
  byId('endHold').value = S.endHold
  byId('waterOpacity').value = S.waterOpacity
  byId('waterColor').value = S.waterColor
  byId('enc').value = S.enc
  byId('mp4q').value = S.mp4q
  byId('ffCodec').value = S.ffCodec
  byId('ffPreset').value = S.ffPreset
  byId('ffCrf').value = S.ffCrf
  byId('ffChroma').value = S.ffChroma
  byId('vol').value = S.vol
  refreshEncoderUI()
}
