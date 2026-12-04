import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Ban,
  Check,
  FileDown,
  Flag,
  Image as ImageIcon,
  Lock,
  Pencil,
  Plus,
  Search,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  addExpenseApi,
  downloadTransactionReceiptPdfApi,
  fetchAttachmentObjectUrlApi,
  generateClientRequestId,
  reviewExpenseApi,
  submitDisputeApi,
  updateExpenseApi,
  uploadReceiptImageApi,
  voidExpenseApi,
} from '../lib/api';
import { formatBDT } from '../lib/formatters';
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  type AuthSessionUser,
  type ExpenseEntry,
  type MessDashboardData,
  type PaymentMethod,
  type TransactionStatus,
} from '../types/mess';
import { ConfirmDialog, type ConfirmDialogProps } from './ConfirmDialog';

interface ExpensesPanelProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
  onRefresh: () => Promise<void>;
}

const STATUS_TABS: Array<{ id: 'ALL' | TransactionStatus; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'REJECTED', label: 'Rejected' },
  { id: 'VOID', label: 'Void' },
];

function statusTagClass(status: TransactionStatus): string {
  if (status === 'APPROVED') {
    return 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]';
  }
  if (status === 'PENDING') {
    return 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300';
  }
  if (status === 'REJECTED') {
    return 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300';
  }
  return 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400';
}

