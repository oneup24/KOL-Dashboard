# Engineering Brief for `mcode` — Milestone 5 / `UI v1 — Executive Slate`

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**UI Iteration Name:** **`UI v1 — Executive Slate`**  
**Stop Condition:** Run `npm run lint`, `npm run lint:functions`, and `npm run build`, verify all exit with code **0**, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective & Iteration System

Begin our trial-and-error UI/UX polish cycle with **`UI v1 — Executive Slate`**. Every UI iteration has an explicit version name (`UI v1`, `UI v2`, etc.) shown subtly inside the app and tracked in `docs/UI_ITERATIONS.md`, so the founder can review live builds and give targeted feedback on each named UI version.

**CRITICAL BOUNDARY:** This milestone is **100% pure frontend UI/UX**. Do **NOT** modify `supabase/`, contexts, business rules, or state machines. Keep all existing M1–M4 functionality intact.

---

## 2. Design Thesis (`UI v1 — Executive Slate`)

Benchmark against **Ramp / Rippling / Apple editorial restraint** (matching `legion-www`):
- **Calm, High-Whitespace Canvas:** `bg-slate-50/70` page background, crisp `bg-white` surfaces with subtle `border border-slate-200/80` hairline borders, **no heavy drop shadows** on cards.
- **Disciplined Palette:** Neutral slate typography (`text-slate-900` primary, `text-slate-500` muted), **Action Blue (`#0066cc`)** strictly for key focus/accent cues, and **Obsidian (`bg-slate-900 text-white`)** for active navigation and the **`+1 Ultimate PA`** spotlight control.
- **Tabular Financial Typography:** Enforce `tabular-nums` on every HK\$ figure, KPI metric, and ageing bucket so columns align vertically.
- **Zero Dead Chrome:** Remove placeholder brand text (`"FX Creations"`) and non-functional dummy buttons/icons.

---

## 3. Exact Implementation Scope

### A. Version Badge & Iteration Log
1. **`src/data/dashboardMeta.ts`:**
   - Export `export const UI_VERSION = { id: "UI v1", codename: "Executive Slate" } as const;` (alongside existing `navItems`).
   - Update `navItems` label for `kols` from `"KOLs"` to `"CRM Directory"`.
2. **`docs/UI_ITERATIONS.md`:**
   - Create a concise changelog table logging **`UI v1 — Executive Slate`** (date, design focus, key visual changes, and an empty `Founder Notes` row ready for review comments).

### B. Rebrand & Regroup Sidebar (`src/components/layout/Sidebar.tsx`)
1. Replace the hardcoded `"FX"` / `"Creations"` logo block with a clean **LegionOne** brand mark (`L1` or geometric mark using `lucide-react` / clean typographic badge + `"LegionOne"` title + active workspace name subtitle if available, or `"3+1 Operations"` fallback).
2. **Remove the dead `"Tools"` section** (`Watchlist` and `Export Data` buttons that have no `onClick`).
3. **Regroup `navItems` into the 3+1 Architecture** with subtle section micro-labels (`text-[11px] font-semibold uppercase tracking-wider text-slate-400`):
   - **Overview** (`overview`)
   - **01 · CRM** (`kols` → `"CRM Directory"`, `campaigns`, `applications` with unread badge)
   - **02 · Commerce** (`commerce`)
   - **03 · Finance** (`settlements`, `reports`)
   - **System** (`settings`)
4. Add a subtle, non-intrusive **UI version pill** pinned at the bottom of the sidebar (`UI v1 · Executive Slate` in `text-[11px] text-slate-400 border border-slate-200/80 rounded-md px-2.5 py-1.5 bg-slate-50`).

### C. Header & `+1 Ultimate PA` Entry (`src/components/layout/Header.tsx`)
1. Update `titleMap["/kols"]` from `"KOL Database"` to `"CRM Directory"`.
2. Give the sticky top bar a crisp translucent surface (`bg-white/90 backdrop-blur-sm border-b border-slate-200/80`).
3. Make the **`Ultimate PA`** button (`Sparkles` icon) clearly stand out as the overarching `+1` boss action (`bg-slate-900 hover:bg-slate-800 text-white rounded-full px-3.5 py-1.5 text-xs font-medium`), while keeping `SyncIndicator` and workspace controls clean and compact.
4. Remove or clean up any non-functional decorative header buttons (e.g., unwired search bar or dead bell button if they perform no action) so every clickable control in the header does real work.

### D. Shared Primitives & Financial Readability (`src/index.css`, `StatCard.tsx`, `SectionCard.tsx`, `PageHeader.tsx`)
1. Refine `StatCard.tsx`, `SectionCard.tsx`, and `PageHeader.tsx`:
   - Consistent `rounded-xl border border-slate-200/80 bg-white` surface treatment (minimal/no `shadow-sm` bloat).
   - Add `tabular-nums` to KPI values in `StatCard` and monetary cells in `CashflowSection.tsx`, `SettlementsPage.tsx`, and `CommercePage.tsx`.
2. Ensure clean spacing rhythm across `OverviewPage.tsx`, `SettlementsPage.tsx`, `CommercePage.tsx`, and `KolsPage.tsx` without altering any data logic.

### E. Mobile (`390px`) Boss Viewport Pass
Verify zero horizontal page overflow at `390px` width:
- Ensure all data tables (`SettlementsPage`, `CommercePage`, `KolsPage` / `EntityDirectory`) are wrapped in `overflow-x-auto`.
- Ensure filter pills, header actions, and `PageHeader` action buttons wrap cleanly (`flex-wrap gap-2`) on small screens.
- Ensure `UltimatePADrawer.tsx` fits cleanly on `390px` mobile (`w-full sm:max-w-lg`) with sticky/accessible Approve & Reject buttons.

### F. Public Route Isolation
- Leave `src/pages/public/`, `src/components/public/`, and `PublicLayout.tsx` untouched and completely isolated from dashboard state.

---

## 4. Verification & Handoff

Before reporting completion to `lead`, verify:
1. `npm run lint`, `npm run lint:functions`, and `npm run build` all exit with code **0**.
2. Zero `"FX Creations"` branding remains in `Sidebar.tsx` or `Header.tsx`.
3. `UI v1 · Executive Slate` badge renders from `UI_VERSION` in `dashboardMeta.ts`, and `docs/UI_ITERATIONS.md` is created.
4. `PublicLayout` / `src/pages/public/` isolation remains intact.
5. Report changed files and exact lint/build outputs.
