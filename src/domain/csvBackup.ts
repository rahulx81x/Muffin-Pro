import type {
  RecipeConfig,
  RecipeInvestment,
  RecurringRule,
  SheetTabName,
  Transaction,
  TransactionType,
} from '@shared';
import {
  RECIPE_TAB_HEADERS,
  RULES_TAB_HEADERS,
  TAB_HEADERS,
  parseRecipeFromRows,
  parseRulesFromRows,
  parseSheetDate,
  sanitizeRecipe,
  serializeRecipeToRows,
  serializeRulesToRows,
  toIsoDate,
} from '@shared';

/* ── RFC 4180 CSV parser & serializer ──────────────────────────────────── */

function escapeCsvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(headers: readonly string[], rows: Record<string, unknown>[]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const cleaned = text.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i++;
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length === 0) return { headers: [], rows: [] };

  const headers = nonEmpty[0].map((h) => h.trim());
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < nonEmpty.length; i++) {
    const line = nonEmpty[i];
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = (line[idx] ?? '').trim();
    });
    rows.push(obj);
  }

  return { headers, rows };
}

/* ── Export helpers ────────────────────────────────────────────────────── */

export interface MuffinBackupPayload {
  version: 2;
  exportedAt: string;
  transactions: Transaction[];
  recipe: {
    openingBalance: number;
    investments: RecipeInvestment[];
    recurringRules: RecurringRule[];
  };
}

export function buildJsonBackup(
  transactions: Transaction[],
  recipe: RecipeConfig
): MuffinBackupPayload {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    transactions,
    recipe: {
      openingBalance: recipe.openingBalance,
      investments: recipe.investments,
      recurringRules: recipe.recurringRules || [],
    },
  };
}

export function buildCsvBundle(
  transactions: Transaction[],
  recipe: RecipeConfig
): Record<string, string> {
  const byTab: Record<SheetTabName, Record<string, unknown>[]> = {
    Income: [],
    Expense: [],
    Investment: [],
  };

  for (const tx of transactions) {
    const legacyId = tx.legacyRowId || tx.id;
    if (tx.type === 'income') {
      byTab.Income.push({
        Id: legacyId,
        Date: tx.date,
        Category: tx.category,
        Amount: tx.amount,
        Comment: tx.comment || '',
      });
    } else if (tx.type === 'expense') {
      byTab.Expense.push({
        Id: legacyId,
        Date: tx.date,
        Category: tx.category,
        Amount: tx.amount,
        Comment: tx.comment || '',
      });
    } else {
      byTab.Investment.push({
        Id: legacyId,
        Date: tx.date,
        Category: tx.category,
        Amount: tx.amount,
        'Investment Type': tx.investmentType || '',
        Comment: tx.comment || '',
      });
    }
  }

  const recipeRows = serializeRecipeToRows({
    openingBalance: recipe.openingBalance,
    investments: recipe.investments,
  });
  const ruleRows = serializeRulesToRows(recipe.recurringRules || []);

  return {
    'Income.csv': toCsv(TAB_HEADERS.Income, byTab.Income),
    'Expense.csv': toCsv(TAB_HEADERS.Expense, byTab.Expense),
    'Investment.csv': toCsv(TAB_HEADERS.Investment, byTab.Investment),
    'Recipe.csv': toCsv(
      RECIPE_TAB_HEADERS,
      recipeRows as unknown as Record<string, unknown>[]
    ),
    'Rules.csv': toCsv(
      RULES_TAB_HEADERS,
      ruleRows as unknown as Record<string, unknown>[]
    ),
  };
}

/* ── Import parsing ────────────────────────────────────────────────────── */

export type DetectedCsvKind = 'income' | 'expense' | 'investment' | 'recipe' | 'rules';

export function detectCsvKind(
  filename: string,
  headers: string[]
): DetectedCsvKind | null {
  const lowerName = filename.toLowerCase();
  const normHeaders = headers.map((h) => h.toLowerCase().trim());

  if (normHeaders.includes('dayofmonth') || normHeaders.includes('autoprompt') || lowerName.includes('rule')) {
    return 'rules';
  }
  if (
    lowerName.includes('recipe') ||
    (normHeaders.includes('type') && normHeaders.includes('amount') && !normHeaders.includes('date'))
  ) {
    return 'recipe';
  }
  if (
    lowerName.includes('invest') ||
    normHeaders.includes('investment type') ||
    normHeaders.includes('investmenttype')
  ) {
    return 'investment';
  }
  if (lowerName.includes('income') || lowerName.includes('credit')) {
    return 'income';
  }
  if (lowerName.includes('expense') || lowerName.includes('debit')) {
    return 'expense';
  }
  return null;
}

