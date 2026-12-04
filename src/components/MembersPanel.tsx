import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  Flag,
  Image as ImageIcon,
  KeyRound,
  Mail,
  MapPin,
  Moon,
  Phone,
  RefreshCw,
  Shield,
  Sun,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  changeOwnPasswordApi,
  fetchAttachmentObjectUrlApi,
  fetchDisputesApi,
  fetchMyActivityApi,
  submitDisputeApi,
  uploadReceiptImageApi,
} from '../lib/api';
import { formatBDT, formatDhakaDateTime } from '../lib/formatters';
import type {
  ActivityLogEntry,
  AuthSessionUser,
  DisputeRequestEntry,
  DisputeStatus,
  DisputeTargetType,
  MessDashboardData,
} from '../types/mess';
import { ConfirmDialog } from './ConfirmDialog';
import { PWAInstallButton } from './PWAInstallButton';

interface MembersPanelProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
  mode?: 'directory' | 'profile' | 'settings';
  isDark?: boolean;
  onToggleTheme?: () => void;
  onRefresh?: () => Promise<void>;
}

function disputeStatusClass(status: DisputeStatus): string {
  if (status === 'APPROVED') {
    return 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]';
  }
  if (status === 'REJECTED') {
    return 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300';
  }
  return 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300';
}

