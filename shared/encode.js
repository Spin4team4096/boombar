function mp4u16(v) { return new Uint8Array([(v >> 8) & 255, v & 255]) }
function mp4u32(v) { return new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]) }
function mp4str(s) { let a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a }
function mp4cat(parts) {
  let len = 0
  for (let p of parts) len += p.length
  let out = new Uint8Array(len), o = 0
  for (let p of parts) { out.set(p, o); o += p.length }
  return out
}
function mp4box(type, ...parts) {
  let payload = mp4cat(parts)
  let out = new Uint8Array(8+payload.length)
  out.set(mp4u32(out.length), 0)
  out.set(mp4str(type), 4)
  out.set(payload, 8)
  return out
}
function mp4fullbox(type, version, flags, ...parts) {
  return mp4box(type, new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts)
}
function mp4matrix() { return mp4cat([mp4u32(0x00010000), mp4u32(0), mp4u32(0), mp4u32(0), mp4u32(0x00010000), mp4u32(0), mp4u32(0), mp4u32(0), mp4u32(0x40000000)]) }
function bytesOf(src) {
  if (src instanceof Uint8Array) return src.slice()
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset+src.byteLength))
  return new Uint8Array(src.slice(0))
}
function avcCodecs(W, H) {
  let mbs = Math.ceil(W/16)*Math.ceil(H/16)*FPS
  let lev = mbs <= 522240 ? '2a' : mbs <= 983040 ? '33' : '34'
  return [`avc1.6400${lev}`, `avc1.4d00${lev}`, `avc1.4200${lev}`, 'avc1.640028', 'avc1.4d0028', 'avc1.420028']
}

function av1SeqFromChunk(chunk) {
  let i = 0
  while (i + 2 <= chunk.length) {
    let h = chunk[i]
    if (h & 0x80) return null
    let type = (h >> 3) & 15, ext = (h >> 2) & 1, has = (h >> 1) & 1, st = i
    i++
    if (ext) { if (i >= chunk.length) return null; i++ }
    let sz = 0, sh = 0
    if (has) {
      let more = true
      while (more && i < chunk.length) { let b = chunk[i++]; sz |= (b & 127) << sh; more = !!(b & 128); sh += 7 }
    } else sz = chunk.length - i
    if (type == 1) return {seq: chunk.subarray(st, i + sz), payload: chunk.subarray(i, i + sz)}
    i += sz
  }
  return null
}

function av1BuildDesc(chunk) {
  let obu = av1SeqFromChunk(chunk)
  if (!obu) return null
  let p = obu.payload, bp = 0
  let bit = () => { if ((bp >> 3) >= p.length) return 0; let v = (p[bp >> 3] >> (7 - (bp & 7))) & 1; bp++; return v }
  let f = n => { let v = 0; for (let j = 0; j < n; j++) v = (v << 1) | bit(); return v }
  let uvlc = () => { let lz = 0; while (lz < 32 && !bit()) lz++; for (let j = 0; j < lz; j++) bit() }
  let profile = f(3), still = f(1), reduced = f(1), level = 0, tier = 0
  if (!reduced) {
    let timing = f(1), dm = 0, dmLen = 0
    if (timing) {
      bp += 64
      if (bit()) uvlc()
      dm = bit()
      if (dm) { dmLen = f(5) + 1; bp += 32 + 5 + 5 }
    }
    let delay = bit(), ops = f(5)
    for (let j = 0; j <= ops; j++) {
      bp += 12
      let lv = f(5), tr = lv > 7 ? bit() : 0
      if (j == 0) { level = lv; tier = tr }
      if (dm && bit()) bp += 2*dmLen + 1
      if (delay && bit()) bp += 4
    }
  }
  let rec = new Uint8Array(4 + obu.seq.length)
  rec[0] = 0x81
  rec[1] = ((profile & 7) << 5) | (level & 31)
  rec[2] = ((tier & 1) << 7) | (profile == 0 ? 12 : 0)
  rec.set(obu.seq, 4)
  return rec
}

