let BOOMBOAR_DEFAULTS = {
  bars: 96, lowNote: 24, q: 28,
  attack: 6, release: 60, level: 100, iso: 35, gate: 60, amb: 32, curve: 0.85,
  floorPct: 4, topPct: 99.9,
  res: '1920x1080',
  shape: 'bars', combine: 24, barMode: 'solid', bar1: '#ff8000', bar2: '#ff8000',
  bgMode: 'pulse', pulseCol0: '#000000', pulseCol: '#ff8000', pulseGain: 100, pulseMin: 32, pulseMax: 64, pulseMix: 50, shake: 32, bg1: '#ff8000', bg2: '#ff8000',
  radius: 0, glow: 0,
  water: true, waterPhys: 'slope', waterCols: 96, waterRows: 10, dropSize: 75, blobSize: 100, blobby: 100, waterOpacity: 64, waterColor: '#ff8000',
  waterSpeed: 1.25, waterGrav: 100, waterVelX: 100, waterVelY: 100, waterStick: 0, endHold: 0,
  enc: 'h264', mp4q: 'high', ffCodec: 'h264', ffPreset: 'slow', ffCrf: 16, ffChroma: '420',
  renderPct: 100,
  vol: 60
}

let BOOMBOAR_COLOR_KEYS = ['bar1', 'bar2', 'pulseCol', 'bg1', 'bg2', 'waterColor']

let BOOMBOAR_SIM_KEYS = ['bars', 'lowNote', 'q', 'attack', 'release', 'level', 'iso', 'gate', 'amb', 'curve', 'floorPct', 'topPct', 'combine', 'pulseMix', 'water', 'waterPhys', 'waterCols', 'waterRows', 'waterSpeed', 'waterGrav', 'waterVelX', 'waterVelY', 'waterStick']

let BOOMBOAR_SECTIONS = [
  {id: 'key', title: 'Key controls', controls: [
    {key: 'dropSize', label: 'Droplet size', type: 'range', min: 25, max: 200, step: 5, unit: '%'},
    {key: 'shake', label: 'Camera shake', type: 'range', min: 0, max: 200, step: 1, unit: '%'}
  ]},
  {id: 'export', title: 'Export', controls: [
    {key: 'enc', label: 'Encoder', type: 'select', options: [['av1', 'AV1 4:4:4 · high quality'], ['av1_420', 'AV1 4:2:0 · high quality'], ['h264', 'H.264 · fast']]},
    {key: 'mp4q', label: 'Quality', type: 'select', options: [['high', 'High (20 Mbps target)'], ['compact', 'Standard (10 Mbps target)']]},
    {key: 'res', label: 'Resolution', type: 'select', options: [['1280x720', '1280 × 720'], ['1920x1080', '1920 × 1080'], ['2400x1350', '2400 × 1350'], ['2880x1620', '2880 × 1620']]}
  ]},
  {id: 'look', title: 'Look', controls: [
    {key: 'shape', label: 'Style', type: 'select', options: [['bars', 'Boom bars'], ['slope', 'Boom slope']]},
    {key: 'combine', label: 'Combine', type: 'range', min: 0, max: 100, step: 1, unit: '%'},
    {key: 'barMode', label: 'Bar fill', type: 'select', options: [['solid', 'Solid'], ['vgrad', 'Gradient vertical'], ['hgrad', 'Gradient across bars']]},
    {key: 'bar1', label: 'Bar colour 1', type: 'color'},
    {key: 'bar2', label: 'Bar colour 2', type: 'color'},
    {key: 'bgMode', label: 'Background', type: 'select', options: [['pulse', 'Reactive (bar movement)'], ['solid', 'Solid'], ['grad', 'Gradient'], ['transparent', 'Transparent']]},
    {key: 'pulseCol0', label: 'Pulse 0% colour', type: 'color'},
    {key: 'pulseCol', label: 'Pulse 100% colour', type: 'color'},
    {key: 'pulseGain', label: 'Pulse', type: 'range', min: 0, max: 200, step: 5, unit: '%'},
    {key: 'pulseMin', label: 'BG min', type: 'range', min: 0, max: 100, step: 1, unit: '%'},
    {key: 'pulseMax', label: 'BG max', type: 'range', min: 0, max: 100, step: 1, unit: '%'},
    {key: 'pulseMix', label: 'Driver', type: 'range', min: 0, max: 100, step: 1, unit: '%'},
    {key: 'bg1', label: 'BG colour 1', type: 'color'},
    {key: 'bg2', label: 'BG colour 2', type: 'color'},
    {key: 'radius', label: 'Rounding', type: 'range', min: 0, max: 50, step: 1, unit: '%'},
    {key: 'glow', label: 'Glow', type: 'range', min: 0, max: 40, step: 1, unit: ' px'}
  ]},
  {id: 'notes', title: 'Bars & dynamics', controls: [
    {key: 'bars', label: 'Bars', type: 'range', min: 32, max: 96, step: 1},
    {key: 'lowNote', label: 'Low note', type: 'range', min: 12, max: 48, step: 1},
    {key: 'q', label: 'Sharpness', type: 'range', min: 10, max: 60, step: 1},
    {key: 'attack', label: 'Attack', type: 'range', min: 2, max: 80, step: 1, unit: ' ms'},
    {key: 'release', label: 'Release', type: 'range', min: 15, max: 600, step: 5, unit: ' ms'},
    {key: 'level', label: 'Auto-level', type: 'range', min: 0, max: 100, step: 1, unit: '%'},
    {key: 'iso', label: 'Note isolation', type: 'range', min: 0, max: 100, step: 1, unit: '%'},
    {key: 'gate', label: 'Noise gate', type: 'range', min: 6, max: 90, step: 1, unit: ' dB'},
    {key: 'amb', label: 'Ambient', type: 'range', min: 0, max: 50, step: 1, unit: '%'},
    {key: 'curve', label: 'Curve', type: 'range', min: 0.5, max: 1.6, step: 0.01},
    {key: 'floorPct', label: 'Floor', type: 'range', min: 0, max: 40, step: 1, unit: '%'},
    {key: 'topPct', label: 'Ceiling', type: 'range', min: 90, max: 100, step: 0.1, unit: '%'}
  ]},
  {id: 'water', title: 'Water', controls: [
    {key: 'water', label: 'Water physics', type: 'checkbox'},
    {key: 'waterPhys', label: 'Physics', type: 'select', options: [['slope', 'Slope'], ['bars', 'Bars (legacy)']]},
    {key: 'waterCols', label: 'Columns', type: 'range', min: 32, max: 128, step: 4},
    {key: 'waterRows', label: 'Rows', type: 'range', min: 2, max: 32, step: 1},
    {key: 'blobSize', label: 'Blob size', type: 'range', min: 25, max: 200, step: 5, unit: '%'},
    {key: 'blobby', label: 'Blobbyness', type: 'range', min: 50, max: 200, step: 5, unit: '%'},
    {key: 'waterOpacity', label: 'Opacity', type: 'range', min: 15, max: 85, step: 1, unit: '%'},
    {key: 'waterSpeed', label: 'Speed', type: 'range', min: 0.25, max: 2.5, step: 0.05},
    {key: 'waterGrav', label: 'Gravity', type: 'range', min: 0, max: 200, step: 5, unit: '%'},
    {key: 'waterVelX', label: 'X velocity', type: 'range', min: 25, max: 400, step: 5, unit: '%'},
    {key: 'waterVelY', label: 'Y velocity', type: 'range', min: 25, max: 400, step: 5, unit: '%'},
    {key: 'waterStick', label: 'Stickiness', type: 'range', min: 0, max: 300, step: 5, unit: '%'},
    {key: 'waterColor', label: 'Water colour', type: 'color'}
  ]}
]

