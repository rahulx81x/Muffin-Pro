/** Shared domain types used across the Muffin app. */

export type TransactionType = 'income' | 'expense' | 'investment';

export type SheetTabName = 'Income' | 'Expense' | 'Investment';

export type SheetRowData = {
  Id?: string;
  Date: string;
  Category: string;
  Amount: number | string;
  Comment?: string;
  'Investment Type'?: string;
};

export interface Transaction {
  id: string;
  date: string;
  category: string;
  type: TransactionType;
  amount: number;
  comment: string;
  investmentType?: string;
  /** References the parent redemption investment row for linked Profit/Loss entries. */
  linkedTransactionId?: string;
  /** Original Google Sheet Id preserved during CSV import for idempotent re-imports. */
  legacyRowId?: string;
}

export interface RecipeInvestment {
  id: string;
  type: string;
  amount: number;
}

export type RecurrenceType = 'income' | 'expense' | 'investment';

export interface RecurringRule {
  id: string;
  name: string;
  type: RecurrenceType;
  category: string;
  amount: number;
  investmentType?: string;
  dayOfMonth: number;
  comment?: string;
  active: boolean;
  autoPrompt?: boolean;
  lastLoggedMonth?: string;
  endDate?: string;
  createdAt: string;
}

export interface RecipeConfig {
  openingBalance: number;
  investments: RecipeInvestment[];
  recurringRules?: RecurringRule[];
}

export interface ExpectedRow {
  date?: string;
  category?: string;
  amount?: number | string;
}
