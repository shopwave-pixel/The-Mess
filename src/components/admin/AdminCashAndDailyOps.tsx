import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarCheck2, Calculator, Lock, RefreshCw, Save } from 'lucide-react';
import {
  closeDailyOperationsApi,
  fetchCashReconciliationApi,
  fetchDailyClosingsApi,
  saveCashReconciliationApi,
} from '../../lib/api';
import { formatBDT, formatDhakaDateTime } from '../../lib/formatters';
import type {
  CashReconciliationEntry,
  DailyClosingEntry,
  DailyClosingPreview,
  MessDashboardData,
} from '../../types/mess';
import { ConfirmDialog } from '../ConfirmDialog';

interface AdminCashAndDailyOpsProps {
  dashboard: MessDashboardData;
  mode: 'cash_reconciliation' | 'daily_closing';
  onRefresh: () => Promise<void>;
}

export function AdminCashAndDailyOps({
  dashboard,
  mode,
  onRefresh,
}: AdminCashAndDailyOpsProps) {
  const [date, setDate] = useState(dashboard.todayDate);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fallbackCash = Number.isFinite(Number(dashboard?.kpis?.remainingCash))
    ? Number(dashboard.kpis.remainingCash)
    : 0;
  const fallbackDeposits = Number.isFinite(Number(dashboard?.kpis?.totalDeposits))
    ? Number(dashboard.kpis.totalDeposits)
    : 0;
  const fallbackExpenses = Number.isFinite(Number(dashboard?.kpis?.totalExpenses))
    ? Number(dashboard.kpis.totalExpenses)
    : 0;

  // Cash Reconciliation state
  const [recordedCash, setRecordedCash] = useState<number>(fallbackCash);
  const [depositsUpToDate, setDepositsUpToDate] = useState<number>(fallbackDeposits);
  const [expensesUpToDate, setExpensesUpToDate] = useState<number>(fallbackExpenses);
  const [physicalCashInput, setPhysicalCashInput] = useState('');
  const [explanation, setExplanation] = useState('');
  const [cashHistory, setCashHistory] = useState<CashReconciliationEntry[]>(
    Array.isArray(dashboard.cashReconciliations) ? dashboard.cashReconciliations : []
  );

  // Daily Closing state
  const [dailyPreview, setDailyPreview] = useState<DailyClosingPreview | null>(null);
  const [dailyHistory, setDailyHistory] = useState<DailyClosingEntry[]>(
    Array.isArray(dashboard.dailyClosings) ? dashboard.dailyClosings : []
  );
  const [dailyNotes, setDailyNotes] = useState('');

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    targetTab: string;
    description: string;
    details: string[];
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);

  const loadCashReconciliation = useCallback(
    async (targetDate = date) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchCashReconciliationApi(
          dashboard.inspection.spreadsheetId,
          targetDate
        );
        const nextRecorded = Number(res?.recordedCashUpToDate);
        const nextDeposits = Number(res?.totalDepositsUpToDate);
        const nextExpenses = Number(res?.totalExpensesUpToDate);
        setRecordedCash(Number.isFinite(nextRecorded) ? nextRecorded : fallbackCash);
        setDepositsUpToDate(Number.isFinite(nextDeposits) ? nextDeposits : fallbackDeposits);
        setExpensesUpToDate(Number.isFinite(nextExpenses) ? nextExpenses : fallbackExpenses);
        setCashHistory(
          Array.isArray(res?.history)
            ? res.history
            : Array.isArray(dashboard.cashReconciliations)
            ? dashboard.cashReconciliations
            : []
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load cash reconciliation.');
      } finally {
        setLoading(false);
      }
    },
    [
      dashboard.inspection.spreadsheetId,
      dashboard.cashReconciliations,
      date,
      fallbackCash,
      fallbackDeposits,
      fallbackExpenses,
    ]
  );

  const loadDailyClosings = useCallback(
    async (targetDate = date) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchDailyClosingsApi(dashboard.inspection.spreadsheetId, targetDate);
        setDailyPreview(res?.preview ?? null);
        setDailyHistory(
          Array.isArray(res?.history)
            ? res.history
            : Array.isArray(dashboard.dailyClosings)
            ? dashboard.dailyClosings
            : []
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load daily closing summary.');
      } finally {
        setLoading(false);
      }
    },
    [dashboard.inspection.spreadsheetId, dashboard.dailyClosings, date]
  );

  useEffect(() => {
    if (mode === 'cash_reconciliation') {
      loadCashReconciliation(date);
    } else {
      loadDailyClosings(date);
    }
  }, [mode, date, loadCashReconciliation, loadDailyClosings]);

  const safeRecordedCash = Number.isFinite(Number(recordedCash)) ? Number(recordedCash) : 0;
  const parsedPhysical = Number(physicalCashInput);
  const hasPhysical = physicalCashInput.trim() !== '' && Number.isFinite(parsedPhysical);
  const diff = hasPhysical ? Number((parsedPhysical - safeRecordedCash).toFixed(2)) : 0;
  const computedStatus =
    Math.abs(diff) < 0.01 ? 'MATCHED' : diff > 0 ? 'OVERAGE' : 'SHORTAGE';

  const handleSaveReconciliation = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!hasPhysical || parsedPhysical < 0) {
      setError('Enter a valid non-negative physically counted BDT cash figure.');
      return;
    }
    if (Math.abs(diff) >= 0.01 && explanation.trim().length < 5) {
      setError('Discrepancies of ৳0.01 or more require an explanation (5+ characters).');
      return;
    }

    setConfirmState({
      open: true,
      title: `Record Physical Cash Count (${date})`,
      targetTab: 'CASH_RECONCILIATION',
      description:
        'Logs recorded ledger cash vs physical count without modifying any financial transaction rows.',
      details: [
        `Count Date: ${date}`,
        `Recorded Ledger Cash: ${formatBDT(safeRecordedCash)}`,
        `Physical Cash Counted: ${formatBDT(parsedPhysical)}`,
        `Variance: ${diff > 0 ? '+' : ''}${formatBDT(diff)} (${computedStatus})`,
      ],
      confirmLabel: 'Save Cash Count',
      action: async () => {
        setBusy(true);
        try {
          const res = await saveCashReconciliationApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            date,
            physicalCash: parsedPhysical,
            explanation: explanation.trim(),
          });
          setExplanation('');
          setPhysicalCashInput('');
          setNotice(
            `Cash reconciliation ${res.entry.reconciliationId} saved (${res.entry.status}).`
          );
          await Promise.all([loadCashReconciliation(date), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleCloseDaily = (e: FormEvent) => {
    e.preventDefault();
    if (!dailyPreview || dailyPreview.alreadyClosed) return;
    setError(null);
    setNotice(null);

    setConfirmState({
      open: true,
      title: `Close Daily Operations (${date})`,
      targetTab: 'DAILY_CLOSINGS',
      description:
        'Records an operational daily snapshot of approved deposits, expenses, Lunch/Dinner counts, and cumulative cash without altering monthly closing status.',
      details: [
        `Operational Date: ${date}`,
        `Day Deposits: ${formatBDT(dailyPreview.totalDeposits)} · Expenses: ${formatBDT(dailyPreview.totalExpenses)}`,
        `Meals: ${dailyPreview.totalMeals} (L:${dailyPreview.totalLunch} / D:${dailyPreview.totalDinner})`,
        `Cumulative Cash Snapshot: ${formatBDT(dailyPreview.closingCashSnapshot)}`,
      ],
      confirmLabel: 'Close Operational Day',
      action: async () => {
        setBusy(true);
        try {
          const res = await closeDailyOperationsApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            date,
            notes: dailyNotes.trim(),
          });
          setDailyNotes('');
          setNotice(`Daily operations closed (${res.entry.dailyClosingId}) for ${date}.`);
          await Promise.all([loadDailyClosings(date), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  if (mode === 'cash_reconciliation') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
              Physical Cash Reconciliation
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compare cumulative approved mess ledger cash against physically counted cash without
              ever auto-adjusting historical transactions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => loadCashReconciliation(date)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Approved Deposits (Thru Date)
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
              {formatBDT(depositsUpToDate)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Approved Expenses (Thru Date)
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
              {formatBDT(expensesUpToDate)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Recorded Team Cash
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
              {formatBDT(safeRecordedCash)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Live Count Variance
            </div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                !hasPhysical
                  ? 'text-slate-400'
                  : computedStatus === 'MATCHED'
                  ? 'text-[#0F766E] dark:text-[#14B8A6]'
                  : computedStatus === 'OVERAGE'
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {hasPhysical ? `${diff > 0 ? '+' : ''}${formatBDT(diff)} (${computedStatus})` : 'Enter count'}
            </div>
          </div>
        </div>

        <form
          onSubmit={handleSaveReconciliation}
          className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Physically Counted Cash (৳)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={physicalCashInput}
              onChange={(e) => setPhysicalCashInput(e.target.value)}
              placeholder={safeRecordedCash.toFixed(2)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="sm:col-span-6">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Discrepancy Explanation {Math.abs(diff) >= 0.01 ? '(Required)' : '(Optional)'}
            </label>
            <input
              type="text"
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="e.g., Unentered petty cash coin variance or pending bazar bill..."
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="flex items-end sm:col-span-3">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60"
            >
              <Calculator className="h-3.5 w-3.5" /> Record Count
            </button>
          </div>
        </form>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <th className="px-4 py-2.5">Date / ID</th>
                <th className="px-3 py-2.5 text-right">Recorded (৳)</th>
                <th className="px-3 py-2.5 text-right">Physical (৳)</th>
                <th className="px-3 py-2.5 text-right">Difference (৳)</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-4 py-2.5">Explanation &amp; Auditor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {cashHistory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400 dark:text-slate-500">
                    No physical cash reconciliation counts recorded yet.
                  </td>
                </tr>
              ) : (
                cashHistory.map((item) => (
                  <tr key={item.reconciliationId}>
                    <td className="px-4 py-3 font-mono">
                      <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                        {item.date}
                      </div>
                      <div className="text-[11px] text-slate-400">{item.reconciliationId}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                      {formatBDT(item.recordedCash)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums dark:text-slate-100">
                      {formatBDT(item.physicalCash)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-bold tabular-nums dark:text-slate-100">
                      {item.difference > 0 ? '+' : ''}
                      {formatBDT(item.difference)}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          item.status === 'MATCHED'
                            ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                            : item.status === 'OVERAGE'
                            ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                      <div>{item.explanation || 'Balanced to ledger'}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {item.countedBy} · {formatDhakaDateTime(item.countedAt)}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <ConfirmDialog
          open={Boolean(confirmState?.open)}
          title={confirmState?.title || ''}
          targetTab={confirmState?.targetTab || 'CASH_RECONCILIATION'}
          description={confirmState?.description || ''}
          details={confirmState?.details || []}
          confirmLabel={confirmState?.confirmLabel || 'Confirm'}
          busy={busy}
          onConfirm={async () => {
            if (!confirmState) return;
            try {
              await confirmState.action();
              setConfirmState(null);
            } catch (err) {
              setConfirmState(null);
              setError(err instanceof Error ? err.message : 'Unable to save cash reconciliation.');
            }
          }}
          onCancel={() => setConfirmState(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
            Operational Daily Closing
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Review and snapshot a single operational date&apos;s deposits, expenses, actual Lunch/Dinner
            counts, and cumulative cash without affecting monthly ledger locks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => loadDailyClosings(date)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
          {notice}
        </div>
      )}

      {dailyPreview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Day Deposits ({dailyPreview.depositCount})
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                {formatBDT(dailyPreview.totalDeposits)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Day Expenses ({dailyPreview.expenseCount})
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {formatBDT(dailyPreview.totalExpenses)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Lunch / Dinner
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {dailyPreview.totalLunch} / {dailyPreview.totalDinner}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Meals
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {dailyPreview.totalMeals}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cumulative Cash
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {formatBDT(dailyPreview.closingCashSnapshot)}
              </div>
            </div>
          </div>

          {dailyPreview.pendingCount > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              {dailyPreview.pendingCount} pending transaction(s) exist on {date} and are excluded
              from the approved snapshot until verified.
            </div>
          )}

          {dailyPreview.alreadyClosed && dailyPreview.existingClosing ? (
            <div className="flex items-center justify-between rounded-xl border border-[#0F766E]/30 bg-teal-50/70 px-5 py-3.5 text-xs dark:border-teal-800 dark:bg-teal-950/40">
              <div className="flex items-center gap-2 font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                <Lock className="h-4 w-4" />
                Day {date} is operationally CLOSED ({dailyPreview.existingClosing.dailyClosingId}) by{' '}
                {dailyPreview.existingClosing.closedBy}.
              </div>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {formatDhakaDateTime(dailyPreview.existingClosing.closedAt)}
              </span>
            </div>
          ) : (
            <form
              onSubmit={handleCloseDaily}
              className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 sm:flex-row sm:items-end dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Daily Closing Notes (Optional)
                </label>
                <input
                  type="text"
                  value={dailyNotes}
                  onChange={(e) => setDailyNotes(e.target.value)}
                  placeholder="e.g., Daily bazar reconciled and evening meals verified"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0B1324] px-5 text-xs font-semibold text-white hover:bg-[#16223C] disabled:opacity-60 dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
              >
                <CalendarCheck2 className="h-3.5 w-3.5" /> Close Day ({date})
              </button>
            </form>
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <th className="px-4 py-2.5">Date / ID</th>
              <th className="px-3 py-2.5 text-right">Deposits (৳)</th>
              <th className="px-3 py-2.5 text-right">Expenses (৳)</th>
              <th className="px-3 py-2.5 text-right">Lunch / Dinner</th>
              <th className="px-3 py-2.5 text-right">Cash Snapshot (৳)</th>
              <th className="px-4 py-2.5">Closed By &amp; Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {dailyHistory.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400 dark:text-slate-500">
                  No operational daily closings recorded yet.
                </td>
              </tr>
            ) : (
              dailyHistory.map((item) => (
                <tr key={item.dailyClosingId}>
                  <td className="px-4 py-3 font-mono">
                    <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                      {item.date}
                    </div>
                    <div className="text-[11px] text-slate-400">{item.dailyClosingId}</div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-[#0F766E] dark:text-[#14B8A6]">
                    {formatBDT(item.totalDeposits)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                    {formatBDT(item.totalExpenses)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                    {item.totalLunch} / {item.totalDinner} ({item.totalMeals})
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-bold tabular-nums dark:text-slate-100">
                    {formatBDT(item.closingCashSnapshot)}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    <div>{item.notes || 'Operational close completed'}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {item.closedBy} · {formatDhakaDateTime(item.closedAt)}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab={confirmState?.targetTab || 'DAILY_CLOSINGS'}
        description={confirmState?.description || ''}
        details={confirmState?.details || []}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        busy={busy}
        onConfirm={async () => {
          if (!confirmState) return;
          try {
            await confirmState.action();
            setConfirmState(null);
          } catch (err) {
            setConfirmState(null);
            setError(err instanceof Error ? err.message : 'Unable to close operational day.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
