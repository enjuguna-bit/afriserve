# UI density & mobile responsiveness pass — 2026-12-13

Branch `audit/2026-12-12-hardening`. Frontend styling and layout only. No business logic,
API, permission, tenancy, schema or calculation changes.

## Global causes found

| Cause | Where | Effect |
|---|---|---|
| No base font size, no type or spacing scale | `src/index.css` | Body text at the 16px browser default; every page chose its own sizes (457 px and rem font sizes) |
| Bare `h1` used the browser default of 2em | many page heroes | Page titles of 28–38px |
| Global `input/select/textarea` padding 11×14px and `button` 10×16px, radius 12px | `src/index.css` | 42–46px controls everywhere |
| Header was a floating card with a second row of actions | `components/layout/Header.module.css` | 145px tall on desktop; about 390px on phones (every action wrapped) |
| Table cell padding between 10px and 14×18px | 17 stylesheets | Tall rows |
| Light-theme gradient end-stops inside dark cards | Collections, LoanDetail and DynamicTable error card | Pale wash over cards; text nearly unreadable (existed before this pass) |
| Invalid `background: var(--surface-soft)beb` | EntityPage, Accounting, CapitalTransactions | Warning badges had no background |

## Design tokens (`src/index.css`)

- **Type:** `--fs-xs` 11, `--fs-sm` 12, `--fs-base` 13, `--fs-md` 14 (body), `--fs-lg` 15 (card), `--fs-xl` 17 (section), `--fs-2xl` 20, `--fs-3xl` 24 (page h1), `--fs-4xl` 28 (hero KPI).
- **Spacing:** `--sp-1` to `--sp-8` = 4, 6, 8, 10, 12, 16, 20, 24px.
- **Radius:** `--radius-sm/md/lg/xl` = 6, 8, 10, 12px.
- **Controls:** `--control-h` 34px (40px on touch or ≤640px); `--control-h-sm` 28px (34px on touch).
- **Tables:** `--table-cell-py` 8px, `--table-cell-px` 12px (10px on phones).
- **Shell:** `--sidebar-w` 232px.
- **Phones (≤640px):** the larger sizes step down (24 → 21, 20 → 18). Inputs use 16px text so iOS doesn't zoom on focus.
- **Focus:** a visible focus ring on links, `[tabindex]` and `summary`, in addition to the existing ring on form controls.

## Applied

- **Token codemod** (scratchpad script, idempotent, re-run safe): every hard-coded font size, padding, margin, gap and radius in the CSS modules now maps to the tokens; `min-height` values of 36–52px became `var(--control-h)`.
  - Exceptions: hairlines under 4px, pills (radius 999px) and anything already using `calc`/`clamp`/`var` are left alone.
  - Asymmetric paddings that reserve room for icons or select arrows were restored after review.
- **Header:** a single sticky row about 52px tall, with a hamburger menu button (`aria-label` and `aria-expanded`) and the page title inline. At ≤1100px the secondary actions fold behind a **More** button, which closes again after navigation.
- **Sidebar and shell:**
  - The sidebar is sticky on desktop.
  - At ≤900px it is a drawer that closes after any route change, on Escape and on backdrop tap, and locks page scroll while open.
  - A shell rule lets page sections shrink, so wide content scrolls inside its own box.
- **Dashboard:**
  - Compact KPI tiles; two per row on tablets and phones instead of one.
  - Smaller section headers, and the explanatory paragraph under "Needs attention first" removed.
- **Reports:**
  - Audience & Scope and Report Configuration sit side by side at ≥1200px.
  - Labels are captions inside each field.
  - The description shares a row with **Generate View**, which is full width on phones.
  - Fixed the corrupted `Generating…` label.
- **Tables:** one cell-padding token everywhere; header cells don't wrap. Admin, users, branches and loan-detail tables scroll horizontally on ≤900px.
- **Cards and modals:**
  - Detail cards pack their rows to the top instead of spreading them across a stretched card.
  - The empty-state art is at 60%.
  - The capital-transactions modal now caps its height and scrolls.
- **Branches:** the redundant "No manager assigned" line under the "Unassigned" picker is hidden; the "Current: name" line is kept.

## Verification (real results)

Throwaway demo backend (`.runtime/ui-demo/seed.ts`, fresh SQLite file) seeded with 10 clients and 8 loans in mixed states, plus Vite on port 5199.

- **Overflow probe** (Playwright: elements past the right edge of the viewport and not inside a scroll container), 31 routes: **0 offenders at 360×640, 390×844, 430×932, 768×1024, 1366×768 and 1920×1080** after the fixes.
  - Before the fixes it found clipping on Customer 360, Loan detail, Admin, Users and Branches at 390px, and on the Admin create form at 768px.
- **Document height** (390×844, before → after):

  | Page | Before | After |
  |---|---|---|
  | Dashboard | 3510 | 2396 |
  | Loans | 1503 | 1429 |

- **Reports at 1366×768:** filters, summary figures and the start of the result table all show in the first screen.
- **Mobile navigation test (390px):** passed.
  - The drawer is hidden at first (`left -330`) and opens on the menu button (`aria-expanded` toggles).
  - It closes on Escape, on backdrop tap and after navigating to /collections; page scroll is locked while it's open and restored after.
  - **More** reveals the actions and they close after navigating to /profile. The header is 53px tall.
- **Reports generate at 360px and 1366px:** the API returned 200 and the results rendered. Export buttons are 40px tall on phone and 34px on desktop, within the viewport, with no horizontal scroll.
- **Frontend checks:** `npx tsc -p tsconfig.app.json --noEmit` exit 0; `npx eslint .` exit 0; `npm run build` exit 0.

## Not done / follow-ups

- The light theme was not screenshot-reviewed in this pass. It uses the same tokens, but several pages hard-code dark gradients.
- Long tables scroll horizontally on phones rather than switching to a card layout.
- The e2e specs (audit item 12) still need rewriting before they can cover these screens.
