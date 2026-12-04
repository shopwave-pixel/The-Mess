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
  addDepositApi,
  downloadTransactionReceiptPdfApi,
  fetchAttachmentObjectUrlApi,
  generateClientRequestId,
  reviewDepositApi,
  submitDisputeApi,
  updateDepositApi,
  uploadReceiptImageApi,
  voidDepositApi,
} from '../lib/api';
import { formatBDT } from '../lib/formatters';
import {
  PAYMENT_METHODS,
  type AuthSessionUser,
  type DepositEntry,
  type MessDashboardData,
  type PaymentMethod,
  type TransactionStatus,
} from '../types/mess';
import { ConfirmDialog, type ConfirmDialogProps } from './ConfirmDialog';

interface DepositsPanelProps {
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

export function DepositsPanel({ dashboard, currentUser, onRefresh }: DepositsPanelProps) {
  const isClosed = dashboard.selectedMonthClosed;
  const isMaster = currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL';
  const myProfile = dashboard.members.find((m) => m.username === currentUser.username);
  const isMemberActive = !myProfile || myProfile.lifecycleState === 'ACTIVE';
  const canAdd = !isClosed && isMemberActive && (isMaster || currentUser.permissions.add_own_deposits);
  const canVoid = !isClosed && isMemberActive && (isMaster || currentUser.permissions.delete_deposits);

  const canEditEntry = (entry: DepositEntry) => {
    if (isClosed || !isMemberActive || entry.approvalStatus === 'VOID') return false;
    if (isMaster) return true;
    if (entry.username === currentUser.username) return currentUser.permissions.edit_own_deposits;
    return currentUser.permissions.edit_others_deposits;
  };

  const memberOptions = useMemo(() => {
    if (isMaster) return dashboard.members;
    return dashboard.members.filter((m) => m.username === currentUser.username);
  }, [dashboard.members, isMaster, currentUser.username]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(dashboard.todayDate);
  const [username, setUsername] = useState(
    isMaster ? dashboard.members[0]?.username || 'MRINAL' : currentUser.username
  );
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [transactionRef, setTransactionRef] = useState('');
  const [receiptFileId, setReceiptFileId] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  const [search, setSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState('ALL');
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
  const [disputeTarget, setDisputeTarget] = useState<DepositEntry | null>(null);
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

  const filteredDeposits = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dashboard.deposits.filter((d) => {
      if (memberFilter !== 'ALL' && d.username !== memberFilter) return false;
      if (statusFilter !== 'ALL' && d.approvalStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        d.id.toLowerCase().includes(q) ||
        d.username.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        (d.transactionRef || '').toLowerCase().includes(q) ||
        d.date.includes(q)
      );
    });
  }, [dashboard.deposits, memberFilter, statusFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [search, memberFilter, statusFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredDeposits.length / pageSize));
  const paginatedDeposits = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredDeposits.slice(start, start + pageSize);
  }, [filteredDeposits, page, pageSize]);

  const memberTotals = useMemo(() => {
    const map = new Map<string, { approved: number; pendingCount: number }>();
    for (const m of dashboard.members) map.set(m.username, { approved: 0, pendingCount: 0 });
    for (const d of dashboard.deposits) {
      const curr = map.get(d.username) || { approved: 0, pendingCount: 0 };
      if (d.approvalStatus === 'APPROVED') {
        curr.approved += d.amount;
      } else if (d.approvalStatus === 'PENDING') {
        curr.pendingCount += 1;
      }
      map.set(d.username, curr);
    }
    return Array.from(map.entries());
  }, [dashboard.deposits, dashboard.members]);

