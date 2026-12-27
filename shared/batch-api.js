(function () {
  let batchMode = typeof location != 'undefined' && /[?&](batch|worker|thumb)=/.test(location.search)
  let progressState = {stage: '', message: '', progress: 0, rec: ''}
  function emit(o) {
    Object.assign(progressState, o)
    if (typeof window.__bbProgress == 'function') { try { window.__bbProgress({...progressState}) } catch (e) {} }
  }
  function installHooks() {
    if (!batchMode || window.__bbHooksInstalled) return
    window.__bbHooksInstalled = true
    let oStatus = window.setStatus, oRec = window.setRecStatus, oProg = window.setProgress
    window.setStatus = function (t, err) {
      if (oStatus) oStatus(t, err)
      let st = err ? 'error' : /Decoding/.test(t) ? 'decoding' : /Simulating|Auto-settling/.test(t) ? 'water' : /Rendering/.test(t) ? 'encoding' : /^Ready/.test(t) ? 'ready' : 'status'
      if (st != progressState.stage) progressState.progress = 0
      emit({stage: st, message: t, error: !!err})
    }
    window.setRecStatus = function (t, err) {
      if (oRec) oRec(t, err)
      let st = err ? 'error' : /Rendering/.test(t) ? 'encoding' : /Rendered/.test(t) ? 'done' : ''
      if (st && st != progressState.stage) progressState.progress = 0
      let o = {rec: t, recError: !!err}
      if (st) o.stage = st
      emit(o)
    }
    window.setProgress = function (p) {
      if (oProg) oProg(p)
      emit({progress: p})
    }
  }

  function applySettingsQuiet(settings) {
    let eff = boombarCoerceSettings(settings, BOOMBOAR_DEFAULTS)
    for (let k of Object.keys(BOOMBOAR_DEFAULTS)) if (k in eff) S[k] = eff[k]
    syncUI()
    pullNumericValues()
    refreshLabels()
    refreshLook()
    refreshWaterUI()
    applyRes()
    updateControls()
    return S
  }

  async function waitReady(timeoutMs) {
    let t0 = performance.now()
    while (true) {
      if (analysisBusy) { await yieldUI(); await new Promise(r => setTimeout(r, 30)); continue }
      if (S.water && waterBusy) { await yieldUI(); await new Promise(r => setTimeout(r, 50)); continue }
      if (song && mat && (!S.water || water)) {
        if (byId('status') && byId('status').classList.contains('err')) throw new Error(byId('status').textContent)
        return true
      }
      if (byId('status') && byId('status').classList.contains('err')) throw new Error(byId('status').textContent)
      if (timeoutMs && performance.now()-t0 > timeoutMs) throw new Error('Timed out waiting for renderer')
      await yieldUI()
      await new Promise(r => setTimeout(r, 50))
    }
  }

  async function loadAudioUrl(url, name) {
    let r = await fetch(url)
    if (!r.ok) throw new Error(`Could not load audio (${r.status})`)
    let ab = await r.arrayBuffer()
    let f = new File([ab], name, {type: r.headers.get('content-type') || 'audio/mpeg'})
    await loadFile(f)
    await waitReady(0)
    return {nFrames, duration: song ? song.duration : 0}
  }

  async function renderBatch() {
    await waitReady(0)
    if (!mat) throw new Error('No song loaded')
    if (S.enc == 'ffmpeg') S.enc = 'av1'
    await renderMP4()
    let st = byId('recStatus').textContent || ''
    if (st.indexOf('failed') >= 0 || byId('recStatus').classList.contains('err')) throw new Error(st)
    return {status: st, enc: S.enc}
  }

  function b64u16(arr) {
    let u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), s = ''
    let CH = 0x8000
    for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i+CH)))
    return btoa(s)
  }

  async function makeThumbnailSnapshot(opt) {
    let settings = opt.settings || {}
    let frame = opt.frame != null ? opt.frame|0 : 9160
    let simSettings = {...settings, dropSize: 25, endHold: 0}
    applySettingsQuiet(simSettings)
    let r = await fetch(opt.audioUrl)
    if (!r.ok) throw new Error(`Could not load audio (${r.status})`)
    let ab = await r.arrayBuffer()
    let f = new File([ab], opt.name || 'song', {type: r.headers.get('content-type') || 'audio/mpeg'})
    await loadFile(f, {skipAuto: true, skipWater: true})
    if (!song || !mat) throw new Error('Analysis failed')
    invalidateWater()
    let target = Math.max(0, Math.min(nFrames-1, frame))
    let capFrom = Math.max(0, target-1)
    let cancelled = false
    let B = matB
    let res = null
    if (settings.water !== false) {
      window.__bbCancelThumb = false
      res = await simulateWater(mat, B, target+1, {
        curve: S.curve, combine: S.combine/100, phys: S.waterPhys, cols: S.waterCols, rows: S.waterRows,
        dropSize: 25, velX: S.waterVelX/100, velY: S.waterVelY/100, stick: S.waterStick/100, speed: S.waterSpeed, grav: S.waterGrav/100,
        captureFrom: capFrom, captureTo: target
      }, p => emit({stage: 'water', progress: p, message: `Simulating thumbnail… ${Math.round(p*100)}%`}), () => window.__bbCancelThumb === true)
      if (!res || window.__bbCancelThumb) {
        cancelled = true
        return {cancelled: true}
      }
    }
    let snapshot = {frame: target, B, bars: Array.from(mat.subarray(target*B, (target+1)*B)), pulse: pulse && pulse.length ? pulse[Math.min(target, pulse.length-1)] : 0, water: null}
    if (res && res.n) {
      let N = res.n, xs2 = new Uint16Array(2*N), ys2 = new Uint16Array(2*N)
      let last = (res.frames-1)*N
      let prev = res.frames > 1 ? (res.frames-2)*N : last
      xs2.set(res.xs.subarray(prev, prev+N), 0)
      xs2.set(res.xs.subarray(last, last+N), N)
      ys2.set(res.ys.subarray(prev, prev+N), 0)
      ys2.set(res.ys.subarray(last, last+N), N)
      snapshot.water = {xs: b64u16(xs2), ys: b64u16(ys2), n: N, cols: res.cols, rows: res.rows}
    }
    return {cancelled: false, snapshot}
  }

  function renderSnapshotPng(snapshot, settings) {
    let st = boombarCoerceSettings(settings, BOOMBOAR_DEFAULTS)
    return boombarRenderSnapshotThumbnail(snapshot, st, 640, 360)
  }

  installHooks()
  window.__bbGetProgress = () => ({...progressState})
  window.BoombarBatch = {applySettingsQuiet, loadAudioUrl, waitReady, renderBatch, makeThumbnailSnapshot, renderSnapshotPng, getProgress: () => ({...progressState})}
})()
