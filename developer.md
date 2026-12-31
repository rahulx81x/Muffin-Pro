# Muffin Pro — Developer Knowledge Transfer (KT) Document

> **Project Identity**: **Muffin Pro** (UI wordmark: **Muffin** + emerald bolt `ProBadge.tsx`) is an independently developed personal software application created by **Rahul Gouri**, hosted at `https://muffin-pro.netlify.app`. It is an independent developer project, NOT an enterprise or corporate organization. All documentation, privacy policies, and terms reflect this independent developer identity.

---

## 1. Architecture Overview (Supabase v2)

As of December 2026, Muffin migrated from Google Sheets + Netlify Blobs + Netlify Functions to **Supabase Postgres + Supabase Auth + Row Level Security (RLS)** (direct client architecture).

```mermaid
flowchart TB
    subgraph Client ["Client (Web PWA / Capacitor Android)"]
        UI["React 19 + TypeScript SPA"]
        LocalStorage[("Browser localStorage")]
        Importer["xlsxReader.ts / csvBackup.ts"]
    end

    subgraph Supabase ["Supabase (ap-south-1)"]
        Auth["Supabase Auth (Google OAuth)"]
        RLS["Postgres RLS (auth.uid() = user_id)"]
        DB[("Postgres Tables + Atomic RPCs")]
    end

    UI -->|"signInWithOAuth / getUser"| Auth
    UI -->|"supabase-js (publishable key)"| RLS
    RLS --> DB
    Importer -->|"idempotent upsert / RPC"| RLS
    UI --> LocalStorage
```

### Core Principles
1. **Strict Per-User Isolation**: Every table in `public` has RLS enabled, all privileges revoked from `anon`/`public`, and policies restricted `TO authenticated` using `(select auth.uid()) = user_id`.
2. **No Sensitive Google Scopes**: Google OAuth requests only basic identity (`openid email profile`) via Supabase Auth — no Google Drive or Google Sheets scopes, and no 7-day Testing-mode refresh-token expiry.
3. **Atomic Multi-Row Writes**: Complex operations (type changes, *Allowance - Self* deductions, linked Redemption P/L rows, Recipe updates, recurring rule imports) execute inside `SECURITY INVOKER` Postgres RPCs.
4. **Full Data Portability**: Users can upload a full `.xlsx` workbook, individual `.csv` tabs, or a `.json` backup via a zero-dependency browser parser, and export JSON/CSV anytime.
5. **Client-Side Derived Metrics**: `buildFinancialMetrics()` computes Net Worth, liquid balance, savings rates, Provident Fund totals, and monthly trends purely in TypeScript (`src/domain/metrics.ts`).

---

## 2. Database Schema & RPCs

Canonical migration: [`supabase/migrations/20261231_init_muffin_schema.sql`](supabase/migrations/20261231_init_muffin_schema.sql)

### Tables
- **`public.profiles`**: `id` (`uuid` PK → `auth.users`), `opening_balance` (`numeric(14,2)`), `tour_completed_at` (`timestamptz`), timestamps. Auto-created by `private.handle_new_user()` trigger (`SECURITY DEFINER`, `EXECUTE` revoked from public/anon/authenticated).
- **`public.transactions`**: `id` (`uuid` PK), `user_id`, `type` (`'income' | 'expense' | 'investment'`), `date` (`date`), `category`, `amount` (`numeric(14,2)`), `investment_type`, `comment`, `linked_transaction_id` (self-FK `ON DELETE SET NULL`), `legacy_row_id` (partial unique index per user).
- **`public.recipe_investments`**: `id` (`uuid` PK), `user_id`, `type`, `amount` (`>= 0`), `legacy_id`, `sort_order`.
- **`public.recurring_rules`**: `id` (`uuid` PK), `user_id`, `name`, `type`, `category`, `amount`, `investment_type`, `day_of_month` (`1..31`), `comment`, `active`, `auto_prompt`, `last_logged_month` (`^\d{4}-\d{2}$`), `end_date` (`^\d{4}-\d{2}(-\d{2})?$`), `legacy_id`.

### Atomic RPCs (`SECURITY INVOKER`, `search_path = ''`)
- **`save_transaction_atomic(...)`**: Insert or update a transaction (including changing `type`), optionally deduct from matching monthly *Allowance - Self* expense rows (`'allowanceself'`, `'allowance'`, `'selfallowance'`), and atomically add/update/flip/remove a linked Redemption Profit/Loss row.
- **`replace_recipe_config(p_opening_balance, p_investments)`**: Upserts `profiles.opening_balance` and replaces `recipe_investments` inside one transaction.
- **`replace_recurring_rules(p_rules)`**: Replaces a user's `recurring_rules` cleanly during full backup/CSV imports.

