# FRAMEINDEX — GitHub Pages upload guide (no Terminal)

This package is the complete FRAMEINDEX website. Everything is already
set up with relative paths, so it works at
`https://YOUR-USERNAME.github.io/frameindex/`.

## What is inside

- `index.html` — the whole website (PC Gaming + AI + Mobile Gaming)
- `ai.js` / `ai.css` — FrameIndex AI (the AI option in the middle of the
  switcher, the `#/ai` page and the floating assistant)
- `ai-data.json` — the FrameIndex database snapshot the AI backend reads
  (full catalogue: 507 GPUs, 439 CPUs, 734 PC games, 488 mobile
  processors, 292 mobile GPUs, 368 phones, 328 mobile games,
  372 measured benchmarks)
- `assets/games/` — bundled PC game cover pictures
- `assets/mgames/` — bundled mobile game cover pictures
- `assets/hw/` — hardware family pictures
- `sitemap.xml` / `robots.txt` — helps Google find the site
- `README.md` — this guide
- `.nojekyll` — tells GitHub Pages to serve the files as-is

## Step 1 — Make the repository on GitHub

1. Go to https://github.com and sign in.
2. Click the **+** at the top right, then **New repository**.
3. Repository name: `frameindex`
4. Choose **Public**.
5. Do **not** tick "Add a README file".
6. Click **Create repository**.

## Step 2 — Upload the files (GitHub Desktop, easiest)

There are a few hundred cover pictures, so the desktop app is easier
than dragging files in the browser. No Terminal or commands needed.

1. Install GitHub Desktop from https://desktop.github.com and sign in
   with the same GitHub account.
2. In GitHub Desktop: **File → Clone repository**, pick `frameindex`,
   click **Clone**. Remember which folder it clones into.
3. Unzip this package on your computer.
4. Copy **everything inside the unzipped folder** (`index.html`,
   `assets`, `README.md`, `.nojekyll`, `sitemap.xml`, `robots.txt`) into the cloned `frameindex`
   folder. If asked, choose **Replace**.
5. Go back to GitHub Desktop. You will see a long list of new files —
   that is normal.
6. At the bottom left, type a summary like `FRAMEINDEX website`.
7. Click **Commit to main**, then **Push origin** at the top.

### Browser-only alternative

On the repository page click **uploading an existing file** (or
**Add file → Upload files**). GitHub only accepts about 100 files per
upload in the browser, so upload `index.html` + `README.md` first,
then upload the pictures inside `assets/games/`, `assets/hw/` and
`assets/mgames/` in
batches, keeping the same folder names. Click **Commit changes**
after each batch.

## Step 3 — Turn on GitHub Pages

1. Open your `frameindex` repository on github.com.
2. Click **Settings** (top of the repository).
3. In the left menu, click **Pages**.
4. Under **Build and deployment → Source**, choose
   **Deploy from a branch**.
5. Branch: `main`, folder: `/ (root)`. Click **Save**.
6. Wait 1–3 minutes, then refresh the Pages settings page. Your live
   link appears at the top:

   `https://YOUR-USERNAME.github.io/frameindex/`

## Updating later

Replace `index.html` (and any new pictures in `assets/`) in the
cloned folder, then in GitHub Desktop: **Commit to main** →
**Push origin**. The live site updates in a minute or two.

## Notes

- FPS numbers on the site are labelled estimates with range and
  confidence, not measured benchmarks.
- A few game covers load from Steam's image servers; the rest are
  bundled in `assets/games/`.
- Final Fantasy XVI and Wolfenstein II use designed tiles on purpose.


## FrameIndex AI (v8)

The switcher is now **PC Gaming | AI | Mobile Gaming**, with a floating
"Ask AI" assistant on every page. The AI answers from the FrameIndex
databases (measured benchmarks cited, FPS estimates labelled) through a free
Cloudflare Worker backend — the API key never lives in these files.

Until the backend is deployed, the AI honestly shows
"AI backend not connected yet". Deployment is a one-time, no-Terminal,
no-credit-card setup: see `DEPLOYMENT.md` in the separate
`frameindex-ai-backend.zip` package (free Gemini key → paste `worker.js`
into Cloudflare → paste the Worker URL into the config line at the top of
`ai.js` → push). Free for visitors: 10 AI messages/day per person.

**Important:** do not delete `googlead1af23590d3617a.html` from the
repository when updating — this package does not contain it, so copying the
package over your folder leaves Google verification untouched.
