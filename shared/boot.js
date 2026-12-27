function initUI() {
  document.title = `BoomBar ${BOOMBOAR_VERSION}`
  if (byId('versionLabel')) setText('versionLabel', BOOMBOAR_VERSION)
  loadSavedVol()
  syncUI()
  applyRes()
  refreshLabels()
  refreshLook()
  refreshWaterUI()
  bindFast('attack', 'attack')
  bindFast('release', 'release')
  bindFast('level', 'level')
  bindFast('iso', 'iso')
  bindFast('gate', 'gate')
  bindFast('amb', 'amb')
  bindFast('floorPct', 'floorPct')
  bindFast('topPct', 'topPct')
  bindSlow('bars', 'bars')
  bindSlow('lowNote', 'lowNote')
  bindSlow('q', 'q')
  bindLook('radius', 'radius')
  bindLook('glow', 'glow')
  bindLook('shake', 'shake')
  bindLook('combine', 'combine')
  bindLook('blobSize', 'blobSize')
  bindLook('blobby', 'blobby')
  byId('shape').addEventListener('change', () => {
    S.shape = byId('shape').value
    refreshLook()
    refreshLabels()
    dirty = true
    drawNow()
  })
  byId('combine').addEventListener('change', () => {
    S.combine = parseFloat(byId('combine').value)
    refreshLabels()
    refreshLook()
    waterSettingsChanged()
  })
  byId('waterPhys').addEventListener('change', () => {
    S.waterPhys = byId('waterPhys').value
    refreshLabels()
    waterSettingsChanged()
  })
  bindColor('bar1', 'bar1')
  bindColor('bar2', 'bar2')
  bindColor('bg1', 'bg1')
  bindColor('bg2', 'bg2')
  byId('curve').addEventListener('input', () => {
    S.curve = parseFloat(byId('curve').value)
    refreshLabels()
    if (!live && mat) pulse = computePulse(mat, matB, nFrames, S.curve, S.pulseMix/100)
    dirty = true
    drawNow()
  })
  for (let k of ['pulseCol0', 'pulseCol']) byId(k).addEventListener('input', () => {
    S[k] = byId(k).value
    dirty = true
    drawNow()
  })
  byId('pulseGain').addEventListener('input', () => {
    S.pulseGain = parseFloat(byId('pulseGain').value)
    refreshLabels()
    dirty = true
    drawNow()
  })
  byId('pulseMin').addEventListener('input', () => {
    let v = parseFloat(byId('pulseMin').value)
    S.pulseMin = v > S.pulseMax ? S.pulseMax : v
    refreshLabels()
    dirty = true
    drawNow()
  })
  byId('pulseMax').addEventListener('input', () => {
    let v = parseFloat(byId('pulseMax').value)
    S.pulseMax = v < S.pulseMin ? S.pulseMin : v
    refreshLabels()
    dirty = true
    drawNow()
  })
  byId('mp4q').addEventListener('change', () => {
    S.mp4q = byId('mp4q').value
  })
  byId('enc').addEventListener('change', () => {
    S.enc = byId('enc').value
    refreshEncoderUI()
  })
  byId('ffCodec').addEventListener('change', () => {
    S.ffCodec = byId('ffCodec').value
    S.ffCrf = FF_CRF[S.ffCodec] != null ? FF_CRF[S.ffCodec] : S.ffCrf
    byId('ffCrf').value = S.ffCrf
    refreshEncoderUI()
  })
  byId('ffPreset').addEventListener('change', () => {
    S.ffPreset = byId('ffPreset').value
    refreshEncoderUI()
  })
  byId('ffCrf').addEventListener('input', () => {
    S.ffCrf = parseFloat(byId('ffCrf').value)
    refreshEncoderUI()
  })
  byId('ffChroma').addEventListener('change', () => {
    S.ffChroma = byId('ffChroma').value
    refreshEncoderUI()
  })
  byId('vol').addEventListener('input', () => {
    S.vol = parseFloat(byId('vol').value)
    saveVol()
    refreshLabels()
    if (monitor) monitor.gain.value = S.vol/100
  })
  let applyAllColor = c => {
    for (let k of ['bar1', 'bar2', 'pulseCol', 'waterColor', 'bg1', 'bg2']) {
      S[k] = c
      byId(k).value = c
    }
    boombarApplyAccent(document.documentElement, c)
    dirty = true
    drawNow()
  }
  byId('setAllColorBtn').addEventListener('click', () => byId('allColorPicker').click())
  byId('allColorPicker').addEventListener('input', () => applyAllColor(byId('allColorPicker').value))
  byId('simBtn').addEventListener('click', () => runPendingSimulation())
  byId('randomColorBtn').addEventListener('click', () => {
    let c = boombarRandomColor()
    byId('allColorPicker').value = c
    applyAllColor(c)
  })
  byId('expBtn').addEventListener('click', exportSettings)
  byId('impBtn').addEventListener('click', () => byId('impInput').click())
  byId('impInput').addEventListener('change', e => {
    let f = e.target.files[0]
    e.target.value = ''
    if (f) importSettingsFile(f)
  })
  byId('pulseMix').addEventListener('input', () => {
    S.pulseMix = parseFloat(byId('pulseMix').value)
    refreshLabels()
    if (!live && mat) pulse = computePulse(mat, matB, nFrames, S.curve, S.pulseMix/100)
    dirty = true
    drawNow()
  })
  byId('curve').addEventListener('change', () => {
    S.curve = parseFloat(byId('curve').value)
    if (!live && S.water) markPending('water')
  })
  byId('waterOn').addEventListener('change', () => {
    S.water = byId('waterOn').checked
    refreshLabels()
    refreshWaterUI()
    if (live) {
      live.waterEngine = S.water ? createLiveWaterEngine() : null
      dirty = true
      updateControls()
      drawNow()
      return
    }
    if (S.water) markPending('water')
    else {
      clearPending('water')
      invalidateWater()
      setProgress(0)
      dirty = true
      updateControls()
      drawNow()
    }
  })
  byId('waterCols').addEventListener('input', () => {
    S.waterCols = parseFloat(byId('waterCols').value)
    refreshLabels()
  })
  byId('waterCols').addEventListener('change', () => {
    S.waterCols = parseFloat(byId('waterCols').value)
    refreshLabels()
    waterSettingsChanged()
  })
  byId('waterRows').addEventListener('input', () => {
    S.waterRows = parseFloat(byId('waterRows').value)
    refreshLabels()
  })
  byId('waterRows').addEventListener('change', () => {
    S.waterRows = parseFloat(byId('waterRows').value)
    refreshLabels()
    waterSettingsChanged()
  })
  byId('dropSize').addEventListener('input', () => {
    S.dropSize = parseFloat(byId('dropSize').value)
    refreshLabels()
  })
  byId('dropSize').addEventListener('change', () => {
    S.dropSize = parseFloat(byId('dropSize').value)
    refreshLabels()
    waterSettingsChanged()
  })
  byId('waterSpeed').addEventListener('input', () => {
    S.waterSpeed = parseFloat(byId('waterSpeed').value)
    refreshLabels()
  })
  byId('waterSpeed').addEventListener('change', () => {
    S.waterSpeed = parseFloat(byId('waterSpeed').value)
    refreshLabels()
    waterSettingsChanged()
  })
  byId('waterGrav').addEventListener('input', () => {
    S.waterGrav = parseFloat(byId('waterGrav').value)
    refreshLabels()
  })
  byId('waterGrav').addEventListener('change', () => {
    S.waterGrav = parseFloat(byId('waterGrav').value)
    refreshLabels()
    waterSettingsChanged()
  })
  for (let id of ['waterVelX', 'waterVelY', 'waterStick']) {
    byId(id).addEventListener('input', () => {
      S[id] = parseFloat(byId(id).value)
      refreshLabels()
    })
    byId(id).addEventListener('change', () => {
      S[id] = parseFloat(byId(id).value)
      refreshLabels()
      waterSettingsChanged()
    })
  }
  byId('endHold').addEventListener('input', () => {
    S.endHold = parseFloat(byId('endHold').value)
    refreshLabels()
  })
  byId('endHold').addEventListener('change', () => {
    S.endHold = parseFloat(byId('endHold').value)
    refreshLabels()
    if (!live) markPending('endHold')
  })
  byId('renderPct').addEventListener('input', () => {
    S.renderPct = parseFloat(byId('renderPct').value)
    refreshLabels()
  })
  byId('renderPct').addEventListener('change', () => {
    S.renderPct = parseFloat(byId('renderPct').value)
    refreshLabels()
    if (!live) markPending('renderPct')
  })
  byId('waterOpacity').addEventListener('input', () => {
    S.waterOpacity = parseFloat(byId('waterOpacity').value)
    refreshLabels()
    dirty = true
    drawNow()
  })
  byId('waterColor').addEventListener('input', () => {
    S.waterColor = byId('waterColor').value
    dirty = true
    drawNow()
  })
  byId('res').addEventListener('change', () => {
    S.res = byId('res').value
    applyRes()
    dirty = true
    drawNow()
  })
  byId('barMode').addEventListener('change', () => {
    S.barMode = byId('barMode').value
    refreshLook()
    dirty = true
    drawNow()
  })
  byId('bgMode').addEventListener('change', () => {
    S.bgMode = byId('bgMode').value
    refreshLook()
    dirty = true
    drawNow()
  })
  byId('openBtn').addEventListener('click', () => byId('fileInput').click())
  byId('micBtn').addEventListener('click', startMicMode)
  byId('dropOverlay').addEventListener('click', () => byId('fileInput').click())
  byId('fileInput').addEventListener('change', e => {
    let f = e.target.files[0]
    e.target.value = ''
    if (f) loadFile(f)
  })
  let wrap = byId('canvasWrap')
  wrap.addEventListener('dragover', e => {
    e.preventDefault()
    wrap.classList.add('dragover')
  })
  wrap.addEventListener('dragleave', e => {
    if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('dragover')
  })
  wrap.addEventListener('drop', e => {
    e.preventDefault()
    wrap.classList.remove('dragover')
    let f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
    if (f) loadFile(f)
  })
  window.addEventListener('dragover', e => e.preventDefault())
  window.addEventListener('drop', e => e.preventDefault())
  byId('playBtn').addEventListener('click', () => {
    if (playing) pause()
    else play()
  })
  byId('seek').addEventListener('input', onSeekInput)
  byId('seek').addEventListener('change', onSeekChange)
  byId('pngBtn').addEventListener('click', savePng)
  byId('mp4Btn').addEventListener('click', renderMP4)
  window.addEventListener('keydown', e => {
    let t = e.target && e.target.tagName
    if (e.code == 'Space') {
      if (t == 'INPUT' || t == 'SELECT' || t == 'TEXTAREA' || t == 'BUTTON') return
      e.preventDefault()
      if (rendering || live) return
      if (playing) pause()
      else play()
      return
    }
    if (e.key == ',' || e.key == '.') {
      if (t == 'TEXTAREA') return
      e.preventDefault()
      if (!song || !mat || rendering || live) return
      if (playing) pause()
      let f = Math.max(0, Math.min(nFrames-1, frameIdx+(e.key == '.' ? 1 : -1)))
      frameIdx = f
      playOffset = f/FPS
      dirty = true
      drawNow()
      updateTransport(playOffset)
    }
  })
  updateControls()
  detectHelper()
  updateTimeUI(0)
  drawNow()
  requestAnimationFrame(tick)
}

if (typeof document != 'undefined' && document.getElementById) initUI()