export function ExpensesPanel({ dashboard, currentUser, onRefresh }: ExpensesPanelProps) {
  const isClosed = dashboard.selectedMonthClosed;
  const isMaster = currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL';
  const myProfile = dashboard.members.find((m) => m.username === currentUser.username);
  const isMemberActive = !myProfile || myProfile.lifecycleState === 'ACTIVE';
  const canAdd = !isClosed && isMemberActive && (isMaster || currentUser.permissions.add_expenses);
  const canEdit = !isClosed && isMemberActive && (isMaster || currentUser.permissions.edit_expenses);
  const canVoid = !isClosed && isMemberActive && (isMaster || currentUser.permissions.delete_expenses);

  const excludedSet = useMemo(
    () => new Set(dashboard.inspection.settings.excludedExpenseCategories || []),
    [dashboard.inspection.settings.excludedExpenseCategories]
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(dashboard.todayDate);
  const [category, setCategory] = useState<string>('Bazar');
  const [description, setDescription] = useState('');
  const [paidByUsername, setPaidByUsername] = useState(
    dashboard.members[0]?.username || 'MRINAL'
  );
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [transactionRef, setTransactionRef] = useState('');
  const [receiptFileId, setReceiptFileId] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionStatus>('ALL');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const [busy, setBusy] = useState(false);
  const [receiptBusyId, setReceiptBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [previewModal, setPreviewModal] = useState<{
    title: string;
    objectUrl: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Financial Dispute modal state
  const [disputeTarget, setDisputeTarget] = useState<ExpenseEntry | null>(null);
  const [disputeDelta, setDisputeDelta] = useState('0');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [disputeFileId, setDisputeFileId] = useState('');
  const [disputeUrl, setDisputeUrl] = useState('');
  const [disputeFileName, setDisputeFileName] = useState('');
  const [disputeUploading, setDisputeUploading] = useState(false);
  const [disputeBusy, setDisputeBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (previewModal?.objectUrl) {
        URL.revokeObjectURL(previewModal.objectUrl);
      }
    };
  }, [previewModal]);

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    details: string[];
    confirmLabel: string;
    destructive?: boolean;
    reasonInput?: ConfirmDialogProps['reasonInput'];
    action: (reason?: string) => Promise<void>;
  } | null>(null);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dashboard.expenses.filter((ex) => {
      if (catFilter !== 'ALL' && ex.category !== catFilter) return false;
      if (statusFilter !== 'ALL' && ex.approvalStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        ex.id.toLowerCase().includes(q) ||
        ex.description.toLowerCase().includes(q) ||
        ex.category.toLowerCase().includes(q) ||
        ex.paidByUsername.toLowerCase().includes(q) ||
        (ex.transactionRef || '').toLowerCase().includes(q) ||
        ex.date.includes(q)
      );
    });
  }, [dashboard.expenses, catFilter, statusFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [search, catFilter, statusFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredExpenses.length / pageSize));
  const paginatedExpenses = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredExpenses.slice(start, start + pageSize);
  }, [filteredExpenses, page, pageSize]);

  const resetForm = () => {
    setEditingId(null);
    setDate(dashboard.todayDate);
    setCategory('Bazar');
    setDescription('');
    setPaidByUsername(dashboard.members[0]?.username || 'MRINAL');
    setAmount('');
    setNote('');
    setPaymentMethod('CASH');
    setTransactionRef('');
    setReceiptFileId('');
    setReceiptUrl('');
    setReceiptFileName('');
  };

  const handleReceiptFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Receipt screenshot must be PNG, JPEG, or WebP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Receipt screenshot must be 2 MB or smaller.');
      return;
    }

    setUploadingReceipt(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const uploaded = await uploadReceiptImageApi({
          spreadsheetId: dashboard.inspection.spreadsheetId,
          kind: 'EXPENSE',
          fileName: file.name,
          base64Data: result,
        });
        setReceiptFileId(uploaded.fileId);
        setReceiptUrl(uploaded.receiptUrl);
        setReceiptFileName(file.name);
        setNotice(`Receipt image "${file.name}" uploaded to Google Drive.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to upload receipt screenshot.');
      } finally {
        setUploadingReceipt(false);
      }
    };
    reader.onerror = () => {
      setUploadingReceipt(false);
      setError('Unable to read selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const openReceiptPreview = async (title: string, urlOrFileId: string) => {
    setPreviewModal({ title, objectUrl: null, loading: true, error: null });
    try {
      const objUrl = await fetchAttachmentObjectUrlApi(
        dashboard.inspection.spreadsheetId,
        urlOrFileId
      );
      setPreviewModal({ title, objectUrl: objUrl, loading: false, error: null });
    } catch (err) {
      setPreviewModal({
        title,
        objectUrl: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load receipt screenshot.',
      });
    }
  };

  const closePreviewModal = () => {
    if (previewModal?.objectUrl) {
      URL.revokeObjectURL(previewModal.objectUrl);
    }
    setPreviewModal(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isClosed) return;
    setError(null);
    setNotice(null);
    const num = Number(amount);
    if (!date || !description.trim() || !paidByUsername || !Number.isFinite(num) || num <= 0) {
      setError('Date, description, paying member, and positive BDT amount are required.');
      return;
    }

    const isUpdate = Boolean(editingId);
    const reqId = isUpdate ? undefined : generateClientRequestId('EXP');
    const cleanRef = transactionRef.trim();
    const methodLabel =
      PAYMENT_METHODS.find((m) => m.value === paymentMethod)?.label || paymentMethod;

    setConfirmState({
      open: true,
      title: isUpdate ? 'Update Expense Entry' : 'Record Mess Expense',
      description: isUpdate
        ? 'Updates this expense in EXPENSES with updatedBy audit metadata and verification details.'
        : dashboard.inspection.settings.requireTransactionApproval &&
          !(isMaster && dashboard.inspection.settings.autoApproveAdminEntries)
        ? 'Submits this expense with PENDING approval status for Master Admin review.'
        : 'Writes an APPROVED expense record with a unique EXP-ID to EXPENSES and updates meal rate.',
      details: [
        `Category: ${category} (${excludedSet.has(category) ? 'Excluded from Meal Rate' : 'Included in Meal Rate'})`,
        `Item: ${description.trim()}`,
        `Paid By: ${paidByUsername} · Date: ${date}`,
        `Amount: ${formatBDT(num)} · Method: ${methodLabel}${cleanRef ? ` · Ref: ${cleanRef}` : ''}`,
        ...(receiptFileId ? [`Receipt Attachment: ${receiptFileName || receiptFileId}`] : []),
      ],
      confirmLabel: isUpdate ? 'Save Expense Changes' : 'Save Expense',
      action: async () => {
        setBusy(true);
        try {
          if (editingId) {
            const res = await updateExpenseApi(editingId, {
              spreadsheetId: dashboard.inspection.spreadsheetId,
              date,
              category,
              description: description.trim(),
              paidByUsername,
              amount: num,
              note: note.trim(),
              paymentMethod,
              transactionRef: cleanRef,
              receiptFileId,
              receiptUrl,
            });
            setNotice(`Expense ${editingId} updated (${res.approvalStatus}).`);
          } else {
            const res = await addExpenseApi({
              spreadsheetId: dashboard.inspection.spreadsheetId,
              date,
              category,
              description: description.trim(),
              paidByUsername,
              amount: num,
              note: note.trim(),
              paymentMethod,
              transactionRef: cleanRef,
              receiptFileId,
              receiptUrl,
              clientRequestId: reqId,
            });
            setNotice(`Expense ${res.id} recorded (${res.approvalStatus}).`);
          }
          resetForm();
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestVoid = (entry: ExpenseEntry) => {
    if (isClosed || entry.approvalStatus === 'VOID') return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: 'Void Expense Record',
      description:
        'Marks this expense as VOID without deleting the historical row. Excluded from meal rate & totals; audit trail preserved.',
      details: [
        `Record ID: ${entry.id}`,
        `${entry.category}: ${entry.description}`,
        `Amount: ${formatBDT(entry.amount)}`,
      ],
      confirmLabel: 'Confirm Void Expense',
      destructive: true,
      reasonInput: {
        label: 'Audit Reason for Voiding',
        placeholder: 'e.g., Duplicate bazar bill or cancelled purchase',
        required: true,
        minLength: 4,
      },
      action: async (reason = '') => {
        setBusy(true);
        try {
          await voidExpenseApi(entry.id, dashboard.inspection.spreadsheetId, reason);
          setNotice(`Expense ${entry.id} marked VOID.`);
          if (editingId === entry.id) resetForm();
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestApprove = (entry: ExpenseEntry) => {
    if (!isMaster || entry.approvalStatus !== 'PENDING') return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Approve Expense (${entry.id})`,
      description:
        'Approves this expense so it immediately counts toward shared expenses, meal rate, and notifications.',
      details: [
        `${entry.category}: ${entry.description}`,
        `Paid By: ${entry.paidByUsername} · ${entry.date}`,
        `Amount: ${formatBDT(entry.amount)}`,
      ],
      confirmLabel: 'Approve Expense',
      action: async () => {
        setBusy(true);
        try {
          await reviewExpenseApi(entry.id, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            decision: 'APPROVED',
          });
          setNotice(`Expense ${entry.id} approved.`);
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestReject = (entry: ExpenseEntry) => {
    if (!isMaster || entry.approvalStatus !== 'PENDING') return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Reject Expense (${entry.id})`,
      description:
        'Marks this expense REJECTED and notifies the submitting member. Rejected expenses do not count toward meal rate.',
      details: [
        `${entry.category}: ${entry.description}`,
        `Amount: ${formatBDT(entry.amount)}`,
      ],
      confirmLabel: 'Reject Expense',
      destructive: true,
      reasonInput: {
        label: 'Rejection Reason',
        placeholder: 'e.g., Unverified receipt or non-mess personal item',
        required: true,
        minLength: 3,
      },
      action: async (reason = '') => {
        setBusy(true);
        try {
          await reviewExpenseApi(entry.id, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            decision: 'REJECTED',
            note: reason,
          });
          setNotice(`Expense ${entry.id} rejected.`);
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleDownloadVoucher = async (entry: ExpenseEntry) => {
    setReceiptBusyId(entry.id);
    setError(null);
    try {
      await downloadTransactionReceiptPdfApi(
        dashboard.inspection.spreadsheetId,
        'EXPENSE',
        entry.id
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download expense PDF voucher.');
    } finally {
      setReceiptBusyId(null);
    }
  };

  const openDisputeModal = (entry: ExpenseEntry) => {
    setError(null);
    setNotice(null);
    setDisputeTarget(entry);
    setDisputeDelta('0');
    setDisputeDesc('');
    setDisputeFileId('');
    setDisputeUrl('');
    setDisputeFileName('');
  };

  const handleDisputeEvidenceChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Dispute evidence image must be PNG, JPEG, or WebP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Dispute evidence image must be 2 MB or smaller.');
      return;
    }
    setDisputeUploading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const uploaded = await uploadReceiptImageApi({
          spreadsheetId: dashboard.inspection.spreadsheetId,
          kind: 'DISPUTE',
          fileName: file.name,
          base64Data: result,
        });
        setDisputeFileId(uploaded.fileId);
        setDisputeUrl(uploaded.receiptUrl);
        setDisputeFileName(file.name);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to upload dispute evidence.');
      } finally {
        setDisputeUploading(false);
      }
    };
    reader.onerror = () => {
      setDisputeUploading(false);
      setError('Unable to read selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitDispute = async (e: FormEvent) => {
    e.preventDefault();
    if (!disputeTarget) return;
    const delta = Number(disputeDelta || '0');
    if (!Number.isFinite(delta)) {
      setError('Enter a valid signed BDT difference (or 0 for record note/void dispute).');
      return;
    }
    if (disputeDesc.trim().length < 5) {
      setError('Please enter at least 5 characters explaining the discrepancy.');
      return;
    }
    setDisputeBusy(true);
    setError(null);
    try {
      const res = await submitDisputeApi({
        spreadsheetId: dashboard.inspection.spreadsheetId,
        targetRecordType: 'EXPENSE',
        targetRecordId: disputeTarget.id,
        requestedAmountDelta: delta,
        description: disputeDesc.trim(),
        attachmentFileId: disputeFileId || undefined,
        attachmentUrl: disputeUrl || undefined,
      });
      setDisputeTarget(null);
      setNotice(
        `Financial dispute ${res.dispute.disputeId} submitted for ${disputeTarget.id} and routed to Master Admin MRINAL.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit financial dispute.');
    } finally {
      setDisputeBusy(false);
    }
  };

  const approvedFilteredTotal = useMemo(
    () =>
      filteredExpenses
        .filter((e) => e.approvalStatus === 'APPROVED')
        .reduce((s, e) => s + e.amount, 0),
    [filteredExpenses]
  );

  return (
    <div className="space-y-6">
      {!isMemberActive && myProfile && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Your membership lifecycle state is {myProfile.lifecycleState}. Historical expenses and PDF
            vouchers remain accessible, while expense modifications are disabled.
          </span>
        </div>
      )}

      {isClosed && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            This accounting month is CLOSED &amp; LOCKED. Adding, editing, or voiding expenses is
            disabled unless reopened by Master Admin MRINAL. PDF vouchers remain downloadable.
          </span>
        </div>
      )}

      {/* Category Summary Strip (Approved Only) */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {dashboard.categoryBreakdown.slice(0, 4).map((cat) => (
          <div
            key={cat.category}
            className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]"
          >
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span className="truncate">{cat.category}</span>
              <span className="font-mono text-[#0F766E] dark:text-[#14B8A6]">
                {cat.percentage}%
              </span>
            </div>
            <div className="mt-2 font-mono text-xl font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
              {formatBDT(cat.amount)}
            </div>
            <div className="mt-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {cat.includedInMealRate ? 'Included in Meal Rate' : 'Excluded from Meal Rate'}
            </div>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {(canAdd || (canEdit && editingId)) && (
          <section className="rounded-xl border border-slate-200/90 bg-white p-6 xl:col-span-4 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                {editingId ? `Edit Expense (${editingId})` : 'Add Mess Expense'}
              </h2>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-[#0B1324] dark:text-slate-400 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
            </div>

            {error && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {error}
              </div>
            )}
            {notice && (
              <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
                {notice}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Date
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c} {excludedSet.has(c) ? '(Excluded)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  placeholder="Chicken, rice, vegetables, cylinder..."
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Paid By
                  </label>
                  <select
                    value={paidByUsername}
                    onChange={(e) => setPaidByUsername(e.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {dashboard.members.map((m) => (
                      <option key={m.username} value={m.username}>
                        {m.username}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Amount (৳)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="850.00"
                    required
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm.value} value={pm.value}>
                        {pm.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Transaction Ref
                  </label>
                  <input
                    type="text"
                    value={transactionRef}
                    onChange={(e) => setTransactionRef(e.target.value)}
                    placeholder="Memo / TrxID"
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Receipt or quantity note"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Receipt / Bill Photo (Optional · Max 2 MB)
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                    {uploadingReceipt ? 'Uploading...' : receiptFileId ? 'Replace Photo' : 'Attach Photo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={uploadingReceipt || busy}
                      onChange={handleReceiptFileChange}
                      className="hidden"
                    />
                  </label>
                  {receiptFileId && (
                    <>
                      <button
                        type="button"
                        onClick={() => openReceiptPreview('Uploaded Expense Bill', receiptFileId)}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 text-xs font-semibold text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/50 dark:text-[#14B8A6]"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        {receiptFileName ? receiptFileName.slice(0, 18) : 'Attached'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptFileId('');
                          setReceiptUrl('');
                          setReceiptFileName('');
                        }}
                        className="h-9 rounded-lg border border-slate-200 px-2 text-xs text-slate-500 hover:text-red-600 dark:border-slate-700"
                        title="Remove attachment"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || uploadingReceipt}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1324] text-sm font-semibold text-white transition-colors hover:bg-[#16223C] disabled:opacity-60 dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
              >
                <Plus className="h-4 w-4" />
                {editingId ? 'Save Expense Changes' : 'Record Expense'}
              </button>
            </form>
          </section>
        )}

        <section
          className={`rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#0F172A] ${
            canAdd || (canEdit && editingId) ? 'xl:col-span-8' : 'xl:col-span-12'
          }`}
        >
          <div className="flex flex-col gap-3 border-b border-slate-100 p-5 dark:border-slate-800">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                  Expense Ledger
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredExpenses.length} expense record(s) · Approved Total{' '}
                  <span className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                    {formatBDT(approvedFilteredTotal)}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search bazar, member, ref..."
                    className="h-9 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <select
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="ALL">All Categories</option>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`h-7 rounded-md px-2.5 font-mono text-[11px] font-semibold transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                      : 'border border-slate-200 bg-[#F7F7F5] text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {!canAdd && !(canEdit && editingId) && error && (
            <div className="m-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}
          {!canAdd && !(canEdit && editingId) && notice && (
            <div className="m-4 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
              {notice}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-5 py-3">ID / Date</th>
                  <th className="px-3 py-3">Category, Item &amp; Status</th>
                  <th className="px-3 py-3">Paid By &amp; Verification</th>
                  <th className="px-3 py-3 text-right">Amount (৳)</th>
                  <th className="px-5 py-3 text-right">Voucher &amp; Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-slate-400 dark:text-slate-500">
                      No expense entries match the current filter.
                    </td>
                  </tr>
                ) : (
                  paginatedExpenses.map((ex) => {
                    const isExcluded = excludedSet.has(ex.category);
                    const isVoid = ex.approvalStatus === 'VOID';
                    return (
                      <tr key={ex.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3.5 font-mono">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                            {ex.date}
                          </div>
                          <div className="text-[11px] text-slate-400">{ex.id}</div>
                        </td>
                        <td className="px-3 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[#0B1324] dark:text-slate-100">
                              {ex.description}
                            </span>
                            <span
                              className={`inline-block rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${statusTagClass(
                                ex.approvalStatus
                              )}`}
                            >
                              {ex.approvalStatus}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {ex.category}{' '}
                            <span
                              className={`font-mono ${
                                isExcluded
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-[#0F766E] dark:text-[#14B8A6]'
                              }`}
                            >
                              ({isExcluded ? 'Excluded' : 'Meal Rate'})
                            </span>
                            {ex.note ? ` · ${ex.note}` : ''}
                          </div>
                          {ex.reviewNote && (
                            <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                              Note: {ex.reviewNote}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3.5">
                          <div className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                            {ex.paidByUsername}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {ex.paymentMethod || 'CASH'}
                            {ex.transactionRef ? ` · Ref: ${ex.transactionRef}` : ''}
                          </div>
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right font-mono font-semibold tabular-nums ${
                            isVoid
                              ? 'text-slate-400 line-through opacity-60 dark:text-slate-500'
                              : 'text-[#0B1324] dark:text-slate-100'
                          }`}
                        >
                          {formatBDT(ex.amount)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {(ex.receiptFileId || ex.receiptUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openReceiptPreview(
                                    `Expense Bill (${ex.id})`,
                                    ex.receiptFileId || ex.receiptUrl
                                  )
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                title="View uploaded bill photo"
                              >
                                <ImageIcon className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                                Img
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={receiptBusyId === ex.id}
                              onClick={() => handleDownloadVoucher(ex)}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              title="Download PDF Expense Voucher"
                            >
                              <FileDown className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                              PDF
                            </button>
                            {isMaster && ex.approvalStatus === 'PENDING' && !isClosed && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => requestApprove(ex)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0F766E] px-2 text-[11px] font-semibold text-white hover:bg-[#0D625B]"
                                  title="Approve expense"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestReject(ex)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                                  title="Reject expense"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  Reject
                                </button>
                              </>
                            )}
                            {canEdit && !isVoid && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(ex.id);
                                  setDate(ex.date);
                                  setCategory(ex.category);
                                  setDescription(ex.description);
                                  setPaidByUsername(ex.paidByUsername);
                                  setAmount(String(ex.amount));
                                  setNote(ex.note);
                                  setPaymentMethod(ex.paymentMethod || 'CASH');
                                  setTransactionRef(ex.transactionRef || '');
                                  setReceiptFileId(ex.receiptFileId || '');
                                  setReceiptUrl(ex.receiptUrl || '');
                                  setReceiptFileName(ex.receiptFileId ? 'Attached Image' : '');
                                }}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-[#0B1324] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                title="Edit expense"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canVoid && !isVoid && (
                              <button
                                type="button"
                                onClick={() => requestVoid(ex)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                                title="Void expense (audit-preserved)"
                              >
                                <Ban className="h-3 w-3" /> Void
                              </button>
                            )}
                            {!isVoid && isMemberActive && (
                              <button
                                type="button"
                                onClick={() => openDisputeModal(ex)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 bg-amber-50/60 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                                title="Dispute shared expense or meal-rate impact"
                              >
                                <Flag className="h-3 w-3" /> Dispute
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredExpenses.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs dark:border-slate-800">
              <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <span>Rows:</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="h-7 rounded border border-slate-200 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                </select>
                <span>
                  Page {page} of {totalPages} ({filteredExpenses.length} total)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 rounded border border-slate-200 px-2.5 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 rounded border border-slate-200 px-2.5 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Receipt Image Preview Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1324]/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={closePreviewModal}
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
                onClick={closePreviewModal}
                className="rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex min-h-[200px] items-center justify-center rounded-lg border border-slate-200 bg-[#F7F7F5] p-3 dark:border-slate-800 dark:bg-slate-900">
              {previewModal.loading ? (
                <span className="text-xs text-slate-500">Loading receipt image...</span>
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

      {/* Financial Dispute Submission Modal */}
      {disputeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1324]/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setDisputeTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0F172A]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1324] dark:text-slate-100">
                  Dispute Expense ({disputeTarget.id})
                </h3>
                <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                  {disputeTarget.category} · {disputeTarget.date} · {formatBDT(disputeTarget.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDisputeTarget(null)}
                className="rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitDispute} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Requested Adjustment Delta (Signed BDT ৳)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={disputeDelta}
                  onChange={(e) => setDisputeDelta(e.target.value)}
                  placeholder="e.g. -120 or 150 (0 for note review)"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Dispute Explanation (Required)
                </label>
                <textarea
                  rows={3}
                  required
                  value={disputeDesc}
                  onChange={(e) => setDisputeDesc(e.target.value)}
                  placeholder="Explain the bill discrepancy, category mismatch, or shared calculation concern..."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Supporting Evidence Image (Optional · Max 2 MB)
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                    <Upload className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                    {disputeUploading ? 'Uploading...' : disputeFileId ? 'Replace Image' : 'Attach Proof'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={disputeUploading || disputeBusy}
                      onChange={handleDisputeEvidenceChange}
                      className="hidden"
                    />
                  </label>
                  {disputeFileId && (
                    <span className="truncate font-mono text-[11px] text-[#0F766E] dark:text-[#14B8A6]">
                      {disputeFileName || disputeFileId}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDisputeTarget(null)}
                  className="h-10 rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={disputeBusy || disputeUploading}
                  className="h-10 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60"
                >
                  {disputeBusy ? 'Submitting...' : 'Submit Dispute'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab="EXPENSES"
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
            setError(err instanceof Error ? err.message : 'Unable to complete expense action.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
