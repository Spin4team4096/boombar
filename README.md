# Boombar

Semitone audio visualiser for **[boombar.spin4team.com](https://boombar.spin4team.com)**.

Single static `index.html` — no build step, no backend, no uploads. Audio is processed entirely in the browser; no audio is bundled with the site (open a local audio file or use live mic).

## Run locally

Open `index.html` in Chrome/Chromium, or:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

Note: offline MP4 rendering uses WebCodecs, so use a Chromium-based browser for rendering.

## Deploy

Hosted on Vercel as a static site from this repo (framework preset: Other, no build command, output directory: root). Custom domain `boombar.spin4team.com` points to Vercel via DNS.

---

*AI disclaimer: this tool and repository were built with AI assistance (OpenCode). The app also shows this disclaimer in its footer.*
