(function () {
  let qs = new URLSearchParams(location.search)
  let TOKEN = qs.get('t') || ''
  let session = null
  let files = []
  let globalS = null
  let overrides = {}
  let baseSnapshot = null
  let activeId = null
  let globalRefs = new Map()
  let globalAllColorField = null
  let drawerRefs = new Map()
  let cardRefs = new Map()
  let renderRunning = false
  let stopping = false
  let renderJobs = []
  let thumbRenderQueued = false
  let thumbRenderAll = false
  let thumbRenderIds = new Set()

  let $ = id => document.getElementById(id)
  let el = (tag, cls) => { let e = document.createElement(tag); if (cls) e.className = cls; return e }
  let apiUrl = p => p + (p.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(TOKEN)
  async function api(p, opts) { return await fetch(apiUrl(p), opts) }

  function fmtVal(c, v) {
    if (c.type != 'range') return ''
    let d = (String(c.step).includes('.') ? String(c.step).split('.')[1].length : 0)
    let s = d ? Number(v).toFixed(d) : String(Math.round(Number(v)))
    return s + (c.unit || '')
  }

  function fmtEtaDuration(sec) {
    sec = Math.max(0, Math.round(sec))
    let h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60
    if (h > 0) return `${h}h ${m}m ${s}s`
    if (m > 0) return `${m}m ${s}s`
    return `${s}s`
  }

  function fmtEtaClock(ms) {
    let d = new Date(ms), now = new Date()
    if (isNaN(d.getTime())) return ''
    let hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    let day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    let day1 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    let days = Math.round((day1 - day0) / 86400000)
    if (days <= 0) return hm
    if (days == 1) return 'tomorrow ' + hm
    if (days < 7) return d.toLocaleDateString(undefined, {weekday: 'short'}) + ' ' + hm
    return d.toLocaleDateString(undefined, {day: 'numeric', month: 'short'}) + ' ' + hm
  }

  function fmtEta(etaAt, etaSeconds, fallback) {
    if (etaAt == null || etaSeconds == null) return fallback || ''
    let rem = Math.max(0, (etaAt - Date.now()) / 1000)
    return `ETA: ${fmtEtaClock(etaAt)} (${fmtEtaDuration(rem)})`
  }

  function makeColorField(value, onChange) {
    let wrap = el('div', 'color-field')
    let picker = el('input')
    picker.type = 'color'
    picker.value = /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '#ff8000'
    let committed = picker.value
    let text = el('input')
    text.type = 'text'
    text.value = picker.value
    text.spellcheck = false
    picker.addEventListener('input', () => {
      text.value = picker.value
      text.classList.remove('invalid')
    })
    picker.addEventListener('change', () => {
      text.value = picker.value
      text.classList.remove('invalid')
      committed = picker.value
      onChange(committed)
    })
    text.addEventListener('input', () => {
      let col = boombarParseColor(text.value)
      if (col) { picker.value = col; text.classList.remove('invalid') }
      else text.classList.add('invalid')
    })
    let commitText = () => {
      let col = boombarParseColor(text.value)
      if (!col) { text.value = committed; text.classList.remove('invalid'); return }
      text.value = col
      text.classList.remove('invalid')
      picker.value = col
      if (col != committed) { committed = col; onChange(col) }
    }
    text.addEventListener('change', commitText)
    text.addEventListener('blur', commitText)
    wrap.append(picker, text)
    wrap._set = col => { col = (boombarParseColor(col) || '#ff8000').toLowerCase(); committed = col; picker.value = col; text.value = col; text.classList.remove('invalid') }
    wrap._get = () => picker.value
    return wrap
  }

  function makeControlRow(c, getter, setter, opts) {
    opts = opts || {}
    let row = el('div', 'control-row' + (['dropSize', 'shake'].includes(c.key) ? ' emphasis' : ''))
    row.dataset.key = c.key
    let lab = el('label')
    lab.textContent = c.label
    row.appendChild(lab)
    let refs = {row}
    if (c.type == 'range') {
      let inp = el('input')
      inp.type = 'range'; inp.min = c.min; inp.max = c.max; inp.step = c.step
      inp.value = getter()
      let out = el('output')
      out.textContent = fmtVal(c, getter())
      inp.addEventListener('input', () => { let v = parseFloat(inp.value); out.textContent = fmtVal(c, v); setter(v, false) })
      inp.addEventListener('change', () => { let v = parseFloat(inp.value); out.textContent = fmtVal(c, v); setter(v, true) })
      row.append(inp, out)
      refs.set = v => { inp.value = v; out.textContent = fmtVal(c, v) }
    } else if (c.type == 'select') {
      let sel = el('select')
      for (let o of c.options) { let op = el('option'); op.value = o[0]; op.textContent = o[1]; sel.appendChild(op) }
      sel.value = getter()
      sel.addEventListener('change', () => setter(sel.value))
      row.appendChild(sel)
      let out = el('output'); row.appendChild(out)
      refs.set = v => { sel.value = v }
    } else if (c.type == 'checkbox') {
      let inp = el('input'); inp.type = 'checkbox'; inp.checked = !!getter()
      inp.addEventListener('change', () => setter(inp.checked))
      row.appendChild(inp)
      let out = el('output'); row.appendChild(out)
      refs.set = v => { inp.checked = !!v }
    } else if (c.type == 'color') {
      let cf = makeColorField(getter(), val => setter(val))
      row.appendChild(cf)
      let out = el('output'); row.appendChild(out)
      refs.set = v => cf._set(v)
    }
    if (opts.onReset) {
      let rb = el('button', 'btn small reset-btn')
      rb.type = 'button'; rb.textContent = 'Reset'; rb.title = 'Reset to global'
      rb.addEventListener('click', e => { e.preventDefault(); opts.onReset() })
      row.appendChild(rb)
    }
    row._set = refs.set
    return row
  }

  function applyGlobal(key, val, commit) {
    globalS[key] = val
    if (key == 'bar1') boombarApplyAccent(document.documentElement, val)
    if (key == 'pulseMin' && globalS.pulseMin > globalS.pulseMax) { globalS.pulseMax = globalS.pulseMin; let r = globalRefs.get('pulseMax'); if (r) r._set(globalS.pulseMax) }
    if (key == 'pulseMax' && globalS.pulseMax < globalS.pulseMin) { globalS.pulseMin = globalS.pulseMax; let r = globalRefs.get('pulseMin'); if (r) r._set(globalS.pulseMin) }
    if (BOOMBOAR_COLOR_KEYS.includes(key)) {
      if (globalAllColorField) globalAllColorField._set(globalS.bar1)
      for (let song of files) refreshSongCard(song.id)
    }
    syncDrawerValues()
    if (commit !== false && !['enc', 'mp4q', 'res'].includes(key)) scheduleThumbRender()
  }

  function buildGlobalUI() {
    let host = $('globalControls')
    host.innerHTML = ''
    globalRefs.clear()
    for (let sec of BOOMBOAR_SECTIONS) {
      let h = el('div', 'drawer-section-title')
      h.style.gridColumn = '1 / -1'
      h.textContent = sec.title
      host.appendChild(h)
      for (let c of sec.controls) {
        let row = makeControlRow(c, () => globalS[c.key], (v, commit) => applyGlobal(c.key, v, commit))
        globalRefs.set(c.key, row)
        host.appendChild(row)
      }
    }
    let applyGlobalAll = col => {
      for (let k of BOOMBOAR_COLOR_KEYS) globalS[k] = col
      for (let k of BOOMBOAR_COLOR_KEYS) { let r = globalRefs.get(k); if (r) r._set(col) }
      boombarApplyAccent(document.documentElement, col)
      for (let song of files) refreshSongCard(song.id)
      syncDrawerValues(); scheduleThumbRender()
    }
    let gc = makeColorField(globalS.bar1, col => applyGlobalAll(col))
    globalAllColorField = gc
    let colorHost = $('globalAllColorHost')
    if (colorHost) { colorHost.innerHTML = ''; colorHost.appendChild(gc) }
    $('randomGlobalColorBtn').onclick = () => {
      let col = boombarRandomColor()
      gc._set(col)
      applyGlobalAll(col)
    }
    boombarApplyAccent(document.documentElement, globalS.bar1)
  }

  function effFor(id) {
    let ov = overrides[id] || {}
    return boombarCoerceSettings({...BOOMBOAR_DEFAULTS, ...globalS, ...ov}, BOOMBOAR_DEFAULTS)
  }

  function countOverrides(id) { return Object.keys(overrides[id] || {}).length }
  function colorOverrideCount(id) {
    let ov = overrides[id] || {}, n = 0
    for (let k of BOOMBOAR_COLOR_KEYS) if (k in ov) n++
    return n
  }

  function refreshSongCard(id) {
    let ref = cardRefs.get(id)
    if (!ref) return
    let song = files.find(s => s.id == id)
    let eff = effFor(id)
    let n = countOverrides(id)
    ref.meta.textContent = `${fmtTime(song.duration || 0)}${n ? ' · ' + n + ' override' + (n == 1 ? '' : 's') : ''}`
    ref.color._set(eff.bar1)
    ref.resetColors.style.visibility = colorOverrideCount(id) ? 'visible' : 'hidden'
    boombarApplyAccent(ref.card, eff.bar1)
    ref.card.classList.toggle('active', activeId == id)
  }

  function renderSongList() {
    let host = $('songList')
    host.innerHTML = ''
    cardRefs.clear()
    $('songCount').textContent = files.length
    for (let song of files) {
      let card = el('div', 'song-card')
      card.dataset.id = song.id
      let wrap = el('div', 'song-thumb-wrap')
      let img = el('img', 'song-thumb')
      img.alt = song.name + ' thumbnail'
      wrap.appendChild(img)
      let info = el('div', 'song-info')
      let nm = el('div', 'song-name'); nm.textContent = song.name; nm.title = song.name
      let meta = el('div', 'song-meta')
      let colors = el('div', 'song-colors')
      let cl = el('span', 'clabel'); cl.textContent = 'All colours'
      let colorWrap = makeColorField(effFor(song.id).bar1, col => applySongColors(song.id, col))
      let rnd = el('button', 'btn small'); rnd.type = 'button'; rnd.textContent = 'Random'; rnd.title = 'Randomise all colours for this song'
      rnd.addEventListener('click', () => { applySongColors(song.id, boombarRandomColor()) })
      let rc = el('button', 'btn small'); rc.type = 'button'; rc.textContent = 'Use global'; rc.title = 'Clear per-song colour overrides'
      rc.addEventListener('click', () => { clearSongColors(song.id) })
      colors.append(cl, colorWrap, rnd, rc)
      info.append(nm, meta, colors)
      let actions = el('div', 'song-actions')
      let adv = el('button', 'btn small'); adv.type = 'button'; adv.textContent = 'Advanced'
      adv.addEventListener('click', () => openDrawer(song.id))
      let rst = el('button', 'btn small'); rst.type = 'button'; rst.textContent = 'Reset song'
      rst.addEventListener('click', () => resetSong(song.id))
      actions.append(adv, rst)
      card.append(wrap, info, actions)
      wrap.addEventListener('click', () => openDrawer(song.id))
      nm.style.cursor = 'pointer'
      nm.addEventListener('click', () => openDrawer(song.id))
      host.appendChild(card)
      cardRefs.set(song.id, {card, img, meta, color: colorWrap, resetColors: rc, rst})
      refreshSongCard(song.id)
    }
    scheduleThumbRender()
  }

  function applySongColors(id, col) {
    col = boombarParseColor(col)
    if (!col) return
    let ov = overrides[id] || (overrides[id] = {})
    for (let k of BOOMBOAR_COLOR_KEYS) ov[k] = col
    refreshSongCard(id)
    if (activeId == id) updateDrawerOverrideUI()
    scheduleThumbRender([id])
  }

  function clearSongColors(id) {
    let ov = overrides[id]
    if (!ov) return
    for (let k of BOOMBOAR_COLOR_KEYS) delete ov[k]
    if (!Object.keys(ov).length) delete overrides[id]
    refreshSongCard(id)
    if (activeId == id) updateDrawerOverrideUI()
    scheduleThumbRender([id])
  }

  function resetSong(id) {
    delete overrides[id]
    refreshSongCard(id)
    if (activeId == id) { buildDrawerUI(); renderDrawerThumb(id) }
    scheduleThumbRender([id])
  }

  function setSongSetting(id, key, val, commit) {
    let g = globalS[key]
    let same = typeof val == 'number' && typeof g == 'number' ? Math.abs(val-g) < 1e-9 : val == g
    let ov = overrides[id] || (overrides[id] = {})
    if (same) delete ov[key]
    else ov[key] = val
    if (!Object.keys(ov).length) delete overrides[id]
    refreshSongCard(id)
    updateDrawerOverrideUI()
    if (commit !== false) scheduleThumbRender([id])
  }

  function resetSongSetting(id, key) {
    let ov = overrides[id]
    if (ov) { delete ov[key]; if (!Object.keys(ov).length) delete overrides[id] }
    refreshSongCard(id)
    updateDrawerOverrideUI()
    scheduleThumbRender([id])
  }

  function buildDrawerUI() {
    if (!activeId) return
    let song = files.find(s => s.id == activeId)
    $('drawerTitle').textContent = song ? song.name : 'Advanced'
    $('drawerSub').textContent = song ? fmtTime(song.duration || 0) + ' · Advanced overrides' : ''
    let host = $('drawerControls')
    host.innerHTML = ''
    drawerRefs.clear()
    for (let sec of BOOMBOAR_SECTIONS) {
      let h = el('div', 'drawer-section-title'); h.textContent = sec.title; host.appendChild(h)
      for (let c of sec.controls) {
        let row = makeControlRow(c, () => effFor(activeId)[c.key], (v, commit) => setSongSetting(activeId, c.key, v, commit), {
          onReset: () => resetSongSetting(activeId, c.key)
        })
        drawerRefs.set(c.key, row)
        host.appendChild(row)
      }
    }
    updateDrawerOverrideUI()
  }

  function updateDrawerOverrideUI() {
    if (!activeId) return
    let eff = effFor(activeId), ov = overrides[activeId] || {}
    boombarApplyAccent($('drawer'), eff.bar1)
    for (let [k, row] of drawerRefs) {
      row.classList.toggle('overridden', k in ov)
      if (row._set) row._set(eff[k])
    }
    $('overrideCount').textContent = countOverrides(activeId) ? countOverrides(activeId) + ' override' + (countOverrides(activeId) == 1 ? '' : 's') : 'Using global settings'
    refreshSongCard(activeId)
  }

  function syncDrawerValues() { if (activeId) updateDrawerOverrideUI() }

  function openDrawer(id) {
    activeId = id
    document.body.classList.add('drawer-open')
    let d = $('drawer')
    d.classList.add('open'); d.setAttribute('aria-hidden', 'false')
    for (let [sid, ref] of cardRefs) ref.card.classList.toggle('active', sid == activeId)
    buildDrawerUI()
    renderDrawerThumb(id)
  }

  function closeDrawer() {
    activeId = null
    document.body.classList.remove('drawer-open')
    let d = $('drawer')
    d.classList.remove('open'); d.setAttribute('aria-hidden', 'true')
    for (let [, ref] of cardRefs) ref.card.classList.remove('active')
  }

  function renderSongThumb(id) {
    let ref = cardRefs.get(id)
    if (!ref || !baseSnapshot) return
    try {
      let url = boombarRenderSnapshotThumbnail(baseSnapshot, effFor(id), 480, 270)
      if (ref.img.src != url) ref.img.src = url
    } catch (e) {}
  }

  function renderDrawerThumb(id) {
    if (activeId != id || !baseSnapshot) return
    try { $('drawerThumb').src = boombarRenderSnapshotThumbnail(baseSnapshot, effFor(id), 960, 540) } catch (e) {}
  }

  function scheduleThumbRender(ids) {
    if (!ids) thumbRenderAll = true
    else for (let id of ids) thumbRenderIds.add(id)
    if (thumbRenderQueued) return
    thumbRenderQueued = true
    requestAnimationFrame(() => {
      thumbRenderQueued = false
      let all = thumbRenderAll, todo = thumbRenderIds
      thumbRenderAll = false
      thumbRenderIds = new Set()
      if (all) for (let song of files) renderSongThumb(song.id)
      else for (let id of todo) renderSongThumb(id)
      if (activeId) renderDrawerThumb(activeId)
    })
  }

  function renderJobRows(jobs) {
    let host = $('jobList')
    host.innerHTML = ''
    for (let j of jobs) {
      let row = el('div', 'job-row ' + j.state)
      let nm = el('div', 'job-name'); nm.textContent = j.name; nm.title = j.name
      let info = el('div', 'job-stage-wrap')
      let st = el('div', 'job-stage')
      st.textContent = j.state == 'error' ? (j.error || j.stage) : j.state == 'done' ? ('Done · ' + (j.outPath || j.outName || '')) : (j.message || j.stage || j.state)
      st.title = st.textContent
      if (j.state == 'done' && j.outPath) st.title = j.outPath
      info.append(st)
      if (j.state == 'running' || j.state == 'queued') {
        let eta = el('div', 'job-eta')
        eta.textContent = j.etaAt != null && j.etaSeconds != null ? fmtEta(j.etaAt, j.etaSeconds) : (j.state == 'running' ? 'ETA: estimating…' : 'ETA: —')
        info.append(eta)
      }
      let bar = el('div', 'job-bar'); let fill = el('div'); fill.style.width = Math.round((j.progress || 0)*100) + '%'; bar.appendChild(fill)
      let pct = el('div', 'job-pct'); pct.textContent = Math.round((j.progress || 0)*100) + '%'
      row.append(nm, info, bar, pct)
      host.appendChild(row)
    }
  }

  function handleStatus(st) {
    if (st.jobs) {
      renderRunning = !!st.running
      renderJobs = st.jobs
      if (renderJobs.length) {
        $('progressPanel').classList.remove('hidden')
        let done = renderJobs.filter(j => j.state == 'done').length, err = renderJobs.filter(j => j.state == 'error').length, stopped = renderJobs.filter(j => j.state == 'stopped').length
        let avg = renderJobs.reduce((a, j) => a + (j.progress || 0), 0) / renderJobs.length
        let stats = `${done}/${renderJobs.length} done${err ? ' · ' + err + ' failed' : ''}${stopped ? ' · ' + stopped + ' stopped' : ''} · ${Math.round(avg*100)}%`
        $('batchOverall').textContent = !renderRunning && stopped ? 'Stopped · ' + stats : stats
        $('overallFill').style.width = Math.round(avg*100) + '%'
        $('batchEta').textContent = renderRunning ? fmtEta(st.etaAt, st.etaSeconds, 'ETA: estimating…') : ''
        if (!renderRunning && stopping) stopping = false
        $('stopBtn').disabled = !renderRunning || stopping
        $('stopBtn').textContent = stopping ? 'Stopping…' : 'Stop'
        renderJobRows(renderJobs)
      }
    }
    $('startBtn').disabled = renderRunning
    $('stopBtn').disabled = !renderRunning || stopping
    $('stopBtn').textContent = stopping ? 'Stopping…' : 'Stop'
  }

  async function pollStatus() {
    try {
      let r = await api('/api/status')
      if (!r.ok) return
      handleStatus(await r.json())
    } catch (e) {}
  }

  async function stopBatch() {
    if (!renderRunning || stopping) return
    stopping = true
    $('stopBtn').disabled = true
    $('stopBtn').textContent = 'Stopping…'
    try { await api('/api/cancel', {method: 'POST'}) } catch (e) {}
    pollStatus()
  }

  async function startBatch() {
    if (renderRunning) return
    renderRunning = true
    stopping = false
    $('startBtn').disabled = true
    $('stopBtn').disabled = false
    $('progressPanel').classList.remove('hidden')
    $('overallFill').style.width = '0%'
    $('batchOverall').textContent = 'Starting…'
    $('batchEta').textContent = 'ETA: estimating…'
    let body = {global: globalS, overrides, workers: parseInt($('workers').value, 10) || 2}
    try {
      let r = await api('/api/render', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
      let j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Could not start batch')
      renderJobs = files.map(f => ({id: f.id, name: f.name, state: 'queued', stage: 'Queued', progress: 0, message: ''}))
      renderJobRows(renderJobs)
      pollStatus()
    } catch (e) {
      renderRunning = false
      stopping = false
      $('startBtn').disabled = false
      $('stopBtn').disabled = true
      $('stopBtn').textContent = 'Stop'
      $('batchOverall').textContent = 'Error: ' + (e && e.message ? e.message : e)
      $('batchEta').textContent = ''
    }
  }

  function exportBatchSettings() {
    let byName = {}
    for (let song of files) { let ov = overrides[song.id]; if (ov && Object.keys(ov).length) byName[song.name] = {...ov} }
    let data = {version: BOOMBOAR_VERSION, workers: parseInt($('workers').value, 10) || 2, global: {...globalS}, overridesByName: byName}
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}), 'boombar-batch-settings.json')
    let b = $('batchExpBtn'), old = b.textContent
    b.textContent = 'Saved'
    setTimeout(() => { b.textContent = old }, 1400)
  }

  function applyBatchSettings(data) {
    if (!data || typeof data != 'object' || Array.isArray(data)) throw new Error('not a settings object')
    let gsrc = data.global && typeof data.global == 'object' && !Array.isArray(data.global) ? data.global : {}
    globalS = boombarCoerceSettings({...BOOMBOAR_DEFAULTS, dropSize: 25, enc: 'av1', ...gsrc}, BOOMBOAR_DEFAULTS)
    overrides = {}
    let map = data.overridesByName && typeof data.overridesByName == 'object' ? data.overridesByName : {}
    for (let song of files) {
      let raw = map[song.name]
      if (!raw || typeof raw != 'object' || Array.isArray(raw)) continue
      let clean = boombarCoerceSettings(raw, {})
      if (Object.keys(clean).length) overrides[song.id] = clean
    }
    let wn = parseInt(data.workers, 10)
    if (wn >= 1 && wn <= 4) $('workers').value = String(wn)
    closeDrawer()
    buildGlobalUI()
    renderSongList()
  }

  async function importBatchSettingsFile(file) {
    let data = JSON.parse(await file.text())
    applyBatchSettings(data)
  }

  async function init() {
    document.title = `BoomBar Batch ${BOOMBOAR_VERSION}`
    if ($('versionLabel')) $('versionLabel').textContent = BOOMBOAR_VERSION
    if (!TOKEN) { document.body.innerHTML = '<p style="padding:20px">Missing session token.</p>'; return }
    let r = await api('/api/session')
    if (!r.ok) { document.body.innerHTML = '<p style="padding:20px">Session not found.</p>'; return }
    session = await r.json()
    files = session.files || []
    globalS = boombarCoerceSettings(session.defaults || {}, BOOMBOAR_DEFAULTS)
    $('outDir').textContent = 'Output: ' + session.outDir
    let sr = await api('/api/thumbnail-snapshot')
    if (sr.ok) { try { baseSnapshot = await sr.json() } catch (e) {} }
    buildGlobalUI()
    renderSongList()
    $('startBtn').addEventListener('click', startBatch)
    $('stopBtn').addEventListener('click', stopBatch)
    $('batchExpBtn').addEventListener('click', exportBatchSettings)
    $('batchImpBtn').addEventListener('click', () => $('batchImpInput').click())
    $('batchImpInput').addEventListener('change', async e => {
      let f = e.target.files[0]
      e.target.value = ''
      if (!f) return
      let b = $('batchImpBtn')
      try {
        await importBatchSettingsFile(f)
        b.textContent = 'Imported'
      } catch (err) {
        b.textContent = 'Import failed'
        console.error(err)
      }
      setTimeout(() => { b.textContent = 'Import settings' }, 1600)
    })
    $('globalToggle').addEventListener('click', () => {
      let body = $('globalBody')
      let hidden = body.style.display == 'none'
      body.style.display = hidden ? '' : 'none'
      $('globalToggle').textContent = hidden ? 'Collapse' : 'Expand'
    })
    $('drawerClose').addEventListener('click', closeDrawer)
    $('resetSongBtn').addEventListener('click', () => { if (activeId) resetSong(activeId) })
    window.addEventListener('keydown', e => { if (e.key == 'Escape' && activeId) closeDrawer() })
    setInterval(pollStatus, 300)
  }

  init().catch(e => { console.error(e) })
})()
