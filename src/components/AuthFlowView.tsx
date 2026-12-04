import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  ApiError,
  changeOwnPasswordApi,
  createMasterDatabaseApi,
  getSessionDatabaseApi,
  inspectSpreadsheetApi,
  loginMessUserApi,
  resetPasswordWithCodeApi,
  setMessSessionToken,
  setupAdminAccountApi,
} from '../lib/api';
import {
  DATABASE_SHEETS,
  INITIAL_MEMBERS,
  type AuthSessionUser,
  type SpreadsheetInspection,
  type WorkspacePublicStatus,
} from '../types/mess';
import { BrandLogo } from './BrandLogo';
import { ConfirmDialog } from './ConfirmDialog';

const REMEMBER_LOGIN_ID_KEY = 'mrinal_mess_remembered_login_id';

interface OpeningBalanceDraft {
  enabled: boolean;
  direction: 'RECEIVABLE' | 'PAYABLE';
  amount: string;
  openingDate: string;
  description: string;
}

interface AuthFlowViewProps {
  googleUser: User | null;
  googleReady: boolean;
  workspaceStatus: WorkspacePublicStatus | null;
  sessionNotice?: string | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onRefreshWorkspaceStatus: () => Promise<void>;
  onAuthenticated: (user: AuthSessionUser, spreadsheetId?: string) => Promise<void> | void;
}

