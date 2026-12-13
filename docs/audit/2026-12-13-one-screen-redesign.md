# One-screen redesign and numerical hierarchy — 2026-12-13

Branch `audit/2026-12-12-hardening`. Rollback point: tag `pre-onescreen-redesign-2026-12-13`.
Frontend presentation only: no business rules, calculations, API calls, permissions,
tenancy or validation were changed. Every figure shown comes from the same query as before.

## What was found (baseline, before any change)

Measured with a Playwright probe (`scratchpad/redesign/probe.cjs`) on a throwaway demo
database, every route at 1366×768, 1440×900, 1920×1080, 768×1024, 390×844 and 360×640.
For each page it records page height (including inner scroll areas) in screens, horizontal
overflow, and every label/figure pair: figure size ÷ label size and figure weight.

* **Figures barely larger than labels.** Dashboard: 19 of 36 figures at 13–15px under 11px
  labels. Loan detail, Accounting, Admin and Repayment had no figure clearly dominant
  (ratios 1.0–1.25).
* **Inconsistent amounts.** The same balance showed as `4000.00`, `46,038.47` or
  `Ksh 4,000.00` depending on the page; every page had its own formatter.
* **Long pages.** At 1366×768: audit logs 7.2 screens, branches 6.1, collateral 3.9,
  hierarchy 3.4, Customer 360 2.7, admin 2.4, guarantors 2.3, loan detail 2.0,
  approvals 1.7, dashboard 1.6, clients 1.6, roles 1.6. Cause: long tables grew the whole
  page instead of scrolling in place, tall headers, 50px menu rows, unbounded multi-selects.
* **Monitor Tool:** 3.9 screens at 1366×768; its main HQ vs franchise table started at
  1,082px (below the first screen) and around 4,000px on phones; 48px page title.
* **Shell:** 232px sidebar with chip-style quick actions and a large profile card; header
  actions as wide text buttons.

## Design system (shared, `frontend-next/src/index.css`)

| Token / class | Purpose |
|---|---|
| `--fig-hero` 32 · `--fig-xl` 26 · `--fig-lg` 22 · `--fig-md` 18 · `--fig-sm` 15 (phones step down to 26/22/19/16) | Figure sizes, weight 750, tabular numerals |
| `--label-fs` 10.5px, 650, uppercase, muted · `--caption-fs` 11.5px muted | Labels and captions stay secondary |
| `.stat`, `.stat__label/__value/__caption`, `.stat--hero/xl/lg/md/sm`, `.stat--good/warn/bad/info`, `.stat-tile`, `.stat-grid` | Label-over-figure blocks; one decision-critical figure per component gets the largest size |
| `.kv` (dt/dd) | Detail cards: muted label left, bold value right |
| `td.num`, `td.num-strong` | Right-aligned tabular numeric columns; one emphasised column |
| `.scroll-region`, `--scroll-region-offset` | Long lists scroll inside their own area on desktop with a sticky header row |
| `components/common/Stat.tsx` | React wrapper for the above (optional link) |
| `utils/numberFormatting.ts` | `formatMoney` (Ksh 1,234.56), `formatAmount`, `formatMoneyCompact`, `formatPercent`, `formatCount` |
| `components/common/Icons.tsx` | Small inline icons for compact header controls |

Page title size 24→22px; table row padding 8→6px; sidebar 232→212px.

## Applied

* **Shell:** sidebar narrower, quick actions in a 2×2 grid, shorter nav rows, 30px avatar.
  Header Notifications / Day mode / Profile / Search page are icon buttons with accessible
  names and tooltips; their text labels still show in the fold-out menu on narrow screens.
* **Dashboard** rebuilt to the reference layout: compact title bar, four headline figures,
  a one-line "Needs attention first" summary computed from the same figures, then a board:
  Portfolio Risk bars (ratio per bucket), Collections (coverage rail, due vs collected),
  Today, PAR breakdown (five buckets + four totals, with a plain-language ageing note derived
  from the bucket figures), Month to date (current book as the hero figure). Every tile keeps
  its link to the filtered report.
* **Loan detail:** outstanding balance is the lead figure, principal second; amounts use the
  shared format; 30 "Label: value" lines became key-value lists; actions moved beside the
  status badge.
* **Repayment:** balance is the lead figure; arrears and penalties as toned figures.
* **Approvals:** each pending loan leads with its principal figure; notes box two lines;
  tables scroll in place.
