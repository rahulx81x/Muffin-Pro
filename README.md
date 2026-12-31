# Muffin Pro — Personal Finance PWA

**Muffin Pro** is a cozy, mobile-first personal finance Progressive Web App (with Capacitor Android packaging) built and maintained independently by **Rahul Gouri**. The installed app name is **Muffin Pro**; inside the UI it renders **Muffin** with a Supabase-inspired emerald bolt **PRO** badge (`ProBadge.tsx`).

Track credits, debits, investments, Provident Fund, starting balances (**Recipe**), and recurring SIP/bill rules in a **Supabase Postgres** database protected by **Row Level Security (RLS)** — with basic Google Sign-In (no Drive/Sheets access required) and built-in **`.xlsx` / `.csv` / `.json` import & backup**.

---

## Navigation & Views

The floating bottom navigation contains **4 tabs** plus a center **`+`** quick-add button:

1. **Home** — Greeting, MonthPicker, live KPIs (Liquid cash, Net worth, Month overview, Avg monthly savings), Investment Breakup, Provident Fund (display-only, excluded from net worth), lifetime totals, and drill-down charts.
2. **Insights** — Analytics hub with 2 sub-views: **Trends** (monthly bar charts + drill-down to Ledger) and **Categories** (SVG donut + ranked spend list). Includes the **Super Dashboard** PDF export FAB.
3. **Planner** — What-if scenario simulator with **Current Month** (real saved month + hypothetical entries) and **Blank** (100% in-memory sandbox) modes. Never writes back to Supabase.
4. **Ledger** — Searchable, date-grouped timeline with filters, swipe edit/delete actions, **Undo delete**, and a direct **Import (`.xlsx` / `.csv` / `.json`)** button.

Open your **Profile avatar menu** in the top header to access:
- **Settings** — Appearance (12 themes: 6 light + 6 dark, 7 display fonts), Amount Masking, Starting Balances (**Recipe**), Recurring Rules & SIPs, **Import / Backup**, Guides, Replay Tour, PWA Install, Privacy Policy, and Terms.
- Quick **Amounts Visible / Hidden** mask toggle.
- **Log out**.

---

## Data Model & Architecture

Muffin connects directly from the React SPA (and Capacitor Android WebView) to **Supabase** using `@supabase/supabase-js` and the public publishable key:

| Table | Purpose |
| --- | --- |
| `public.profiles` | `opening_balance`, `tour_completed_at` (auto-created by `private.handle_new_user()` trigger) |
| `public.transactions` | All `income`, `expense`, and `investment` rows, with optional `linked_transaction_id` (Redemption Profit/Loss) and `legacy_row_id` (idempotent Sheets import) |
| `public.recipe_investments` | Initial investment baselines (sorted via `sort_order`) |
| `public.recurring_rules` | Scheduled monthly rules (`day_of_month`, `active`, `auto_prompt`, `last_logged_month`, `end_date`) |

All tables have **RLS enabled**, `anon` revoked, and `authenticated` policies scoped to `(select auth.uid()) = user_id`.

### Atomic Database RPCs (`SECURITY INVOKER`)
- `public.save_transaction_atomic` — Creates/updates a transaction (including changing type), deducts from monthly *Allowance - Self* entries when toggled, and creates/updates/flips/removes linked Redemption P/L rows in one Postgres transaction.
- `public.replace_recipe_config` — Atomically updates `profiles.opening_balance` and replaces `recipe_investments`.
- `public.replace_recurring_rules` — Atomically replaces `recurring_rules` during full backup/CSV imports.

The canonical schema lives in [`supabase/migrations/20261231_init_muffin_schema.sql`](supabase/migrations/20261231_init_muffin_schema.sql).

---

## Migrating From Google Sheets (Import & Backup)

1. In Google Sheets, choose **File → Download → Microsoft Excel (.xlsx)** *(or export individual tabs as `.csv`: `Income.csv`, `Expense.csv`, `Investment.csv`, `Recipe.csv`, `Rules.csv`)*.
2. Open Muffin → **Ledger → Upload icon** *(or **Profile → Settings → Import / Backup**)*.
3. Select the `.xlsx` workbook (parsed client-side by the lazy-loaded zero-dependency [`src/domain/xlsxReader.ts`](src/domain/xlsxReader.ts)), preview detected tabs/counts/warnings, and click **Confirm Import**.
   - Excel serial dates and `DD/MM/YYYY` strings are automatically normalized (including `LastLoggedMonth` → `YYYY-MM` and `EndDate` → `YYYY-MM` / `YYYY-MM-DD`).
   - Rows with an `Id` column update in place on re-import (no duplicates).
   - Linked `mfn_pl_<id>` Profit/Loss rows are automatically reconnected via `linked_transaction_id`.
