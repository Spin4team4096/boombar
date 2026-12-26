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

Then open `http://127.0.0.1:17777` in your browser, load a song, choose **FFmpeg · local helper** in Export, and press **Render with FFmpeg**. Results are saved to `~/Downloads` as `<song>-visualizer.mp4` (existing files get `-2`, `-3`, …).

Options:

- `--port 17777` — port to listen on (127.0.0.1 only)
- `--out DIR` — output folder (default `~/Downloads`)
- `--ffmpeg PATH` — ffmpeg binary (default `ffmpeg` from `PATH`)

Notes:

- Codec presets map to each encoder's own scale (`libx264`/`libx265` fast…veryslow; SVT-AV1 preset 10…4; libaom `-cpu-used` 8…2).
- 4:2:0 is the universal choice for players/editors/YouTube; 4:4:4 is max quality but less widely supported (especially HEVC Rext / AV1 High 4:4:4).
- The helper sends frames as lossless PNG over a localhost WebSocket and pipes them straight into ffmpeg (no temp frame files). Rendering is slower than real time; a 3–4 minute song can take several minutes depending on codec/preset.
- Only one render runs at a time; closing the page cancels it and cleans up temp files.

## Deploy

Hosted on Vercel as a static site from this repo (framework preset: Other, no build command, output directory: root). Custom domain `boombar.spin4team.com` points to Vercel via DNS. The helper is not used on Vercel; hosted visitors get the browser encoders.

---

*AI disclaimer: this tool and repository were built with AI assistance (OpenCode). The app also shows this disclaimer in its footer.*