function buildMP4Blob(vChunks, vKeys, vDesc, nFrames, W, H, aChunks, aDesc, vCodec = 'avc1') {
  let isAv1 = vCodec == 'av01'
  let ftyp = mp4box('ftyp', mp4str('isom'), mp4u32(512), mp4str('isom'), mp4str('iso2'), mp4str(vCodec), mp4str('mp41'))
  let vDataStart = ftyp.length+8
  let vSizes = [], vSize = 0
  for (let c of vChunks) { vSizes.push(c.length); vSize += c.length }
  let aDataStart = vDataStart+vSize
  let aSizes = [], aSize = 0
  for (let c of aChunks) { aSizes.push(c.length); aSize += c.length }
  let mdatSize = vSize+aSize+8
  let dinf = mp4box('dinf', mp4fullbox('dref', 0, 0, mp4u32(1), mp4fullbox('url ', 0, 1)))
  let vTS = 15360, vDelta = 256
  let vDurMs = Math.round(nFrames*1000/FPS)
  let sampleEntry = mp4box(vCodec, new Uint8Array(6), mp4u16(1), mp4u16(0), mp4u16(0), new Uint8Array(12), mp4u16(W), mp4u16(H), mp4u32(0x00480000), mp4u32(0x00480000), mp4u32(0), mp4u16(1), new Uint8Array(32), mp4u16(0x0018), mp4u16(0xFFFF), mp4box(isAv1 ? 'av1C' : 'avcC', vDesc))
  let vStsd = mp4fullbox('stsd', 0, 0, mp4u32(1), sampleEntry)
  let vStts = mp4fullbox('stts', 0, 0, mp4u32(1), mp4u32(nFrames), mp4u32(vDelta))
  let keys = []
  for (let i = 0; i < nFrames; i++) if (vKeys[i]) keys.push(i+1)
  let vStss = keys.length ? mp4box('stss', new Uint8Array(4), mp4u32(keys.length), mp4cat(keys.map(k => mp4u32(k)))) : new Uint8Array(0)
  let vStsc = mp4fullbox('stsc', 0, 0, mp4u32(1), mp4u32(1), mp4u32(nFrames), mp4u32(1))
  let vStsz = mp4box('stsz', new Uint8Array(4), mp4u32(0), mp4u32(nFrames), mp4cat(vSizes.map(s => mp4u32(s))))
  let vStco = mp4fullbox('stco', 0, 0, mp4u32(1), mp4u32(vDataStart))
  let vStbl = vStss.length ? mp4box('stbl', vStsd, vStts, vStss, vStsc, vStsz, vStco) : mp4box('stbl', vStsd, vStts, vStsc, vStsz, vStco)
  let vmhd = mp4fullbox('vmhd', 0, 1, mp4u16(0), mp4u16(0), mp4u16(0), mp4u16(0))
  let vMinf = mp4box('minf', vmhd, dinf, vStbl)
  let vHdlr = mp4fullbox('hdlr', 0, 0, mp4u32(0), mp4str('vide'), new Uint8Array(12), mp4str('VideoHandler'), new Uint8Array([0]))
  let vMdhd = mp4fullbox('mdhd', 0, 0, mp4u32(0), mp4u32(0), mp4u32(vTS), mp4u32(nFrames*vDelta), mp4u16(0x55C4), mp4u16(0))
  let vMdia = mp4box('mdia', vMdhd, vHdlr, vMinf)
  let vTkhd = mp4fullbox('tkhd', 0, 7, mp4u32(0), mp4u32(0), mp4u32(1), mp4u32(0), mp4u32(vDurMs), new Uint8Array(8), mp4u16(0), mp4u16(0), mp4u16(0), mp4u16(0), mp4matrix(), mp4u32((W*65536) >>> 0), mp4u32((H*65536) >>> 0))
  let vTrak = mp4box('trak', vTkhd, vMdia)
  let aCh = aDesc[9] || 2
  let preSkip = aDesc[10] | (aDesc[11] << 8)
  let inRate = ((aDesc[12] | (aDesc[13] << 8) | (aDesc[14] << 16) | (aDesc[15] << 24)) >>> 0) || 48000
  let gain = (aDesc[16] | (aDesc[17] << 8)) & 0xFFFF
  let mapFam = aDesc[18] || 0
  let dOps = mp4box('dOps', new Uint8Array([0, aCh]), mp4u16(preSkip), mp4u32(inRate), mp4u16(gain), new Uint8Array([mapFam]))
  let opusEntry = mp4box('Opus', new Uint8Array(6), mp4u16(1), mp4u16(0), mp4u16(0), mp4u32(0), mp4u16(aCh), mp4u16(16), mp4u16(0), mp4u16(0), mp4u32((48000*65536) >>> 0), dOps)
  let aStsd = mp4fullbox('stsd', 0, 0, mp4u32(1), opusEntry)
  let aN = aChunks.length, aDelta = 960
  let aDurMs = Math.round(aN*20)
  let aStts = mp4fullbox('stts', 0, 0, mp4u32(1), mp4u32(aN), mp4u32(aDelta))
  let aStsc = mp4fullbox('stsc', 0, 0, mp4u32(1), mp4u32(1), mp4u32(aN), mp4u32(1))
  let aStsz = mp4box('stsz', new Uint8Array(4), mp4u32(0), mp4u32(aN), mp4cat(aSizes.map(s => mp4u32(s))))
  let aStco = mp4fullbox('stco', 0, 0, mp4u32(1), mp4u32(aDataStart))
  let aStbl = mp4box('stbl', aStsd, aStts, aStsc, aStsz, aStco)
  let smhd = mp4fullbox('smhd', 0, 0, mp4u16(0), mp4u16(0))
  let aMinf = mp4box('minf', smhd, dinf, aStbl)
  let aHdlr = mp4fullbox('hdlr', 0, 0, mp4u32(0), mp4str('soun'), new Uint8Array(12), mp4str('SoundHandler'), new Uint8Array([0]))
  let aMdhd = mp4fullbox('mdhd', 0, 0, mp4u32(0), mp4u32(0), mp4u32(48000), mp4u32(aN*aDelta), mp4u16(0x55C4), mp4u16(0))
  let aMdia = mp4box('mdia', aMdhd, aHdlr, aMinf)
  let aTkhd = mp4fullbox('tkhd', 0, 7, mp4u32(0), mp4u32(0), mp4u32(2), mp4u32(0), mp4u32(aDurMs), new Uint8Array(8), mp4u16(0), mp4u16(0), mp4u16(0x0100), mp4u16(0), mp4matrix(), mp4u32(0), mp4u32(0))
  let aTrak = mp4box('trak', aTkhd, aMdia)
  let mDurMs = Math.max(vDurMs, aDurMs)
  let mvhd = mp4fullbox('mvhd', 0, 0, mp4u32(0), mp4u32(0), mp4u32(1000), mp4u32(mDurMs), mp4u32(0x00010000), mp4u16(0x0100), mp4u16(0), new Uint8Array(8), mp4matrix(), new Uint8Array(24), mp4u32(3))
  let moov = mp4box('moov', mvhd, vTrak, aTrak)
  let mdatHead = new Uint8Array(8)
  mdatHead.set(mp4u32(mdatSize), 0)
  mdatHead.set(mp4str('mdat'), 4)
  return new Blob([ftyp, mdatHead, ...vChunks, ...aChunks, moov], {type: 'video/mp4'})
}

