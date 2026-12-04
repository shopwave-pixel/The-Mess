import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Bell,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  HardDriveDownload,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Menu,
  Moon,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  User as UserIcon,
  Users,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AuthFlowView } from './components/AuthFlowView';
import { BrandLogo } from './components/BrandLogo';
import { DepositsPanel } from './components/DepositsPanel';
import { ExpensesPanel } from './components/ExpensesPanel';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { MealsPanel } from './components/MealsPanel';
import { MembersPanel } from './components/MembersPanel';
import { NotificationCenter } from './components/NotificationCenter';
import { OverviewPanel } from './components/OverviewPanel';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ReportsPanel } from './components/ReportsPanel';
import {
  ApiError,
  changeOwnPasswordApi,
  disconnectOwnerWorkspaceApi,
  fetchMessDashboardApi,
  fetchWorkspaceStatusApi,
  logoutMessUserApi,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  setMessSessionToken,
} from './lib/api';
import { formatDhakaDateTime, formatMonthLabel } from './lib/formatters';
import { initGoogleAuth, signInWithGoogle, signOutGoogle } from './lib/googleAuth';
import type {
  AuthSessionUser,
  MessDashboardData,
  NavSection,
  WorkspacePublicStatus,
} from './types/mess';

interface NavEntry {
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: number;
}