let BOOMBOAR_CONTROLS = []
for (let sec of BOOMBOAR_SECTIONS) for (let c of sec.controls) { c.section = sec.id; BOOMBOAR_CONTROLS.push(c) }

function boombarBatchDefaults() {
  return {...BOOMBOAR_DEFAULTS, dropSize: 25, enc: 'av1'}
}

function boombarParseColor(s) {
  if (typeof s != 'string') return null
  let t = s.trim().toLowerCase()
  let m = t.match(/^#?([0-9a-f]{3})$/)
  if (m) return '#'+m[1][0]+m[1][0]+m[1][1]+m[1][1]+m[1][2]+m[1][2]
  m = t.match(/^#?([0-9a-f]{6})$/)
  if (m) return '#'+m[1]
  m = t.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/)
  if (m) {
    let p = [m[1], m[2], m[3]].map(x => Math.max(0, Math.min(255, parseInt(x, 10))))
    return '#'+p.map(x => x.toString(16).padStart(2, '0')).join('')
  }
  return null
}

function boombarCoerceSettings(src, base) {
  let out = {...(base || BOOMBOAR_DEFAULTS)}
  if (!src || typeof src != 'object') return out
  for (let c of BOOMBOAR_CONTROLS) {
    let k = c.key
    if (!(k in src)) continue
    let v = src[k]
    if (c.type == 'range') {
      let n = Number(v)
      if (isFinite(n)) out[k] = Math.max(c.min, Math.min(c.max, n))
    } else if (c.type == 'select') {
      if (c.options.some(o => o[0] == v)) out[k] = v
    } else if (c.type == 'color') {
      let col = boombarParseColor(v)
      if (col) out[k] = col
    } else if (c.type == 'checkbox') {
      out[k] = !!v
    }
  }
  if (out.pulseMin > out.pulseMax) out.pulseMin = out.pulseMax
  return out
}

function boombarRandomColor() {
  let h = Math.random()*6
  let i = Math.floor(h), f = h-i
  let t = Math.round(f*255), q = 255-t
  let c
  if (i == 0) c = [255, t, 0]
  else if (i == 1) c = [q, 255, 0]
  else if (i == 2) c = [0, 255, t]
  else if (i == 3) c = [0, q, 255]
  else if (i == 4) c = [t, 0, 255]
  else c = [255, 0, q]
  return '#'+c.map(x => x.toString(16).padStart(2, '0')).join('')
}

function boombarSimKey(settings, frame) {
  let o = {}
  for (let k of BOOMBOAR_SIM_KEYS) o[k] = settings[k]
  o.dropSize = 25
  o.frame = frame
  return JSON.stringify(o)
}