> **Supabase Advisor Status**: Security advisors return 0 lints/warnings.

---

## 3. Navigation Structure

- **Bottom Nav (`FloatingNav.tsx`)**:
  1. `home` — Home KPIs & MonthPicker
  2. `insights` — Insights (**Trends** & **Categories** sub-tabs + SuperDashboard PDF FAB)
  3. Center **`+`** button — Opens `ManageTransactionModal` in add mode
  4. `planner` — Standalone `PlannerView` (Current Month / Blank in-memory modes)
  5. `ledger` — `LedgerView` (search, filters, swipe edit/delete, **Import** button)
- **Header Profile Menu (`HeaderMenu.tsx`)**:
  - **Settings** (opens `SettingsView`, `activeTab === 'settings'`)
  - **Amounts Visible / Hidden** mask toggle
  - **Log out**

---

## 4. Key Modules & Hooks

| File | Responsibility |
| --- | --- |
| `src/lib/supabase.ts` | Creates Supabase client from `VITE_SUPABASE_URL` & `VITE_SUPABASE_PUBLISHABLE_KEY` (with `isSupabaseConfigured` guard) |
| `src/api/client.ts` | Auth helpers, paginated `getTransactions()` (1,000-row pages), `saveTransactionAtomic`, per-row recurring rule CRUD, `importBackupBundle` |
| `src/hooks/useAuthSession.ts` | Bootstraps auth via `getMe()` and subscribes to `supabase.auth.onAuthStateChange` |
| `src/hooks/useTransactions.ts` | Loads transactions, manages optimistic/refresh updates, delete + undo-restore (preserving `linkedTransactionId` & `legacyRowId`) |
| `src/hooks/useRecipeConfig.tsx` | Local cache synced via `useSyncExternalStore`; persists Recipe atomically and recurring rules per row |
| `src/hooks/useRecurringAutomation.ts` | Evaluates due rules (month-end clamping, duplicate detection) and logs directly to Supabase |
| `src/domain/xlsxReader.ts` | Zero-dependency lazy-loaded browser `.xlsx` reader (ZIP Central Directory + `DecompressionStream('deflate-raw')` + `DOMParser`) |
| `src/domain/csvBackup.ts` | RFC 4180 CSV parser/serializer, JSON backup snapshot builder, workbook tab detector (`Income`, `Expense`, `Investment`, `Recipe`, `Rules`) |
| `src/features/settings/BackupModal.tsx` | Import preview (tab badges, per-type counts, missing-`Id` warning) + JSON/CSV export (web download & Capacitor Share) |

---

## 5. Import Gotchas & Edge Cases

- **Google Sheets Date Serials**: Google Sheets exports month strings like `2026-12` as Excel serial numbers (e.g., `46357`) inside `.xlsx`. `shared/sheets.ts` (`parseRulesFromRows`) normalizes `LastLoggedMonth` → `YYYY-MM`, `EndDate` → `YYYY-MM` or `YYYY-MM-DD`, and `CreatedAt` → ISO string via `parseSheetDate`.
- **Partial Unique Indexes**: `idx_transactions_user_legacy_row_id` and `idx_recurring_rules_user_legacy_id` are partial (`WHERE legacy_row_id IS NOT NULL`), so `importBackupBundle` resolves existing rows via an in-memory `legacy_row_id -> id` map instead of PostgREST `on_conflict`.
- **Modal Reset Effect**: In `BackupModal.tsx`, resetting state must live in a `useEffect(..., [open])` separate from the Escape-key listener (`[open, busy, onClose]`) so `setBusy(true/false)` never wipes preview/summary/error state.
- **Workbox Caching**: `vite.config.ts` marks `*.supabase.co/(rest|auth)/` as `NetworkOnly` so API/auth requests are never cached stale.
- **Capacitor Android**: `capacitor.config.ts` includes `*.supabase.co` in `allowNavigation` so OAuth redirects work properly inside the Android WebView.

---

## 6. Environment & Build Commands

Required `.env` / Netlify environment variables:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY` *(or fallback `VITE_SUPABASE_ANON_KEY`)*

Commands:
- `npm run dev` — Starts Vite (`http://localhost:5173`)
- `npm run build` — Runs `tsc -b && vite build` (output: `dist/`)
- `npm run build:mobile` — Builds web bundle and runs `cap sync android`
- `npm run build:apk:debug` — Builds Android debug APK

> **Supabase Free-Tier Note**: Free projects pause after 7 days of inactivity. Resume anytime from the Supabase Dashboard if needed.