export interface ParsedTransactionImport {
  type: TransactionType;
  date: string;
  category: string;
  amount: number;
  investmentType?: string;
  comment: string;
  legacyRowId?: string;
  /** Original parent legacyRowId for linked P/L rows (`mfn_pl_<parent>`). */
  linkedLegacyParentId?: string;
}

export interface ParsedImportBundle {
  transactions: ParsedTransactionImport[];
  countsByType: {
    income: number;
    expense: number;
    investment: number;
  };
  rowsWithoutId: number;
  detectedTabs: string[];
  hasRecipe: boolean;
  openingBalance?: number;
  investments?: RecipeInvestment[];
  hasRules: boolean;
  rules?: RecurringRule[];
  skippedRows: number;
  warnings: string[];
}

export function createEmptyImportBundle(): ParsedImportBundle {
  return {
    transactions: [],
    countsByType: { income: 0, expense: 0, investment: 0 },
    rowsWithoutId: 0,
    detectedTabs: [],
    hasRecipe: false,
    hasRules: false,
    skippedRows: 0,
    warnings: [],
  };
}

export function mergeSheetIntoBundle(
  bundle: ParsedImportBundle,
  name: string,
  headers: string[],
  rows: Record<string, string>[]
): boolean {
  const kind = detectCsvKind(name, headers);
  if (!kind) return false;

  if (!bundle.detectedTabs.includes(name)) {
    bundle.detectedTabs.push(name);
  }

  if (kind === 'recipe') {
    const parsed = parseRecipeFromRows(rows);
    bundle.hasRecipe = true;
    bundle.openingBalance = parsed.openingBalance;
    bundle.investments = parsed.investments;
  } else if (kind === 'rules') {
    const rules = parseRulesFromRows(rows);
    bundle.hasRules = true;
    bundle.rules = rules;
  } else {
    const { items, skipped } = parseTransactionCsvRows(rows, kind);
    bundle.transactions.push(...items);
    bundle.countsByType[kind] += items.length;
    bundle.rowsWithoutId += items.filter((item) => !item.legacyRowId).length;
    bundle.skippedRows += skipped;
  }
  return true;
}

function getField(row: Record<string, string>, candidates: string[]): string {
  const lower = candidates.map((c) => c.toLowerCase());
  for (const [k, v] of Object.entries(row)) {
    if (lower.includes(k.toLowerCase().trim()) && v !== undefined && v.trim() !== '') {
      return v.trim();
    }
  }
  return '';
}

