# UI Iterations — LegionOne Dashboard

Each UI pass ships under an explicit version name, and the running build shows
that name at the foot of the sidebar. The point is to make feedback precise:
"the spacing on UI v1 was too tight" identifies one build, not a vague era.

The app reads the current name from `UI_VERSION` in `src/data/dashboardMeta.ts`.

## Log

| Iteration | Date | Design focus | Key visual changes | Founder notes |
|---|---|---|---|---|
| **UI v1 — Executive Slate** | 2026-12-11 | Calm, high-whitespace canvas; hairline surfaces; tabular financial figures; zero dead chrome | Sidebar rebranded to LegionOne with a workspace subtitle and the dead Tools section removed; navigation regrouped into Overview / 01 · CRM / 02 · Commerce / 03 · Finance / System with micro-labels; "KOLs" renamed "CRM Directory"; UI version pill pinned to the sidebar foot; header given a translucent surface, the placeholder search box and bell removed, and Ultimate PA styled as the Obsidian +1 pill; StatCard / SectionCard / PageHeader moved to `border-slate-200/80` hairline surfaces without drop shadows; `tabular-nums` applied to KPI values and every money/quantity column in Commerce, Settlements and Cashflow; drawer made full-width below `sm` with a sticky Approve / Reject bar | _(pending review)_ |

## How to add the next iteration

1. Bump `UI_VERSION` in `src/data/dashboardMeta.ts` — for example
   `{ id: "UI v2", codename: "..." }`.
2. Add a row above with the date, what the pass was trying to fix, and the
   concrete visual changes.
3. Leave `Founder notes` empty until the build has been reviewed live.
