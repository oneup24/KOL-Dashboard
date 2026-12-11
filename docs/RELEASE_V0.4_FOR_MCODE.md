# Release Brief for `mcode` — Deploy `v0.4` (GitHub Pages)

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Authorization:** Founder has explicitly approved committing, pushing to `main`, tagging `v0.4`, and deploying this release to GitHub Pages.

---

## 1. Pre-Deploy Gate (Do Not Skip)

Confirm M4 is clean on `main`, then run:
```bash
npm run lint
npm run lint:functions
npm run build
```
All three commands must exit with code **0**. Verify `git branch --show-current` is `main`.

---

## 2. Version Bump (`0.4.0`)

- Update `"version": "0.3.0"` → `"version": "0.4.0"` in `package.json` (and top-level `"version"` in `package-lock.json`).

---

## 3. Commit, Push & Self-Verify (`scripts/publish.sh`)

Run the repo's release script:
```bash
bash scripts/publish.sh
```

> **Note on Netlify:** `kol-24.netlify.app` is paused at its billing credit limit. Ignore any Netlify credit-limit failure/warning once GitHub Pages (`https://oneup24.github.io/KOL-Dashboard/`) has passed live verification.

---

## 4. Tag & Push `v0.4`

```bash
git tag -a v0.4 -m "Release v0.4: M4 Commerce Pillar & Ultimate PA Cross-Pillar AI Drawer"
git push origin v0.4
```

---

## 5. Report Back

Report concisely:
- Commit SHA on `main`
- `v0.4` tag push confirmation
- GitHub Actions workflow URL + `https://oneup24.github.io/KOL-Dashboard/` live verification status.

**Stop before starting M5 (`UI v1 — Executive Slate`)** so the tree stays clean between `v0.4` and M5.
