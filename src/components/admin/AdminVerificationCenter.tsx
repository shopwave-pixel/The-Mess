import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Flag,
  History,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import {
  createRecoveryCorrectionApi,
  fetchAttachmentObjectUrlApi,
  fetchDisputesApi,
  fetchTransactionRecoveryApi,
  reviewDepositApi,
  reviewDisputeApi,
  reviewExpenseApi,
} from '../../lib/api';
import { formatBDT, formatDhakaDateTime } from '../../lib/formatters';
import type {
  DisputeRequestEntry,
  MessDashboardData,
  TransactionRecoveryTimeline,
} from '../../types/mess';
import { ConfirmDialog, type ConfirmDialogProps } from '../ConfirmDialog';

interface AdminVerificationCenterProps {
  dashboard: MessDashboardData;
  onRefresh: () => Promise<void>;
}

type VerificationSubTab = 'transactions' | 'disputes' | 'recovery';

export function AdminVerificationCenter({
  dashboard,
  onRefresh,
}: AdminVerificationCenterProps) {
  const [subTab, setSubTab] = useState<VerificationSubTab>('transactions');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Pending deposits & expenses
  const pendingDeposits = useMemo(
    () => dashboard.deposits.filter((d) => d.approvalStatus === 'PENDING'),
    [dashboard.deposits]
  );
  const pendingExpenses = useMemo(
    () => dashboard.expenses.filter((e) => e.approvalStatus === 'PENDING'),
    [dashboard.expenses]
  );

  // Disputes
  const [disputes, setDisputes] = useState<DisputeRequestEntry[]>(dashboard.disputes || []);
  const [disputesLoading, setDisputesLoading] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{
    dispute: DisputeRequestEntry;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [approvedDeltaInput, setApprovedDeltaInput] = useState('0');
  const [reviewNoteInput, setReviewNoteInput] = useState('');

  // Image attachment preview
  const [previewModal, setPreviewModal] = useState<{
    title: string;
    objectUrl: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Transaction Recovery
  const [recoveryRecordId, setRecoveryRecordId] = useState('');
  const [recoveryData, setRecoveryData] = useState<TransactionRecoveryTimeline | null>(null);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [corrUsername, setCorrUsername] = useState(dashboard.members[0]?.username || 'MRINAL');
  const [corrMonth, setCorrMonth] = useState(
    dashboard.selectedMonth === 'ALL' ? dashboard.todayDate.slice(0, 7) : dashboard.selectedMonth
  );
  const [corrMode, setCorrMode] = useState<'CORRECTION' | 'DEPOSIT' | 'EXPENSE'>('CORRECTION');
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
    reasonInput?: ConfirmDialogProps['reasonInput'];
    action: (reason?: string) => Promise<void>;
  } | null>(null);

  useEffect(() => {
    setDisputes(dashboard.disputes || []);
  }, [dashboard.disputes]);

  useEffect(() => {
    return () => {
      if (previewModal?.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
    };
  }, [previewModal]);

  const loadDisputes = useCallback(async () => {
    setDisputesLoading(true);
    try {
      const res = await fetchDisputesApi(dashboard.inspection.spreadsheetId);
      setDisputes(res.disputes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dispute queue.');
    } finally {
      setDisputesLoading(false);
    }
  }, [dashboard.inspection.spreadsheetId]);

  const openAttachment = async (title: string, urlOrId: string) => {
    setPreviewModal({ title, objectUrl: null, loading: true, error: null });
    try {
      const objUrl = await fetchAttachmentObjectUrlApi(
        dashboard.inspection.spreadsheetId,
        urlOrId
      );
      setPreviewModal({ title, objectUrl: objUrl, loading: false, error: null });
    } catch (err) {
      setPreviewModal({
        title,
        objectUrl: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load attachment.',
      });
    }
  };

  const quickPickIds = useMemo(() => {
    const items: Array<{ id: string; label: string }> = [];
    for (const d of dashboard.deposits.slice(0, 15)) {
      items.push({ id: d.id, label: `${d.id} · DEP · ${d.username} · ${formatBDT(d.amount)}` });
    }
    for (const ex of dashboard.expenses.slice(0, 15)) {
      items.push({ id: ex.id, label: `${ex.id} · EXP · ${ex.category} · ${formatBDT(ex.amount)}` });
    }
    for (const adj of dashboard.adjustments.slice(0, 10)) {
      items.push({ id: adj.id, label: `${adj.id} · ADJ · ${adj.username} · ${formatBDT(adj.amount)}` });
    }
    return items;
  }, [dashboard.deposits, dashboard.expenses, dashboard.adjustments]);

  const handleLoadRecovery = async (targetId = recoveryRecordId) => {
    const clean = targetId.trim();
    if (!clean) {
      setError('Enter or select a Record ID (e.g., DEP-..., EXP-..., ADJ-...) to inspect.');
      return;
    }
    setRecoveryLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetchTransactionRecoveryApi(dashboard.inspection.spreadsheetId, clean);
      setRecoveryData(res);
      const snap = res.currentSnapshot || {};
      const snapUser =
        (typeof snap.username === 'string' && snap.username) ||
        (typeof snap.paidByUsername === 'string' && snap.paidByUsername) ||
        dashboard.members[0]?.username ||
        'MRINAL';
      const snapMonth =
        (typeof snap.month === 'string' && /^\d{4}-\d{2}$/.test(snap.month) && snap.month) ||
        (dashboard.selectedMonth === 'ALL'
          ? dashboard.todayDate.slice(0, 7)
          : dashboard.selectedMonth);
      setCorrUsername(snapUser);
      setCorrMonth(snapMonth);
    } catch (err) {
      setRecoveryData(null);
      setError(err instanceof Error ? err.message : 'Unable to fetch transaction version timeline.');
    } finally {
      setRecoveryLoading(false);
    }
  };

  const handleSubmitRecoveryCorrection = (e: FormEvent) => {
    e.preventDefault();
    if (!recoveryData) return;
    const num = Number(corrAmount);
    if (!Number.isFinite(num) || num === 0) {
      setError('Enter a non-zero signed BDT corrective amount.');
      return;
    }
    if (corrReason.trim().length < 5) {
      setError('Enter a clear audit reason (5+ characters).');
      return;
    }
    setConfirmState({
      open: true,
      title: `Create Audited Corrective Entry (${corrMode})`,
      targetTab: `${corrMode === 'CORRECTION' ? 'ADJUSTMENTS' : corrMode === 'DEPOSIT' ? 'DEPOSITS' : 'EXPENSES'} & ACTIVITY_LOG`,
      description:
        'Preserves the original historical record untouched and appends a linked corrective entry referencing the original Record ID.',
      details: [
        `Original Record: ${recoveryData.recordId}`,
        `Member: ${corrUsername} · Month: ${corrMonth}`,
        `Mode: ${corrMode} · Amount: ${num > 0 ? '+' : ''}${formatBDT(num)}`,
        `Audit Reason: ${corrReason.trim()}`,
      ],
      confirmLabel: 'Post Corrective Entry',
      action: async () => {
        setBusy(true);
        try {
          const res = await createRecoveryCorrectionApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            originalRecordId: recoveryData.recordId,
            username: corrUsername,
            month: corrMonth,
            amount: num,
            entryMode: corrMode,
            reason: corrReason.trim(),
          });
          setCorrAmount('');
          setCorrReason('');
          setNotice(
            `Audited corrective entry ${res.createdRecordId} created referencing ${res.originalRecordId}.`
          );
          await Promise.all([handleLoadRecovery(recoveryData.recordId), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleSubmitDisputeReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    if (reviewNoteInput.trim().length < 3) {
      setError('Review note (at least 3 characters) is required.');
      return;
    }
    const parsedDelta = Number(approvedDeltaInput || '0');
    if (reviewTarget.decision === 'APPROVED' && !Number.isFinite(parsedDelta)) {
      setError('Enter a valid BDT delta amount.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await reviewDisputeApi(reviewTarget.dispute.disputeId, {
        spreadsheetId: dashboard.inspection.spreadsheetId,
        decision: reviewTarget.decision,
        reviewNote: reviewNoteInput.trim(),
        approvedDelta: reviewTarget.decision === 'APPROVED' ? parsedDelta : undefined,
      });
      setNotice(
        `Dispute ${reviewTarget.dispute.disputeId} marked ${res.status}${
          res.resolutionAdjustmentId ? ` (Adjustment ${res.resolutionAdjustmentId} posted)` : ''
        }.`
      );
      setReviewTarget(null);
      setReviewNoteInput('');
      await Promise.all([loadDisputes(), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review dispute.');
    } finally {
      setBusy(false);
    }
  };

  const pendingDisputesCount = disputes.filter((d) => d.status === 'PENDING').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
            Payment Verification, Disputes &amp; Transaction Recovery
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verify pending member payments with receipts, resolve member disputes, and recover or
            correct historical entries without altering immutable rows.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-[#F7F7F5] p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setSubTab('transactions')}
            className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
              subTab === 'transactions'
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
            }`}
          >
            Pending Approvals ({pendingDeposits.length + pendingExpenses.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('disputes');
              loadDisputes();
            }}
            className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
              subTab === 'disputes'
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
            }`}
          >
            Financial Disputes ({pendingDisputesCount})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('recovery')}
            className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
              subTab === 'recovery'
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
            }`}
          >
            Transaction Recovery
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

      {subTab === 'transactions' && (
        <div className="space-y-6">
          {/* Pending Deposits Queue */}
          <div>
            <h3 className="mb-2.5 font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
              Pending Member Deposits ({pendingDeposits.length})
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-4 py-2.5">ID / Date</th>
                    <th className="px-3 py-2.5">Member</th>
                    <th className="px-3 py-2.5">Method &amp; Ref</th>
                    <th className="px-3 py-2.5 text-right">Amount (৳)</th>
                    <th className="px-4 py-2.5 text-right">Verify</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pendingDeposits.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-400 dark:text-slate-500">
                        All deposit submissions have been verified.
                      </td>
                    </tr>
                  ) : (
                    pendingDeposits.map((d) => (
                      <tr key={d.id}>
                        <td className="px-4 py-3 font-mono">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">{d.date}</div>
                          <div className="text-[11px] text-slate-400">{d.id}</div>
                        </td>
                        <td className="px-3 py-3 font-mono font-bold text-[#0B1324] dark:text-slate-100">
                          {d.username}
                        </td>
                        <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                          <div>{d.description || 'Deposit'}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {d.paymentMethod || 'CASH'}
                            {d.transactionRef ? ` · Ref: ${d.transactionRef}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                          {formatBDT(d.amount)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {(d.receiptFileId || d.receiptUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openAttachment(
                                    `Deposit Receipt (${d.id})`,
                                    d.receiptFileId || d.receiptUrl
                                  )
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                              >
                                <ImageIcon className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                                Receipt
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: `Approve Deposit (${d.id})`,
                                  targetTab: 'DEPOSITS',
                                  description:
                                    'Approves this deposit so it immediately counts toward member balance and team cash.',
                                  details: [
                                    `Member: ${d.username} · ${d.date}`,
                                    `Amount: ${formatBDT(d.amount)}`,
                                  ],
                                  confirmLabel: 'Approve Deposit',
                                  action: async () => {
                                    setBusy(true);
                                    try {
                                      await reviewDepositApi(d.id, {
                                        spreadsheetId: dashboard.inspection.spreadsheetId,
                                        decision: 'APPROVED',
                                      });
                                      setNotice(`Deposit ${d.id} approved.`);
                                      await onRefresh();
                                    } finally {
                                      setBusy(false);
                                    }
                                  },
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0D625B]"
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: `Reject Deposit (${d.id})`,
                                  targetTab: 'DEPOSITS',
                                  description: 'Rejects this deposit and notifies the member.',
                                  details: [`Member: ${d.username}`, `Amount: ${formatBDT(d.amount)}`],
                                  confirmLabel: 'Reject Deposit',
                                  destructive: true,
                                  reasonInput: {
                                    label: 'Rejection Reason',
                                    placeholder: 'e.g. Reference TrxID not received',
                                    required: true,
                                    minLength: 3,
                                  },
                                  action: async (reason = '') => {
                                    setBusy(true);
                                    try {
                                      await reviewDepositApi(d.id, {
                                        spreadsheetId: dashboard.inspection.spreadsheetId,
                                        decision: 'REJECTED',
                                        note: reason,
                                      });
                                      setNotice(`Deposit ${d.id} rejected.`);
                                      await onRefresh();
                                    } finally {
                                      setBusy(false);
                                    }
                                  },
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                            >
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pending Expenses Queue */}
          <div>
            <h3 className="mb-2.5 font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
              Pending Mess Expenses ({pendingExpenses.length})
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-4 py-2.5">ID / Date</th>
                    <th className="px-3 py-2.5">Paid By</th>
                    <th className="px-3 py-2.5">Category &amp; Item</th>
                    <th className="px-3 py-2.5 text-right">Amount (৳)</th>
                    <th className="px-4 py-2.5 text-right">Verify</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pendingExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-400 dark:text-slate-500">
                        All expense submissions have been verified.
                      </td>
                    </tr>
                  ) : (
                    pendingExpenses.map((ex) => (
                      <tr key={ex.id}>
                        <td className="px-4 py-3 font-mono">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                            {ex.date}
                          </div>
                          <div className="text-[11px] text-slate-400">{ex.id}</div>
                        </td>
                        <td className="px-3 py-3 font-mono font-bold text-[#0B1324] dark:text-slate-100">
                          {ex.paidByUsername}
                        </td>
                        <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                            {ex.description}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {ex.category} · {ex.paymentMethod || 'CASH'}
                            {ex.transactionRef ? ` · Ref: ${ex.transactionRef}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                          {formatBDT(ex.amount)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {(ex.receiptFileId || ex.receiptUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openAttachment(
                                    `Expense Bill (${ex.id})`,
                                    ex.receiptFileId || ex.receiptUrl
                                  )
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                              >
                                <ImageIcon className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                                Bill
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: `Approve Expense (${ex.id})`,
                                  targetTab: 'EXPENSES',
                                  description:
                                    'Approves this expense so it counts toward team expenses and meal rate.',
                                  details: [
                                    `${ex.category}: ${ex.description}`,
                                    `Amount: ${formatBDT(ex.amount)}`,
                                  ],
                                  confirmLabel: 'Approve Expense',
                                  action: async () => {
                                    setBusy(true);
                                    try {
                                      await reviewExpenseApi(ex.id, {
                                        spreadsheetId: dashboard.inspection.spreadsheetId,
                                        decision: 'APPROVED',
                                      });
                                      setNotice(`Expense ${ex.id} approved.`);
                                      await onRefresh();
                                    } finally {
                                      setBusy(false);
                                    }
                                  },
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0D625B]"
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: `Reject Expense (${ex.id})`,
                                  targetTab: 'EXPENSES',
                                  description: 'Rejects this expense and notifies the submitting member.',
                                  details: [
                                    `${ex.category}: ${ex.description}`,
                                    `Amount: ${formatBDT(ex.amount)}`,
                                  ],
                                  confirmLabel: 'Reject Expense',
                                  destructive: true,
                                  reasonInput: {
                                    label: 'Rejection Reason',
                                    placeholder: 'e.g. Duplicate bazar bill',
                                    required: true,
                                    minLength: 3,
                                  },
                                  action: async (reason = '') => {
                                    setBusy(true);
                                    try {
                                      await reviewExpenseApi(ex.id, {
                                        spreadsheetId: dashboard.inspection.spreadsheetId,
                                        decision: 'REJECTED',
                                        note: reason,
                                      });
                                      setNotice(`Expense ${ex.id} rejected.`);
                                      await onRefresh();
                                    } finally {
                                      setBusy(false);
                                    }
                                  },
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                            >
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'disputes' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Flag className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
              <span>
                Approving a dispute with non-zero delta automatically posts an audited{' '}
                <span className="font-mono font-semibold">CORRECTION</span> adjustment without
                mutating original rows.
              </span>
            </div>
            <button
              type="button"
              onClick={loadDisputes}
              disabled={disputesLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${disputesLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {reviewTarget && (
            <form
              onSubmit={handleSubmitDisputeReview}
              className="space-y-3 rounded-xl border border-[#0F766E] bg-teal-50/50 p-4 dark:border-teal-800 dark:bg-teal-950/30"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-[#0B1324] dark:text-slate-100">
                  {reviewTarget.decision === 'APPROVED' ? 'Approve' : 'Reject'} Dispute{' '}
                  {reviewTarget.dispute.disputeId} ({reviewTarget.dispute.targetRecordId})
                </div>
                <button
                  type="button"
                  onClick={() => setReviewTarget(null)}
                  className="text-xs text-slate-500 hover:text-[#0B1324] dark:text-slate-400"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                {reviewTarget.decision === 'APPROVED' && (
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Approved Correction (BDT ৳)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={approvedDeltaInput}
                      onChange={(e) => setApprovedDeltaInput(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}
                <div className={reviewTarget.decision === 'APPROVED' ? 'sm:col-span-7' : 'sm:col-span-10'}>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Admin Review Note (Required)
                  </label>
                  <input
                    type="text"
                    required
                    value={reviewNoteInput}
                    onChange={(e) => setReviewNoteInput(e.target.value)}
                    placeholder="State decision rationale for audit trail and member notification..."
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-end sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className={`h-9 w-full rounded-lg px-3 text-xs font-semibold text-white ${
                      reviewTarget.decision === 'APPROVED'
                        ? 'bg-[#0F766E] hover:bg-[#0D625B]'
                        : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    {busy ? 'Saving...' : 'Confirm'}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-4 py-2.5">Dispute / Target</th>
                  <th className="px-3 py-2.5">Member</th>
                  <th className="px-3 py-2.5">Explanation &amp; Outcome</th>
                  <th className="px-3 py-2.5 text-right">Delta (৳)</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {disputes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400 dark:text-slate-500">
                      No financial disputes recorded.
                    </td>
                  </tr>
                ) : (
                  disputes.map((d) => (
                    <tr key={d.disputeId} className="align-top">
                      <td className="px-4 py-3 font-mono">
                        <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                          {d.disputeId}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {d.targetRecordType}: {d.targetRecordId}
                        </div>
                        <div className="text-[10px] text-slate-400">{d.month}</div>
                      </td>
                      <td className="px-3 py-3 font-mono font-bold text-[#0B1324] dark:text-slate-100">
                        <div>{d.username}</div>
                        <span
                          className={`mt-1 inline-block rounded-md border px-1.5 py-0.5 text-[10px] ${
                            d.status === 'APPROVED'
                              ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                              : d.status === 'REJECTED'
                              ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                              : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {d.status}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                        <div>{d.description}</div>
                        {d.reviewNote && (
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            Review ({d.reviewedBy}): {d.reviewNote}
                          </div>
                        )}
                        {d.resolutionAdjustmentId && (
                          <div className="mt-0.5 font-mono text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                            Created Adjustment: {d.resolutionAdjustmentId}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold tabular-nums dark:text-slate-100">
                        {d.requestedAmountDelta > 0 ? '+' : ''}
                        {formatBDT(d.requestedAmountDelta)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {(d.attachmentFileId || d.attachmentUrl) && (
                            <button
                              type="button"
                              onClick={() =>
                                openAttachment(
                                  `Dispute Evidence (${d.disputeId})`,
                                  d.attachmentFileId || d.attachmentUrl
                                )
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                            >
                              <ImageIcon className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                              Proof
                            </button>
                          )}
                          {d.status === 'PENDING' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewTarget({ dispute: d, decision: 'APPROVED' });
                                  setApprovedDeltaInput(String(d.requestedAmountDelta));
                                  setReviewNoteInput('');
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0D625B]"
                              >
                                <Check className="h-3.5 w-3.5" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewTarget({ dispute: d, decision: 'REJECTED' });
                                  setApprovedDeltaInput('0');
                                  setReviewNoteInput('');
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                              >
                                <XCircle className="h-3.5 w-3.5" /> Reject
                              </button>
                            </>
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
      )}

      {subTab === 'recovery' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0B1324] dark:text-slate-100">
              <History className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
              Inspect Immutable Version History &amp; Issue Corrective Entry
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Review all original values and field changes stored in ACTIVITY_LOG for any Record ID
              and create linked corrective entries without overwriting history.
            </p>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <select
                value={quickPickIds.some((i) => i.id === recoveryRecordId) ? recoveryRecordId : ''}
                onChange={(e) => {
                  setRecoveryRecordId(e.target.value);
                  if (e.target.value) handleLoadRecovery(e.target.value);
                }}
                className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] sm:col-span-5 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="">Quick-pick recent transaction...</option>
                {quickPickIds.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={recoveryRecordId}
                onChange={(e) => setRecoveryRecordId(e.target.value)}
                placeholder="Or enter Record ID (DEP-..., EXP-..., ADJ-...)"
                className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] sm:col-span-5 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={recoveryLoading}
                onClick={() => handleLoadRecovery()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0B1324] px-4 text-xs font-semibold text-white hover:bg-[#16223C] disabled:opacity-60 sm:col-span-2 dark:bg-[#0F766E]"
              >
                <Search className="h-3.5 w-3.5" />
                {recoveryLoading ? 'Loading...' : 'Inspect'}
              </button>
            </div>
          </div>

          {recoveryData && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
                    <span className="font-mono text-xs font-bold text-[#0B1324] dark:text-slate-100">
                      Current Sheet Snapshot: {recoveryData.recordId} ({recoveryData.module})
                    </span>
                  </div>
                  {recoveryData.currentSnapshot ? (
                    <dl className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
                      {Object.entries(recoveryData.currentSnapshot)
                        .filter(([, v]) => v !== '' && v !== null && v !== undefined)
                        .map(([k, v]) => (
                          <div
                            key={k}
                            className="rounded-lg border border-slate-100 bg-[#F7F7F5] p-2 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <dt className="font-mono text-[10px] uppercase text-slate-400">{k}</dt>
                            <dd className="mt-0.5 break-all font-mono text-[11px] font-semibold text-[#0B1324] dark:text-slate-200">
                              {String(v)}
                            </dd>
                          </div>
                        ))}
                    </dl>
                  ) : (
                    <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                      No active row found in current module sheet; historical audit entries shown below.
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800">
                  <div className="border-b border-slate-100 px-4 py-3 text-xs font-bold text-[#0B1324] dark:border-slate-800 dark:text-slate-100">
                    Audit Version Timeline ({recoveryData.versions.length})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {recoveryData.versions.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-400">
                        No ACTIVITY_LOG versions recorded for {recoveryData.recordId}.
                      </div>
                    ) : (
                      recoveryData.versions.map((v) => (
                        <div key={v.id} className="space-y-1.5 p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                              {v.action} · {v.actor}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              {formatDhakaDateTime(v.timestamp)}
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">{v.details}</div>
                          {(v.oldValue || v.newValue) && (
                            <div className="grid grid-cols-1 gap-1.5 font-mono text-[10px] sm:grid-cols-2">
                              {v.oldValue && (
                                <div className="break-all rounded border border-red-200 bg-red-50/70 px-2 py-1 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                                  OLD: {v.oldValue}
                                </div>
                              )}
                              {v.newValue && (
                                <div className="break-all rounded border border-teal-200 bg-teal-50/70 px-2 py-1 text-[#0F766E] dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-[#14B8A6]">
                                  NEW: {v.newValue}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Create Linked Corrective Entry */}
              <form
                onSubmit={handleSubmitRecoveryCorrection}
                className="h-fit space-y-3.5 rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="text-sm font-bold text-[#0B1324] dark:text-slate-100">
                  Issue Audited Corrective Entry
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Creates a new transaction or adjustment linked to{' '}
                  <span className="font-mono font-semibold">{recoveryData.recordId}</span>.
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Entry Mode
                    </label>
                    <select
                      value={corrMode}
                      onChange={(e) =>
                        setCorrMode(e.target.value as 'CORRECTION' | 'DEPOSIT' | 'EXPENSE')
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="CORRECTION">ADJUSTMENT (CORRECTION)</option>
                      <option value="DEPOSIT">REVERSAL/NEW DEPOSIT</option>
                      <option value="EXPENSE">NEW EXPENSE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Member
                    </label>
                    <select
                      value={corrUsername}
                      onChange={(e) => setCorrUsername(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {dashboard.members.map((m) => (
                        <option key={m.username} value={m.username}>
                          {m.username}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Target Month
                    </label>
                    <input
                      type="month"
                      value={corrMonth}
                      onChange={(e) => setCorrMonth(e.target.value)}
                      required
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Amount (BDT ৳)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={corrAmount}
                      onChange={(e) => setCorrAmount(e.target.value)}
                      placeholder="Signed for CORRECTION"
                      required
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Corrective Audit Reason
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    placeholder="Explain why this linked corrective entry is being issued..."
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" /> Create Corrective Entry
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {previewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1324]/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (previewModal.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
            setPreviewModal(null);
          }}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0F172A]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                {previewModal.title}
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (previewModal.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
                  setPreviewModal(null);
                }}
                className="rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex min-h-[200px] items-center justify-center rounded-lg border border-slate-200 bg-[#F7F7F5] p-3 dark:border-slate-800 dark:bg-slate-900">
              {previewModal.loading ? (
                <span className="text-xs text-slate-500">Loading image...</span>
              ) : previewModal.error ? (
                <span className="text-xs font-medium text-red-600 dark:text-red-400">
                  {previewModal.error}
                </span>
              ) : previewModal.objectUrl ? (
                <img
                  src={previewModal.objectUrl}
                  alt={previewModal.title}
                  className="max-h-[420px] w-auto rounded object-contain"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab={confirmState?.targetTab || 'VERIFICATION'}
        description={confirmState?.description || ''}
        details={confirmState?.details || []}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        destructive={confirmState?.destructive}
        reasonInput={confirmState?.reasonInput}
        busy={busy}
        onConfirm={async (reason) => {
          if (!confirmState) return;
          try {
            await confirmState.action(reason);
            setConfirmState(null);
          } catch (err) {
            setConfirmState(null);
            setError(err instanceof Error ? err.message : 'Verification action failed.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
