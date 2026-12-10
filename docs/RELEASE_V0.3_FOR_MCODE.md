# Release Brief for `mcode` — Deploy `v0.3` (GitHub Pages)

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Authorization:** Founder has explicitly approved committing, pushing to `main`, tagging `v0.3`, and deploying this release to GitHub Pages.

---

## 1. Pre-Deploy Gate (Do Not Skip)

Confirm M3 is clean on `main`, then run:
```bash
npm run lint
npm run lint:functions
npm run build
```
All three commands must exit with code **0**. Verify `git branch --show-current` is `main`.

---

## 2. Version Bump (`0.3.0`)

- Update `"version": "0.2.0"` → `"version": "0.3.0"` in `package.json` (and top-level `"version"` in `package-lock.json`).

---

## 3. Commit, Push & Self-Verify (`scripts/publish.sh`)

Run the repo's release script:
```bash
bash scripts/publish.sh
```

> **Note on Netlify:** `kol-24.netlify.app` is currently paused at its account billing credit limit (`Production deploys are paused`). If `scripts/publish.sh` prints a Netlify warning or fails specifically at Step 7 (`VERIFY NETLIFY`) **after** GitHub Pages already passed (`VERIFY_MARKER_COUNT > 0` on `https://oneup24.github.io/KOL-Dashboard/`), treat the GitHub Pages deployment as the active target for `v0.3` and report the exact GitHub Pages result (do **not** retry Netlify).

---

## 4. Tag & Push `v0.3`

```bash
git tag -a v0.3 -m "Release v0.3: M3 Operational Finance, AR/AP Ageing & 1-Way Xero Sync"
git push origin v0.3
```

---

## 5. Report Back

Report concisely:
- Commit SHA on `main`
- `v0.3` tag push confirmation
- GitHub Actions workflow URL + `https://oneup24.github.io/KOL-Dashboard/` live verification status.

**Stop before starting M4** until you begin `docs/BRIEF_FOR_MCODE_M4.md` in a clean tree.
