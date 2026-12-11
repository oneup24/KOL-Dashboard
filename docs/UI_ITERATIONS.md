# UI Iterations — LegionOne Dashboard

Each UI pass ships under an explicit version name, and the running build shows
that name at the foot of the sidebar. The point is to make feedback precise:
"the spacing on UI v1 was too tight" identifies one build, not a vague era.

The app reads the current name from `UI_VERSION` in `src/data/dashboardMeta.ts`.

## Log

| Iteration | Date | Design focus | Key visual changes | Founder notes |
|---|---|---|---|---|
| **UI v1 — Executive Slate** | 2026-12-11 | Calm, high-whitespace canvas; hairline surfaces; tabular financial figures; zero dead chrome | Sidebar rebranded to LegionOne with a workspace subtitle and the dead Tools section removed; navigation regrouped into Overview / 01 · CRM / 02 · Commerce / 03 · Finance / System with micro-labels; "KOLs" renamed "CRM Directory"; UI version pill pinned to the sidebar foot; header given a translucent surface, the placeholder search box and bell removed, and Ultimate PA styled as the Obsidian +1 pill; StatCard / SectionCard / PageHeader moved to `border-slate-200/80` hairline surfaces without drop shadows; `tabular-nums` applied to KPI values and every money/quantity column in Commerce, Settlements and Cashflow; drawer made full-width below `sm` with a sticky Approve / Reject bar | 6-slide review, 2026-12-11: **(1)** tab title still read "FX Creations — KOL Dashboard" and there was no favicon; **(2)** the Overview opened on vanity KPIs (Total Reach 2.4M, Engagement Rate, Campaign ROI, Total Spend) instead of decisions; **(3)** the CRM directory was one page with an in-page KOLs/Clients/Suppliers/Staff tab bar — wanted four separate sidebar entries so each could carry its own layout and RBAC toggle; **(4)** Applications should leave the sidebar while its route and campaign-level links stay alive; **(5)** Campaigns should become its own cross-department group — KOL Campaigns, Sales Campaigns, plus Supplier Seasonal and HR Hiring as future pools — with Sales Campaigns able to take a pitch deck URL and pull CRM clients into a pool; **(6)** the palette needed a single Action Blue (#0066cc) for active states and CTAs, with Obsidian reserved for Ultimate PA alone |
| **UI v2 — Ramp Clarity** | 2026-12-11 | Ramp / Apple minimal light; Action Blue for focus, Obsidian for Ultimate PA only; decisions before dashboards | Tab title and meta description now read LegionOne, with a new `public/favicon.svg` (Action Blue `L1` mark) for the browser tab; the four vanity KPI cards are gone and the Overview is split into **Boss Action Center** (net cashflow, pending approvals, overdue AR, low-stock SKUs, a one-click approve list, WhatsApp chase and restock alerts) and **Business Pulse** (cash in vs out, cashflow ageing and category breakdown, KOL campaign and sales campaign progress); the CRM directory is now four separate routes — `/crm/clients`, `/crm/suppliers`, `/crm/kols`, `/crm/staff` — each with its own tailored columns (Open AR, Open AP, monthly payout) and no in-page tab bar; Applications is out of the sidebar with its route intact; Campaigns is its own group with KOL Campaigns and Sales Campaigns live and Supplier Seasonal / HR Hiring reserved; active sidebar items and primary CTAs use Action Blue `#0066cc`, obsidian stays on Ultimate PA only | _(pending review)_ |

## How to add the next iteration

1. Bump `UI_VERSION` in `src/data/dashboardMeta.ts` — for example
   `{ id: "UI v3", codename: "..." }`.
2. Add a row above with the date, what the pass was trying to fix, and the
   concrete visual changes.
3. Leave `Founder notes` empty until the build has been reviewed live.