export function AuthFlowView({
  googleUser,
  googleReady,
  workspaceStatus,
  sessionNotice,
  onGoogleSignIn,
  onGoogleSignOut,
  onRefreshWorkspaceStatus,
  onAuthenticated,
}: AuthFlowViewProps) {
  // Always land on Login first; Owner Google Workspace setup is explicit secondary route
  const [viewMode, setViewMode] = useState<'login' | 'owner_setup'>('login');

  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  // Owner Database provisioning / connection state
  const [dbMode, setDbMode] = useState<'create' | 'connect'>('create');
  const [sheetInput, setSheetInput] = useState('');
  const [inspection, setInspection] = useState<SpreadsheetInspection | null>(null);
  const [dbBusy, setDbBusy] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  // Member Login state
  const [authTab, setAuthTab] = useState<'signin' | 'reset'>('signin');
  const [loginId, setLoginId] = useState<string>(() => {
    try {
      return localStorage.getItem(REMEMBER_LOGIN_ID_KEY) || '';
    } catch {
      return '';
    }
  });
  const [rememberLoginId, setRememberLoginId] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem(REMEMBER_LOGIN_ID_KEY));
    } catch {
      return true;
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Admin setup state + optional Initial Opening Balances
  const [adminLoginId, setAdminLoginId] = useState('MRINAL001');
  const [adminFullName, setAdminFullName] = useState('Mrinal');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirm, setAdminConfirm] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [showOpeningBalances, setShowOpeningBalances] = useState(false);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [openingDrafts, setOpeningDrafts] = useState<Record<string, OpeningBalanceDraft>>(() => ({
    MRINAL: {
      enabled: false,
      direction: 'RECEIVABLE',
      amount: '',
      openingDate: todayIso,
      description: 'Initial carried balance',
    },
    SALMAN: {
      enabled: false,
      direction: 'RECEIVABLE',
      amount: '',
      openingDate: todayIso,
      description: 'Initial carried balance',
    },
    SAJIB: {
      enabled: false,
      direction: 'RECEIVABLE',
      amount: '',
      openingDate: todayIso,
      description: 'Initial carried balance',
    },
  }));

  // Reset via single-use code
  const [resetCode, setResetCode] = useState('');
  const [resetNewPwd, setResetNewPwd] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);

  // Forced password rotation on first login with temporary password
  const [pendingRotationUser, setPendingRotationUser] = useState<AuthSessionUser | null>(null);
  const [rotCurrent, setRotCurrent] = useState('');
  const [rotNext, setRotNext] = useState('');
  const [rotConfirm, setRotConfirm] = useState('');
  const [showRotCurrent, setShowRotCurrent] = useState(false);
  const [showRotNext, setShowRotNext] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    targetTab: string;
    description: string;
    details: string[];
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);

  // When inside Owner Setup and Google is signed in, check if server already has an active DB in memory
  useEffect(() => {
    if (viewMode !== 'owner_setup' || !googleReady || !googleUser || inspection) return;
    let active = true;
    (async () => {
      try {
        const res = await getSessionDatabaseApi();
        if (active && res.spreadsheetId) {
          setSheetInput(res.spreadsheetId);
          setDbBusy(true);
          const inspected = await inspectSpreadsheetApi(res.spreadsheetId, false);
          if (active) setInspection(inspected.inspection);
        }
      } catch {
        // Ignore; owner can create or connect a DB cleanly
      } finally {
        if (active) setDbBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [viewMode, googleReady, googleUser, inspection]);

  const handleGoogleConnect = async () => {
    setGoogleError(null);
    setGoogleBusy(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setGoogleError(
        err instanceof Error ? err.message : 'Unable to connect Google Workspace account.'
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  const requestCreateMasterDatabase = () => {
    setDbError(null);
    setConfirmState({
      open: true,
      title: 'Create New Master Database',
      targetTab: `MRINAL MESS — MASTER DATABASE (${DATABASE_SHEETS.length} Sheets)`,
      description:
        'Creates a brand-new normalized Google Spreadsheet in your Google Drive with 18 accounting & operational sheets and seeded member profiles (MRINAL, SALMAN, SAJIB).',
      details: [
        'Spreadsheet: MRINAL MESS — MASTER DATABASE',
        `Normalized Tabs (${DATABASE_SHEETS.length}): ${DATABASE_SHEETS.join(', ')}`,
        'Currency: BDT (৳) · Meals: Lunch & Dinner · Dhaka BST',
      ],
      confirmLabel: 'Provision Master Database',
      action: async () => {
        setDbBusy(true);
        try {
          const res = await createMasterDatabaseApi();
          setInspection(res.inspection);
          setSheetInput(res.inspection.spreadsheetId);
          await onRefreshWorkspaceStatus();
          setAuthNotice('Master Database linked. Initialize Master Admin (MRINAL) below.');
        } finally {
          setDbBusy(false);
        }
      },
    });
  };

  const handleInspectExisting = async (e: FormEvent, ensureSchema = false) => {
    e.preventDefault();
    setDbError(null);
    if (!sheetInput.trim()) {
      setDbError('Paste your MRINAL MESS — MASTER DATABASE URL or Spreadsheet ID.');
      return;
    }

    if (ensureSchema) {
      setConfirmState({
        open: true,
        title: 'Initialize Missing Database Sheets',
        targetTab: `All ${DATABASE_SHEETS.length} Normalized Tabs`,
        description:
          'Adds any missing MEAL 2027 schema tabs and frozen headers to the selected Google Spreadsheet without overwriting existing records.',
        details: [`Spreadsheet ID: ${sheetInput.trim()}`],
        confirmLabel: 'Initialize Schema',
        action: async () => {
          setDbBusy(true);
          try {
            const res = await inspectSpreadsheetApi(sheetInput.trim(), true);
            setInspection(res.inspection);
            await onRefreshWorkspaceStatus();
          } finally {
            setDbBusy(false);
          }
        },
      });
      return;
    }

    setDbBusy(true);
    try {
      const res = await inspectSpreadsheetApi(sheetInput.trim(), false);
      setInspection(res.inspection);
      await onRefreshWorkspaceStatus();
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Unable to inspect Google Spreadsheet.');
    } finally {
      setDbBusy(false);
    }
  };

  const handleCopyId = async () => {
    if (!inspection) return;
    await navigator.clipboard.writeText(inspection.spreadsheetId).catch(() => undefined);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  };

  const handleSetupAdmin = (e: FormEvent) => {
    e.preventDefault();
    if (!inspection) return;
    setAuthError(null);
    setAuthNotice(null);
    const cleanedLoginId = adminLoginId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanedLoginId.length < 4) {
      setAuthError('Admin Login ID must be at least 4 alphanumeric characters (e.g., MRINAL001).');
      return;
    }
    if (adminPassword !== adminConfirm) {
      setAuthError('Passwords do not match.');
      return;
    }
    if (adminPassword.length < 8) {
      setAuthError('Password must be at least 8 characters with upper, lower, and a number.');
      return;
    }

    const openingBalancesPayload = INITIAL_MEMBERS.map((uname) => {
      const d = openingDrafts[uname];
      const amt = Number(d?.amount || 0);
      if (!d?.enabled || !Number.isFinite(amt) || amt <= 0) return null;
      return {
        username: uname,
        amount: Number(amt.toFixed(2)),
        direction: d.direction,
        openingDate: d.openingDate || todayIso,
        description: d.description.trim() || `Initial ${d.direction.toLowerCase()} opening balance`,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    setConfirmState({
      open: true,
      title: 'Initialize Master Admin Account',
      targetTab: 'USERS, MEMBERS & ADJUSTMENTS',
      description:
        'Creates your salted scrypt password hash for MRINAL (MASTER_ADMIN), connects the workspace for all members, and optionally locks any initial opening balances.',
      details: [
        `Master Admin: MRINAL (${adminFullName.trim() || 'Mrinal'})`,
        `Assigned Login ID: ${cleanedLoginId}`,
        openingBalancesPayload.length > 0
          ? `Opening Balances Configured: ${openingBalancesPayload.map((o) => `${o.username} (${o.direction} ৳${o.amount})`).join(', ')}`
          : 'Opening Balances: None set (can be configured in Admin Panel later)',
      ],
      confirmLabel: 'Initialize Admin & Enter',
      action: async () => {
        setAuthBusy(true);
        try {
          const res = await setupAdminAccountApi(
            inspection.spreadsheetId,
            adminPassword,
            adminFullName.trim() || 'Mrinal',
            cleanedLoginId,
            openingBalancesPayload
          );
          setMessSessionToken(res.token);
          try {
            if (rememberLoginId) {
              localStorage.setItem(REMEMBER_LOGIN_ID_KEY, cleanedLoginId);
            }
          } catch {
            // ignore storage errors
          }
          await onRefreshWorkspaceStatus();
          await onAuthenticated(res.user, res.inspection.spreadsheetId);
        } finally {
          setAuthBusy(false);
        }
      },
    });
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const rawId = loginId.trim();
    if (!rawId || !password) {
      setAuthError('Enter both your Login ID and password.');
      return;
    }
    if (rawId.includes('@')) {
      setAuthError('Sign in using your assigned Login ID (e.g., SALMAN001), not your email address.');
      return;
    }

    setAuthBusy(true);
    try {
      const normalized = rawId.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const res = await loginMessUserApi(normalized, password, inspection?.spreadsheetId);
      setMessSessionToken(res.token);
      try {
        if (rememberLoginId) {
          localStorage.setItem(REMEMBER_LOGIN_ID_KEY, normalized);
        } else {
          localStorage.removeItem(REMEMBER_LOGIN_ID_KEY);
        }
      } catch {
        // ignore storage errors
      }
      setPassword('');

      if (res.user.mustChangePassword) {
        setRotCurrent('');
        setRotNext('');
        setRotConfirm('');
        setPendingRotationUser(res.user);
      } else {
        await onAuthenticated(res.user, inspection?.spreadsheetId || '');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setAuthNotice(err.message);
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    if (!loginId.trim() || !resetCode.trim() || !resetNewPwd) {
      setAuthError('Login ID, one-time code, and new password are required.');
      return;
    }

    setAuthBusy(true);
    try {
      const normalized = loginId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const res = await resetPasswordWithCodeApi(
        normalized,
        resetCode.trim().toUpperCase(),
        resetNewPwd,
        inspection?.spreadsheetId
      );
      setResetCode('');
      setResetNewPwd('');
      setAuthTab('signin');
      setAuthNotice(res.message);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to verify one-time code.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleMandatoryRotation = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingRotationUser) return;
    setAuthError(null);
    if (rotNext !== rotConfirm) {
      setAuthError('New passwords do not match.');
      return;
    }
    if (rotNext === rotCurrent) {
      setAuthError('New password must be different from your temporary password.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await changeOwnPasswordApi(inspection?.spreadsheetId || '', rotCurrent, rotNext);
      await onAuthenticated(
        {
          ...pendingRotationUser,
          mustChangePassword: false,
          expiresAt: res.expiresAt || pendingRotationUser.expiresAt,
        },
        inspection?.spreadsheetId || ''
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setAuthBusy(false);
    }
  };

  const workspaceReady = Boolean(workspaceStatus?.initialized && workspaceStatus?.hasAdminAccount);

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#0B1324] dark:bg-[#070D19] dark:text-slate-100 lg:grid lg:grid-cols-12">
      {/* Left Midnight Navy Architectural Brand Panel */}
      <aside className="relative flex flex-col justify-between bg-[#0B1324] px-6 py-7 text-white lg:col-span-5 lg:px-12 lg:py-12">
        <div>
          <BrandLogo
            variant="light"
            size="lg"
            brandTitle="MRINAL MESS"
            subtitle="MEAL 2027 · Smart Mess Management"
          />

          <div className="mt-8 max-w-md lg:mt-14">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#14B8A6]">
              MEAL 2027 Platform
            </p>
            <h1 className="mt-2.5 font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-3xl lg:text-[34px] lg:leading-[1.15]">
              Smart Mess Management for Transparent BDT Accounting.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Individual member accounts, verified deposits and expenses, Lunch and Dinner scheduling,
              monthly closings, and immutable audit history in one unified system.
            </p>
          </div>

          <div className="mt-8 hidden gap-4 border-t border-white/10 pt-8 text-xs text-slate-300 lg:grid">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#14B8A6]">
                <Lock className="h-4 w-4" />
              </div>
              <div>
                <div className="font-semibold text-white">Individual Login ID Security</div>
                <p className="mt-0.5 text-slate-400">
                  Members sign in directly using Admin-issued Login IDs and salted passwords. Emails
                  are reserved strictly for private monthly PDF statements.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#14B8A6]">
                <Database className="h-4 w-4" />
              </div>
              <div>
                <div className="font-semibold text-white">18-Sheet Normalized Master Database</div>
                <p className="mt-0.5 text-slate-400">
                  Full ledger traceability with opening balances, cash reconciliation, daily closings,
                  dispute workflows, and void-only preservation.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#14B8A6]">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <div className="font-semibold text-white">Master Admin Governance (MRINAL)</div>
                <p className="mt-0.5 text-slate-400">
                  21 dynamic member permissions, automated Drive backups, and audited transaction
                  recovery without silent edits.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4 text-[11px] text-slate-400 lg:mt-10 lg:pt-5">
          <span>Currency: BDT (৳)</span>
          <span>Asia/Dhaka (UTC+6)</span>
        </div>
      </aside>

      {/* Right Authentication / Owner Setup Surface */}
      <main className="flex items-center justify-center px-4 py-8 sm:px-6 lg:col-span-7 lg:px-12 lg:py-12">
        <div className="w-full max-w-[490px]">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-9 dark:border-slate-800 dark:bg-[#0F172A]">
            {viewMode === 'login' ? (
              pendingRotationUser ? (
                /* MANDATORY TEMPORARY PASSWORD CHANGE */
                <div>
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    First-login security step required before entering MEAL 2027.
                  </div>
                  <h2 className="mt-4 font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                    Set your personal password
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-[#0B1324] dark:text-slate-200">
                      {pendingRotationUser.fullName}
                    </span>{' '}
                    <span className="font-mono text-xs text-slate-500">
                      ({pendingRotationUser.loginId} · {pendingRotationUser.memberId})
                    </span>{' '}
                    must replace their temporary password.
                  </p>

                  {authError && (
                    <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                      {authError}
                    </div>
                  )}

                  <form onSubmit={handleMandatoryRotation} className="mt-5 space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Current Temporary Password
                      </label>
                      <div className="relative mt-1.5">
                        <input
                          type={showRotCurrent ? 'text' : 'password'}
                          value={rotCurrent}
                          onChange={(e) => setRotCurrent(e.target.value)}
                          required
                          autoComplete="current-password"
                          placeholder="Enter temporary password"
                          className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-10 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRotCurrent((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label="Toggle temporary password visibility"
                        >
                          {showRotCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        New Personal Password
                      </label>
                      <div className="relative mt-1.5">
                        <input
                          type={showRotNext ? 'text' : 'password'}
                          value={rotNext}
                          onChange={(e) => setRotNext(e.target.value)}
                          required
                          autoComplete="new-password"
                          placeholder="Min 8 chars, upper, lower & number"
                          className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-10 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRotNext((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label="Toggle new password visibility"
                        >
                          {showRotNext ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Confirm New Password
                      </label>
                      <input
                        type={showRotNext ? 'text' : 'password'}
                        value={rotConfirm}
                        onChange={(e) => setRotConfirm(e.target.value)}
                        required
                        autoComplete="new-password"
                        className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={authBusy}
                      className="h-11 w-full rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                    >
                      {authBusy ? 'Updating Password...' : 'Save Password & Sign In'}
                    </button>
                  </form>
                </div>
              ) : (
                /* PRIMARY LOGIN SCREEN (FIRST SCREEN ALWAYS) */
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0F766E] dark:text-[#14B8A6]">
                        Member &amp; Admin Access
                      </div>
                      <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#0B1324] dark:text-slate-100">
                        Sign in to MEAL 2027
                      </h2>
                    </div>
                  </div>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    Enter your Admin-issued Login ID and password. Email addresses are used solely for
                    monthly statement delivery.
                  </p>

                  {workspaceStatus && !workspaceReady && (
                    <div className="mt-4 flex flex-col gap-2 rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                      <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                        Owner Google Workspace connection needed
                      </div>
                      <p className="leading-relaxed">
                        If this is a fresh deployment, Master Admin (MRINAL) must connect the Google
                        Master Database once before members can sign in.
                      </p>
                      <button
                        type="button"
                        onClick={() => setViewMode('owner_setup')}
                        className="inline-flex h-8 w-fit items-center gap-1.5 rounded-md bg-[#0B1324] px-3 font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E]"
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                        Open Owner Workspace Setup
                      </button>
                    </div>
                  )}

                  {workspaceStatus?.maintenanceMode && (
                    <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                      <div>
                        <div className="font-semibold">Maintenance Mode Active</div>
                        <div className="mt-0.5 opacity-90">
                          {workspaceStatus.maintenanceMessage ||
                            'System is under maintenance. Only Master Admin (MRINAL) may sign in.'}
                        </div>
                      </div>
                    </div>
                  )}

                  {sessionNotice && !authError && (
                    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                      {sessionNotice}
                    </div>
                  )}

                  {authNotice && (
                    <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
                      {authNotice}
                    </div>
                  )}

                  {authError && (
                    <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                      {authError}
                    </div>
                  )}

                  {authTab === 'signin' ? (
                    <form onSubmit={handleSignIn} className="mt-5 space-y-4">
                      <div>
                        <label
                          htmlFor="mess-login-id"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Login ID
                        </label>
                        <input
                          id="mess-login-id"
                          type="text"
                          value={loginId}
                          onChange={(e) => setLoginId(e.target.value.toUpperCase())}
                          placeholder="e.g., MRINAL001 or SALMAN001"
                          autoComplete="username"
                          required
                          className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm font-semibold uppercase tracking-wide text-[#0B1324] placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="mess-login-pwd"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Password
                        </label>
                        <div className="relative mt-1.5">
                          <input
                            id="mess-login-pwd"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            autoComplete="current-password"
                            placeholder="Enter your password"
                            className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label className="inline-flex min-h-[36px] items-center gap-2 text-slate-600 cursor-pointer dark:text-slate-400">
                          <input
                            type="checkbox"
                            checked={rememberLoginId}
                            onChange={(e) => setRememberLoginId(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
                          />
                          Remember Login ID
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setAuthTab('reset');
                            setAuthError(null);
                          }}
                          className="font-medium text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                        >
                          Have a one-time code?
                        </button>
                      </div>

                      <button
                        type="submit"
                        disabled={authBusy}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1324] text-sm font-semibold text-white transition-colors hover:bg-[#16223C] disabled:opacity-60 dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
                      >
                        {authBusy ? 'Verifying Credentials...' : 'Login'}
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleResetPassword} className="mt-5 space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Login ID
                        </label>
                        <input
                          type="text"
                          value={loginId}
                          onChange={(e) => setLoginId(e.target.value.toUpperCase())}
                          placeholder="e.g., SALMAN001"
                          required
                          className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm uppercase text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          One-Time Code (from MRINAL)
                        </label>
                        <input
                          type="text"
                          value={resetCode}
                          onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                          required
                          placeholder="10-character code"
                          className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm uppercase tracking-widest text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          New Strong Password
                        </label>
                        <div className="relative mt-1.5">
                          <input
                            type={showResetPwd ? 'text' : 'password'}
                            value={resetNewPwd}
                            onChange={(e) => setResetNewPwd(e.target.value)}
                            required
                            placeholder="Min 8 chars, upper, lower & number"
                            className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowResetPwd((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            aria-label="Toggle new password visibility"
                          >
                            {showResetPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setAuthTab('signin');
                            setAuthError(null);
                          }}
                          className="font-medium text-slate-600 hover:text-[#0B1324] dark:text-slate-400 dark:hover:text-white"
                        >
                          Back to Login ID &amp; Password
                        </button>
                      </div>

                      <button
                        type="submit"
                        disabled={authBusy}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                      >
                        <KeyRound className="h-4 w-4" />
                        {authBusy ? 'Activating Account...' : 'Activate Account & Set Password'}
                      </button>
                    </form>
                  )}

                  {/* Discreet Owner Setup Footer Link */}
                  <div className="mt-7 flex items-center justify-between border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
                    <span className="text-slate-500 dark:text-slate-400">
                      Master Admin (MRINAL)?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError(null);
                        setViewMode('owner_setup');
                      }}
                      className="font-medium text-slate-600 underline-offset-4 hover:text-[#0B1324] hover:underline dark:text-slate-300 dark:hover:text-white"
                    >
                      First-time Owner Setup / Google Workspace Link
                    </button>
                  </div>
                </div>
              )
            ) : (
              /* OWNER SETUP / GOOGLE WORKSPACE LINK VIEW */
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setDbError(null);
                    setAuthError(null);
                    setViewMode('login');
                  }}
                  className="inline-flex h-8 items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0B1324] dark:text-slate-400 dark:hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Member Login
                </button>

                {/* Step Progress */}
                <div className="mt-4 mb-6 flex items-center justify-between border-b border-slate-100 pb-3.5 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <span className={!googleUser ? 'font-semibold text-[#0B1324] dark:text-white' : 'text-[#0F766E] dark:text-[#14B8A6]'}>
                    1. Google Link
                  </span>
                  <span className="mx-3 h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                  <span
                    className={
                      googleUser && (!inspection || !inspection.schemaComplete)
                        ? 'font-semibold text-[#0B1324] dark:text-white'
                        : inspection?.schemaComplete
                        ? 'text-[#0F766E] dark:text-[#14B8A6]'
                        : ''
                    }
                  >
                    2. Master DB
                  </span>
                  <span className="mx-3 h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                  <span className={inspection?.schemaComplete ? 'font-semibold text-[#0B1324] dark:text-white' : ''}>
                    3. Admin Init
                  </span>
                </div>

                {!googleReady ? (
                  <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Initializing Google Workspace client...
                  </div>
                ) : !googleUser ? (
                  <div>
                    <h2 className="font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                      Link Owner Google Workspace
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                      Only Master Admin (MRINAL) authorizes Google Sheets, Drive receipts/backups,
                      and Gmail monthly statement delivery. Individual members do not require Google
                      OAuth.
                    </p>

                    {googleError && (
                      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                        {googleError}
                      </div>
                    )}

                    <div className="mt-6">
                      <button
                        type="button"
                        onClick={handleGoogleConnect}
                        disabled={googleBusy}
                        className="gsi-material-button w-full"
                      >
                        <div className="gsi-material-button-content-wrapper">
                          <svg className="gsi-material-button-icon" viewBox="0 0 48 48" aria-hidden="true">
                            <path
                              fill="#EA4335"
                              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                            />
                            <path
                              fill="#4285F4"
                              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                            />
                            <path
                              fill="#34A853"
                              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                            />
                          </svg>
                          <span>
                            {googleBusy ? 'Connecting Google Workspace...' : 'Continue with Google'}
                          </span>
                        </div>
                      </button>
                    </div>
                  </div>
                ) : !inspection || !inspection.schemaComplete ? (
                  <div>
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                      <div className="min-w-0 truncate">
                        <span className="text-slate-500">Owner: </span>
                        <span className="font-medium text-[#0B1324] dark:text-slate-200">
                          {googleUser.email}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={onGoogleSignOut}
                        className="shrink-0 font-medium text-slate-600 hover:text-[#0B1324] dark:text-slate-400 dark:hover:text-white"
                      >
                        Switch
                      </button>
                    </div>

                    <h2 className="mt-5 font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                      Master Database Setup
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      Create a new 18-sheet Google Spreadsheet or connect your existing{' '}
                      <span className="font-medium text-[#0B1324] dark:text-slate-200">
                        MRINAL MESS — MASTER DATABASE
                      </span>
                      .
                    </p>

                    <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-[#F7F7F5] p-1 dark:border-slate-800 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => {
                          setDbMode('create');
                          setDbError(null);
                        }}
                        className={`h-9 rounded-md text-xs font-semibold transition-colors ${
                          dbMode === 'create'
                            ? 'bg-white text-[#0B1324] shadow-xs dark:bg-slate-800 dark:text-white'
                            : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-400'
                        }`}
                      >
                        Create New DB
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDbMode('connect');
                          setDbError(null);
                        }}
                        className={`h-9 rounded-md text-xs font-semibold transition-colors ${
                          dbMode === 'connect'
                            ? 'bg-white text-[#0B1324] shadow-xs dark:bg-slate-800 dark:text-white'
                            : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-400'
                        }`}
                      >
                        Connect Existing
                      </button>
                    </div>

                    {dbError && (
                      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                        {dbError}
                      </div>
                    )}

                    {dbMode === 'create' ? (
                      <div className="mt-4 space-y-4">
                        <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                          <div className="text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                            Automated {DATABASE_SHEETS.length}-Sheet Provisioning
                          </div>
                          <div className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                            {DATABASE_SHEETS.map((sheetName) => (
                              <div
                                key={sheetName}
                                className="truncate rounded border border-slate-200/80 bg-white px-2 py-1 dark:border-slate-800 dark:bg-slate-950"
                              >
                                {sheetName}
                              </div>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={requestCreateMasterDatabase}
                          disabled={dbBusy}
                          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                        >
                          <Plus className="h-4 w-4" />
                          {dbBusy ? 'Provisioning Master DB...' : 'Create New Master Database'}
                        </button>
                      </div>
                    ) : (
                      <form onSubmit={(e) => handleInspectExisting(e, false)} className="mt-4 space-y-4">
                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                            Google Spreadsheet URL or ID
                          </label>
                          <input
                            type="text"
                            value={sheetInput}
                            onChange={(e) => setSheetInput(e.target.value)}
                            placeholder="https://docs.google.com/spreadsheets/d/..."
                            className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>

                        {inspection && !inspection.schemaComplete && (
                          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                            <div className="font-semibold">
                              Connected &ldquo;{inspection.spreadsheetTitle}&rdquo;, but required schema
                              tabs are missing or need upgrade.
                            </div>
                            <button
                              type="button"
                              onClick={(e) => handleInspectExisting(e, true)}
                              className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-800 px-3 text-xs font-semibold text-white hover:bg-amber-900"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Upgrade / Initialize Schema
                            </button>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={dbBusy}
                          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1324] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#16223C] disabled:opacity-60 dark:bg-[#0F766E]"
                        >
                          {dbBusy ? 'Inspecting Spreadsheet...' : 'Inspect & Connect Database'}
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </form>
                    )}
                  </div>
                ) : !inspection.hasAdminAccount ? (
                  /* STEP 3A: FIRST-TIME MASTER ADMIN SETUP + OPTIONAL INITIAL OPENING BALANCES */
                  <div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs dark:border-teal-900 dark:bg-teal-950/40">
                      <div className="flex min-w-0 items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0F766E] dark:text-[#14B8A6]" />
                        <span className="truncate font-medium text-[#0B1324] dark:text-slate-100">
                          {inspection.spreadsheetTitle}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopyId}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                        >
                          {copiedId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          ID
                        </button>
                        <a
                          href={inspection.spreadsheetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-500 hover:text-[#0B1324] dark:hover:text-white"
                          title="Open in Google Sheets"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>

                    <h2 className="mt-5 font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                      Initialize Master Admin
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      Set the permanent Login ID and password for MRINAL. Profiles for SALMAN and
                      SAJIB are ready for credential provisioning.
                    </p>

                    {authError && (
                      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                        {authError}
                      </div>
                    )}

                    <form onSubmit={handleSetupAdmin} className="mt-4 space-y-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Admin Login ID
                          </label>
                          <input
                            type="text"
                            value={adminLoginId}
                            onChange={(e) =>
                              setAdminLoginId(
                                e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                              )
                            }
                            required
                            className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm font-semibold uppercase text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Display Name
                          </label>
                          <input
                            type="text"
                            value={adminFullName}
                            onChange={(e) => setAdminFullName(e.target.value)}
                            required
                            className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Master Admin Password
                        </label>
                        <div className="relative mt-1">
                          <input
                            type={showAdminPassword ? 'text' : 'password'}
                            value={adminPassword}
                            onChange={(e) => setAdminPassword(e.target.value)}
                            required
                            placeholder="Min 8 chars, upper, lower & number"
                            className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAdminPassword((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            aria-label="Toggle password visibility"
                          >
                            {showAdminPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Confirm Password
                        </label>
                        <input
                          type={showAdminPassword ? 'text' : 'password'}
                          value={adminConfirm}
                          onChange={(e) => setAdminConfirm(e.target.value)}
                          required
                          className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Optional Initial Opening Balances */}
                      <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] dark:border-slate-800 dark:bg-slate-900">
                        <button
                          type="button"
                          onClick={() => setShowOpeningBalances((v) => !v)}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[#0B1324] dark:text-slate-100"
                        >
                          <span>Optional Initial Member Opening Balances (BDT)</span>
                          {showOpeningBalances ? (
                            <ChevronUp className="h-4 w-4 text-slate-500" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-slate-500" />
                          )}
                        </button>
                        {showOpeningBalances && (
                          <div className="space-y-3 border-t border-slate-200 p-3.5 text-xs dark:border-slate-800">
                            {INITIAL_MEMBERS.map((uname) => {
                              const draft = openingDrafts[uname];
                              return (
                                <div
                                  key={uname}
                                  className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950"
                                >
                                  <label className="flex items-center justify-between font-mono font-semibold">
                                    <span>{uname}</span>
                                    <input
                                      type="checkbox"
                                      checked={draft.enabled}
                                      onChange={(e) =>
                                        setOpeningDrafts((prev) => ({
                                          ...prev,
                                          [uname]: { ...prev[uname], enabled: e.target.checked },
                                        }))
                                      }
                                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                                    />
                                  </label>
                                  {draft.enabled && (
                                    <div className="grid grid-cols-2 gap-2">
                                      <select
                                        value={draft.direction}
                                        onChange={(e) =>
                                          setOpeningDrafts((prev) => ({
                                            ...prev,
                                            [uname]: {
                                              ...prev[uname],
                                              direction: e.target.value as 'RECEIVABLE' | 'PAYABLE',
                                            },
                                          }))
                                        }
                                        className="h-9 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                                      >
                                        <option value="RECEIVABLE">Receivable (+)</option>
                                        <option value="PAYABLE">Payable (-)</option>
                                      </select>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        placeholder="Amount (৳)"
                                        value={draft.amount}
                                        onChange={(e) =>
                                          setOpeningDrafts((prev) => ({
                                            ...prev,
                                            [uname]: { ...prev[uname], amount: e.target.value },
                                          }))
                                        }
                                        className="h-9 rounded border border-slate-300 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                      />
                                      <input
                                        type="date"
                                        value={draft.openingDate}
                                        onChange={(e) =>
                                          setOpeningDrafts((prev) => ({
                                            ...prev,
                                            [uname]: { ...prev[uname], openingDate: e.target.value },
                                          }))
                                        }
                                        className="h-9 rounded border border-slate-300 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                      />
                                      <input
                                        type="text"
                                        placeholder="Note"
                                        value={draft.description}
                                        onChange={(e) =>
                                          setOpeningDrafts((prev) => ({
                                            ...prev,
                                            [uname]: { ...prev[uname], description: e.target.value },
                                          }))
                                        }
                                        className="h-9 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={authBusy}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                      >
                        <UserCheck className="h-4 w-4" />
                        {authBusy ? 'Initializing Account...' : 'Create Master Admin & Sign In'}
                      </button>
                    </form>
                  </div>
                ) : (
                  /* STEP 3B: WORKSPACE ALREADY LINKED & ADMIN INITIALIZED -> RETURN TO LOGIN */
                  <div className="space-y-4">
                    <div className="rounded-lg border border-teal-200 bg-teal-50/80 p-4 text-xs dark:border-teal-900 dark:bg-teal-950/40">
                      <div className="flex items-center gap-2 font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                        <CheckCircle2 className="h-4 w-4" />
                        Master Database Linked &amp; Ready
                      </div>
                      <p className="mt-1.5 text-slate-600 dark:text-slate-300">
                        Spreadsheet &ldquo;{inspection.spreadsheetTitle}&rdquo; is connected to the
                        server runtime and Master Admin ({inspection.availableUsernames.join(', ')})
                        is active. Members can now log in directly using their Login ID and password.
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={handleCopyId}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                        >
                          {copiedId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          Copy Spreadsheet ID
                        </button>
                        <button
                          type="button"
                          onClick={() => setInspection(null)}
                          className="text-[11px] font-semibold text-slate-600 hover:underline dark:text-slate-400"
                        >
                          Switch Spreadsheet
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setViewMode('login')}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1324] text-sm font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E]"
                    >
                      Proceed to Member Login
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab={confirmState?.targetTab || ''}
        description={confirmState?.description || ''}
        details={confirmState?.details || []}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        busy={dbBusy || authBusy}
        onConfirm={async () => {
          if (!confirmState) return;
          try {
            await confirmState.action();
            setConfirmState(null);
          } catch (err) {
            setConfirmState(null);
            const msg = err instanceof Error ? err.message : 'Operation failed.';
            if (!inspection || !inspection.schemaComplete) setDbError(msg);
            else setAuthError(msg);
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