* **Admin:** user counts as figure tiles (toned for inactive / locked); multi-selects capped
  at about six visible options (scroll for the rest).
* **Roles:** assigned / active / permission counts shown as figures; denser cards.
* **Shared entity pages** (audit logs, collateral, guarantors, hierarchy, loan products,
  search, mobile money, profile): tables scroll in place with sticky headers, filters on one
  row, single-line cells (last column wraps), form grids of 4–5 fields per row, JSON detail
  cells capped at three lines (scrollable).
* **Lists using `DynamicTable`** (borrowers, loans, report tables): single-line rows,
  scroll in place with sticky header; slimmer page and list headers.
* **Branches:** all region tables share one scroll region with sticky region headings.
* **Customer 360:** workspace menu as a compact two-column list.
* **Figures mapped to the shared tokens** on Clients, Loans, Collections, Accounting,
  Statement intelligence, Stakeholder income / cash flow / capital, Performance reports,
  wizard summaries and report totals.
* **Monitor Tool** (`monitor/src/styles.css`): 236px sidebar with compact rows; hero reduced
  to a title bar with its chips and facts on one line; filters on one row; summary figures
  28px over 10.5px uppercase labels with tabular numerals; tighter ownership table; fixed
  420px minimum heights released; on phones the section menu is one horizontally scrolling
  row of pills instead of a tall list.

## Results (real measurements)

Probe run `final`: 31 routes × 6 viewports = 186 page loads on the demo database.
**Horizontal page overflow: 0 of 186.** Screens = page height ÷ viewport height (1.00 = fits).
"Weak pairs" = label/figure pairs where the figure is under 1.4× the label size or under
weight 650. Remaining weak pairs are mostly key-value detail rows (loan detail, dashboard
lists) and percentage badges, where the label and value are deliberately similar in size.

| Route | 1366 before → after | 390 before → after | weak pairs 1366 |
|---|---|---|---|
| /accounting | 1.0 → 1.0 | 1.06 → 1.03 | 4 → 0 |
| /admin | 2.35 → 2.2 | 2.82 → 2.62 | 4 → 0 |
| /admin/audit-logs | 7.2 → 1.0 | 8.23 → 3.22 | 0 → 0 |
| /admin/branches | 6.08 → 1.08 | 7.16 → 5.79 | 0 → 0 |
| /admin/hierarchy | 3.37 → 1.77 | 4.23 → 2.93 | 0 → 0 |
| /admin/roles | 1.55 → 1.48 | 3.0 → 2.93 | 0 → 0 |
| /admin/users | 1.0 → 1.0 | 1.39 → 1.35 | 0 → 0 |
| /approvals | 1.72 → 1.64 | 1.8 → 1.79 | 0 → 0 |
| /clients | 1.58 → 1.12 | 1.72 → 1.56 | 0 → 0 |
| /clients/:id | 2.73 → 2.11 | 4.56 → 3.44 | 5 → 5 |
| /clients/:id/edit | 1.0 → 1.0 | 1.44 → 1.44 | 0 → 0 |
| /clients/dormant | 1.0 → 1.0 | 1.0 → 1.0 | 0 → 0 |
| /clients/new | 1.0 → 1.0 | 1.12 → 1.12 | 0 → 0 |
| /clients/reallocation | 1.0 → 1.0 | 1.0 → 1.0 | 0 → 0 |
| /collateral-assets | 3.94 → 1.21 | 5.9 → 4.09 | 0 → 0 |
| /collections | 1.01 → 1.0 | 1.29 → 1.27 | 0 → 0 |
| /dashboard | 1.63 → 1.02 | 2.9 → 2.15 | 19 → 15 |
| /guarantors | 2.26 → 1.2 | 2.9 → 2.37 | 0 → 0 |
| /loans | 1.13 → 1.04 | 1.67 → 1.35 | 0 → 0 |
| /loans/:id | 2.01 → 1.93 | 3.07 → 2.92 | 3 → 15 |
| /loans/:id/repay | 1.0 → 1.0 | 1.0 → 1.0 | 1 → 0 |
| /loans/new | 1.18 → 1.15 | 1.71 → 1.69 | 3 → 3 |
| /loans/products | 1.45 → 1.18 | 2.69 → 2.26 | 0 → 0 |
| /mobile-money | 1.0 → 1.0 | 1.0 → 1.0 | 0 → 0 |
| /mobile-money/intelligence | 1.26 → 1.25 | 2.49 → 2.49 | 3 → 3 |
| /profile | 1.14 → 1.0 | 1.48 → 1.18 | 0 → 0 |
| /reports | 1.0 → 1.0 | 1.0 → 1.0 | 0 → 0 |
| /search | 1.0 → 1.0 | 1.0 → 1.0 | 0 → 0 |
| /stakeholders/capital | - → 1.0 | - → 1.23 | - → 0 |
| /stakeholders/cashflow | - → 1.54 | - → 2.07 | - → 4 |
| /stakeholders/income | - → 2.36 | - → 3.22 | - → 11 |