export default function App() {
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspacePublicStatus | null>(null);

  const [currentUser, setCurrentUser] = useState<AuthSessionUser | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState<string>('');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [dashboard, setDashboard] = useState<MessDashboardData | null>(null);

  const [activeTab, setActiveTab] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  // Full-page notifications filter state
  const [notifFilter, setNotifFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [notifBusyId, setNotifBusyId] = useState<string | null>(null);

  // Self-service Change Own Password modal
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confPwd, setConfPwd] = useState('');
  const [showPwdFields, setShowPwdFields] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      try {
        localStorage.setItem('mrinal_mess_theme', next ? 'dark' : 'light');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const refreshWorkspaceStatus = useCallback(async () => {
    try {
      const status = await fetchWorkspaceStatusApi();
      setWorkspaceStatus(status);
    } catch {
      // Ignore transient bootstrap status check errors
    }
  }, []);

  useEffect(() => {
    refreshWorkspaceStatus();
  }, [refreshWorkspaceStatus]);

  // Global Search keyboard shortcut (Ctrl+K / Cmd+K)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dashboard && currentUser) setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dashboard, currentUser]);

  // Passive Google Auth state listener (used only for Owner Setup, never required for member login)
  useEffect(() => {
    const unsub = initGoogleAuth(
      (user) => {
        setGoogleUser(user);
        setGoogleReady(true);
      },
      () => {
        setGoogleUser(null);
        setGoogleReady(true);
      }
    );
    return () => unsub();
  }, []);

  const refreshDashboard = useCallback(
    async (targetId?: string, monthOverride?: string) => {
      const sid = targetId !== undefined ? targetId : spreadsheetId;
      const month = monthOverride !== undefined ? monthOverride : selectedMonth;
      setSyncing(true);
      setLoadError(null);
      try {
        const res = await fetchMessDashboardApi(sid, month || undefined);
        setDashboard(res.dashboard);
        setCurrentUser(res.currentUser);
        setSpreadsheetId(res.dashboard.inspection.spreadsheetId);
        if (!month) {
          setSelectedMonth(res.dashboard.selectedMonth);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load dashboard.';
        setLoadError(msg);
        const lower = msg.toLowerCase();
        const isMaint = err instanceof ApiError && err.status === 503;
        if (
          isMaint ||
          (err instanceof ApiError && err.status === 401) ||
          lower.includes('session expired') ||
          lower.includes('disabled') ||
          lower.includes('suspended') ||
          lower.includes('exited') ||
          lower.includes('locked') ||
          lower.includes('maintenance')
        ) {
          setSessionNotice(msg);
          setCurrentUser(null);
          setDashboard(null);
          setMessSessionToken(null);
        }
      } finally {
        setSyncing(false);
      }
    },
    [spreadsheetId, selectedMonth]
  );

  const handleAuthenticated = async (user: AuthSessionUser, sid?: string) => {
    setSessionNotice(null);
    setCurrentUser(user);
    setActiveTab('overview');
    if (sid) setSpreadsheetId(sid);
    await refreshDashboard(sid || '', '');
  };

  const handleLogout = useCallback(
    async (noticeReason?: string) => {
      await logoutMessUserApi(spreadsheetId);
      setSessionNotice(noticeReason || null);
      setCurrentUser(null);
      setDashboard(null);
      setSpreadsheetId('');
      setSelectedMonth('');
      setActiveTab('overview');
    },
    [spreadsheetId]
  );

  const handleDisconnectOwnerWorkspace = useCallback(async () => {
    await disconnectOwnerWorkspaceApi();
    await signOutGoogle();
    setGoogleUser(null);
    await refreshWorkspaceStatus();
    await handleLogout(
      'Owner Google Workspace disconnected. Reconnect in Owner Setup when ready.'
    );
  }, [handleLogout, refreshWorkspaceStatus]);

  // Automatic session expiration watcher
  useEffect(() => {
    if (!currentUser?.expiresAt) return;
    const msLeft = currentUser.expiresAt - Date.now();
    if (msLeft <= 0) {
      handleLogout('Your session expired. Please sign in again.');
      return;
    }
    const timer = setTimeout(() => {
      handleLogout('Your session expired. Please sign in again.');
    }, msLeft);
    return () => clearTimeout(timer);
  }, [currentUser?.expiresAt, handleLogout]);

  const handleChangeOwnPassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (newPwd !== confPwd) {
      setPwdError('New passwords do not match.');
      return;
    }
    setPwdBusy(true);
    try {
      const res = await changeOwnPasswordApi(spreadsheetId, curPwd, newPwd);
      setCurPwd('');
      setNewPwd('');
      setConfPwd('');
      if (res.expiresAt && currentUser) {
        setCurrentUser({ ...currentUser, expiresAt: res.expiresAt, mustChangePassword: false });
      }
      setPwdSuccess('Your personal password has been updated and older sessions were revoked.');
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setPwdBusy(false);
    }
  };

  const isMaster = Boolean(
    currentUser && currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL'
  );

  const pendingDisputesCount = useMemo(
    () => (dashboard?.disputes || []).filter((d) => d.status === 'PENDING').length,
    [dashboard?.disputes]
  );

  const { memberNavItems, adminNavItems, allNavItems } = useMemo(() => {
    if (!currentUser) {
      return { memberNavItems: [] as NavEntry[], adminNavItems: [] as NavEntry[], allNavItems: [] as NavEntry[] };
    }
    const p = currentUser.permissions;
    const memberItems: NavEntry[] = [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }];

    if (isMaster || p.view_deposits) {
      memberItems.push({ id: 'deposits', label: 'Deposits', icon: Wallet });
    }
    if (isMaster || p.view_expenses) {
      memberItems.push({ id: 'expenses', label: 'Expenses', icon: Receipt });
    }
    if (isMaster || p.view_meals || p.add_own_meals || p.edit_own_meals || p.edit_others_meals) {
      memberItems.push({ id: 'meals', label: 'Meals', icon: Utensils });
    }
    if (isMaster || p.change_own_schedule || p.view_meals) {
      memberItems.push({ id: 'schedule', label: 'Meal Schedule', icon: CalendarClock });
    }
    if (isMaster || p.view_reports) {
      memberItems.push({ id: 'reports', label: 'Reports', icon: FileSpreadsheet });
    }
    memberItems.push({
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: dashboard?.unreadNotificationCount || 0,
    });
    memberItems.push({ id: 'profile', label: 'Profile', icon: UserIcon });
    memberItems.push({ id: 'settings', label: 'Settings', icon: Settings });

    const verificationTotal = (dashboard?.pendingApprovalsCount || 0) + pendingDisputesCount;

    const adminItems: NavEntry[] = isMaster
      ? [
          { id: 'admin_overview', label: 'Admin Overview', icon: ShieldCheck },
          { id: 'admin_members', label: 'Member Accounts', icon: Users },
          { id: 'admin_credentials', label: 'Login Credentials', icon: KeyRound },
          { id: 'admin_permissions', label: 'Permissions', icon: Shield },
          {
            id: 'admin_verification',
            label: 'Payment Verification',
            icon: CheckCircle2,
            badge: verificationTotal,
          },
          { id: 'admin_financial', label: 'Financial Controls', icon: SlidersHorizontal },
          { id: 'admin_closing', label: 'Monthly Closing', icon: Lock },
          { id: 'admin_statements', label: 'Email Statements', icon: Mail },
          { id: 'admin_backup', label: 'Backup & Restore', icon: HardDriveDownload },
          { id: 'admin_health', label: 'System Health', icon: Activity },
        ]
      : [];

    return {
      memberNavItems: memberItems,
      adminNavItems: adminItems,
      allNavItems: [...memberItems, ...adminItems],
    };
  }, [currentUser, isMaster, dashboard?.unreadNotificationCount, dashboard?.pendingApprovalsCount, pendingDisputesCount]);

  // First screen MUST ALWAYS be Login (never blocked on Google OAuth for members)
  if (!currentUser || !dashboard) {
    return (
      <>
        <AuthFlowView
          googleUser={googleUser}
          googleReady={googleReady}
          workspaceStatus={workspaceStatus}
          sessionNotice={sessionNotice}
          onGoogleSignIn={async () => {
            const res = await signInWithGoogle();
            setGoogleUser(res.user);
          }}
          onGoogleSignOut={async () => {
            await signOutGoogle();
            setGoogleUser(null);
          }}
          onRefreshWorkspaceStatus={refreshWorkspaceStatus}
          onAuthenticated={handleAuthenticated}
        />
        <OfflineIndicator />
      </>
    );
  }

  const activeNavMeta = allNavItems.find((i) => i.id === activeTab) || allNavItems[0];

  const renderSidebarNav = (isMobile = false) => (
    <div className="space-y-5">
      <div>
        <div className="px-3.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
          Workspace
        </div>
        <nav className="space-y-0.5">
          {memberNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'bg-white/12 font-semibold text-white'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#14B8A6]' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && item.badge > 0 ? (
                  <span className="rounded-md bg-[#0F766E] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white tabular-nums">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {isMaster && adminNavItems.length > 0 && (
        <div className="border-t border-white/10 pt-4">
          <div className="px-3.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#14B8A6]">
            Master Admin · MRINAL
          </div>
          <nav className="space-y-0.5">
            {adminNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white/12 font-semibold text-white'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? 'text-[#14B8A6]' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && item.badge > 0 ? (
                    <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300 tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );

  const visibleNotifications =
    notifFilter === 'UNREAD'
      ? dashboard.notifications.filter((n) => !n.readBy.includes(currentUser.username))
      : dashboard.notifications;

  const isAdminRoute = activeTab.startsWith('admin_');

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#0B1324] lg:flex dark:bg-[#070D19] dark:text-slate-100">
      {/* Desktop Midnight Navy Sidebar */}
      <aside className="hidden border-r border-white/10 bg-[#0B1324] text-white lg:flex lg:w-[256px] lg:shrink-0 lg:flex-col lg:justify-between">
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-white/10 px-5 py-5">
            <BrandLogo variant="light" size="md" subtitle="MEAL 2027 · BDT Treasury" />
          </div>

          <div className="flex-1 overflow-y-auto px-3 py-4">{renderSidebarNav(false)}</div>
        </div>

        <div className="space-y-2.5 border-t border-white/10 p-4">
          <PWAInstallButton />
          <div className="rounded-lg bg-white/5 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono text-xs font-bold text-white">
                {currentUser.loginId || currentUser.username}
              </div>
              <span className="font-mono text-[10px] text-[#14B8A6]">
                {currentUser.memberId}
              </span>
            </div>
            <div className="mt-0.5 truncate text-[11px] text-slate-400">
              {currentUser.fullName} · {isMaster ? 'Master Admin' : 'Member'}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setPwdError(null);
                setPwdSuccess(null);
                setPwdModalOpen(true);
              }}
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/15 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/10"
              title="Change Password"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#14B8A6]" /> Password
            </button>
            <button
              type="button"
              onClick={() => handleLogout()}
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/15 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-white/10"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-[#0B1324]/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative flex h-full w-72 flex-col justify-between bg-[#0B1324] p-4 text-white">
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <BrandLogo variant="light" size="sm" subtitle="MEAL 2027" />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:text-white"
                  aria-label="Close navigation"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-4 flex-1 overflow-y-auto pr-1">{renderSidebarNav(true)}</div>
            </div>
            <div className="space-y-2.5 border-t border-white/10 pt-3">
              <PWAInstallButton />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setPwdError(null);
                    setPwdSuccess(null);
                    setPwdModalOpen(true);
                  }}
                  className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/15 text-xs font-medium text-white"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#14B8A6]" /> Password
                </button>
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/15 text-xs font-semibold text-white"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200/90 bg-white/95 px-4 backdrop-blur-xs lg:px-8 print:hidden dark:border-slate-800 dark:bg-[#0F172A]/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 lg:hidden dark:border-slate-700 dark:text-slate-300"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="truncate font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                {activeNavMeta?.label || 'Overview'}
              </div>
              <div className="hidden truncate text-[11px] text-slate-500 sm:block dark:text-slate-400">
                {dashboard.inspection.spreadsheetTitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Global search (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
              <span className="hidden md:inline">Search</span>
              <span className="hidden rounded border border-slate-200 px-1 font-mono text-[10px] text-slate-400 lg:inline dark:border-slate-600">
                Ctrl+K
              </span>
            </button>

            <select
              value={selectedMonth}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedMonth(next);
                refreshDashboard(spreadsheetId, next);
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {dashboard.availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
              <option value="ALL">All Periods</option>
            </select>

            <button
              type="button"
              onClick={() => refreshDashboard()}
              disabled={syncing}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              title="Sync Google Sheet"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6] ${
                  syncing ? 'animate-spin' : ''
                }`}
              />
              <span className="hidden sm:inline">{syncing ? 'Syncing...' : 'Sync'}</span>
            </button>

            <NotificationCenter
              dashboard={dashboard}
              currentUser={currentUser}
              onRefresh={() => refreshDashboard()}
            />

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Light Mode' : 'Dark Mode'}
            >
              {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {syncing && (
          <div className="h-0.5 w-full overflow-hidden bg-slate-200 dark:bg-slate-800">
            <div className="h-full w-2/5 bg-[#0F766E] transition-all dark:bg-[#14B8A6]" />
          </div>
        )}

        <main className="flex-1 p-4 lg:p-8">
          <div className="mx-auto max-w-[1360px]">
            {dashboard.inspection.settings.maintenanceMode && (
              <div className="mb-5 flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div>
                    <span className="font-bold">Maintenance Mode is ACTIVE</span> — Member logins and
                    API access are paused while Master Admin retains full access.{' '}
                    <span className="opacity-85">
                      ({dashboard.inspection.settings.maintenanceMessage})
                    </span>
                  </div>
                </div>
                {isMaster && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('admin_health')}
                    className="self-start font-mono text-[11px] font-bold underline hover:opacity-80 sm:self-auto"
                  >
                    Configure in System Health
                  </button>
                )}
              </div>
            )}

            {loadError && (
              <div className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {loadError}
              </div>
            )}

            {activeTab === 'overview' && (
              <OverviewPanel
                dashboard={dashboard}
                currentUser={currentUser}
                onNavigate={setActiveTab}
              />
            )}

            {activeTab === 'deposits' && (
              <DepositsPanel
                dashboard={dashboard}
                currentUser={currentUser}
                onRefresh={() => refreshDashboard()}
              />
            )}

            {activeTab === 'expenses' && (
              <ExpensesPanel
                dashboard={dashboard}
                currentUser={currentUser}
                onRefresh={() => refreshDashboard()}
              />
            )}

            {activeTab === 'meals' && (
              <MealsPanel
                key="meals-actual"
                initialTab="actual"
                dashboard={dashboard}
                currentUser={currentUser}
                onRefresh={() => refreshDashboard()}
              />
            )}

            {activeTab === 'schedule' && (
              <MealsPanel
                key="meals-schedule"
                initialTab="schedule"
                dashboard={dashboard}
                currentUser={currentUser}
                onRefresh={() => refreshDashboard()}
              />
            )}

            {activeTab === 'reports' && (
              <ReportsPanel dashboard={dashboard} currentUser={currentUser} />
            )}

            {activeTab === 'notifications' && (
              <section className="rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#0F172A]">
                <div className="flex flex-col gap-3 border-b border-slate-100 p-6 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                  <div>
                    <h1 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                      Notifications &amp; Account Alerts
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {dashboard.unreadNotificationCount} unread notification(s) for{' '}
                      <span className="font-mono font-semibold">{currentUser.username}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-[#F7F7F5] p-1 dark:border-slate-700 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => setNotifFilter('ALL')}
                        className={`h-8 rounded-md px-3 text-xs font-semibold ${
                          notifFilter === 'ALL'
                            ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        All ({dashboard.notifications.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifFilter('UNREAD')}
                        className={`h-8 rounded-md px-3 text-xs font-semibold ${
                          notifFilter === 'UNREAD'
                            ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Unread ({dashboard.unreadNotificationCount})
                      </button>
                    </div>
                    {dashboard.unreadNotificationCount > 0 && (
                      <button
                        type="button"
                        disabled={notifBusyId !== null}
                        onClick={async () => {
                          setNotifBusyId('ALL');
                          try {
                            await markAllNotificationsReadApi(spreadsheetId);
                            await refreshDashboard();
                          } finally {
                            setNotifBusyId(null);
                          }
                        }}
                        className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark All Read
                      </button>
                    )}
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleNotifications.length === 0 ? (
                    <div className="px-6 py-14 text-center text-xs text-slate-500 dark:text-slate-400">
                      {notifFilter === 'UNREAD'
                        ? 'All notifications have been read.'
                        : 'No notifications recorded for your account yet.'}
                    </div>
                  ) : (
                    visibleNotifications.map((n) => {
                      const isUnread = !n.readBy.includes(currentUser.username);
                      return (
                        <div
                          key={n.id}
                          className={`flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-start sm:justify-between ${
                            isUnread ? 'bg-teal-50/40 dark:bg-teal-950/20' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md border border-slate-200 bg-[#F7F7F5] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#0F766E] dark:border-slate-700 dark:bg-slate-800 dark:text-[#14B8A6]">
                                {n.category}
                              </span>
                              {isUnread && (
                                <span className="font-mono text-[10px] font-bold uppercase text-[#0B1324] dark:text-white">
                                  Unread
                                </span>
                              )}
                              <span className="font-mono text-[11px] text-slate-400">
                                {formatDhakaDateTime(n.createdAt)} · {n.createdBy}
                              </span>
                            </div>
                            <h2 className="mt-1 text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                              {n.title}
                            </h2>
                            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                              {n.message}
                            </p>
                          </div>

                          {isUnread && (
                            <button
                              type="button"
                              disabled={notifBusyId !== null}
                              onClick={async () => {
                                setNotifBusyId(n.id);
                                try {
                                  await markNotificationReadApi(spreadsheetId, n.id);
                                  await refreshDashboard();
                                } finally {
                                  setNotifBusyId(null);
                                }
                              }}
                              className="inline-flex h-8 shrink-0 items-center gap-1 self-start rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                            >
                              <Check className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                              Mark Read
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {activeTab === 'profile' && (
              <MembersPanel
                mode="profile"
                dashboard={dashboard}
                currentUser={currentUser}
                isDark={isDark}
                onToggleTheme={toggleTheme}
                onRefresh={() => refreshDashboard()}
              />
            )}

            {activeTab === 'settings' && (
              <MembersPanel
                mode="settings"
                dashboard={dashboard}
                currentUser={currentUser}
                isDark={isDark}
                onToggleTheme={toggleTheme}
                onRefresh={() => refreshDashboard()}
              />
            )}

            {isAdminRoute && isMaster && (
              <AdminPanel
                dashboard={dashboard}
                currentUser={currentUser}
                externalSection={activeTab}
                onNavigateSection={setActiveTab}
                onRefresh={() => refreshDashboard()}
                onNavigateReports={() => setActiveTab('reports')}
                onDisconnectWorkspace={handleDisconnectOwnerWorkspace}
              />
            )}
          </div>
        </main>
      </div>

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        dashboard={dashboard}
        onNavigate={setActiveTab}
      />

      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1324]/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1324] dark:text-slate-100">
                  Change Account Password
                </h3>
                <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                  {currentUser.fullName} · {currentUser.loginId || currentUser.username}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-[#0B1324] dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {pwdError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {pwdError}
              </div>
            )}
            {pwdSuccess && (
              <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
                {pwdSuccess}
              </div>
            )}

            <form onSubmit={handleChangeOwnPassword} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Current Password
                </label>
                <div className="relative mt-1">
                  <input
                    type={showPwdFields ? 'text' : 'password'}
                    value={curPwd}
                    onChange={(e) => setCurPwd(e.target.value)}
                    required
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-9 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwdFields((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPwdFields ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  New Strong Password
                </label>
                <input
                  type={showPwdFields ? 'text' : 'password'}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  required
                  placeholder="Min 8 chars, upper, lower & number"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Confirm New Password
                </label>
                <input
                  type={showPwdFields ? 'text' : 'password'}
                  value={confPwd}
                  onChange={(e) => setConfPwd(e.target.value)}
                  required
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={pwdBusy}
                  className="h-9 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60"
                >
                  {pwdBusy ? 'Saving...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
