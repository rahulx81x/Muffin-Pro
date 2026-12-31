import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AuthMeResponse } from '../api/client';
import {
  AuthRequiredError,
  createTransaction,
  deleteTransaction,
  getTransactions,
} from '../api/client';
import type { StatusMessage } from './useAuthSession';
import type { Transaction } from '../domain/types';

type SetAuth = React.Dispatch<React.SetStateAction<AuthMeResponse | null>>;

interface UseTransactionsOptions {
  ready: boolean;
  setAuth: SetAuth;
  setStatusMessage: (message: StatusMessage | null) => void;
}

export function useTransactions({
  ready,
  setAuth,
  setStatusMessage,
}: UseTransactionsOptions) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);

  const ledgerTransactions = useMemo(
    () => [...transactions].sort((a, b) => b.date.localeCompare(a.date)),
    [transactions]
  );

  const applyAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof AuthRequiredError) {
        setAuth(null);
        setStatusMessage(
          err.message || 'Your session has expired. Please sign in again.'
        );
        return true;
      }
      return false;
    },
    [setAuth, setStatusMessage]
  );

  const refreshTransactions = useCallback(async () => {
    setError(null);
    try {
      const next = await getTransactions();
      setTransactions(next);
      return next;
    } catch (err) {
      if (applyAuthError(err)) throw err;
      console.error('Error loading transactions', err);
      setError(
        "Couldn't load your transactions. Showing overview with configured starting balances."
      );
      setTransactions([]);
      throw err;
    }
  }, [applyAuthError]);

  const applyTransactions = useCallback((next: Transaction[]) => {
    setTransactions(next);
    setError(null);
  }, []);

  useEffect(() => {
    if (!ready) {
      setTransactions([]);
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadFinances() {
      setLoading(true);
      setError(null);
      try {
        const next = await getTransactions();
        if (cancelled) return;
        setTransactions(next);
      } catch (err) {
        if (cancelled) return;
        if (applyAuthError(err)) return;
        console.error('Error loading transactions', err);
        setError(
          "Couldn't load your transactions. Showing overview with configured starting balances."
        );
        setTransactions([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadFinances();
    return () => {
      cancelled = true;
    };
  }, [ready, applyAuthError]);

  const executeDelete = useCallback(
    async (tx: Transaction) => {
      setMutating(true);
      setError(null);
      try {
        await deleteTransaction(tx.id);
        setTransactions((prev) => prev.filter((item) => item.id !== tx.id));

        const trimmed = tx.category?.trim();
        const catLabel = trimmed
          ? trimmed.length > 24
            ? `“${trimmed.slice(0, 23)}…”`
            : `“${trimmed}”`
          : '';
        const isRedeem = tx.type === 'investment' && tx.amount < 0;
        const typeName =
          tx.type === 'investment'
            ? isRedeem
              ? 'Redemption'
              : 'Investment'
            : tx.type === 'income'
              ? 'Income'
              : 'Expense';

        const deleteText = catLabel
          ? `${typeName} ${catLabel} deleted.`
          : `${typeName} deleted.`;
        const restoreText = catLabel
          ? `${typeName} ${catLabel} restored. ✓`
          : `${typeName} restored. ✓`;

        setStatusMessage({
          text: deleteText,
          type: 'warning',
          undoFn: async () => {
            try {
              setMutating(true);
              await createTransaction({
                type: tx.type,
                date: tx.date,
                category: tx.category,
                amount: tx.amount,
                comment: tx.comment || '',
                investmentType: tx.investmentType,
                linkedTransactionId: tx.linkedTransactionId,
                legacyRowId: tx.legacyRowId,
              });
              await refreshTransactions();
              setStatusMessage({
                text: restoreText,
                type: 'success',
              });
            } catch (err) {
              console.error('Failed to undo delete', err);
              setError('Could not restore transaction.');
            } finally {
              setMutating(false);
            }
          },
        });
        return true;
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          setAuth(null);
          setStatusMessage('Signed out — please sign in again.');
          return false;
        }
        console.error('Failed to delete transaction', err);
        setError(
          err instanceof Error ? err.message : 'Could not delete transaction.'
        );
        return false;
      } finally {
        setMutating(false);
      }
    },
    [refreshTransactions, setAuth, setStatusMessage]
  );

  return {
    transactions,
    setTransactions,
    ledgerTransactions,
    loading,
    error,
    setError,
    mutating,
    setMutating,
    refreshTransactions,
    applyTransactions,
    executeDelete,
    applyAuthError,
  };
}