function parseAmount(raw: string): number {
  const cleaned = raw.replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

export function parseTransactionCsvRows(
  rows: Record<string, string>[],
  type: TransactionType
): { items: ParsedTransactionImport[]; skipped: number } {
  const items: ParsedTransactionImport[] = [];
  let skipped = 0;

  for (const row of rows) {
    const rawDate = getField(row, ['Date']);
    const rawAmount = getField(row, ['Amount']);
    const category = getField(row, ['Category']);
    const comment = getField(row, ['Comment', 'Notes', 'Note']);
    const investmentType =
      type === 'investment' ? getField(row, ['Investment Type', 'InvestmentType']) : '';
    const legacyRowId = getField(row, ['Id', 'ID', 'RowId']) || undefined;

    const date = parseSheetDate(rawDate);
    const amount = parseAmount(rawAmount);

    if (Number.isNaN(date.getTime()) || Number.isNaN(amount)) {
      skipped++;
      continue;
    }

    const linkedLegacyParentId =
      legacyRowId && legacyRowId.startsWith('mfn_pl_')
        ? legacyRowId.slice('mfn_pl_'.length)
        : undefined;

    items.push({
      type,
      date: toIsoDate(date),
      category: category || (type === 'income' ? 'Income' : type === 'investment' ? 'Investment' : 'Expense'),
      amount,
      investmentType: investmentType || undefined,
      comment,
      legacyRowId,
      linkedLegacyParentId,
    });
  }

  return { items, skipped };
}

export function parseImportFiles(
  files: Array<{ name: string; content: string }>
): ParsedImportBundle {
  const bundle = createEmptyImportBundle();

  for (const file of files) {
    const trimmed = file.content.trim();
    if (!trimmed) continue;

    // JSON backup support
    if (file.name.toLowerCase().endsWith('.json') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as Partial<MuffinBackupPayload>;
        if (Array.isArray(parsed.transactions)) {
          for (const tx of parsed.transactions) {
            const type: TransactionType =
              tx.type === 'income' || tx.type === 'investment' ? tx.type : 'expense';
            const date = parseSheetDate(tx.date);
            const amount = Number(tx.amount);
            if (Number.isNaN(date.getTime()) || !Number.isFinite(amount)) {
              bundle.skippedRows++;
              continue;
            }
            const legacyRowId = tx.legacyRowId || tx.id;
            bundle.transactions.push({
              type,
              date: toIsoDate(date),
              category: String(tx.category || '').trim() || 'Uncategorized',
              amount,
              investmentType: tx.investmentType || undefined,
              comment: String(tx.comment || ''),
              legacyRowId,
              linkedLegacyParentId: tx.linkedTransactionId
                ? parsed.transactions.find((p) => p.id === tx.linkedTransactionId)?.legacyRowId ||
                  tx.linkedTransactionId
                : legacyRowId && legacyRowId.startsWith('mfn_pl_')
                  ? legacyRowId.slice('mfn_pl_'.length)
                  : undefined,
            });
            bundle.countsByType[type]++;
            if (!legacyRowId) bundle.rowsWithoutId++;
          }
          if (!bundle.detectedTabs.includes('JSON Backup')) {
            bundle.detectedTabs.push('JSON Backup');
          }
        }
        if (parsed.recipe) {
          const safe = sanitizeRecipe(parsed.recipe);
          bundle.hasRecipe = true;
          bundle.openingBalance = safe.openingBalance;
          bundle.investments = safe.investments;
          if (safe.recurringRules && safe.recurringRules.length > 0) {
            bundle.hasRules = true;
            bundle.rules = safe.recurringRules;
          }
        }
        continue;
      } catch {
        bundle.warnings.push(`Could not parse JSON file "${file.name}".`);
        continue;
      }
    }

    // CSV file (Google Sheets tab export)
    const { headers, rows } = parseCsv(trimmed);
    const matched = mergeSheetIntoBundle(bundle, file.name, headers, rows);
    if (!matched) {
      bundle.warnings.push(
        `Could not detect sheet type for "${file.name}". Name it Income.csv, Expense.csv, Investment.csv, Recipe.csv, or Rules.csv.`
      );
    }
  }

  return bundle;
}

export async function parseXlsxFile(file: {
  name: string;
  buffer: ArrayBuffer;
}): Promise<ParsedImportBundle> {
  const { readXlsxWorkbook } = await import('./xlsxReader');
  const sheets = await readXlsxWorkbook(file.buffer);
  const bundle = createEmptyImportBundle();

  for (const sheet of sheets) {
    if (sheet.headers.length === 0) continue;
    const matched = mergeSheetIntoBundle(bundle, sheet.name, sheet.headers, sheet.rows);
    if (!matched) {
      bundle.warnings.push(`Ignored unrecognized tab "${sheet.name}".`);
    }
  }

  return bundle;
}

export function mergeImportBundles(bundles: ParsedImportBundle[]): ParsedImportBundle {
  const merged = createEmptyImportBundle();
  for (const b of bundles) {
    merged.transactions.push(...b.transactions);
    merged.countsByType.income += b.countsByType.income;
    merged.countsByType.expense += b.countsByType.expense;
    merged.countsByType.investment += b.countsByType.investment;
    merged.rowsWithoutId += b.rowsWithoutId;
    merged.skippedRows += b.skippedRows;
    merged.warnings.push(...b.warnings);
    for (const tab of b.detectedTabs) {
      if (!merged.detectedTabs.includes(tab)) merged.detectedTabs.push(tab);
    }
    if (b.hasRecipe) {
      merged.hasRecipe = true;
      merged.openingBalance = b.openingBalance;
      merged.investments = b.investments;
    }
    if (b.hasRules) {
      merged.hasRules = true;
      merged.rules = b.rules;
    }
  }
  return merged;
}
