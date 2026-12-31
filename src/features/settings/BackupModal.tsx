import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileJson,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  importBackupBundle,
  type ImportSummary,
} from '../../api/client';
import {
  buildCsvBundle,
  buildJsonBackup,
  mergeImportBundles,
  parseImportFiles,
  parseXlsxFile,
  type ParsedImportBundle,
} from '../../domain/csvBackup';
import type { Transaction } from '../../domain/types';
import { useRecipeConfig } from '../../hooks/useRecipeConfig';
import {
  backdropVariants,
  popoverVariants,
  springSoft,
} from '../../lib/motion';
import { FocusTrap } from '../../components/atoms/FocusTrap';
import { SoftButton } from '../../components/ui/SoftButton';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  transactions: Transaction[];
  onImported: () => Promise<void>;
}

async function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const written = await Filesystem.writeFile({
      path: filename,
      data: btoa(unescape(encodeURIComponent(content))),
      directory: Directory.Cache,
    });
    await Share.share({
      title: filename,
      url: written.uri,
      dialogTitle: `Save ${filename}`,
    });
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupModal({
  open,
  onClose,
  transactions,
  onImported,
}: BackupModalProps) {
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { config } = useRecipeConfig();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<ParsedImportBundle | null>(null);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setPreview(null);
    setSelectedNames([]);
    setSummary(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  async function handleExportJson() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const payload = buildJsonBackup(transactions, config);
      await downloadTextFile(
        `muffin-backup-${today}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8'
      );
      setNotice(`Exported JSON backup (${transactions.length} transactions).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportCsvs() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const bundle = buildCsvBundle(transactions, config);
      const entries = Object.entries(bundle);
      for (const [name, csv] of entries) {
        await downloadTextFile(name, csv, 'text/csv;charset=utf-8');
        if (!Capacitor.isNativePlatform()) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      setNotice(
        `Exported ${entries.length} Google Sheets-compatible CSV files.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setNotice(null);
    setSummary(null);
    setBusy(true);
    try {
      const fileArr = Array.from(fileList);
      const textFiles: Array<{ name: string; content: string }> = [];
      const xlsxBundles: ParsedImportBundle[] = [];

      for (const file of fileArr) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.xlsx')) {
          const buffer = await file.arrayBuffer();
          xlsxBundles.push(await parseXlsxFile({ name: file.name, buffer }));
        } else {
          textFiles.push({ name: file.name, content: await file.text() });
        }
      }

      const bundles: ParsedImportBundle[] = [...xlsxBundles];
      if (textFiles.length > 0) {
        bundles.push(parseImportFiles(textFiles));
      }

      const merged =
        bundles.length === 1 ? bundles[0] : mergeImportBundles(bundles);

      if (
        merged.transactions.length === 0 &&
        !merged.hasRecipe &&
        !merged.hasRules
      ) {
        setError(
          merged.warnings[0] ||
            'No recognizable Muffin tabs (Income, Expense, Investment, Recipe, Rules) or transactions found.'
        );
        setPreview(null);
        setSelectedNames([]);
        return;
      }

      setSelectedNames(fileArr.map((f) => f.name));
      setPreview(merged);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not read selected file(s).'
      );
      setPreview(null);
      setSelectedNames([]);
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleConfirmImport() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importBackupBundle(preview);
      setSummary(result);
      setPreview(null);
      setSelectedNames([]);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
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
            aria-label="Dismiss import and backup dialog"
            onClick={onClose}
            disabled={busy}
          />

          <FocusTrap active={open}>
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              variants={popoverVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={springSoft}
              className="relative z-10 max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl rounded-b-2xl border border-border bg-surface-strong p-5 shadow-elevate sm:rounded-2xl"
            >
              <div className="mx-auto -mt-1 mb-3 h-1.5 w-12 shrink-0 rounded-full bg-border/80 sm:hidden" />

              <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <Database className="h-5 w-5" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                      Migration &amp; Backup
                    </p>
                    <h2
                      id={titleId}
                      className="font-display text-base font-bold text-text"
                    >
                      Import Sheet &amp; Backup
                    </h2>
                  </div>
                </div>
                <SoftButton
                  onClick={onClose}
                  disabled={busy}
                  className="inline-flex min-h-11 min-w-11 h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-canvas text-text-secondary shadow-warm-sm"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </SoftButton>
              </div>

              <div className="mt-4 space-y-4">
                {error && (
                  <p
                    role="alert"
                    className="rounded-xl border border-amber-200/80 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    {error}
                  </p>
                )}

                {notice && (
                  <p className="rounded-xl border border-emerald-200/80 bg-emerald-50/90 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                    {notice}
                  </p>
                )}

                {/* Import Section (First — primary action for sheet migration) */}
                <div className="space-y-2.5 rounded-2xl border border-primary/25 bg-primary/5 p-3.5">
                  <div className="flex items-center gap-2">
                    <Upload className="h-4 w-4 text-primary" />
                    <h3 className="text-xs font-bold text-text">
                      Import Existing Sheet
                    </h3>
                  </div>
                  <p className="text-[11px] leading-relaxed text-text-secondary">
                    In Google Sheets, go to <strong>File &rarr; Download &rarr; Microsoft Excel (.xlsx)</strong> and upload that single file here. Muffin reads all tabs (<code>Income</code>, <code>Expense</code>, <code>Investment</code>, <code>Recipe</code>, <code>Rules</code>) automatically.
                  </p>
                  <p className="text-[11px] leading-relaxed text-text-muted">
                    You can also upload individual <code>.csv</code> tab files or a Muffin <code>.json</code> backup. Matching IDs update in place instead of duplicating.
                  </p>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.csv,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,application/json"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleFilesSelected(e.target.files)}
                  />

                  <SoftButton
                    disabled={busy}
                    onClick={() => {
                      if (fileInputRef.current) {
                        fileInputRef.current.value = '';
                        fileInputRef.current.click();
                      }
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-primary/60 bg-canvas px-3 py-3 text-xs font-semibold text-primary hover:bg-primary/10"
                    glow={false}
                  >
                    <Upload className="h-4 w-4" />
                    {busy ? 'Reading file…' : 'Upload .xlsx, .csv, or .json'}
                  </SoftButton>

                  {preview && (
                    <div className="space-y-2.5 rounded-xl border border-border bg-canvas p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-text">Preview before importing</p>
                        {selectedNames.length > 0 && (
                          <span className="truncate text-[10px] font-medium text-text-muted max-w-[55%]">
                            {selectedNames.join(', ')}
                          </span>
                        )}
                      </div>

                      {preview.detectedTabs.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {preview.detectedTabs.map((tab) => (
                            <span
                              key={tab}
                              className="rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary"
                            >
                              {tab}
                            </span>
                          ))}
                        </div>
                      )}

                      <ul className="space-y-1 text-[11px] text-text-secondary">
                        <li>
                          Transactions:{' '}
                          <strong className="text-text">
                            {preview.transactions.length}
                          </strong>{' '}
                          <span className="text-text-muted">
                            (Income: {preview.countsByType.income}, Expense:{' '}
                            {preview.countsByType.expense}, Investment:{' '}
                            {preview.countsByType.investment})
                          </span>
                        </li>
                        {preview.hasRecipe && (
                          <li>
                            Recipe baseline:{' '}
                            <strong className="text-text">
                              Opening balance ₹
                              {(preview.openingBalance ?? 0).toLocaleString('en-IN')} +{' '}
                              {preview.investments?.length ?? 0} initial investment
                              {(preview.investments?.length ?? 0) === 1 ? '' : 's'}
                            </strong>{' '}
                            <span className="text-text-muted">(replaces current)</span>
                          </li>
                        )}
                        {preview.hasRules && (
                          <li>
                            Recurring rules:{' '}
                            <strong className="text-text">
                              {preview.rules?.length ?? 0}
                            </strong>{' '}
                            <span className="text-text-muted">(replaces current)</span>
                          </li>
                        )}
                        {preview.skippedRows > 0 && (
                          <li className="text-amber-700 dark:text-amber-300">
                            Skipped invalid rows: {preview.skippedRows}
                          </li>
                        )}
                      </ul>

                      {preview.rowsWithoutId > 0 && (
                        <div className="flex items-start gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50/80 p-2 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            {preview.rowsWithoutId} row
                            {preview.rowsWithoutId === 1 ? '' : 's'} have no{' '}
                            <code>Id</code> column, so re-uploading the same file later
                            could add duplicates.
                          </span>
                        </div>
                      )}

                      {preview.warnings.length > 0 && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          {preview.warnings.join(' ')}
                        </p>
                      )}

                      <div className="flex gap-2 pt-1">
                        <SoftButton
                          disabled={busy}
                          onClick={() => {
                            setPreview(null);
                            setSelectedNames([]);
                          }}
                          className="flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-text"
                          glow={false}
                        >
                          Cancel
                        </SoftButton>
                        <SoftButton
                          disabled={busy}
                          onClick={() => void handleConfirmImport()}
                          className="flex-1 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-glow"
                        >
                          {busy ? 'Importing…' : 'Confirm Import'}
                        </SoftButton>
                      </div>
                    </div>
                  )}

                  {summary && (
                    <div className="flex items-start gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/90 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="space-y-0.5 text-[11px]">
                        <p className="font-bold">Import complete</p>
                        <p>
                          Added {summary.transactionsAdded}, updated{' '}
                          {summary.transactionsUpdated}
                          {summary.linksRestored > 0
                            ? `, linked ${summary.linksRestored} P/L rows`
                            : ''}
                          .
                        </p>
                        {summary.recipeUpdated && <p>Recipe baseline updated.</p>}
                        {summary.rulesImported > 0 && (
                          <p>Imported {summary.rulesImported} recurring rules.</p>
                        )}
                        {summary.skippedRows > 0 && (
                          <p>Skipped {summary.skippedRows} invalid rows.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Export Section */}
                <div className="space-y-2.5 rounded-2xl border border-border/70 bg-surface/60 p-3.5">
                  <div className="flex items-center gap-2">
                    <Download className="h-4 w-4 text-primary" />
                    <h3 className="text-xs font-bold text-text">Export Backup</h3>
                  </div>
                  <p className="text-[11px] leading-relaxed text-text-secondary">
                    Download your entire account ({transactions.length} transactions, starting balances, and recurring rules) at any time.
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <SoftButton
                      disabled={busy}
                      onClick={() => void handleExportJson()}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-primary-foreground shadow-glow"
                    >
                      <FileJson className="h-4 w-4" />
                      JSON Snapshot
                    </SoftButton>
                    <SoftButton
                      disabled={busy}
                      onClick={() => void handleExportCsvs()}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-3 py-2.5 text-xs font-semibold text-text shadow-warm-sm"
                      glow={false}
                    >
                      <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Sheets CSVs
                    </SoftButton>
                  </div>
                </div>
              </div>
            </motion.div>
          </FocusTrap>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
