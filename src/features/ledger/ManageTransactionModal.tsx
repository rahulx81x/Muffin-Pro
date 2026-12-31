import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';
import {
  AuthRequiredError,
  saveTransactionAtomic,
  type SaveTransactionResult,
} from '../../api/client';
import { backdropVariants, popoverVariants, springSoft } from '../../lib/motion';
import type { Transaction, TransactionType } from '../../domain/types';
import { FocusTrap } from '../../components/atoms/FocusTrap';
import {
  TransactionForm,
  type TransactionFormData,
} from '../../components/molecules/TransactionForm';
import { SoftButton } from '../../components/ui/SoftButton';

export interface ManageSuccessPayload {
  result: SaveTransactionResult;
  didLogPL: boolean;
  plType?: 'profit' | 'loss';
  plAction?: 'added' | 'updated' | 'flipped' | 'removed';
  category: string;
  txType: TransactionType;
  isRedemption: boolean;
}

interface ManageTransactionModalProps {
  open: boolean;
  mode: 'add' | 'edit';
  transaction?: Transaction | null;
  linkedPlTransaction?: Transaction | null;
  transactions?: Transaction[];
  investmentTypeOptions?: string[];
  onClose: () => void;
  onSuccess: (payload: ManageSuccessPayload) => Promise<void> | void;
}

const closeBtnClass =
  'inline-flex min-h-11 min-w-11 h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-canvas/90 text-text-secondary shadow-warm-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50';

export function ManageTransactionModal({
  open,
  mode,
  transaction,
  linkedPlTransaction,
  transactions = [],
  investmentTypeOptions = [],
  onClose,
  onSuccess,
}: ManageTransactionModalProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedLinkedPlTx = useMemo(() => {
    if (linkedPlTransaction !== undefined) return linkedPlTransaction;
    if (
      mode !== 'edit' ||
      !transaction?.id ||
      transaction.type !== 'investment' ||
      transaction.amount >= 0
    ) {
      return null;
    }
    return (
      transactions.find((tx) => tx.linkedTransactionId === transaction.id) ??
      null
    );
  }, [linkedPlTransaction, mode, transaction, transactions]);

  const initialValues = useMemo(() => {
    if (mode === 'edit' && transaction) {
      return {
        date: transaction.date,
        type: transaction.type,
        category: transaction.category,
        amountText: String(transaction.amount),
        comment: transaction.comment || '',
        investmentType: transaction.investmentType || '',
        redemptionPL: resolvedLinkedPlTx
          ? {
              type:
                resolvedLinkedPlTx.type === 'income'
                  ? ('profit' as const)
                  : ('loss' as const),
              amount: Math.abs(resolvedLinkedPlTx.amount),
            }
          : null,
      };
    }
    return undefined;
  }, [mode, transaction, resolvedLinkedPlTx]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  async function handleFormSubmit(formData: TransactionFormData) {
    setSaving(true);
    setError(null);

    const isInvestment = formData.type === 'investment';
    const isRedemption = isInvestment && formData.amount < 0;

    try {
      if (mode === 'edit' && !transaction?.id) {
        throw new Error('Missing transaction data.');
      }

      const result = await saveTransactionAtomic({
        id: mode === 'edit' ? transaction?.id : undefined,
        type: formData.type,
        date: formData.date,
        category: formData.category,
        amount: formData.amount,
        investmentType: isInvestment ? formData.investmentType : undefined,
        comment: formData.comment,
        deductFromAllowance:
          mode === 'add' &&
          formData.type === 'expense' &&
          Boolean(formData.deductFromAllowance),
        redemptionPL:
          isRedemption && formData.redemptionPL && formData.redemptionPL.amount > 0
            ? formData.redemptionPL
            : null,
      });

      const didLogPL =
        result.plAction === 'added' ||
        result.plAction === 'updated' ||
        result.plAction === 'flipped';

      await onSuccess({
        result,
        didLogPL,
        plType: result.plType ?? undefined,
        plAction: result.plAction ?? undefined,
        category: formData.category.trim(),
        txType: formData.type,
        isRedemption,
      });
      onClose();
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setError('Session expired — please sign in again.');
        return;
      }
      console.error('Failed to save transaction', err);
      setError(
        err instanceof Error ? err.message : 'Could not save transaction.'
      );
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-end justify-center px-4 pb-6 sm:items-center sm:pb-0">
          <motion.button
            type="button"
            variants={backdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 bg-black/50"
            aria-label="Dismiss transaction dialog"
            onClick={onClose}
            disabled={saving}
          />

          <FocusTrap active={open}>
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="manage-tx-title"
              variants={popoverVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={springSoft}
              className="relative z-10 max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-t-3xl rounded-b-2xl border border-border bg-surface-strong p-5 shadow-elevate sm:rounded-2xl"
            >
              <div className="mx-auto -mt-1 mb-3 h-1.5 w-12 shrink-0 rounded-full bg-border/80 sm:hidden" />

              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-wider text-text-muted">
                    {mode === 'add' ? 'New' : 'Edit'}
                  </p>
                  <h2
                    id="manage-tx-title"
                    className="mt-1 font-display text-base font-bold text-text"
                  >
                    {mode === 'add' ? 'Add transaction' : 'Edit transaction'}
                  </h2>
                </div>
                <SoftButton
                  onClick={onClose}
                  disabled={saving}
                  className={closeBtnClass}
                  aria-label="Close"
                >
                  <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </SoftButton>
              </div>

              <div className="mt-4">
                <TransactionForm
                  key={
                    transaction
                      ? `${transaction.id}_${resolvedLinkedPlTx?.id ?? 'nopl'}`
                      : 'new-tx'
                  }
                  initialValues={initialValues}
                  transactions={transactions}
                  investmentTypeOptions={investmentTypeOptions}
                  submitLabel={mode === 'add' ? 'Add transaction' : 'Save changes'}
                  cancelLabel="Cancel"
                  onCancel={onClose}
                  onSubmit={handleFormSubmit}
                  busy={saving}
                  externalError={error}
                  layout="modal"
                  showAllowanceDeduct={mode === 'add'}
                />
              </div>
            </motion.div>
          </FocusTrap>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
