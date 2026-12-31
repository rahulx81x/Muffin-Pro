import type { User } from '@supabase/supabase-js';
import type {
  RecipeConfig,
  RecipeInvestment,
  RecurringRule,
  Transaction,
  TransactionType,
} from '@shared';
import { sanitizeRecipe, sanitizeRecurringRule } from '@shared';
import type { ParsedImportBundle } from '../domain/csvBackup';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export class AuthRequiredError extends Error {
  readonly code = 'unauthenticated' as const;

  constructor(message = 'Not signed in') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export interface AuthUser {
  sub: string;
  email: string;
  name: string;
  picture: string;
}

export type RecipePayload = RecipeConfig;

export interface AuthMeResponse {
  user: AuthUser;
  recipe: RecipePayload;
  showTour: boolean;
}

export interface SaveTransactionInput {
  id?: string;
  type: TransactionType;
  date: string;
  category: string;
  amount: number;
  investmentType?: string;
  comment: string;
  deductFromAllowance?: boolean;
  redemptionPL?: {
    type: 'profit' | 'loss';
    amount: number;
  } | null;
}

export interface SaveTransactionResult {
  transactionId: string;
  plAction: 'added' | 'updated' | 'flipped' | 'removed' | null;
  plType: 'profit' | 'loss' | null;
  transactions: Transaction[];
}

export interface ImportSummary {
  transactionsAdded: number;
  transactionsUpdated: number;
  linksRestored: number;
  recipeUpdated: boolean;
  rulesImported: number;
  skippedRows: number;
  warnings: string[];
}

/* ── Row mappers ───────────────────────────────────────────────────────── */

interface DbTransactionRow {
  id: string;
  type: TransactionType;
  date: string;
  category: string;
  amount: number | string;
  investment_type: string | null;
  comment: string | null;
  linked_transaction_id: string | null;
  legacy_row_id: string | null;
}

interface DbRecipeInvestmentRow {
  id: string;
  type: string;
  amount: number | string;
  sort_order: number;
}

interface DbRecurringRuleRow {
  id: string;
  name: string;
  type: TransactionType;
  category: string;
  amount: number | string;
  investment_type: string | null;
  day_of_month: number;
  comment: string | null;
  active: boolean;
  auto_prompt: boolean;
  last_logged_month: string | null;
  end_date: string | null;
  created_at: string;
}

function mapTransaction(row: DbTransactionRow): Transaction {
  return {
    id: row.id,
    type: row.type,
    date: String(row.date).slice(0, 10),
    category: row.category,
    amount: Number(row.amount),
    comment: row.comment ?? '',
    investmentType: row.investment_type || undefined,
    linkedTransactionId: row.linked_transaction_id || undefined,
    legacyRowId: row.legacy_row_id || undefined,
  };
}

function mapRecurringRule(row: DbRecurringRuleRow): RecurringRule {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    category: row.category,
    amount: Number(row.amount),
    investmentType: row.investment_type || undefined,
    dayOfMonth: Number(row.day_of_month),
    comment: row.comment || undefined,
    active: Boolean(row.active),
    autoPrompt: Boolean(row.auto_prompt),
    lastLoggedMonth: row.last_logged_month || undefined,
    endDate: row.end_date || undefined,
    createdAt: row.created_at,
  };
}

function mapAuthUser(user: User): AuthUser {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return {
    sub: user.id,
    email: user.email ?? '',
    name: String(meta.full_name ?? meta.name ?? user.email ?? ''),
    picture: String(meta.avatar_url ?? meta.picture ?? ''),
  };
}

function assertConfigured(): void {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
    );
  }
}

async function requireUser(): Promise<User> {
  assertConfigured();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new AuthRequiredError('Not signed in.');
  }
  return data.user;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ── Auth ──────────────────────────────────────────────────────────────── */