4. Export a **JSON snapshot** or **Google Sheets-compatible CSVs** anytime from **Profile → Settings → Import / Backup**.

Sample CSV templates remain in [`templates/`](templates/).

---

## Setup (Local & Production)

### 1. Create a Supabase Project
1. Create a free project in Supabase and apply [`supabase/migrations/20261231_init_muffin_schema.sql`](supabase/migrations/20261231_init_muffin_schema.sql).
2. In **Authentication → Sign In / Providers → Google**, enable Google Sign-In with your Google Cloud OAuth Web Client ID & Secret.
3. In Google Cloud Console → Credentials, add `https://<YOUR-PROJECT-REF>.supabase.co/auth/v1/callback` to **Authorized redirect URIs**. *(No Drive or Sheets scopes are needed!)*
4. In Supabase **Authentication → URL Configuration**:
   - **Site URL**: `https://muffin-pro.netlify.app` (or your deployed URL)
   - **Redirect URLs**: add `http://localhost:5173/**` and `https://<YOUR-SITE>/**`

### 2. Environment Variables
Copy `.env.example` to `.env` (and configure the same keys in Netlify):

```env
VITE_SUPABASE_URL=https://<YOUR-PROJECT-REF>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<YOUR-SB-PUBLISHABLE-KEY>
```

### 3. Run Locally & Build

```bash
npm install
npm run dev          # Vite dev server (http://localhost:5173)
npm run build        # tsc -b && vite build -> dist/
npm run preview      # Preview production build
```

### 4. Android APK (Capacitor)

```bash
npm run build:mobile      # Build web bundle and sync Capacitor Android
npm run build:apk:debug   # Build debug APK
```

`capacitor.config.ts` loads the deployed site with `*.supabase.co` and Google auth domains included in `allowNavigation`.

---

## Key Project Structure

```text
src/
  api/client.ts            # Supabase auth, paginated CRUD, atomic RPCs & backup import
  lib/supabase.ts          # Supabase client initialization
  domain/
    metrics.ts             # Financial KPI & monthly aggregation engine
    providentFund.ts       # PF/EPF/PPF exclusion helper
    recurring.ts           # Recurring schedule & month-end clamping
    evaluateAmount.ts      # Safe BODMAS + percent amount evaluator
    csvBackup.ts           # RFC 4180 CSV + JSON + workbook import/export
    xlsxReader.ts          # Zero-dependency lazy-loaded browser .xlsx parser
  hooks/
    useAuthSession.ts      # Supabase onAuthStateChange lifecycle
    useTransactions.ts     # Transaction state, delete & undo-restore
    useRecipeConfig.tsx    # Opening balance, initial investments & recurring rules
    useRecurringAutomation.ts
    usePlannerStore.ts     # localStorage what-if planner scratchpads
    useAppModals.ts
  features/
    auth/SignInScreen.tsx
    home/HomeView.tsx
    insights/InsightsView.tsx
    planner/PlannerView.tsx
    ledger/LedgerView.tsx
    ledger/ManageTransactionModal.tsx
    settings/
      HeaderMenu.tsx       # Profile avatar dropdown (Settings, Mask, Logout)
      SettingsView.tsx     # Account, themes, fonts, Recipe, Rules, Backup, Guides
      BackupModal.tsx      # .xlsx / .csv / .json import & export UI
      RecipeModal.tsx
      RecurringManagerModal.tsx
shared/                    # Shared types, date normalization & legacy CSV helpers
supabase/migrations/       # Version-controlled Postgres schema & RPCs
templates/                 # Sample Google Sheets-compatible CSV templates
public/                    # Static guides, privacy policy, terms & PWA icons
```

---

## Credits & Legal

Muffin is an independently developed personal software application created by **Rahul Gouri** — not a corporate organization or business entity.

- User Guide: [`public/guide.html`](public/guide.html)
- Privacy Policy: [`public/privacy.html`](public/privacy.html)
- Terms of Service: [`public/terms.html`](public/terms.html)