  const resetForm = () => {
    setEditingId(null);
    setDate(dashboard.todayDate);
    setUsername(isMaster ? dashboard.members[0]?.username || 'MRINAL' : currentUser.username);
    setAmount('');
    setDescription('');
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
          kind: 'DEPOSIT',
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
    if (!date || !username || !Number.isFinite(num) || num <= 0) {
      setError('Enter a valid date, member, and positive BDT amount.');
      return;
    }

    const isUpdate = Boolean(editingId);
    const reqId = isUpdate ? undefined : generateClientRequestId('DEP');
    const cleanRef = transactionRef.trim();
    const methodLabel =
      PAYMENT_METHODS.find((m) => m.value === paymentMethod)?.label || paymentMethod;

    setConfirmState({
      open: true,
      title: isUpdate ? 'Update Deposit Record' : 'Record New Deposit',
      description: isUpdate
        ? 'Updates this deposit entry in DEPOSITS with updatedBy audit metadata and verification fields.'
        : dashboard.inspection.settings.requireTransactionApproval &&
          !(isMaster && dashboard.inspection.settings.autoApproveAdminEntries)
        ? 'Submits this deposit with PENDING approval status for Master Admin review.'
        : 'Appends an APPROVED deposit transaction with a unique DEP-ID to the DEPOSITS sheet.',
      details: [
        `Member: ${username} · Date: ${date}`,
        `Amount: ${formatBDT(num)}`,
        `Method: ${methodLabel}${cleanRef ? ` · Ref: ${cleanRef}` : ''}`,
        `Description: ${description.trim() || 'Monthly mess deposit'}`,
        ...(receiptFileId ? [`Receipt Attachment: ${receiptFileName || receiptFileId}`] : []),
      ],
      confirmLabel: isUpdate ? 'Save Deposit Changes' : 'Save Deposit',
      action: async () => {
        setBusy(true);
        try {
          if (editingId) {
            const res = await updateDepositApi(editingId, {
              spreadsheetId: dashboard.inspection.spreadsheetId,
              date,
              username,
              amount: num,
              description: description.trim() || 'Monthly mess deposit',
              paymentMethod,
              transactionRef: cleanRef,
              receiptFileId,
              receiptUrl,
            });
            setNotice(`Deposit ${editingId} updated (${res.approvalStatus}).`);
          } else {
            const res = await addDepositApi({
              spreadsheetId: dashboard.inspection.spreadsheetId,
              date,
              username,
              amount: num,
              description: description.trim() || 'Monthly mess deposit',
              paymentMethod,
              transactionRef: cleanRef,
              receiptFileId,
              receiptUrl,
              clientRequestId: reqId,
            });
            setNotice(`Deposit ${res.id} recorded (${res.approvalStatus}).`);
          }
          resetForm();
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestVoid = (entry: DepositEntry) => {
    if (isClosed || entry.approvalStatus === 'VOID') return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: 'Void Deposit Record',
      description:
        'Marks this deposit as VOID without deleting the historical row. Excluded from balances and statements; original audit trail is preserved.',
      details: [
        `Record ID: ${entry.id}`,
        `Member: ${entry.username} · ${entry.date}`,
        `Amount: ${formatBDT(entry.amount)}`,
      ],
      confirmLabel: 'Confirm Void Deposit',
      destructive: true,
      reasonInput: {
        label: 'Audit Reason for Voiding',
        placeholder: 'e.g., Duplicate transfer or reversed bKash payment',
        required: true,
        minLength: 4,
      },
      action: async (reason = '') => {
        setBusy(true);
        try {
          await voidDepositApi(entry.id, dashboard.inspection.spreadsheetId, reason);
          setNotice(`Deposit ${entry.id} marked VOID.`);
          if (editingId === entry.id) resetForm();
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestApprove = (entry: DepositEntry) => {
    if (!isMaster || entry.approvalStatus !== 'PENDING') return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Approve Deposit (${entry.id})`,
      description:
        'Approves this deposit so it immediately counts toward member balance, total deposits, and notifications.',
      details: [
        `Member: ${entry.username} · ${entry.date}`,
        `Amount: ${formatBDT(entry.amount)}`,
        `Method: ${entry.paymentMethod}${entry.transactionRef ? ` · Ref: ${entry.transactionRef}` : ''}`,
      ],
      confirmLabel: 'Approve Deposit',
      action: async () => {
        setBusy(true);
        try {
          await reviewDepositApi(entry.id, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            decision: 'APPROVED',
          });
          setNotice(`Deposit ${entry.id} approved.`);
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestReject = (entry: DepositEntry) => {
    if (!isMaster || entry.approvalStatus !== 'PENDING') return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Reject Deposit (${entry.id})`,
      description:
        'Marks this deposit REJECTED and notifies the submitting member. Rejected entries do not count toward balances.',
      details: [
        `Member: ${entry.username} · ${entry.date}`,
        `Amount: ${formatBDT(entry.amount)}`,
      ],
      confirmLabel: 'Reject Deposit',
      destructive: true,
      reasonInput: {
        label: 'Rejection Reason',
        placeholder: 'e.g., Transaction reference not found in bKash statement',
        required: true,
        minLength: 3,
      },
      action: async (reason = '') => {
        setBusy(true);
        try {
          await reviewDepositApi(entry.id, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            decision: 'REJECTED',
            note: reason,
          });
          setNotice(`Deposit ${entry.id} rejected.`);
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleDownloadReceipt = async (entry: DepositEntry) => {
    setReceiptBusyId(entry.id);
    setError(null);
    try {
      await downloadTransactionReceiptPdfApi(
        dashboard.inspection.spreadsheetId,
        'DEPOSIT',
        entry.id
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download deposit PDF receipt.');
    } finally {
      setReceiptBusyId(null);
    }
  };

  const openDisputeModal = (entry: DepositEntry) => {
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
        targetRecordType: 'DEPOSIT',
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

  return (
    <div className="space-y-6">
      {!isMemberActive && myProfile && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Your membership lifecycle state is {myProfile.lifecycleState}. Historical records and PDF
            receipts remain available, while new deposit edits are disabled.
          </span>
        </div>
      )}

      {isClosed && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            This accounting month is CLOSED &amp; LOCKED. Adding, editing, or voiding deposits is
            disabled unless reopened by Master Admin MRINAL. PDF receipts remain downloadable.
          </span>
        </div>
      )}

      {/* Member Approved Deposit Totals Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {memberTotals.map(([user, info]) => (
          <div
            key={user}
            className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]"
          >
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>{user} Approved Deposits</span>
              {info.pendingCount > 0 && (
                <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                  {info.pendingCount} PENDING
                </span>
              )}
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
              {formatBDT(info.approved)}
            </div>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Form */}
        {(canAdd || editingId) && (
          <section className="rounded-xl border border-slate-200/90 bg-white p-6 xl:col-span-4 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                {editingId ? `Edit Deposit (${editingId})` : 'Add Member Deposit'}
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
                    Member
                  </label>
                  <select
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    disabled={!isMaster}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-[#0B1324] focus:border-[#0F766E] focus:outline-none disabled:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800"
                  >
                    {memberOptions.map((m) => (
                      <option key={m.username} value={m.username}>
                        {m.username}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Amount (BDT ৳)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="2500.00"
                    required
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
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
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Transaction Reference (Optional)
                </label>
                <input
                  type="text"
                  value={transactionRef}
                  onChange={(e) => setTransactionRef(e.target.value)}
                  placeholder="Unique bKash/Nagad TrxID or Bank Ref"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Description / Note
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Monthly mess contribution"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Receipt Screenshot (Optional · Max 2 MB)
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                    {uploadingReceipt ? 'Uploading...' : receiptFileId ? 'Replace Image' : 'Attach Image'}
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
                        onClick={() => openReceiptPreview('Uploaded Deposit Receipt', receiptFileId)}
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
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {editingId ? 'Save Deposit Changes' : 'Record Deposit'}
              </button>
            </form>
          </section>
        )}

        {/* Ledger Table */}
        <section
          className={`rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#0F172A] ${
            canAdd || editingId ? 'xl:col-span-8' : 'xl:col-span-12'
          }`}
        >
          <div className="flex flex-col gap-3 border-b border-slate-100 p-5 dark:border-slate-800">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                  Deposit Transactions
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredDeposits.length} deposit record(s) · Approved Total{' '}
                  <span className="font-mono font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                    {formatBDT(
                      filteredDeposits
                        .filter((d) => d.approvalStatus === 'APPROVED')
                        .reduce((s, d) => s + d.amount, 0)
                    )}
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
                    placeholder="Search ID, member, ref..."
                    className="h-9 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <select
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="ALL">All Members</option>
                  {dashboard.members.map((m) => (
                    <option key={m.username} value={m.username}>
                      {m.username}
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

          {!canAdd && !editingId && error && (
            <div className="m-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}
          {!canAdd && !editingId && notice && (
            <div className="m-4 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
              {notice}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-5 py-3">ID / Date</th>
                  <th className="px-3 py-3">Member &amp; Status</th>
                  <th className="px-3 py-3">Verification &amp; Note</th>
                  <th className="px-3 py-3 text-right">Amount (৳)</th>
                  <th className="px-5 py-3 text-right">Receipt &amp; Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedDeposits.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-slate-400 dark:text-slate-500">
                      No deposit entries match the current filter.
                    </td>
                  </tr>
                ) : (
                  paginatedDeposits.map((d) => {
                    const isVoid = d.approvalStatus === 'VOID';
                    return (
                      <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3.5 font-mono">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                            {d.date}
                          </div>
                          <div className="text-[11px] text-slate-400">{d.id}</div>
                        </td>
                        <td className="px-3 py-3.5">
                          <div className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                            {d.username}
                          </div>
                          <span
                            className={`mt-1 inline-block rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${statusTagClass(
                              d.approvalStatus
                            )}`}
                          >
                            {d.approvalStatus}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-slate-600 dark:text-slate-300">
                          <div>{d.description || '—'}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                            {d.paymentMethod || 'CASH'}
                            {d.transactionRef ? ` · Ref: ${d.transactionRef}` : ''}
                          </div>
                          {d.reviewNote && (
                            <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                              Note: {d.reviewNote}
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right font-mono font-semibold tabular-nums ${
                            isVoid
                              ? 'text-slate-400 line-through opacity-60 dark:text-slate-500'
                              : d.approvalStatus === 'APPROVED'
                              ? 'text-[#0F766E] dark:text-[#14B8A6]'
                              : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {formatBDT(d.amount)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {(d.receiptFileId || d.receiptUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openReceiptPreview(
                                    `Deposit Receipt (${d.id})`,
                                    d.receiptFileId || d.receiptUrl
                                  )
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                title="View uploaded receipt screenshot"
                              >
                                <ImageIcon className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                                Img
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={receiptBusyId === d.id}
                              onClick={() => handleDownloadReceipt(d)}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              title="Download PDF Deposit Receipt"
                            >
                              <FileDown className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                              PDF
                            </button>
                            {isMaster && d.approvalStatus === 'PENDING' && !isClosed && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => requestApprove(d)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0F766E] px-2 text-[11px] font-semibold text-white hover:bg-[#0D625B]"
                                  title="Approve deposit"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestReject(d)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                                  title="Reject deposit"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  Reject
                                </button>
                              </>
                            )}
                            {canEditEntry(d) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(d.id);
                                  setDate(d.date);
                                  setUsername(d.username);
                                  setAmount(String(d.amount));
                                  setDescription(d.description);
                                  setPaymentMethod(d.paymentMethod || 'CASH');
                                  setTransactionRef(d.transactionRef || '');
                                  setReceiptFileId(d.receiptFileId || '');
                                  setReceiptUrl(d.receiptUrl || '');
                                  setReceiptFileName(d.receiptFileId ? 'Attached Image' : '');
                                }}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-[#0B1324] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                title="Edit deposit"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canVoid && !isVoid && (
                              <button
                                type="button"
                                onClick={() => requestVoid(d)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                                title="Void deposit (audit-preserved)"
                              >
                                <Ban className="h-3 w-3" /> Void
                              </button>
                            )}
                            {!isVoid &&
                              isMemberActive &&
                              (isMaster || d.username === currentUser.username) && (
                                <button
                                  type="button"
                                  onClick={() => openDisputeModal(d)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 bg-amber-50/60 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                                  title="Submit financial correction or dispute request"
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

          {filteredDeposits.length > 0 && (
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
                  Page {page} of {totalPages} ({filteredDeposits.length} total)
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
                  Dispute Deposit ({disputeTarget.id})
                </h3>
                <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                  {disputeTarget.username} · {disputeTarget.date} · {formatBDT(disputeTarget.amount)}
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
                  placeholder="e.g. 500 or -200 (0 for note review)"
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
                  placeholder="Explain the amount mismatch, reference discrepancy, or correction needed..."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Supporting Evidence Screenshot (Optional · Max 2 MB)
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
        targetTab="DEPOSITS"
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
            setError(err instanceof Error ? err.message : 'Unable to complete deposit action.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