export function MembersPanel({
  dashboard,
  currentUser,
  mode = 'profile',
  isDark = false,
  onToggleTheme,
  onRefresh,
}: MembersPanelProps) {
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  // Disputes state
  const [disputes, setDisputes] = useState<DisputeRequestEntry[]>(dashboard.disputes || []);
  const [targetType, setTargetType] = useState<DisputeTargetType>('DEPOSIT');
  const [targetRecordId, setTargetRecordId] = useState('');
  const [requestedDelta, setRequestedDelta] = useState('0');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [disputeFileId, setDisputeFileId] = useState('');
  const [disputeUrl, setDisputeUrl] = useState('');
  const [disputeFileName, setDisputeFileName] = useState('');
  const [disputeUploading, setDisputeUploading] = useState(false);
  const [disputeBusy, setDisputeBusy] = useState(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeNotice, setDisputeNotice] = useState<string | null>(null);

  const [previewModal, setPreviewModal] = useState<{
    title: string;
    objectUrl: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    setDisputes(dashboard.disputes || []);
  }, [dashboard.disputes]);

  useEffect(() => {
    return () => {
      if (previewModal?.objectUrl) {
        URL.revokeObjectURL(previewModal.objectUrl);
      }
    };
  }, [previewModal]);

  const loadMyActivity = useCallback(async () => {
    setActivityLoading(true);
    setActivityError(null);
    try {
      const res = await fetchMyActivityApi(dashboard.inspection.spreadsheetId);
      setActivityLogs(res.logs);
    } catch (err) {
      setActivityError(err instanceof Error ? err.message : 'Unable to load activity history.');
    } finally {
      setActivityLoading(false);
    }
  }, [dashboard.inspection.spreadsheetId]);

  const loadDisputes = useCallback(async () => {
    try {
      const res = await fetchDisputesApi(dashboard.inspection.spreadsheetId);
      setDisputes(res.disputes);
    } catch {
      // Keep dashboard snapshot on transient failure
    }
  }, [dashboard.inspection.spreadsheetId]);

  useEffect(() => {
    if (mode !== 'settings') {
      loadMyActivity();
    }
  }, [loadMyActivity, mode]);

  const myMemberProfile = useMemo(
    () => dashboard.members.find((m) => m.username === currentUser.username) || null,
    [dashboard.members, currentUser.username]
  );
  const mySummary = useMemo(
    () => dashboard.memberSummaries.find((s) => s.username === currentUser.username) || null,
    [dashboard.memberSummaries, currentUser.username]
  );

  const isMaster = currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL';
  const isMemberActive = !myMemberProfile || myMemberProfile.lifecycleState === 'ACTIVE';

  const recordOptions = useMemo(() => {
    if (targetType === 'DEPOSIT') {
      return dashboard.deposits
        .filter((d) => d.approvalStatus !== 'VOID' && (isMaster || d.username === currentUser.username))
        .slice(0, 30)
        .map((d) => ({
          id: d.id,
          label: `${d.id} · ${d.date} · ${d.username} · ${formatBDT(d.amount)}`,
        }));
    }
    if (targetType === 'EXPENSE') {
      return dashboard.expenses
        .filter((e) => e.approvalStatus !== 'VOID')
        .slice(0, 30)
        .map((e) => ({
          id: e.id,
          label: `${e.id} · ${e.date} · ${e.category} · ${formatBDT(e.amount)}`,
        }));
    }
    if (targetType === 'MEAL') {
      return dashboard.meals
        .filter((m) => isMaster || m.username === currentUser.username)
        .slice(0, 30)
        .map((m) => ({
          id: m.id,
          label: `${m.id} · ${m.date} · ${m.username} · L:${m.lunch}/D:${m.dinner}`,
        }));
    }
    return dashboard.adjustments
      .filter((a) => a.status !== 'VOID' && (isMaster || a.username === currentUser.username))
      .slice(0, 30)
      .map((a) => ({
        id: a.id,
        label: `${a.id} · ${a.month} · ${a.type} · ${formatBDT(a.amount)}`,
      }));
  }, [dashboard.deposits, dashboard.expenses, dashboard.meals, dashboard.adjustments, targetType, isMaster, currentUser.username]);

  const handlePasswordChange = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPwd !== confirmPwd) {
      setError('New passwords do not match.');
      return;
    }
    if (newPwd.length < 8) {
      setError('New password must be at least 8 characters with upper, lower, and a number.');
      return;
    }
    setConfirmOpen(true);
  };

  const executeChange = async () => {
    setBusy(true);
    try {
      await changeOwnPasswordApi(dashboard.inspection.spreadsheetId, currentPwd, newPwd);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setConfirmOpen(false);
      setNotice('Personal password updated and salted hash saved in USERS sheet.');
    } catch (err) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisputeEvidenceUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDisputeError(null);
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setDisputeError('Evidence screenshot must be PNG, JPEG, or WebP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setDisputeError('Evidence screenshot must be 2 MB or smaller.');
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
        setDisputeError(err instanceof Error ? err.message : 'Unable to upload dispute screenshot.');
      } finally {
        setDisputeUploading(false);
      }
    };
    reader.onerror = () => {
      setDisputeUploading(false);
      setDisputeError('Unable to read image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitDispute = async (e: FormEvent) => {
    e.preventDefault();
    setDisputeError(null);
    setDisputeNotice(null);
    const recId = targetRecordId.trim();
    if (!recId) {
      setDisputeError('Enter or select a valid Record ID (e.g. DEP-..., EXP-...).');
      return;
    }
    const delta = Number(requestedDelta || '0');
    if (!Number.isFinite(delta)) {
      setDisputeError('Enter a valid signed BDT difference (or 0 for non-amount correction).');
      return;
    }
    if (disputeDesc.trim().length < 5) {
      setDisputeError('Enter a clear explanation of at least 5 characters.');
      return;
    }
    setDisputeBusy(true);
    try {
      const res = await submitDisputeApi({
        spreadsheetId: dashboard.inspection.spreadsheetId,
        targetRecordType: targetType,
        targetRecordId: recId,
        requestedAmountDelta: delta,
        description: disputeDesc.trim(),
        attachmentFileId: disputeFileId || undefined,
        attachmentUrl: disputeUrl || undefined,
      });
      setTargetRecordId('');
      setRequestedDelta('0');
      setDisputeDesc('');
      setDisputeFileId('');
      setDisputeUrl('');
      setDisputeFileName('');
      setDisputeNotice(`Dispute ${res.dispute.disputeId} submitted to Master Admin MRINAL.`);
      await loadDisputes();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setDisputeError(err instanceof Error ? err.message : 'Unable to submit dispute request.');
    } finally {
      setDisputeBusy(false);
    }
  };

  const openAttachmentPreview = async (title: string, urlOrFileId: string) => {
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
        error: err instanceof Error ? err.message : 'Unable to load attachment.',
      });
    }
  };

  const expiresInMin = Math.max(0, Math.round((currentUser.expiresAt - Date.now()) / 60000));
  const expiresAtDhaka = formatDhakaDateTime(new Date(currentUser.expiresAt).toISOString());

  if (mode === 'settings') {
    return (
      <div className="space-y-6">
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Appearance & PWA Install Card */}
          <div className="space-y-5 rounded-xl border border-slate-200/90 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-[#0F172A]">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Workspace Preferences &amp; App Install
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Configure display theme, Progressive Web App installation, and review your active
                Asia/Dhaka session.
              </p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-[#F7F7F5] px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <div className="text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                  Color Theme
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isDark ? 'Dark financial surface active' : 'Warm Light surface active'}
                </div>
              </div>
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {isDark ? (
                    <>
                      <Sun className="h-3.5 w-3.5 text-amber-400" /> Switch to Light
                    </>
                  ) : (
                    <>
                      <Moon className="h-3.5 w-3.5 text-[#0F766E]" /> Switch to Dark
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                Installable App Shell (PWA)
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Install MRINAL MESS to your home screen or desktop dock when supported by your browser.
              </p>
              <div className="mt-3">
                <PWAInstallButton compact />
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
                <h3 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                  Active Session &amp; Identity
                </h3>
              </div>
              <dl className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500 dark:text-slate-400">Signed-In Login ID</dt>
                  <dd className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                    {currentUser.loginId || currentUser.username}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500 dark:text-slate-400">Member ID</dt>
                  <dd className="font-mono text-[#0B1324] dark:text-slate-100">
                    {currentUser.memberId}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500 dark:text-slate-400">Assigned Role</dt>
                  <dd className="font-mono font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                    {currentUser.role}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500 dark:text-slate-400">Session Expiry (BST)</dt>
                  <dd className="text-right font-mono text-[#0B1324] dark:text-slate-100">
                    <div>{expiresInMin} min</div>
                    <div className="text-[10px] text-slate-400">{expiresAtDhaka}</div>
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Change Personal Password Card */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center gap-2.5">
              <User className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Change Personal Password
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Updates your salted scrypt hash in the USERS sheet and revokes older active tokens.
            </p>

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

            <form onSubmit={handlePasswordChange} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Current Password
                </label>
                <div className="relative mt-1">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    required
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-9 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  New Password
                </label>
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  required
                  placeholder="Min 8 chars, mixed case + num"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Confirm Password
                </label>
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  required
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end sm:col-span-3">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#0B1324] px-4 text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#14B8A6] dark:text-white" />
                  Update My Password
                </button>
              </div>
            </form>
          </div>
        </section>

        <ConfirmDialog
          open={confirmOpen}
          title="Update Personal Password"
          targetTab="USERS"
          description="Replaces your current salted password hash in the USERS sheet with a new password."
          details={[`Account: ${currentUser.username}`]}
          confirmLabel="Save Password"
          busy={busy}
          onConfirm={executeChange}
          onCancel={() => setConfirmOpen(false)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Personal Lifecycle & Financial Standing Summary */}
      {myMemberProfile && (
        <section className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h1 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                {myMemberProfile.fullName}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                <span>Login ID: {currentUser.loginId || currentUser.username}</span>
                <span aria-hidden="true">·</span>
                <span>{myMemberProfile.memberId}</span>
                <span aria-hidden="true">·</span>
                <span>Joined {myMemberProfile.joinedAt || 'Initial Roster'}</span>
                {myMemberProfile.exitDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Exited {myMemberProfile.exitDate}</span>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-bold ${
                  myMemberProfile.lifecycleState === 'ACTIVE'
                    ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                    : myMemberProfile.lifecycleState === 'SUSPENDED'
                    ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                LIFECYCLE: {myMemberProfile.lifecycleState}
              </span>
            </div>
          </div>

          {mySummary && (
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Opening Balance</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {formatBDT(mySummary.openingBalance)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Prev. Carry-Forward</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {formatBDT(mySummary.previousBalance)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Period Deposits</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {formatBDT(mySummary.totalDeposit)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Meal Cost ({mySummary.totalMeals} meals)
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {formatBDT(mySummary.mealCost)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Closing ({mySummary.settlementStatus})
                </div>
                <div
                  className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                    mySummary.balance >= 0
                      ? 'text-[#0F766E] dark:text-[#14B8A6]'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {mySummary.balance > 0 ? '+' : ''}
                  {formatBDT(mySummary.balance)}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Dynamic Member Directory */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {dashboard.members.map((member) => {
          const summary = dashboard.memberSummaries.find((s) => s.username === member.username);
          const today = dashboard.todayMealOverview.find((t) => t.username === member.username);
          const isMe = member.username === currentUser.username;
          const hasValidEmail = Boolean(
            member.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)
          );

          return (
            <div
              key={member.memberId}
              className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                        {member.fullName}
                      </h3>
                      {isMe && (
                        <span className="font-mono text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                          (You)
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                      {member.username} · {member.memberId}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                      {member.role === 'MASTER_ADMIN' ? 'MASTER ADMIN' : 'MEMBER'}
                    </div>
                    <div
                      className={
                        member.lifecycleState === 'ACTIVE'
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : member.lifecycleState === 'SUSPENDED'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {member.lifecycleState}
                    </div>
                  </div>
                </div>

                <div className="mt-4 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    <span>{member.phone || 'Phone not added'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{member.email || 'Email not configured'}</span>
                    </div>
                    {hasValidEmail ? (
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                        <CheckCircle2 className="h-3 w-3" /> Verified
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                        Required
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{member.roomOrUnit || 'Room / Unit unassigned'}</span>
                  </div>
                </div>
              </div>

              {summary && (
                <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-slate-400">Opening / Prev.</div>
                      <div className="mt-0.5 font-mono font-semibold text-[#0B1324] tabular-nums dark:text-slate-200">
                        {formatBDT(summary.openingBalance)} / {formatBDT(summary.previousBalance)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Deposit</div>
                      <div className="mt-0.5 font-mono font-semibold text-[#0B1324] tabular-nums dark:text-slate-100">
                        {formatBDT(summary.totalDeposit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Meal Cost ({summary.totalMeals})</div>
                      <div className="mt-0.5 font-mono font-semibold text-[#0B1324] tabular-nums dark:text-slate-100">
                        {formatBDT(summary.mealCost)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">
                        {member.lifecycleState === 'EXITED' && member.finalBalance !== null
                          ? `Final (${member.settlementStatus || summary.settlementStatus})`
                          : 'Closing Balance'}
                      </div>
                      <div
                        className={`mt-0.5 font-mono font-bold tabular-nums ${
                          summary.balance >= 0
                            ? 'text-[#0F766E] dark:text-[#14B8A6]'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {summary.balance > 0 ? '+' : ''}
                        {formatBDT(summary.balance)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 font-mono text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <span>
                      {member.lifecycleState === 'EXITED'
                        ? `Exited ${member.exitDate || '—'}`
                        : 'Today Meal Status'}
                    </span>
                    <span className="font-semibold text-[#0B1324] dark:text-slate-200">
                      L:{today?.todayLunchOn ? 'ON' : 'OFF'} · D:{today?.todayDinnerOn ? 'ON' : 'OFF'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Financial Disputes & Correction Requests */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Flag className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Financial Disputes &amp; Correction Requests
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Raise a discrepancy on any personal deposit, shared expense, meal entry, or
                adjustment without mutating historical records.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadDisputes}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh Disputes
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Submit Dispute Form */}
          <form
            onSubmit={handleSubmitDispute}
            className="space-y-3.5 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="text-xs font-bold text-[#0B1324] dark:text-slate-100">
              Submit New Dispute Request
            </div>

            {disputeError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {disputeError}
              </div>
            )}
            {disputeNotice && (
              <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
                {disputeNotice}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Record Type
                </label>
                <select
                  value={targetType}
                  onChange={(e) => {
                    setTargetType(e.target.value as DisputeTargetType);
                    setTargetRecordId('');
                  }}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="DEPOSIT">DEPOSIT</option>
                  <option value="EXPENSE">EXPENSE</option>
                  <option value="MEAL">MEAL</option>
                  <option value="ADJUSTMENT">ADJUSTMENT</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Requested Delta (BDT ৳)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={requestedDelta}
                  onChange={(e) => setRequestedDelta(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Select Record or Enter Record ID
              </label>
              {recordOptions.length > 0 && (
                <select
                  value={recordOptions.some((r) => r.id === targetRecordId) ? targetRecordId : ''}
                  onChange={(e) => setTargetRecordId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">-- Choose from current period --</option>
                  {recordOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={targetRecordId}
                onChange={(e) => setTargetRecordId(e.target.value)}
                placeholder="Or paste exact Record ID (e.g. DEP-..., EXP-...)"
                required
                className="mt-2 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Discrepancy Explanation
              </label>
              <textarea
                rows={3}
                required
                value={disputeDesc}
                onChange={(e) => setDisputeDesc(e.target.value)}
                placeholder="Describe the discrepancy and expected correction..."
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                <Upload className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                {disputeUploading ? 'Uploading...' : disputeFileId ? 'Evidence Attached' : 'Attach Proof'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={disputeUploading || disputeBusy}
                  onChange={handleDisputeEvidenceUpload}
                  className="hidden"
                />
              </label>
              <button
                type="submit"
                disabled={disputeBusy || disputeUploading || !isMemberActive}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
              >
                <Flag className="h-3.5 w-3.5" />
                {disputeBusy ? 'Submitting...' : 'Submit Dispute'}
              </button>
            </div>
            {disputeFileName && (
              <div className="font-mono text-[11px] text-[#0F766E] dark:text-[#14B8A6]">
                Uploaded: {disputeFileName}
              </div>
            )}
          </form>

          {/* Dispute History Table */}
          <div className="overflow-x-auto lg:col-span-7">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-4 py-2.5">Dispute / Target</th>
                  <th className="px-3 py-2.5">Description &amp; Review</th>
                  <th className="px-3 py-2.5 text-right">Delta (৳)</th>
                  <th className="px-4 py-2.5 text-right">Status / Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {disputes.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-400 dark:text-slate-500">
                      No financial disputes or correction requests filed yet.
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
                        <div className="text-[10px] text-slate-400">{d.username}</div>
                      </td>
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                        <div>{d.description}</div>
                        {d.reviewNote && (
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            Admin Note ({d.reviewedBy}): {d.reviewNote}
                          </div>
                        )}
                        {d.resolutionAdjustmentId && (
                          <div className="mt-0.5 font-mono text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                            Resolution Adj: {d.resolutionAdjustmentId}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums dark:text-slate-100">
                        {d.requestedAmountDelta > 0 ? '+' : ''}
                        {formatBDT(d.requestedAmountDelta)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          <span
                            className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${disputeStatusClass(
                              d.status
                            )}`}
                          >
                            {d.status}
                          </span>
                          {(d.attachmentFileId || d.attachmentUrl) && (
                            <button
                              type="button"
                              onClick={() =>
                                openAttachmentPreview(
                                  `Dispute Evidence (${d.disputeId})`,
                                  d.attachmentFileId || d.attachmentUrl
                                )
                              }
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0F766E] hover:bg-slate-50 dark:border-slate-700 dark:text-[#14B8A6]"
                            >
                              <ImageIcon className="h-3 w-3" /> Proof
                            </button>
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
      </section>

      {/* Personal Activity & Audit History */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                My Activity &amp; Audit History
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Immutable ACTIVITY_LOG entries involving {currentUser.username} (Asia/Dhaka time)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadMyActivity}
            disabled={activityLoading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${activityLoading ? 'animate-spin' : ''}`} />
            Refresh History
          </button>
        </div>

        {activityError && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
            {activityError}
          </div>
        )}

        {activityLoading && activityLogs.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading your activity history...
          </div>
        ) : activityLogs.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No personal activity events recorded yet.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-4 py-2.5">Timestamp (BST)</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Module / Action</th>
                  <th className="px-4 py-2.5">Details &amp; Value Changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activityLogs.slice(0, 50).map((log) => (
                  <tr key={log.id} className="align-top">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDhakaDateTime(log.timestamp)}
                    </td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                      {log.actor}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded-md border border-slate-200 bg-[#F7F7F5] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {log.module} · {log.action}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                      <div>{log.details}</div>
                      {(log.oldValue || log.newValue) && (
                        <div className="mt-1.5 grid grid-cols-1 gap-1.5 font-mono text-[10px] sm:grid-cols-2">
                          {log.oldValue && (
                            <div className="break-all rounded border border-red-200 bg-red-50/70 px-2 py-1 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                              OLD: {log.oldValue}
                            </div>
                          )}
                          {log.newValue && (
                            <div className="break-all rounded border border-teal-200 bg-teal-50/70 px-2 py-1 text-[#0F766E] dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-[#14B8A6]">
                              NEW: {log.newValue}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
                <span className="text-xs text-slate-500">Loading evidence image...</span>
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
    </div>
  );
}
