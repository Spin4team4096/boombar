# Boombar

Semitone audio visualiser for **[boombar.spin4team.com](https://boombar.spin4team.com)**.

Single static `index.html` — no build step, no backend, no uploads. Audio is processed entirely in the browser; no audio is bundled with the site (open a local audio file or use live mic).

## Run locally

Open `index.html` in Chrome/Chromium, or:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`. Offline rendering needs WebCodecs, so use a Chromium-based browser.

## Export options

- **H.264 · fast (MP4, browser)** — WebCodecs software H.264 4:2:0 + Opus. Quick, most compatible; quality is capped by Chromium's bundled OpenH264 encoder.
- **AV1 4:4:4 / 4:2:0 · high quality (MP4, browser)** — WebCodecs AV1 + Opus. Much cleaner than browser H.264 (4:4:4 avoids chroma subsampling), slower, no extra install needed.
- **FFmpeg · local helper** — streams lossless PNG frames + WAV audio to your system ffmpeg and encodes with `libx264`, `libx265` or AV1 (`libsvtav1` for 4:2:0, `libaom-av1` for 4:4:4), CRF/preset selectable, AAC 320k audio. Only available when Boombar is served by the helper; hidden on the Vercel-hosted site.

### FFmpeg helper

Requires Node 18+ and `ffmpeg` on `PATH` (or pass `--ffmpeg /path/to/ffmpeg`; the build needs libx264, libx265, libsvtav1 and/or libaom-av1).

```bash
node tools/render-server.mjs
```

Then open `http://127.0.0.1:17777` in your browser, load a song, choose **FFmpeg · local helper** in Export, and press **Render with FFmpeg**. Results are saved to `~/Downloads` as `<song>-boombar-v1.5.2.mp4` (existing files get `-2`, `-3`, …).

Options:

- `--port 17777` — port to listen on (127.0.0.1 only)
- `--out DIR` — output folder (default `~/Downloads`)
- `--ffmpeg PATH` — ffmpeg binary (default `ffmpeg` from `PATH`)

Notes:

- Codec presets map to each encoder's own scale (`libx264`/`libx265` fast…veryslow; SVT-AV1 preset 10…4; libaom `-cpu-used` 8…2).
- 4:2:0 is the universal choice for players/editors/YouTube; 4:4:4 is max quality but less widely supported (especially HEVC Rext / AV1 High 4:4:4).
- The helper sends frames as lossless PNG over a localhost WebSocket and pipes them straight into ffmpeg (no temp frame files). Rendering is slower than real time; a 3–4 minute song can take several minutes depending on codec/preset.
- Only one render runs at a time; closing the page cancels it and cleans up temp files.


## Batch renderer (local)

Right-click audio files in Nemo → **Boom bar…**, or run:

```bash
~/bin/boombar-batch [--out DIR] [--port 17778] song1.mp3 song2.wav ...
```

This opens a local web wizard (`http://127.0.0.1:17778`) with global settings, per-song colour overrides, and a side **Advanced** drawer for full per-song settings. Rendering uses headless Chromium with the browser **AV1 4:4:4 + Opus MP4** WebCodecs encoder (same renderer as the site) and writes MP4s straight into the chosen output folder. Default batch droplet size is 25%.

- Requires `puppeteer-core` resolvable by Node (available from `~/node_modules` on this machine; otherwise `npm install puppeteer-core`) and `/usr/bin/chromium`.
- Every song gets a live **thumbnail preview** from a single preprocessed snapshot (`shared/thumbnail-snapshot.json`): 25%-droplet water positions + bars/pulse extracted from New World at 02:32 + frame 40 (frame 9160). Each thumbnail is just that one frame rendered live with the song's effective settings; colour/visual changes re-render instantly with no simulation. Re-run `tools/make-thumbnail-snapshot.mjs` to regenerate the snapshot.
- Rendering uses a worker pool (default 2 Chromium processes, configurable 1–4) with a RAM guard.
- The shared engine, settings schema, and CSS live in `shared/` and are reused by `index.html`, `batch.html`, and the headless workers; `index.html` still works directly from `file://`.
- Restart any running single-song `tools/render-server.mjs` after updating, since it now serves `shared/` assets too.

## Versioning

`shared/version.js` is the single source of truth for `BOOMBOAR_VERSION`; page titles, export filenames and batch output names read it. Bump on every push: patch for fixes/polish, minor for new features. Current: **v1.7.0** (v1.4.0 baseline → v1.4.1 thumbnail re-render fix → v1.5.0 batch ETAs/stop/settings I/O/pulse colours/key controls/UI accent → v1.5.1 pulse 0% fix → v1.5.2 versioned titles → v1.6.0 X/Y velocity sliders, Render %, remove bar/side push → v1.7.0 Simulate button, Stickiness slider, loading bar under canvas, adaptive pressure cap, exact-blob auto-end).

## Deploy

Hosted on Vercel as a static site from this repo (framework preset: Other, no build command, output directory: root). Custom domain `boombar.spin4team.com` points to Vercel via DNS. The helper is not used on Vercel; hosted visitors get the browser encoders.

---

*AI disclaimer: this tool and repository were built with AI assistance (OpenCode). The app also shows this disclaimer in its footer.*
