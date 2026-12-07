import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  ApiError,
  changeOwnPasswordApi,
  createSetupDatabaseApi,
  loginMessUserApi,
  resetPasswordWithCodeApi,
  setMessSessionToken,
  setupAdminAccountApi,
} from '../lib/api';
import {
  DATABASE_SHEETS,
  type AuthSessionUser,
  type SpreadsheetInspection,
  type WorkspacePublicStatus,
} from '../types/mess';
import { BrandLogo } from './BrandLogo';

const REMEMBER_LOGIN_ID_KEY = 'the_mess_remembered_login_id';
const LEGACY_REMEMBER_KEY = 'mrinal_mess_remembered_login_id';

interface AuthFlowViewProps {
  workspaceStatus: WorkspacePublicStatus | null;
  statusLoading?: boolean;
  sessionNotice?: string | null;
  onRefreshWorkspaceStatus: () => Promise<WorkspacePublicStatus | null | void>;
  onAuthenticated: (user: AuthSessionUser, spreadsheetId?: string) => Promise<void> | void;
}

export function AuthFlowView({
  workspaceStatus,
  statusLoading = false,
  sessionNotice,
  onRefreshWorkspaceStatus,
  onAuthenticated,
}: AuthFlowViewProps) {
  // Setup Wizard Step: 1 = Database Setup, 2 = Create Admin Account, 3 = Complete
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizardCompletedHold, setWizardCompletedHold] = useState(false);
  const [dbInspection, setDbInspection] = useState<SpreadsheetInspection | null>(null);
  const [dbNotice, setDbNotice] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [dbBusy, setDbBusy] = useState(false);

  // Step 2: Create Admin Account
  const [adminDisplayName, setAdminDisplayName] = useState('');
  const [adminLoginId, setAdminLoginId] = useState('ADMIN001');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirm, setAdminConfirm] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [showOpeningBalance, setShowOpeningBalance] = useState(false);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [openingEnabled, setOpeningEnabled] = useState(false);
  const [openingDirection, setOpeningDirection] = useState<'RECEIVABLE' | 'PAYABLE'>('RECEIVABLE');
  const [openingAmount, setOpeningAmount] = useState('');
  const [openingDate, setOpeningDate] = useState(todayIso);
  const [openingDescription, setOpeningDescription] = useState('Initial carried balance');
  const [createdAdminSummary, setCreatedAdminSummary] = useState<{
    adminDisplayName: string;
    loginId: string;
    spreadsheetTitle: string;
  } | null>(null);

  // Login Screen state
  const [authTab, setAuthTab] = useState<'signin' | 'reset'>('signin');
  const [loginId, setLoginId] = useState<string>(() => {
    try {
      return (
        localStorage.getItem(REMEMBER_LOGIN_ID_KEY) ||
        localStorage.getItem(LEGACY_REMEMBER_KEY) ||
        ''
      );
    } catch {
      return '';
    }
  });
  const [rememberLoginId, setRememberLoginId] = useState<boolean>(() => {
    try {
      return Boolean(
        localStorage.getItem(REMEMBER_LOGIN_ID_KEY) || localStorage.getItem(LEGACY_REMEMBER_KEY)
      );
    } catch {
      return true;
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // One-time recovery code activation/reset
  const [resetCode, setResetCode] = useState('');
  const [resetNewPwd, setResetNewPwd] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);

  // Mandatory first-login password change
  const [pendingRotationUser, setPendingRotationUser] = useState<AuthSessionUser | null>(null);
  const [rotCurrent, setRotCurrent] = useState('');
  const [rotNext, setRotNext] = useState('');
  const [rotConfirm, setRotConfirm] = useState('');
  const [showRotCurrent, setShowRotCurrent] = useState(false);
  const [showRotNext, setShowRotNext] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Synchronize Setup Wizard step automatically from backend workspace status
  useEffect(() => {
    if (!workspaceStatus) return;
    if (wizardCompletedHold) {
      setWizardStep(3);
      return;
    }
    if (!workspaceStatus.databaseCreated) {
      setWizardStep(1);
    } else if (!workspaceStatus.hasAdminAccount) {
      setWizardStep(2);
    }
  }, [workspaceStatus, wizardCompletedHold]);

  const validateStrongPassword = (pwd: string): string | null => {
    if (pwd.length < 10) return 'Password must be at least 10 characters long.';
    if (!/[A-Z]/.test(pwd)) return 'Password must include at least one uppercase letter.';
    if (!/[a-z]/.test(pwd)) return 'Password must include at least one lowercase letter.';
    if (!/[0-9]/.test(pwd)) return 'Password must include at least one number.';
    return null;
  };

  const handleCreateDatabase = async () => {
    setDbError(null);
    setDbNotice(null);
    setDbBusy(true);
    try {
      const res = await createSetupDatabaseApi();
      setDbInspection(res.inspection);
      setDbNotice(
        res.message ||
          `Database "${res.inspection.spreadsheetTitle}" is ready with ${DATABASE_SHEETS.length} sheets.`
      );
      await onRefreshWorkspaceStatus();
      if (res.inspection.hasAdminAccount) {
        setCreatedAdminSummary({
          adminDisplayName: 'Administrator',
          loginId: adminLoginId || 'ADMIN001',
          spreadsheetTitle: res.inspection.spreadsheetTitle,
        });
        setWizardCompletedHold(true);
        setWizardStep(3);
      } else {
        setWizardStep(2);
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Unable to create database.');
    } finally {
      setDbBusy(false);
    }
  };

  const handleCreateAdminAccount = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const trimmedName = adminDisplayName.trim();
    const cleanedLoginId = adminLoginId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (trimmedName.length < 2) {
      setAuthError('Admin Display Name must be at least 2 characters.');
      return;
    }
    if (cleanedLoginId.length < 4) {
      setAuthError('Login ID must be at least 4 alphanumeric characters (e.g., ADMIN001).');
      return;
    }
    if (adminPassword !== adminConfirm) {
      setAuthError('Password and Confirm Password do not match.');
      return;
    }
    const pwdErr = validateStrongPassword(adminPassword);
    if (pwdErr) {
      setAuthError(pwdErr);
      return;
    }

    const openingBalances: Array<{
      username: string;
      amount: number;
      direction: 'RECEIVABLE' | 'PAYABLE';
      openingDate?: string;
      description?: string;
    }> = [];

    if (openingEnabled) {
      const amt = Number(openingAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        setAuthError('Enter a positive BDT opening balance amount or disable the optional field.');
        return;
      }
      openingBalances.push({
        username: cleanedLoginId,
        amount: Number(amt.toFixed(2)),
        direction: openingDirection,
        openingDate: openingDate || todayIso,
        description:
          openingDescription.trim() || `Initial ${openingDirection.toLowerCase()} balance`,
      });
    }

    setAuthBusy(true);
    try {
      const res = await setupAdminAccountApi({
        spreadsheetId: dbInspection?.spreadsheetId || undefined,
        adminDisplayName: trimmedName,
        loginId: cleanedLoginId,
        password: adminPassword,
        confirmPassword: adminConfirm,
        openingBalances: openingBalances.length > 0 ? openingBalances : undefined,
      });

      setAdminPassword('');
      setAdminConfirm('');
      setCreatedAdminSummary({
        adminDisplayName: res.adminDisplayName,
        loginId: res.loginId,
        spreadsheetTitle: res.inspection.spreadsheetTitle || 'THE MESS — MEAL 2027 DATABASE',
      });
      setLoginId(res.loginId);
      setWizardCompletedHold(true);
      setWizardStep(3);
      await onRefreshWorkspaceStatus();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to create Administrator account.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoToLogin = () => {
    if (createdAdminSummary?.loginId) {
      setLoginId(createdAdminSummary.loginId);
      try {
        if (rememberLoginId) {
          localStorage.setItem(REMEMBER_LOGIN_ID_KEY, createdAdminSummary.loginId);
        }
      } catch {
        // ignore storage errors
      }
    }
    setWizardCompletedHold(false);
    setAuthError(null);
    setAuthNotice('Setup complete. Sign in with your Administrator Login ID and password.');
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
      setAuthError('Sign in using your assigned Login ID (e.g., ADMIN001 or SALMAN001), not your email address.');
      return;
    }

    setAuthBusy(true);
    try {
      const normalized = rawId.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const res = await loginMessUserApi(normalized, password, dbInspection?.spreadsheetId);
      setMessSessionToken(res.token);
      try {
        if (rememberLoginId) {
          localStorage.setItem(REMEMBER_LOGIN_ID_KEY, normalized);
        } else {
          localStorage.removeItem(REMEMBER_LOGIN_ID_KEY);
          localStorage.removeItem(LEGACY_REMEMBER_KEY);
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
        await onAuthenticated(res.user, dbInspection?.spreadsheetId || '');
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

    const pwdErr = validateStrongPassword(resetNewPwd);
    if (pwdErr) {
      setAuthError(pwdErr);
      return;
    }

    setAuthBusy(true);
    try {
      const normalized = loginId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const res = await resetPasswordWithCodeApi(
        normalized,
        resetCode.trim().toUpperCase(),
        resetNewPwd,
        dbInspection?.spreadsheetId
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

    if (!rotCurrent) {
      setAuthError('Enter your current password.');
      return;
    }
    if (rotNext !== rotConfirm) {
      setAuthError('New Password and Confirm New Password do not match.');
      return;
    }
    if (rotNext === rotCurrent) {
      setAuthError('New password must be different from your current password.');
      return;
    }
    const pwdErr = validateStrongPassword(rotNext);
    if (pwdErr) {
      setAuthError(pwdErr);
      return;
    }

    setAuthBusy(true);
    try {
      const res = await changeOwnPasswordApi(
        dbInspection?.spreadsheetId || '',
        rotCurrent,
        rotNext,
        rotConfirm
      );
      await onAuthenticated(
        {
          ...pendingRotationUser,
          mustChangePassword: false,
          expiresAt: res.expiresAt || pendingRotationUser.expiresAt,
        },
        dbInspection?.spreadsheetId || ''
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setAuthBusy(false);
    }
  };

  const showSetupWizard = Boolean(
    workspaceStatus && (!workspaceStatus.initialized || wizardCompletedHold)
  );

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#0B1324] dark:bg-[#070D19] dark:text-slate-100 lg:grid lg:grid-cols-12">
      {/* Left Midnight Navy Architectural Brand Panel */}
      <aside className="relative flex flex-col justify-between bg-[#0B1324] px-6 py-7 text-white lg:col-span-5 lg:px-12 lg:py-12">
        <div>
          <BrandLogo
            variant="light"
            size="lg"
            brandTitle="THE MESS"
            subtitle="MEAL 2027 · Smart Mess Management"
          />

          <div className="mt-8 max-w-md lg:mt-14">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#14B8A6]">
              MEAL 2027 · Smart Mess Management
            </p>
            <h1 className="mt-2.5 font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-3xl lg:text-[34px] lg:leading-[1.15]">
              Transparent BDT Mess Accounting Built for Real Teams.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Individual member accounts, verified deposits and expenses, Lunch &amp; Dinner
              scheduling, monthly closings, and immutable audit history in one system.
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
                  Members sign in using Admin-issued Login IDs and salted passwords. Emails are
                  reserved strictly for private monthly PDF statements.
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
                <div className="font-semibold text-white">Administrator Governance</div>
                <p className="mt-0.5 text-slate-400">
                  21 dynamic member permissions, automated backups, and audited transaction recovery
                  without silent overwrites.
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

      {/* Right Setup Wizard / Authentication Surface */}
      <main className="flex items-center justify-center px-4 py-8 sm:px-6 lg:col-span-7 lg:px-12 lg:py-12">
        <div className="w-full max-w-[500px]">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-9 dark:border-slate-800 dark:bg-[#0F172A]">
            {statusLoading && !workspaceStatus ? (
              <div className="py-12 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-[#F7F7F5] text-[#0F766E] dark:border-slate-800 dark:bg-slate-900 dark:text-[#14B8A6]">
                  <Database className="h-5 w-5 animate-spin" />
                </div>
                <div className="mt-4 font-display text-base font-bold text-[#0B1324] dark:text-slate-100">
                  Checking THE MESS Workspace
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Verifying database initialization and administrator status...
                </p>
              </div>
            ) : showSetupWizard ? (
              /* FIRST-TIME 3-STEP SETUP WIZARD */
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0F766E] dark:text-[#14B8A6]">
                  THE MESS · Initial Setup Wizard
                </div>

                {/* 3-Step Progress Indicator */}
                <div className="mt-4 mb-6 flex items-center justify-between border-b border-slate-100 pb-3.5 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <span
                    className={
                      wizardStep === 1
                        ? 'font-bold text-[#0B1324] dark:text-white'
                        : 'font-semibold text-[#0F766E] dark:text-[#14B8A6]'
                    }
                  >
                    1. Database Setup
                  </span>
                  <span className="mx-2.5 h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                  <span
                    className={
                      wizardStep === 2
                        ? 'font-bold text-[#0B1324] dark:text-white'
                        : wizardStep > 2
                        ? 'font-semibold text-[#0F766E] dark:text-[#14B8A6]'
                        : ''
                    }
                  >
                    2. Create Admin
                  </span>
                  <span className="mx-2.5 h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                  <span
                    className={
                      wizardStep === 3 ? 'font-bold text-[#0F766E] dark:text-[#14B8A6]' : ''
                    }
                  >
                    3. Complete
                  </span>
                </div>

                {wizardStep === 1 && (
                  <div>
                    <h2 className="font-display text-2xl font-bold tracking-tight text-[#0B1324] dark:text-slate-100">
                      Create Database
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                      Automatically initialize{' '}
                      <span className="font-semibold text-[#0B1324] dark:text-slate-200">
                        THE MESS — MEAL 2027 DATABASE
                      </span>{' '}
                      with all {DATABASE_SHEETS.length} accounting sheets and headers. Existing
                      records are never overwritten.
                    </p>

                    <div className="mt-4 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                        <span>Normalized Database Schema</span>
                        <span className="font-mono text-[11px] text-[#0F766E] dark:text-[#14B8A6]">
                          {DATABASE_SHEETS.length} Sheets
                        </span>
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

                    {dbError && (
                      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                        {dbError}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleCreateDatabase}
                      disabled={dbBusy}
                      className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                    >
                      <Database className="h-4 w-4" />
                      {dbBusy ? 'Creating Database...' : 'Create Database'}
                    </button>
                  </div>
                )}

                {wizardStep === 2 && (
                  <div>
                    <div className="mb-4 flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50/80 px-3.5 py-2.5 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/40 dark:text-[#14B8A6]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span className="truncate">
                        {dbNotice ||
                          `${workspaceStatus?.spreadsheetTitle || 'THE MESS — MEAL 2027 DATABASE'} ready`}
                      </span>
                    </div>

                    <h2 className="font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                      Create Administrator Account
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      Set up the permanent Administrator account. You will be asked to set a fresh
                      personal password on your first sign-in.
                    </p>

                    {authError && (
                      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                        {authError}
                      </div>
                    )}

                    <form onSubmit={handleCreateAdminAccount} className="mt-4 space-y-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="setup-admin-name"
                            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                          >
                            Admin Display Name
                          </label>
                          <input
                            id="setup-admin-name"
                            type="text"
                            value={adminDisplayName}
                            onChange={(e) => setAdminDisplayName(e.target.value)}
                            required
                            placeholder="e.g., Mess Manager"
                            className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="setup-admin-loginid"
                            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                          >
                            Login ID
                          </label>
                          <input
                            id="setup-admin-loginid"
                            type="text"
                            value={adminLoginId}
                            onChange={(e) =>
                              setAdminLoginId(
                                e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                              )
                            }
                            required
                            placeholder="ADMIN001"
                            className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm font-semibold uppercase text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="setup-admin-password"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Password
                        </label>
                        <div className="relative mt-1">
                          <input
                            id="setup-admin-password"
                            type={showAdminPassword ? 'text' : 'password'}
                            value={adminPassword}
                            onChange={(e) => setAdminPassword(e.target.value)}
                            required
                            placeholder="Min 10 chars, upper, lower & number"
                            className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAdminPassword((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            aria-label="Toggle password visibility"
                          >
                            {showAdminPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="setup-admin-confirm"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Confirm Password
                        </label>
                        <input
                          id="setup-admin-confirm"
                          type={showAdminPassword ? 'text' : 'password'}
                          value={adminConfirm}
                          onChange={(e) => setAdminConfirm(e.target.value)}
                          required
                          placeholder="Re-enter password"
                          className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Optional Opening Balance for Administrator */}
                      <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] dark:border-slate-800 dark:bg-slate-900">
                        <button
                          type="button"
                          onClick={() => setShowOpeningBalance((v) => !v)}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[#0B1324] dark:text-slate-100"
                        >
                          <span>Optional Opening Balance (BDT)</span>
                          {showOpeningBalance ? (
                            <ChevronUp className="h-4 w-4 text-slate-500" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-slate-500" />
                          )}
                        </button>
                        {showOpeningBalance && (
                          <div className="space-y-2.5 border-t border-slate-200 p-3.5 text-xs dark:border-slate-800">
                            <label className="flex items-center justify-between font-semibold text-[#0B1324] dark:text-slate-200">
                              <span>Include Admin Opening Balance</span>
                              <input
                                type="checkbox"
                                checked={openingEnabled}
                                onChange={(e) => setOpeningEnabled(e.target.checked)}
                                className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                              />
                            </label>
                            {openingEnabled && (
                              <div className="grid grid-cols-2 gap-2">
                                <select
                                  value={openingDirection}
                                  onChange={(e) =>
                                    setOpeningDirection(
                                      e.target.value as 'RECEIVABLE' | 'PAYABLE'
                                    )
                                  }
                                  className="h-9 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                                >
                                  <option value="RECEIVABLE">Receivable (+)</option>
                                  <option value="PAYABLE">Payable (-)</option>
                                </select>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  placeholder="Amount (৳)"
                                  value={openingAmount}
                                  onChange={(e) => setOpeningAmount(e.target.value)}
                                  className="h-9 rounded border border-slate-300 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                                <input
                                  type="date"
                                  value={openingDate}
                                  onChange={(e) => setOpeningDate(e.target.value)}
                                  className="h-9 rounded border border-slate-300 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                                <input
                                  type="text"
                                  placeholder="Description"
                                  value={openingDescription}
                                  onChange={(e) => setOpeningDescription(e.target.value)}
                                  className="h-9 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={authBusy}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                      >
                        <UserCheck className="h-4 w-4" />
                        {authBusy ? 'Creating Admin Account...' : 'Create Admin Account'}
                      </button>
                    </form>
                  </div>
                )}

                {wizardStep === 3 && (
                  <div className="space-y-5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E] dark:bg-teal-950/60 dark:text-[#14B8A6]">
                        <Sparkles className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                          Setup Complete
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          THE MESS is initialized and ready for secure member and admin access.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center gap-2.5 font-semibold text-[#0B1324] dark:text-slate-100">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0F766E] dark:text-[#14B8A6]" />
                        <span>Database created successfully</span>
                      </div>
                      <div className="flex items-center gap-2.5 font-semibold text-[#0B1324] dark:text-slate-100">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0F766E] dark:text-[#14B8A6]" />
                        <span>
                          Admin account created successfully (
                          <span className="font-mono">
                            {createdAdminSummary?.loginId || adminLoginId}
                          </span>
                          )
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 font-semibold text-[#0B1324] dark:text-slate-100">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0F766E] dark:text-[#14B8A6]" />
                        <span>Login page ready</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleGoToLogin}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1324] text-sm font-semibold text-white transition-colors hover:bg-[#16223C] dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
                    >
                      Go to Login
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            ) : pendingRotationUser ? (
              /* MANDATORY FIRST-LOGIN PASSWORD CHANGE */
              <div>
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  First-login security requirement: change your password before accessing THE MESS.
                </div>
                <h2 className="mt-4 font-display text-xl font-bold text-[#0B1324] dark:text-slate-100">
                  Change Password Required
                </h2>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-[#0B1324] dark:text-slate-200">
                    {pendingRotationUser.fullName}
                  </span>{' '}
                  <span className="font-mono text-xs text-slate-500">
                    ({pendingRotationUser.loginId} · {pendingRotationUser.memberId})
                  </span>{' '}
                  must set a new personal password (min 10 characters).
                </p>

                {authError && (
                  <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                    {authError}
                  </div>
                )}

                <form onSubmit={handleMandatoryRotation} className="mt-5 space-y-4">
                  <div>
                    <label
                      htmlFor="rot-current-pwd"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Current Password
                    </label>
                    <div className="relative mt-1.5">
                      <input
                        id="rot-current-pwd"
                        type={showRotCurrent ? 'text' : 'password'}
                        value={rotCurrent}
                        onChange={(e) => setRotCurrent(e.target.value)}
                        required
                        autoComplete="current-password"
                        placeholder="Enter current / temporary password"
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-10 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRotCurrent((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Toggle current password visibility"
                      >
                        {showRotCurrent ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="rot-new-pwd"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      New Password
                    </label>
                    <div className="relative mt-1.5">
                      <input
                        id="rot-new-pwd"
                        type={showRotNext ? 'text' : 'password'}
                        value={rotNext}
                        onChange={(e) => setRotNext(e.target.value)}
                        required
                        autoComplete="new-password"
                        placeholder="Min 10 chars, upper, lower & number"
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-10 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRotNext((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Toggle new password visibility"
                      >
                        {showRotNext ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="rot-confirm-pwd"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Confirm New Password
                    </label>
                    <input
                      id="rot-confirm-pwd"
                      type={showRotNext ? 'text' : 'password'}
                      value={rotConfirm}
                      onChange={(e) => setRotConfirm(e.target.value)}
                      required
                      autoComplete="new-password"
                      placeholder="Re-enter new password"
                      className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="h-11 w-full rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                  >
                    {authBusy ? 'Saving New Password...' : 'Save Password & Enter Dashboard'}
                  </button>
                </form>
              </div>
            ) : (
              /* PRIMARY LOGIN SCREEN */
              <div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0F766E] dark:text-[#14B8A6]">
                    Member &amp; Administrator Access
                  </div>
                  <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#0B1324] dark:text-slate-100">
                    Sign in to THE MESS
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    Enter your assigned Login ID and password. Email addresses are used solely for
                    monthly statement delivery.
                  </p>
                </div>

                {workspaceStatus?.maintenanceMode && (
                  <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                    <div>
                      <div className="font-semibold">Maintenance Mode Active</div>
                      <div className="mt-0.5 opacity-90">
                        {workspaceStatus.maintenanceMessage ||
                          'System is under scheduled maintenance. Only the Administrator may sign in.'}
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
                        placeholder="e.g., ADMIN001 or SALMAN001"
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
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-slate-600 dark:text-slate-400">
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
                      {authBusy ? 'Verifying Credentials...' : 'Sign In'}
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
                        One-Time Code (from Administrator)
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
                          placeholder="Min 10 chars, upper, lower & number"
                          className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowResetPwd((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label="Toggle new password visibility"
                        >
                          {showResetPwd ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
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
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