async function renderMP4() {
  if (!song || !mat || analysisBusy || waterBusy || rendering || live) return
  if (S.water && !water) return
  if (S.enc == 'ffmpeg') {
    if (!helper) { setRecStatus('FFmpeg helper not detected — run node tools/render-server.mjs locally and open the URL it prints.', true); return }
    await renderWithFFmpeg()
    return
  }
  if (typeof VideoEncoder == 'undefined' || typeof AudioEncoder == 'undefined') { setRecStatus('Offline MP4 rendering needs WebCodecs (use a recent Chromium).', true); return }
  let isAv1 = S.enc == 'av1' || S.enc == 'av1_420'
  let encLabel = isAv1 ? (S.enc == 'av1_420' ? 'AV1 4:2:0' : 'AV1 4:4:4') : 'H.264'
  rendering = true
  let prevStatus = byId('status').textContent
  let vChunks = [], vKeys = [], aChunks = [], vDesc = null, aDesc = null, vErr = null, aErr = null, venc = null, aenc = null
  killSrc()
  playing = false
  updateControls()
  setProgress(0.01)
  setStatus(`Rendering MP4 (${encLabel})…`)
  setRecStatus('Rendering MP4: audio…')
  dirty = true
  let t0 = performance.now()
  try {
    let oac = new OfflineAudioContext(2, 1, 48000)
    let abuf = await oac.decodeAudioData(song.bytes.slice(0))
    let L = abuf.getChannelData(0), R = abuf.numberOfChannels > 1 ? abuf.getChannelData(1) : L
    let acfg = {codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000}
    let asup = await AudioEncoder.isConfigSupported(acfg)
    if (!asup.supported) throw new Error('Opus encoder not supported')
    aenc = new AudioEncoder({output: (ch, meta) => {
      let d = new Uint8Array(ch.byteLength)
      ch.copyTo(d)
      aChunks.push(d)
      if (!aDesc && meta && meta.decoderConfig && meta.decoderConfig.description) aDesc = bytesOf(meta.decoderConfig.description)
    }, error: e => { aErr = e }})
    aenc.configure(acfg)
    let F = nFrames
    let total = Math.max(1, Math.round(F/FPS*48000)), blk = 9600
    for (let pos = 0; pos < total; pos += blk) {
      let n = Math.min(blk, total-pos)
      let data = new Float32Array(n*2)
      let avail = Math.min(n, Math.max(0, L.length-pos))
      if (avail > 0) {
        data.set(L.subarray(pos, pos+avail), 0)
        data.set(R.subarray(pos, pos+avail), n)
      }
      let ad = new AudioData({format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(pos*1e6/48000), data})
      aenc.encode(ad)
      ad.close()
      if (aenc.encodeQueueSize > 16) await new Promise(r => aenc.addEventListener('dequeue', r, {once: true}))
      if (aErr) throw aErr
      setProgress(0.01+0.07*pos/total)
      if ((pos/blk) % 40 == 0) await yieldUI()
    }
    await aenc.flush()
    aenc.close()
    aenc = null
    if (aErr) throw aErr
    if (!aDesc || !aChunks.length) throw new Error('Audio encode failed')
    L = null
    R = null
    abuf = null
    let view = byId('view'), W = view.width, H = view.height
    let vcfg = null
    let scale = (W*H*FPS)/(1920*1080*60)
    let mp4Bitrate = Math.max(4000000, Math.round((S.mp4q == 'compact' ? 10000000 : 20000000)*scale))
    if (isAv1) {
      let prof = S.enc == 'av1_420' ? 0 : 1, lv = W*H > 2073600 ? '0C' : '08'
      for (let codec of [`av01.${prof}.${lv}M.08`, `av01.${prof}.08M.08`]) {
        let cfg = {codec, width: W, height: H, bitrate: mp4Bitrate, framerate: FPS, latencyMode: 'quality'}
        let s = await VideoEncoder.isConfigSupported(cfg)
        if (s.supported) { vcfg = cfg; break }
      }
      if (!vcfg) throw new Error('AV1 encoder not supported in this browser — use H.264 or the FFmpeg local helper')
    } else {
      for (let codec of avcCodecs(W, H)) {
        let cfg = {codec, width: W, height: H, bitrate: mp4Bitrate, framerate: FPS, latencyMode: 'quality', avc: {format: 'avc'}}
        let s = await VideoEncoder.isConfigSupported(cfg)
        if (s.supported) { vcfg = cfg; break }
      }
      if (!vcfg) throw new Error('H.264 encoder not supported')
    }
    venc = new VideoEncoder({output: (ch, meta) => {
      let d = new Uint8Array(ch.byteLength)
      ch.copyTo(d)
      vChunks.push(d)
      vKeys.push(ch.type == 'key')
      if (!vDesc && meta && meta.decoderConfig && meta.decoderConfig.description) vDesc = bytesOf(meta.decoderConfig.description)
    }, error: e => { vErr = e }})
    venc.configure(vcfg)
    let gop = 120
    for (let k = 0; k < F; k++) {
      frameIdx = k
      drawNow()
      let vf = new VideoFrame(view, {timestamp: Math.round(k*1e6/FPS), duration: Math.round(1e6/FPS)})
      venc.encode(vf, {keyFrame: k % gop == 0})
      vf.close()
      if (venc.encodeQueueSize > 8) await new Promise(r => venc.addEventListener('dequeue', r, {once: true}))
      if (vErr) throw vErr
      if (k % 24 == 0) {
        setProgress(0.08+0.9*k/F)
        if (k % 120 == 0) setRecStatus(`Rendering MP4 (${encLabel})… ${Math.round(k/F*100)}% (frame ${k}/${F})`)
        await yieldUI()
      }
    }
    await venc.flush()
    venc.close()
    venc = null
    if (vErr) throw vErr
    if (!vChunks.length) throw new Error('Video encode failed')
    if (isAv1) {
      vDesc = null
      for (let c of vChunks) { vDesc = av1BuildDesc(c); if (vDesc) break }
      if (!vDesc) throw new Error('AV1 sequence header missing')
    }
    if (!vDesc) throw new Error('Video encode failed')
    setRecStatus('Writing MP4…')
    await yieldUI()
    let blob = buildMP4Blob(vChunks, vKeys, vDesc, F, W, H, aChunks, aDesc, isAv1 ? 'av01' : 'avc1')
    let name = `${song.name.replace(/\.[^.]+$/, '')}-boombar-${BOOMBOAR_VERSION}.mp4`
    downloadBlob(blob, name)
    setRecStatus(`Rendered ${name} (${encLabel}) · ${(blob.size/1048576).toFixed(1)} MB · ${((performance.now()-t0)/1000).toFixed(0)} s`)
  } catch (e) {
    if (aenc) { try { aenc.close() } catch (x) {} }
    if (venc) { try { venc.close() } catch (x) {} }
    setRecStatus(`MP4 render failed: ${e && e.message ? e.message : e}`, true)
  }
  rendering = false
  setProgress(0)
  setStatus(prevStatus)
  frameIdx = 0
  dirty = true
  updateControls()
  drawNow()
  updateTimeUI(0)
}

