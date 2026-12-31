import { useCallback, useMemo, useRef, useState } from 'react';
import type { Transaction } from '../domain/types';
import { createTransaction } from '../api/client';
import {
  calculateRecurringDueSummary,
  getRecurringRuleLogDate,
} from '../domain/recurring';
import { useRecipeConfig } from './useRecipeConfig';
import type { RecurringRule } from '@shared';

interface UseRecurringAutomationOptions {
  transactions?: Transaction[];
  onTransactionsCreated?: (transactions: Transaction[]) => void;
  onRefreshTransactions?: () => Promise<unknown>;
  onStatusMessage?: (message: string) => void;
  onError?: (message: string) => void;
}

function matchesExistingTransaction(
  rule: RecurringRule,
  logDate: string,
  transactions: Transaction[]
): boolean {
  const monthKey = logDate.slice(0, 7);
  const ruleCat = rule.category.toLowerCase().trim();

  return transactions.some((tx) => {
    if (tx.type !== rule.type) return false;
    if (Math.abs(tx.amount - rule.amount) > 0.01) return false;
    if (tx.date.slice(0, 7) !== monthKey) return false;
    return (tx.category || '').toLowerCase().trim() === ruleCat;
  });
}

export function useRecurringAutomation({
  transactions = [],
  onRefreshTransactions,
  onStatusMessage,
  onError,
}: UseRecurringAutomationOptions = {}) {
  const { recurringRules, markRulesLogged } = useRecipeConfig();
  const [logging, setLogging] = useState(false);
  const inFlightIdsRef = useRef<Set<string>>(new Set());
  const [sessionDismissedMonth, setSessionDismissedMonth] = useState<
    string | null
  >(null);

  const dueSummary = useMemo(
    () => calculateRecurringDueSummary(recurringRules),
    [recurringRules]
  );

  const isDismissed = sessionDismissedMonth === dueSummary.monthKey;

  const dismissBanner = useCallback(() => {
    setSessionDismissedMonth(dueSummary.monthKey);
  }, [dueSummary.monthKey]);

  const showBanner =
    !isDismissed &&
    dueSummary.dueItems.length > 0 &&
    dueSummary.dueItems.some((item) => item.autoPrompt !== false);

  const logSingleRule = useCallback(
    async (rule: RecurringRule): Promise<boolean> => {
      if (inFlightIdsRef.current.has(rule.id)) return false;
      inFlightIdsRef.current.add(rule.id);
      setLogging(true);
      try {
        const logDate = getRecurringRuleLogDate(rule);

        if (matchesExistingTransaction(rule, logDate, transactions)) {
          await markRulesLogged([rule.id], dueSummary.monthKey);
          onStatusMessage?.(`"${rule.name}" already logged for this month.`);
          return true;
        }

        await createTransaction({
          type: rule.type,
          date: logDate,
          category: rule.category,
          amount: rule.amount,
          investmentType:
            rule.type === 'investment'
              ? rule.investmentType || rule.category
              : undefined,
          comment: rule.comment || rule.name,
        });
        await markRulesLogged([rule.id], dueSummary.monthKey);
        if (onRefreshTransactions) {
          await onRefreshTransactions();
        }

        onStatusMessage?.(`Logged "${rule.name}" (${logDate})`);
        return true;
      } catch (err) {
        console.error('Failed to log recurring transaction:', err);
        onError?.(
          err instanceof Error ? err.message : `Failed to log "${rule.name}"`
        );
        return false;
      } finally {
        inFlightIdsRef.current.delete(rule.id);
        setLogging(false);
      }
    },
    [
      transactions,
      dueSummary.monthKey,
      markRulesLogged,
      onRefreshTransactions,
      onStatusMessage,
      onError,
    ]
  );

  const logAllDue = useCallback(async (): Promise<boolean> => {
    const due = dueSummary.dueItems;
    if (due.length === 0) return true;

    setLogging(true);
    const successfullyLoggedIds: string[] = [];
    let actuallyCreatedCount = 0;

    try {
      for (const rule of due) {
        const logDate = getRecurringRuleLogDate(rule);

        if (matchesExistingTransaction(rule, logDate, transactions)) {
          successfullyLoggedIds.push(rule.id);
          continue;
        }

        await createTransaction({
          type: rule.type,
          date: logDate,
          category: rule.category,
          amount: rule.amount,
          investmentType:
            rule.type === 'investment'
              ? rule.investmentType || rule.category
              : undefined,
          comment: rule.comment || rule.name,
        });
        successfullyLoggedIds.push(rule.id);
        actuallyCreatedCount++;
      }

      if (successfullyLoggedIds.length > 0) {
        await markRulesLogged(successfullyLoggedIds, dueSummary.monthKey);
      }

      if (onRefreshTransactions) {
        await onRefreshTransactions();
      }

      const skipped = successfullyLoggedIds.length - actuallyCreatedCount;
      const msg =
        skipped > 0
          ? `Logged ${actuallyCreatedCount} recurring item${actuallyCreatedCount === 1 ? '' : 's'} (${skipped} already existed).`
          : `Logged ${actuallyCreatedCount} recurring item${actuallyCreatedCount === 1 ? '' : 's'}.`;
      onStatusMessage?.(msg);
      return true;
    } catch (err) {
      console.error('Failed to batch log recurring transactions:', err);
      if (successfullyLoggedIds.length > 0) {
        try {
          await markRulesLogged(successfullyLoggedIds, dueSummary.monthKey);
        } catch {
          // ignore background update error
        }
      }
      onError?.(
        err instanceof Error
          ? err.message
          : 'Failed to log some recurring items.'
      );
      return false;
    } finally {
      setLogging(false);
    }
  }, [
    dueSummary.dueItems,
    dueSummary.monthKey,
    transactions,
    markRulesLogged,
    onRefreshTransactions,
    onStatusMessage,
    onError,
  ]);

  return {
    dueSummary,
    logging,
    showBanner,
    dismissBanner,
    logSingleRule,
    logAllDue,
  };
}
