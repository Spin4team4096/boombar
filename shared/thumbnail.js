function boombarDecodeU16(b64) {
  let bin = atob(b64), u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return new Uint16Array(u8.buffer)
}

function boombarRenderSnapshotThumbnail(snap, st, W, H) {
  W = W || 640
  H = H || 360
  let B = snap.B || 96
  let bars = snap.bars || []
  let mat = new Float32Array(2*B)
  for (let i = 0; i < B; i++) {
    let v = bars[i] != null ? bars[i] : 0
    mat[i] = v
    mat[B+i] = v
  }
  let p = snap.pulse != null ? snap.pulse : 0
  let pulse2 = new Float32Array([p, p])
  let waterObj = null
  if (snap.water && st.water) {
    waterObj = {
      xs: boombarDecodeU16(snap.water.xs),
      ys: boombarDecodeU16(snap.water.ys),
      n: snap.water.n, cols: snap.water.cols, rows: snap.water.rows, frames: 2
    }
  }
  let o = {
    bgMode: st.bgMode, pulse: st.bgMode == 'pulse' ? pulse2 : null,
    shakePulse: pulse2, shake: st.shake/100, shakeSeed: snap.frame || 0,
    pulseCol0: st.pulseCol0, pulseCol: st.pulseCol, pulseGain: st.pulseGain/100, pulseMin: st.pulseMin/100, pulseMax: st.pulseMax/100,
    bg1: st.bg1, bg2: st.bg2, shape: st.shape, combine: st.combine/100,
    barMode: st.barMode, bar1: st.bar1, bar2: st.bar2, radius: st.radius/100, glow: st.glow,
    curve: st.curve, matte: st.bgMode == 'transparent',
    water: waterObj, waterColor: st.waterColor, waterOpacity: st.waterOpacity/100,
    blobSize: st.blobSize/100, blobby: st.blobby/100
  }
  let cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  let g = cv.getContext('2d')
  drawFrameScene(g, mat, B, 1, W, H, o)
  return cv.toDataURL('image/png')
}