* 1366 pages<=1.25 screens: 23 / 31  max 2.36
* 1440 pages<=1.25 screens: 24 / 31  max 1.99
* 1920 pages<=1.25 screens: 26 / 31  max 1.64
* 768 pages<=1.25 screens: 17 / 31  max 4.18
* 390 pages<=1.25 screens: 10 / 31  max 5.79
* 360 pages<=1.25 screens: 6 / 31  max 7.73

The stakeholder pages were not in the baseline (the probe used wrong paths). Income was then
re-measured after its fix: 2.32 screens at 1366, 3.21 at 390.

Monitor Tool (`mon.cjs`, signed in as the CEO demo user, HQ vs Franchise page):

| Viewport | Screens before → after | HQ vs franchise table starts at (px) before → after |
|---|---|---|
| 1366×768 | 3.91 → 3.19 | 1082 → 641 |
| 1440×900 | 3.34 → 2.73 | 1082 → 641 |
| 1920×1080 | 2.70 → 2.20 | 1031 → 623 |
| 768×1024 | 6.59 → 3.74 | 3871 → 1055 |
| 390×844 | 8.45 → 4.86 | 4004 → 1275 |
| 360×640 | 11.38 → 6.55 | 3878 → 1300 |

Monitor page title 48px → 24.8px; summary figures 27.2px over 11.8px labels → 28px over
10.6px uppercase labels. No horizontal overflow at any viewport (an intermediate version
overflowed on tablets and phones; fixed before the final run).

### Defects found and fixed along the way

* Stakeholder income / cash-flow headline cards had a hard-coded near-white background, so in
  dark mode the headline total (e.g. "Total monthly income Ksh 4,038.47") was nearly
  invisible. They now use the theme surface.
* Garbled characters "Â·" in the income chart caption and stream rows replaced with "·".

### Commands run

```
# frontend-next
npx tsc -p tsconfig.app.json --noEmit      -> exit 0
npx eslint .                               -> exit 0, no findings
npm run build                              -> ✓ built in 10.84s
# monitor
npx tsc --noEmit -p .                      -> exit 0
npm run build                              -> ✓ built in 1.51s
# measurement (scratchpad, against a throwaway demo database)
node redesign/probe.cjs <playwright> <out> final "1366,1440,1920,768,390,360" "/"  -> done 186
node redesign/mon.cjs <playwright> <out> final2                                   -> 6 viewports
```

No backend code changed, so backend tests were not re-run for this change.

## Not done / follow-ups

* Light theme not screenshot-reviewed (uses the same tokens).
* Long tables on phones still scroll horizontally rather than switching to card layouts.
* `/stakeholders` has no index page (only its three sub-pages); this predates the redesign.
* The Monitor shows amounts without the "Ksh" prefix (unchanged; consistent within the Monitor).
* **Needs a business decision:** the stakeholder monthly income report closes the month at
  UTC midnight (`src/services/incomeTrackingService.ts`, `getUTCMonth`), while the rest of the
  system uses the Kenya business day. Payments made 00:00–03:00 EAT on the 1st count in the
  previous month. The page says so accurately; the cut-off was left unchanged.
* Pages still over 1.5 screens at 1366: stakeholder income (2.3, charts), admin (2.2, the
  create-user form), Customer 360 (2.1), loan detail (1.9), hierarchy (1.8), approvals (1.6),
  cash flow (1.5). Their length is detail rather than spacing; compressing further would mean
  hiding data behind tabs, which the brief rules out.
* Phones (390 / 360): many pages remain 2–6 screens, which is expected for vertical stacking;
  branches on phones (5.8) is the longest, since the scroll-in-place regions apply on desktop only.
