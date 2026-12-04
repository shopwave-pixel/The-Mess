import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderArchive,
  Lock,
  LockOpen,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  addAdjustmentApi,
  closeMonthApi,
  downloadIndividualStatementPdfApi,
  fetchClosingValidationApi,
  generateClosingPdfsDriveApi,
  generateClientRequestId,
  reopenMonthApi,
  sendMonthlyStatementsApi,
} from '../lib/api';
import { formatBDT, formatDhakaDateTime, formatMonthLabel } from '../lib/formatters';
import type {
  AuthSessionUser,
  EmailLogEntry,
  MessDashboardData,
  MonthlyClosingRecord,
  MonthlyValidationResult,
} from '../types/mess';
import { ConfirmDialog } from './ConfirmDialog';

interface MonthlyClosingPanelProps {
  dashboard: MessDashboardData;
  currentUser?: AuthSessionUser;
  focusMode?: 'closing' | 'statements';
  onRefresh: () => Promise<void>;
}

export function MonthlyClosingPanel({
  dashboard,
  currentUser,
  focusMode = 'closing',
  onRefresh,
}: MonthlyClosingPanelProps) {
  const defaultMonth =
    dashboard.selectedMonth === 'ALL' ? dashboard.todayDate.slice(0, 7) : dashboard.selectedMonth;
  const [targetMonth, setTargetMonth] = useState(defaultMonth);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [validation, setValidation] = useState<MonthlyValidationResult | null>(null);
  const [closing, setClosing] = useState<MonthlyClosingRecord | null>(null);
  const [emailLogs, setEmailLogs] = useState<EmailLogEntry[]>([]);
  const [previewUsername, setPreviewUsername] = useState('MRINAL');
  const [reopenReason, setReopenReason] = useState('');
  const [corrMember, setCorrMember] = useState(dashboard.members[0]?.username || 'MRINAL');
  const [corrAmount, setCorrAmount] = useState('');
  const [corrReason, setCorrReason] = useState('');

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    targetTab: string;
    description: string;
    details: string[];
    confirmLabel: string;
    destructive?: boolean;
    action: () => Promise<void>;
  } | null>(null);

  const loadMonthClosing = useCallback(
    async (monthToLoad = targetMonth) => {
      if (!/^\d{4}-\d{2}$/.test(monthToLoad)) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchClosingValidationApi(
          dashboard.inspection.spreadsheetId,
          monthToLoad
        );
        setValidation(res.validation);
        setClosing(res.closing);
        setEmailLogs(res.emailLogs);
        if (
          res.validation.previews.length > 0 &&
          !res.validation.previews.some((p) => p.username === previewUsername)
        ) {
          setPreviewUsername(res.validation.previews[0].username);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load monthly closing console.');
      } finally {
        setLoading(false);
      }
    },
    [dashboard.inspection.spreadsheetId, previewUsername, targetMonth]
  );

  useEffect(() => {
    loadMonthClosing(targetMonth);
  }, [loadMonthClosing, targetMonth]);

  const activePreview = useMemo(() => {
    if (!validation?.previews.length) return null;
    return (
      validation.previews.find((p) => p.username === previewUsername) || validation.previews[0]
    );
  }, [previewUsername, validation]);

  const isClosed = closing?.status === 'CLOSED';
  const isMaster =
    !currentUser || (currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL');
  const hasRetryable = emailLogs.some((l) => l.status === 'FAILED' || l.status === 'PENDING');

  const handleClosedMonthCorrection = (e: FormEvent) => {
    e.preventDefault();
    if (!isClosed || !isMaster) return;
    setError(null);
    setNotice(null);
    const num = Number(corrAmount);
    if (!Number.isFinite(num) || num === 0) {
      setError('Enter a non-zero signed BDT correction amount (positive credit or negative deduction).');
      return;
    }
    if (corrReason.trim().length < 8) {
      setError('Closed-month corrections require a detailed audit reason (at least 8 characters).');
      return;
    }
    const reqId = generateClientRequestId('COR');
    setConfirmState({
      open: true,
      title: `Post Audited Closed-Month Correction (${targetMonth})`,
      targetTab: 'ADJUSTMENTS & ACTIVITY_LOG',
      description:
        'Appends an immutable CORRECTION adjustment row for this locked month without altering any historical deposit, expense, or meal records.',
      details: [
        `Closed Month: ${targetMonth}`,
        `Member: ${corrMember}`,
        `Signed Amount: ${num > 0 ? '+' : ''}${formatBDT(num)}`,
        `Audit Reason: ${corrReason.trim()}`,
      ],
      confirmLabel: 'Post Audited Correction',
      action: async () => {
        setBusy(true);
        try {
          const res = await addAdjustmentApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            month: targetMonth,
            username: corrMember,
            type: 'CORRECTION',
            amount: num,
            reason: corrReason.trim(),
            clientRequestId: reqId,
          });
          setCorrAmount('');
          setCorrReason('');
          setNotice(
            `Closed-month correction ${res.id} posted for ${corrMember} (${targetMonth}). Historical rows preserved.`
          );
          await Promise.all([loadMonthClosing(targetMonth), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestGenerateDrivePdfs = () => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Archive Private PDF Statements (${targetMonth})`,
      targetTab: 'Google Drive & EMAIL_LOG',
      description:
        'Generates a separate, privacy-isolated MEAL 2027 PDF statement per active member and stores it in Google Drive under MEAL 2027/Monthly Statements/<Year>/<Month>/.',
      details: [
        `Period: ${formatMonthLabel(targetMonth)}`,
        `Folder: MEAL 2027/Monthly Statements/${targetMonth.slice(0, 4)}/${formatMonthLabel(targetMonth).split(' ')[0]}/`,
      ],
      confirmLabel: 'Generate & Archive PDFs',
      action: async () => {
        setBusy(true);
        try {
          const res = await generateClosingPdfsDriveApi(
            dashboard.inspection.spreadsheetId,
            targetMonth
          );
          setNotice(`Archived ${res.archived.length} individual PDF statement(s) to Google Drive.`);
          await Promise.all([loadMonthClosing(targetMonth), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestCloseMonth = () => {
    if (!validation?.valid) return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Close & Lock Accounting Month (${targetMonth})`,
      targetTab: 'MONTHLY_CLOSINGS & ADJUSTMENTS',
      description:
        'Locks all DEPOSITS, EXPENSES, MEALS, MEAL_STATUS, and ADJUSTMENTS edits for this month, saves immutable member settlement snapshots, and writes carry-forward opening adjustments if enabled.',
      details: [
        `Period: ${formatMonthLabel(targetMonth)}`,
        `Members: ${validation.previews.length}`,
        `Meal Rate: ${formatBDT(validation.previews[0]?.teamMealRate || 0)}`,
      ],
      confirmLabel: 'Close & Lock Month',
      action: async () => {
        setBusy(true);
        try {
          const res = await closeMonthApi(dashboard.inspection.spreadsheetId, targetMonth);
          setNotice(
            `Month ${targetMonth} closed (${res.closing.closingId}). Carry-forward balances prepared.`
          );
          await Promise.all([loadMonthClosing(targetMonth), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestReopenMonth = () => {
    const trimmed = reopenReason.trim();
    if (trimmed.length < 5) {
      setError('Enter a clear audit reason (5+ characters) before reopening a closed month.');
      return;
    }
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Reopen Closed Month (${targetMonth})`,
      targetTab: 'MONTHLY_CLOSINGS & ACTIVITY_LOG',
      description:
        'Unlocks financial and meal editing for this month under Master Admin authority and records the reason in the immutable audit log.',
      details: [`Period: ${targetMonth}`, `Reason: ${trimmed}`],
      confirmLabel: 'Reopen Month',
      destructive: true,
      action: async () => {
        setBusy(true);
        try {
          await reopenMonthApi(dashboard.inspection.spreadsheetId, targetMonth, trimmed);
          setReopenReason('');
          setNotice(`Month ${targetMonth} reopened for Master Admin corrections.`);
          await Promise.all([loadMonthClosing(targetMonth), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestSendEmails = (mode: 'send' | 'retry') => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title:
        mode === 'retry'
          ? `Retry Failed / Pending Statements (${targetMonth})`
          : `Send Individual Monthly Statements (${targetMonth})`,
      targetTab: 'Gmail API & EMAIL_LOG',
      description:
        'Dispatches strictly separate individual emails with attached personal PDF statements. Zero CC/BCC, zero cross-member personal data, and skips any member already marked SENT.',
      details: [
        `Period: ${formatMonthLabel(targetMonth)}`,
        `Closing ID: ${closing?.closingId || 'N/A'}`,
        `Mode: ${mode === 'retry' ? 'Retry FAILED / PENDING only' : 'Send to all unsent active members'}`,
      ],
      confirmLabel: mode === 'retry' ? 'Retry Undelivered Emails' : 'Send Private Statements',
      action: async () => {
        setBusy(true);
        try {
          const res = await sendMonthlyStatementsApi(
            dashboard.inspection.spreadsheetId,
            targetMonth,
            mode
          );
          setNotice(
            `Email batch finished — Sent: ${res.sent.length}, Skipped: ${res.skipped.length}, Failed: ${res.failed.length}.`
          );
          await Promise.all([loadMonthClosing(targetMonth), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Month Selector */}
      <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
              {dashboard.inspection.settings.statementBrandName || 'MEAL 2027'} —{' '}
              {focusMode === 'statements'
                ? 'Private Email Statements & Delivery Audit'
                : 'Monthly Closing & Ledger Lock'}
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${
                isClosed
                  ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                  : closing?.status === 'REOPENED'
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-200 bg-[#F7F7F5] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {isClosed ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3" />}
              {closing?.status || 'OPEN'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {focusMode === 'statements'
              ? 'Preview strictly isolated personal statements, archive member PDFs to Drive, and send or retry single-recipient Gmail deliveries.'
              : 'Validate ledgers, lock monthly accounting, archive individual PDFs to Google Drive, and post audited closed-month corrections.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={targetMonth}
            onChange={(e) => setTargetMonth(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => loadMonthClosing(targetMonth)}
            disabled={loading || busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Validate
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
          {notice}
        </div>
      )}

      {loading && !validation ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
          Running pre-closing validation and loading EMAIL_LOG...
        </div>
      ) : (
        <>
          {/* Validation Checklist */}
          {validation && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0B1324] dark:text-slate-100">
                  {validation.valid ? (
                    <CheckCircle2 className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                  )}
                  Pre-Closing Audit Checks ({targetMonth})
                </div>

                <div className="mt-3 space-y-2 text-xs">
                  {validation.errors.length === 0 ? (
                    <div className="text-[#0F766E] font-medium dark:text-[#14B8A6]">
                      No blocking accounting or duplicate-ID errors detected.
                    </div>
                  ) : (
                    validation.errors.map((err, i) => (
                      <div key={i} className="font-medium text-red-600 dark:text-red-400">
                        • {err}
                      </div>
                    ))
                  )}

                  {validation.warnings.map((w, i) => (
                    <div key={i} className="text-amber-700 dark:text-amber-300">
                      • Warning: {w}
                    </div>
                  ))}
                </div>
              </div>

              {/* Action Toolbar */}
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                  Closing &amp; Dispatch Controls
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={busy || !validation.valid || validation.alreadyClosed}
                    onClick={requestCloseMonth}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white hover:bg-[#16223C] disabled:opacity-45 dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Close &amp; Lock
                  </button>

                  <button
                    type="button"
                    disabled={busy || validation.previews.length === 0}
                    onClick={requestGenerateDrivePdfs}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  >
                    <FolderArchive className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                    Archive PDFs
                  </button>

                  <button
                    type="button"
                    disabled={busy || !isClosed}
                    onClick={() => requestSendEmails('send')}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] px-3 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-45"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Send Statements
                  </button>

                  <button
                    type="button"
                    disabled={busy || !isClosed || !hasRetryable}
                    onClick={() => requestSendEmails('retry')}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-45 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry Failed
                  </button>
                </div>

                {isClosed && (
                  <div className="flex items-center gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                    <input
                      type="text"
                      value={reopenReason}
                      onChange={(e) => setReopenReason(e.target.value)}
                      placeholder="Reopen audit reason..."
                      className="h-8 flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={requestReopenMonth}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <LockOpen className="h-3 w-3" />
                      Reopen
                    </button>
                  </div>
                )}
              </div>
          {/* Audited Closed-Month Admin Correction (MRINAL Only) */}
          {isClosed && isMaster && (
            <form
              onSubmit={handleClosedMonthCorrection}
              className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/30"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-950 dark:text-amber-200">
                    <Lock className="h-3.5 w-3.5" />
                    Audited Closed-Month Correction ({targetMonth})
                  </div>
                  <p className="mt-0.5 text-[11px] text-amber-900/80 dark:text-amber-300/90">
                    Historical rows stay locked and unmodified. Corrections are recorded as audited{' '}
                    <span className="font-mono font-semibold">CORRECTION</span> entries in{' '}
                    <span className="font-mono">ADJUSTMENTS</span>.
                  </p>
                </div>
                <span className="rounded-md border border-amber-300 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-300">
                  ADMIN ONLY
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <select
                  value={corrMember}
                  onChange={(e) => setCorrMember(e.target.value)}
                  className="h-9 rounded-lg border border-amber-300 bg-white px-2.5 font-mono text-xs font-semibold text-[#0B1324] sm:col-span-3 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100"
                >
                  {dashboard.members.map((m) => (
                    <option key={m.username} value={m.username}>
                      {m.username}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  value={corrAmount}
                  onChange={(e) => setCorrAmount(e.target.value)}
                  placeholder="Signed BDT (e.g. -150)"
                  required
                  className="h-9 rounded-lg border border-amber-300 bg-white px-2.5 font-mono text-xs text-[#0B1324] sm:col-span-3 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="Detailed audit reason (min 8 chars)..."
                  required
                  className="h-9 rounded-lg border border-amber-300 bg-white px-2.5 text-xs text-[#0B1324] sm:col-span-4 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white hover:bg-[#16223C] disabled:opacity-50 sm:col-span-2 dark:bg-[#0F766E]"
                >
                  <Plus className="h-3.5 w-3.5" /> Post
                </button>
              </div>
            </form>
          )}
            </div>
          )}

          {/* Individual Privacy-Isolated Statement Preview */}
          {activePreview && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex flex-col gap-3 border-b border-slate-100 pb-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0F766E] dark:text-[#14B8A6]">
                    <ShieldCheck className="h-4 w-4" />
                    Strict Individual Privacy Preview
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Each member receives only their own personal figures plus shared team totals. Zero
                    CC/BCC.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={activePreview.username}
                    onChange={(e) => setPreviewUsername(e.target.value)}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {validation?.previews.map((p) => (
                      <option key={p.username} value={p.username}>
                        {p.username} ({p.email || 'No email'})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        await downloadIndividualStatementPdfApi(
                          dashboard.inspection.spreadsheetId,
                          targetMonth,
                          activePreview.username
                        );
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : 'Unable to download statement PDF.'
                        );
                      }
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download PDF ({activePreview.username})
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                    PERSONAL SUMMARY — {activePreview.username}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Recipient: {activePreview.email || 'Missing email (will mark SKIPPED)'}
                  </div>
                  <dl className="mt-3 divide-y divide-slate-200/70 dark:divide-slate-800">
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Previous Balance</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.previousBalance)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Monthly Deposit</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.totalDeposit)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Lunch / Dinner / Total</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {activePreview.lunchCount} / {activePreview.dinnerCount} /{' '}
                        {activePreview.totalMeals}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Meal Cost</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.mealCost)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Adjustments</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.adjustments)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2 font-bold">
                      <dt className="text-[#0B1324] dark:text-slate-100">
                        Closing Balance ({activePreview.settlementStatus})
                      </dt>
                      <dd
                        className={`font-mono tabular-nums ${
                          activePreview.closingBalance >= 0
                            ? 'text-[#0F766E] dark:text-[#14B8A6]'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {activePreview.closingBalance > 0 ? '+' : ''}
                        {formatBDT(activePreview.closingBalance)}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                    SHARED TEAM SUMMARY — {activePreview.monthLabel}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Subject: {(dashboard.inspection.settings.statementBrandName || 'MEAL 2027')} |{' '}
                    {activePreview.username} | {activePreview.monthLabel}
                  </div>
                  <dl className="mt-3 divide-y divide-slate-200/70 dark:divide-slate-800">
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Team Total Deposits</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.teamTotalDeposits)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">
                        Eligible Shared Expenses
                      </dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.teamEligibleExpenses)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Excluded Expenses</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.teamExcludedExpenses)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">
                        Team Meals (L / D / Total)
                      </dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {activePreview.teamTotalLunch} / {activePreview.teamTotalDinner} /{' '}
                        {activePreview.teamTotalMeals}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-slate-500 dark:text-slate-400">Team Meal Rate</dt>
                      <dd className="font-mono font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                        {formatBDT(activePreview.teamMealRate)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500 dark:text-slate-400">Remaining Mess Cash</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {formatBDT(activePreview.teamRemainingCash)}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          )}

          {/* EMAIL_LOG Audit Table */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                EMAIL_LOG Delivery Audit ({targetMonth})
              </h3>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {emailLogs.length} record(s)
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-4 py-2.5">Closing ID</th>
                    <th className="px-3 py-2.5">Member &amp; Email</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Sent At (Dhaka)</th>
                    <th className="px-4 py-2.5 text-right">Drive PDF / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {emailLogs.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-8 text-center text-slate-400 dark:text-slate-500"
                      >
                        No PDF archival or email delivery records logged for {targetMonth} yet.
                      </td>
                    </tr>
                  ) : (
                    emailLogs.map((log, idx) => (
                      <tr key={`${log.closingId}-${log.memberName}-${idx}`}>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {log.closingId}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                            {log.memberName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {log.email || '—'}
                          </div>
                        </td>
                        <td
                          className={`px-3 py-2.5 font-mono font-bold ${
                            log.status === 'SENT'
                              ? 'text-[#0F766E] dark:text-[#14B8A6]'
                              : log.status === 'FAILED'
                              ? 'text-red-600 dark:text-red-400'
                              : log.status === 'SKIPPED'
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {log.status}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {log.sentAt ? formatDhakaDateTime(log.sentAt) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            {log.errorMessage && (
                              <span className="max-w-[200px] truncate text-[11px] text-red-600 dark:text-red-400">
                                {log.errorMessage}
                              </span>
                            )}
                            {log.pdfFileId && (
                              <a
                                href={`https://drive.google.com/file/d/${log.pdfFileId}/view`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 font-mono text-[11px] font-semibold text-[#0F766E] hover:bg-slate-50 dark:border-slate-700 dark:text-[#14B8A6] dark:hover:bg-slate-800"
                              >
                                Drive PDF <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab={confirmState?.targetTab || 'MONTHLY_CLOSINGS'}
        description={confirmState?.description || ''}
        details={confirmState?.details || []}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        destructive={confirmState?.destructive}
        busy={busy}
        onConfirm={async () => {
          if (!confirmState) return;
          try {
            await confirmState.action();
            setConfirmState(null);
          } catch (err) {
            setConfirmState(null);
            setError(err instanceof Error ? err.message : 'Monthly closing operation failed.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