function buildTimelineWav(abuf, F) {
  let total = Math.max(1, Math.round(F/FPS*48000))
  let L = abuf.getChannelData(0), R = abuf.numberOfChannels > 1 ? abuf.getChannelData(1) : L
  let out = new Uint8Array(44 + total*4), dv = new DataView(out.buffer)
  let str = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off+i, s.charCodeAt(i)) }
  str(0, 'RIFF')
  dv.setUint32(4, 36+total*4, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  dv.setUint32(16, 16, true)
  dv.setUint16(20, 1, true)
  dv.setUint16(22, 2, true)
  dv.setUint32(24, 48000, true)
  dv.setUint32(28, 48000*4, true)
  dv.setUint16(32, 4, true)
  dv.setUint16(34, 16, true)
  str(36, 'data')
  dv.setUint32(40, total*4, true)
  let o = 44
  for (let i = 0; i < total; i++) {
    let l = i < L.length ? L[i] : 0, r = i < R.length ? R[i] : 0
    dv.setInt16(o, Math.max(-1, Math.min(1, l))*32767, true)
    dv.setInt16(o+2, Math.max(-1, Math.min(1, r))*32767, true)
    o += 4
  }
  return out
}

async function renderWithFFmpeg() {
  rendering = true
  let prevStatus = byId('status').textContent
  killSrc()
  playing = false
  updateControls()
  setProgress(0.01)
  setStatus('Rendering MP4 (FFmpeg)…')
  setRecStatus('Preparing audio…')
  dirty = true
  let t0 = performance.now()
  let jobId = null, ws = null
  try {
    let F = nFrames
    let oac = new OfflineAudioContext(2, 1, 48000)
    let abuf = await oac.decodeAudioData(song.bytes.slice(0))
    let wav = buildTimelineWav(abuf, F)
    abuf = null
    let view = byId('view'), W = view.width, H = view.height
    let meta = {name: song.name.replace(/\.[^.]+$/, ''), W, H, fps: FPS, frames: F, codec: S.ffCodec, crf: S.ffCrf, preset: S.ffPreset, chroma: S.ffChroma}
    let hb = new TextEncoder().encode(JSON.stringify(meta))
    let body0 = new Uint8Array(4 + hb.length + wav.length)
    new DataView(body0.buffer).setUint32(0, hb.length, false)
    body0.set(hb, 4)
    body0.set(wav, 4 + hb.length)
    wav = null
    await yieldUI()
    let jr = await fetch('/api/job', {method: 'POST', body: new Blob([body0])})
    let job = await jr.json().catch(() => null)
    if (!jr.ok || !job || !job.id) throw new Error(job && job.error ? job.error : 'FFmpeg helper rejected the job')
    jobId = job.id
    body0 = null
    setRecStatus(`Rendering with FFmpeg… 0% (frame 0/${F})`)
    let wsProto = location.protocol == 'https:' ? 'wss:' : 'ws:'
    ws = new WebSocket(`${wsProto}//${location.host}/ws?id=${job.id}`)
    ws.binaryType = 'arraybuffer'
    let acks = [], wsErr = null
    let wsFail = msg => { wsErr = msg; while (acks.length) acks.shift().reject(new Error(msg)) }
    ws.onmessage = e => {
      let m = null
      try { m = JSON.parse(e.data) } catch (x) { return }
      if (!acks.length) return
      let a = acks.shift()
      if (m && m.ok) a.resolve(m)
      else a.reject(new Error(m && m.error ? m.error : 'FFmpeg render failed'))
    }
    ws.onerror = () => wsFail('FFmpeg helper WebSocket error')
    ws.onclose = () => wsFail(wsErr || 'FFmpeg helper connection closed')
    await new Promise((resolve, reject) => {
      let timer = setTimeout(() => reject(new Error('FFmpeg helper WebSocket did not open')), 5000)
      if (ws.readyState == 1) { clearTimeout(timer); resolve(); return }
      ws.onopen = () => { clearTimeout(timer); resolve() }
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Could not connect to FFmpeg helper')) }, {once: true})
      ws.addEventListener('close', () => { clearTimeout(timer); reject(new Error('FFmpeg helper closed the connection')) }, {once: true})
    })
    let inflight = [], win = 4, fdata = null
    let drainOne = async () => { let m = await inflight.shift(); if (m && m.path) fdata = m }
    for (let k = 0; k < F; k++) {
      frameIdx = k
      drawNow()
      let blob = await new Promise(res => view.toBlob(res, 'image/png'))
      if (!blob) throw new Error('Could not capture frame')
      let buf = new Uint8Array(await blob.arrayBuffer())
      let p = new Promise((resolve, reject) => acks.push({resolve, reject}))
      p.catch(() => {})
      if (ws.readyState != 1) { acks.pop(); throw new Error(wsErr || 'FFmpeg helper connection closed') }
      ws.send(buf)
      inflight.push(p)
      if (inflight.length >= win) await drainOne()
      if (k % 12 == 0) {
        setProgress(0.05 + 0.85*k/F)
        if (k % 120 == 0) setRecStatus(`Rendering with FFmpeg… ${Math.round(k/F*100)}% (frame ${k}/${F})`)
        await yieldUI()
      }
    }
    while (inflight.length) await drainOne()
    try { ws.close() } catch (e) {}
    ws = null
    if (!fdata || !fdata.ok || !fdata.path) throw new Error((fdata && fdata.error) || 'FFmpeg render failed')
    setProgress(0.99)
    await yieldUI()
    setRecStatus(`Rendered ${fdata.name} · ${(fdata.bytes/1048576).toFixed(1)} MB · ${((performance.now()-t0)/1000).toFixed(0)} s → ${fdata.path}`)
  } catch (e) {
    if (ws) { try { ws.close() } catch (x) {} }
    if (jobId) { try { await fetch(`/api/job/${jobId}/cancel`, {method: 'POST'}) } catch (x) {} }
    let msg = e && e.message ? e.message : String(e)
    if (msg == 'Failed to fetch') msg = 'Could not reach FFmpeg helper — is node tools/render-server.mjs still running?'
    setRecStatus(`FFmpeg render failed: ${msg}`, true)
  }
  rendering = false
  setProgress(0)
  setStatus(prevStatus)
  frameIdx = 0
  dirty = true
  updateControls()
  drawNow()
  updateTimeUI(0)
}
