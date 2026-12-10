# Release Brief for `mcode` — Deploy `v0.2`

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Authorization:** Founder has explicitly approved committing, pushing to `main`, tagging `v0.2`, and deploying this release.

---

## 1. Pre-Deploy Gate (Do Not Skip)

Confirm all 4 M2 review fixes are in place, then run:
```bash
npm run lint
npm run lint:functions
npm run build
```
All three commands must exit with code **0** before proceeding. Also verify `git branch --show-current` is `main`.

---

## 2. Version Bump (`0.2.0`)

- Update `"version": "0.1.0"` → `"version": "0.2.0"` in `package.json` (and matching top-level `"version"` in `package-lock.json`).

---

## 3. Commit, Push & Self-Verify (`scripts/publish.sh`)

1. Write `.release-message` in the repo root (do **not** leave it behind if untracked after commit — remove `.release-message` before tagging if `scripts/publish.sh` did not ignore it, or delete it and confirm `git status` is clean):
   ```text
   Release v0.2: M1 Unified CRM Entity Depot + Settlements Ledger & M2 Multi-Tenant Supabase Backend
   ```
   > Note: Because `scripts/publish.sh` runs `git add -A`, remove `.release-message` *after* reading or avoid committing `.release-message` by creating it in a clean commit or deleting `.release-message` only if you don't want it tracked; alternatively pass commit via `scripts/publish.sh` and clean up if needed. Even cleaner: check `.gitignore` — if `.release-message` is not gitignored, delete `.release-message` after `publish.sh` or use `git commit --amend`? **Never** amend or force-push (`scripts/publish.sh` forbids `--amend`). Simply leave `.release-message` out if not gitignored—`scripts/publish.sh` auto-generates a clean diff message when `.release-message` is absent, OR add `.release-message` to `.gitignore` first.

2. Run the repo's release script:
   ```bash
   bash scripts/publish.sh
   ```
   This runs `npm run lint` + `npm run build`, commits, pushes `origin main`, watches GitHub Actions, and verifies live bundles on both:
   - `https://oneup24.github.io/KOL-Dashboard/`
   - `https://kol-24.netlify.app/`

3. Create and push the annotated `v0.2` tag:
   ```bash
   git tag -a v0.2 -m "Release v0.2: M1 Unified CRM + M2 Multi-Tenant Supabase"
   git push origin v0.2
   ```

---

## 4. Live Supabase Rollout (If Supabase CLI & Project Are Linked)

If a Supabase project ref/credentials are linked in this environment:
1. Push schema & RLS migration:
   ```bash
   supabase db push
   ```
2. Deploy public Edge Functions (no JWT required on public KOL routes):
   ```bash
   supabase functions deploy public-campaign --no-verify-jwt
   supabase functions deploy public-apply --no-verify-jwt
   ```
3. Verify Netlify (`kol-24`) environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, or `VITE_DASHBOARD_CODE` if running in fallback mode) and smoke-test both `#/overview` and `#/c/<slug>` on `https://kol-24.netlify.app/`.

*(If Supabase CLI is not yet linked to a live project ref in this environment, do NOT guess credentials — complete Steps 1–3 cleanly in fallback mode and report that live Supabase linking/env vars are pending.)*

---

## 5. Report Back to Founder & `lead`

Include:
- Commit SHA & `v0.2` tag URL/confirmation
- `scripts/publish.sh` output summary (GitHub Pages + Netlify live status)
- Whether live Supabase migration/Edge Functions were deployed or if Netlify is currently running in fallback mode pending Supabase env vars.