export async function signInWithGoogle(): Promise<void> {
  assertConfigured();
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}/`,
    },
  });
  if (error) {
    throw new Error(error.message || 'Could not start Google sign-in.');
  }
}

export async function logout(): Promise<void> {
  if (!isSupabaseConfigured) return;
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(error.message || 'Could not sign out.');
  }
}

export async function getMe(): Promise<AuthMeResponse | null> {
  if (!isSupabaseConfigured) return null;

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return null;

  const user = userData.user;

  // Fetch profile, initial investments, and recurring rules in parallel
  const [profileRes, invRes, rulesRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('opening_balance, tour_completed_at')
      .eq('id', user.id)
      .maybeSingle(),
    supabase
      .from('recipe_investments')
      .select('id, type, amount, sort_order')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('recurring_rules')
      .select(
        'id, name, type, category, amount, investment_type, day_of_month, comment, active, auto_prompt, last_logged_month, end_date, created_at'
      )
      .eq('user_id', user.id)
      .order('day_of_month', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);

  if (profileRes.error) throw new Error(profileRes.error.message);
  if (invRes.error) throw new Error(invRes.error.message);
  if (rulesRes.error) throw new Error(rulesRes.error.message);

  let profile = profileRes.data;
  if (!profile) {
    // Belt-and-suspenders if profile trigger ever missed an existing auth user
    const created = await supabase
      .from('profiles')
      .upsert({ id: user.id }, { onConflict: 'id' })
      .select('opening_balance, tour_completed_at')
      .single();
    if (created.error) throw new Error(created.error.message);
    profile = created.data;
  }

  const investments: RecipeInvestment[] = (
    (invRes.data ?? []) as DbRecipeInvestmentRow[]
  ).map((row) => ({
    id: row.id,
    type: row.type,
    amount: Number(row.amount),
  }));

  const recurringRules: RecurringRule[] = (
    (rulesRes.data ?? []) as DbRecurringRuleRow[]
  ).map(mapRecurringRule);

  const recipe = sanitizeRecipe({
    openingBalance: Number(profile.opening_balance ?? 0),
    investments,
    recurringRules,
  });

  return {
    user: mapAuthUser(user),
    recipe,
    showTour: !profile.tour_completed_at,
  };
}

export async function completeTour(): Promise<void> {
  const user = await requireUser();
  const { error } = await supabase
    .from('profiles')
    .upsert(
      { id: user.id, tour_completed_at: new Date().toISOString() },
      { onConflict: 'id' }
    );
  if (error) throw new Error(error.message);
}

/* ── Transactions ──────────────────────────────────────────────────────── */

const PAGE_SIZE = 1000;

export async function getTransactions(): Promise<Transaction[]> {
  await requireUser();
  const all: Transaction[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('transactions')
      .select(
        'id, type, date, category, amount, investment_type, comment, linked_transaction_id, legacy_row_id'
      )
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(error.message);

    const rows = (data ?? []) as DbTransactionRow[];
    for (const row of rows) {
      all.push(mapTransaction(row));
    }

    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return all;
}

export async function saveTransactionAtomic(
  input: SaveTransactionInput
): Promise<SaveTransactionResult> {
  await requireUser();

  const { data, error } = await supabase.rpc('save_transaction_atomic', {
    p_id: input.id ?? null,
    p_type: input.type,
    p_date: input.date,
    p_category: input.category,
    p_amount: input.amount,
    p_investment_type: input.type === 'investment' ? input.investmentType || null : null,
    p_comment: input.comment || '',
    p_deduct_from_allowance: Boolean(input.deductFromAllowance),
    p_pl_type: input.redemptionPL?.type ?? null,
    p_pl_amount: input.redemptionPL?.amount ?? null,
  });

  if (error) throw new Error(error.message);

  const payload = (data ?? {}) as {
    transactionId?: string;
    plAction?: SaveTransactionResult['plAction'];
    plType?: SaveTransactionResult['plType'];
  };

  const transactions = await getTransactions();

  return {
    transactionId: String(payload.transactionId ?? ''),
    plAction: payload.plAction ?? null,
    plType: payload.plType ?? null,
    transactions,
  };
}

export async function createTransaction(input: {
  type: TransactionType;
  date: string;
  category: string;
  amount: number;
  comment: string;
  investmentType?: string;
  linkedTransactionId?: string;
  legacyRowId?: string;
}): Promise<Transaction> {
  const user = await requireUser();

  const { data, error } = await supabase
    .from('transactions')
    .insert({
      user_id: user.id,
      type: input.type,
      date: input.date,
      category: input.category.trim(),
      amount: input.amount,
      investment_type:
        input.type === 'investment' ? input.investmentType?.trim() || null : null,
      comment: input.comment || '',
      linked_transaction_id: input.linkedTransactionId ?? null,
      legacy_row_id: input.legacyRowId ?? null,
    })
    .select(
      'id, type, date, category, amount, investment_type, comment, linked_transaction_id, legacy_row_id'
    )
    .single();

  if (error) throw new Error(error.message);
  return mapTransaction(data as DbTransactionRow);
}

export async function deleteTransaction(id: string): Promise<void> {
  await requireUser();
  const { error } = await supabase.from('transactions').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/* ── Recipe & Recurring Rules ──────────────────────────────────────────── */

/** Atomically saves opening balance and initial investments (never wipes on partial error). */
export async function saveRecipe(recipe: RecipePayload): Promise<RecipePayload> {
  await requireUser();
  const clean = sanitizeRecipe(recipe);

  const { error } = await supabase.rpc('replace_recipe_config', {
    p_opening_balance: clean.openingBalance,
    p_investments: clean.investments,
  });
  if (error) throw new Error(error.message);

  // Re-read canonical DB ids for investments while preserving current rules
  const { data: invData, error: invErr } = await supabase
    .from('recipe_investments')
    .select('id, type, amount, sort_order')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (invErr) throw new Error(invErr.message);

  const investments = ((invData ?? []) as DbRecipeInvestmentRow[]).map((r) => ({
    id: r.id,
    type: r.type,
    amount: Number(r.amount),
  }));

  return {
    openingBalance: clean.openingBalance,
    investments,
    recurringRules: clean.recurringRules ?? [],
  };
}

export async function upsertRecurringRule(rule: RecurringRule): Promise<RecurringRule> {
  const user = await requireUser();
  const clean = sanitizeRecurringRule(rule);
  if (!clean) throw new Error('Invalid recurring rule.');

  const rowPayload = {
    user_id: user.id,
    name: clean.name,
    type: clean.type,
    category: clean.category,
    amount: clean.amount,
    investment_type: clean.investmentType || null,
    day_of_month: clean.dayOfMonth,
    comment: clean.comment || null,
    active: clean.active,
    auto_prompt: clean.autoPrompt !== false,
    last_logged_month: clean.lastLoggedMonth || null,
    end_date: clean.endDate || null,
  };

  if (UUID_RE.test(clean.id)) {
    const { data, error } = await supabase
      .from('recurring_rules')
      .update(rowPayload)
      .eq('id', clean.id)
      .select(
        'id, name, type, category, amount, investment_type, day_of_month, comment, active, auto_prompt, last_logged_month, end_date, created_at'
      )
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (data) return mapRecurringRule(data as DbRecurringRuleRow);
  }

  const { data, error } = await supabase
    .from('recurring_rules')
    .insert({
      ...rowPayload,
      legacy_id: UUID_RE.test(clean.id) ? null : clean.id,
    })
    .select(
      'id, name, type, category, amount, investment_type, day_of_month, comment, active, auto_prompt, last_logged_month, end_date, created_at'
    )
    .single();

  if (error) throw new Error(error.message);
  return mapRecurringRule(data as DbRecurringRuleRow);
}

export async function deleteRecurringRule(id: string): Promise<void> {
  await requireUser();
  if (!UUID_RE.test(id)) return;
  const { error } = await supabase.from('recurring_rules').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function toggleRecurringRuleActive(
  id: string,
  active: boolean
): Promise<RecurringRule> {
  await requireUser();
  const { data, error } = await supabase
    .from('recurring_rules')
    .update({ active })
    .eq('id', id)
    .select(
      'id, name, type, category, amount, investment_type, day_of_month, comment, active, auto_prompt, last_logged_month, end_date, created_at'
    )
    .single();

  if (error) throw new Error(error.message);
  return mapRecurringRule(data as DbRecurringRuleRow);
}

export async function markRecurringRulesLogged(
  ids: string[],
  monthKey: string
): Promise<void> {
  await requireUser();
  const validIds = ids.filter((id) => UUID_RE.test(id));
  if (validIds.length === 0) return;

  const { error } = await supabase
    .from('recurring_rules')
    .update({ last_logged_month: monthKey })
    .in('id', validIds);

  if (error) throw new Error(error.message);
}

/* ── Backup & Google Sheets CSV Migration ──────────────────────────────── */

export async function importBackupBundle(
  bundle: ParsedImportBundle
): Promise<ImportSummary> {
  const user = await requireUser();
  const summary: ImportSummary = {
    transactionsAdded: 0,
    transactionsUpdated: 0,
    linksRestored: 0,
    recipeUpdated: false,
    rulesImported: 0,
    skippedRows: bundle.skippedRows,
    warnings: [...bundle.warnings],
  };

  // 1. Transactions (idempotent via legacy_row_id lookup)
  if (bundle.transactions.length > 0) {
    const existing = await getTransactions();
    const byLegacyId = new Map<string, string>();
    for (const tx of existing) {
      if (tx.legacyRowId) byLegacyId.set(tx.legacyRowId, tx.id);
      byLegacyId.set(tx.id, tx.id);
    }

    const toInsert: Array<{
      user_id: string;
      type: TransactionType;
      date: string;
      category: string;
      amount: number;
      investment_type: string | null;
      comment: string;
      legacy_row_id: string | null;
    }> = [];
    const toUpdate: Array<{
      id: string;
      payload: {
        type: TransactionType;
        date: string;
        category: string;
        amount: number;
        investment_type: string | null;
        comment: string;
      };
    }> = [];

    for (const item of bundle.transactions) {
      const existingId = item.legacyRowId
        ? byLegacyId.get(item.legacyRowId)
        : undefined;
      if (existingId) {
        toUpdate.push({
          id: existingId,
          payload: {
            type: item.type,
            date: item.date,
            category: item.category,
            amount: item.amount,
            investment_type:
              item.type === 'investment' ? item.investmentType || null : null,
            comment: item.comment || '',
          },
        });
      } else {
        toInsert.push({
          user_id: user.id,
          type: item.type,
          date: item.date,
          category: item.category,
          amount: item.amount,
          investment_type:
            item.type === 'investment' ? item.investmentType || null : null,
          comment: item.comment || '',
          legacy_row_id: item.legacyRowId || null,
        });
      }
    }

    // Chunked inserts
    const CHUNK = 200;
    for (let i = 0; i < toInsert.length; i += CHUNK) {
      const slice = toInsert.slice(i, i + CHUNK);
      const { data, error } = await supabase
        .from('transactions')
        .insert(slice)
        .select('id, legacy_row_id');
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as Array<{ id: string; legacy_row_id: string | null }>) {
        if (row.legacy_row_id) byLegacyId.set(row.legacy_row_id, row.id);
      }
      summary.transactionsAdded += slice.length;
    }

    // Updates
    for (const upd of toUpdate) {
      const { error } = await supabase
        .from('transactions')
        .update(upd.payload)
        .eq('id', upd.id);
      if (error) throw new Error(error.message);
      summary.transactionsUpdated++;
    }

    // Resolve redemption P/L links (mfn_pl_<parentId> or linkedTransactionId)
    for (const item of bundle.transactions) {
      if (!item.linkedLegacyParentId || !item.legacyRowId) continue;
      const childId = byLegacyId.get(item.legacyRowId);
      const parentId = byLegacyId.get(item.linkedLegacyParentId);
      if (childId && parentId && childId !== parentId) {
        const { error } = await supabase
          .from('transactions')
          .update({ linked_transaction_id: parentId })
          .eq('id', childId);
        if (!error) summary.linksRestored++;
      }
    }
  }

  // 2. Recipe (opening balance + initial investments)
  if (bundle.hasRecipe) {
    const { error } = await supabase.rpc('replace_recipe_config', {
      p_opening_balance: bundle.openingBalance ?? 0,
      p_investments: bundle.investments ?? [],
    });
    if (error) throw new Error(error.message);
    summary.recipeUpdated = true;
  }

  // 3. Recurring rules (idempotent replace via RPC)
  if (bundle.hasRules && bundle.rules) {
    const { error } = await supabase.rpc('replace_recurring_rules', {
      p_rules: bundle.rules,
    });
    if (error) throw new Error(error.message);
    summary.rulesImported = bundle.rules.length;
  }

  return summary;
}
