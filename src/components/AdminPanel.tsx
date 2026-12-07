import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Calculator,
  CalendarCheck2,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  HardDriveDownload,
  KeyRound,
  Lock,
  LockOpen,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  addAdjustmentApi,
  configureOpeningBalanceApi,
  createMemberAccountApi,
  exportDatabaseBackupApi,
  fetchAdminConsoleApi,
  fetchSystemHealthApi,
  finalizeMemberExitApi,
  generateClientRequestId,
  generateLoginIdApi,
  issueResetCodeApi,
  listDriveBackupsApi,
  resetMemberPasswordApi,
  resolveSystemHealthEventApi,
  restoreDatabaseBackupApi,
  restoreDriveBackupApi,
  runDriveBackupApi,
  toggleUserStatusApi,
  unlockUserApi,
  updateMemberLifecycleApi,
  updateMemberPermissionsApi,
  updateMemberProfileApi,
  updateSettingsApi,
  validateDatabaseBackupApi,
  voidAdjustmentApi,
} from '../lib/api';
import { APPS_SCRIPT_BUNDLE } from '../lib/appsScriptTemplate';
import { formatBDT, formatDhakaDateTime } from '../lib/formatters';
import {
  DATABASE_SHEETS,
  DEFAULT_MEMBER_PERMISSIONS,
  EXPENSE_CATEGORIES,
  PERMISSION_DEFINITIONS,
  type ActivityLogEntry,
  type AdjustmentType,
  type AuthSessionUser,
  type CredentialConfirmation,
  type DatabaseBackupPayload,
  type DriveBackupFileInfo,
  type LoginHistoryEntry,
  type MemberProfile,
  type MessDashboardData,
  type MessSettings,
  type NavSection,
  type PermissionKey,
  type PermissionMap,
  type PublicUserAccount,
  type SystemHealthSummary,
  type UserRole,
} from '../types/mess';
import { AdminCashAndDailyOps } from './admin/AdminCashAndDailyOps';
import { AdminVerificationCenter } from './admin/AdminVerificationCenter';
import { ConfirmDialog, type ConfirmDialogProps } from './ConfirmDialog';
import { MonthlyClosingPanel } from './MonthlyClosingPanel';

type AdminSection =
  | 'overview'
  | 'members'
  | 'credentials'
  | 'permissions'
  | 'verification'
  | 'financial'
  | 'closing'
  | 'statements'
  | 'backup'
  | 'health';

type PermissionGroupFilter =
  | 'ALL'
  | 'Module Access'
  | 'Deposit Controls'
  | 'Expense Controls'
  | 'Meal & Schedule Controls'
  | 'Reports & Administration';

type FinancialSubTab =
  | 'cash_reconciliation'
  | 'daily_closing'
  | 'adjustments'
  | 'policy'
  | 'cutoffs'
  | 'audit_logs'
  | 'login_history';

type HealthSubTab = 'telemetry' | 'security' | 'apps_script';

function mapNavToAdminSection(nav?: NavSection): AdminSection {
  switch (nav) {
    case 'admin_members':
      return 'members';
    case 'admin_credentials':
      return 'credentials';
    case 'admin_permissions':
      return 'permissions';
    case 'admin_verification':
      return 'verification';
    case 'admin_financial':
      return 'financial';
    case 'admin_closing':
      return 'closing';
    case 'admin_statements':
      return 'statements';
    case 'admin_backup':
      return 'backup';
    case 'admin_health':
      return 'health';
    case 'admin_overview':
    default:
      return 'overview';
  }
}

interface AdminPanelProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
  externalSection?: NavSection;
  onNavigateSection?: (section: NavSection) => void;
  onRefresh: () => Promise<void>;
  onNavigateReports: () => void;
  onDisconnectWorkspace?: () => Promise<void>;
}

export function AdminPanel({
  dashboard,
  currentUser,
  externalSection,
  onNavigateSection,
  onRefresh,
  onNavigateReports,
  onDisconnectWorkspace,
}: AdminPanelProps) {
  const [section, setSection] = useState<AdminSection>(() => mapNavToAdminSection(externalSection));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [users, setUsers] = useState<PublicUserAccount[]>([]);
  const [permissions, setPermissions] = useState<Record<string, PermissionMap>>({});
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginHistoryEntry[]>([]);

  const isMasterAdmin = currentUser.role === 'MASTER_ADMIN';

  // Sync external sidebar navigation
  useEffect(() => {
    if (externalSection && externalSection.startsWith('admin_')) {
      setSection(mapNavToAdminSection(externalSection));
    }
  }, [externalSection]);

  const navigateSection = (targetNav: NavSection) => {
    setSection(mapNavToAdminSection(targetNav));
    onNavigateSection?.(targetNav);
  };

  // Sub-tabs inside consolidated admin sections
  const [permGroupFilter, setPermGroupFilter] = useState<PermissionGroupFilter>('ALL');
  const [financialTab, setFinancialTab] = useState<FinancialSubTab>('cash_reconciliation');
  const [healthTab, setHealthTab] = useState<HealthSubTab>('telemetry');

  // Create Member / Credential Management state
  const [accountMode, setAccountMode] = useState<'existing' | 'new'>('existing');
  const [existingTargetUsername, setExistingTargetUsername] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const [newJoinDate, setNewJoinDate] = useState(dashboard.todayDate);
  const [newAccountStatus, setNewAccountStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [customLoginId, setCustomLoginId] = useState('');
  const [passwordMode, setPasswordMode] = useState<'auto' | 'custom'>('auto');
  const [customPassword, setCustomPassword] = useState('');
  const [showCustomPwd, setShowCustomPwd] = useState(false);

  // Onboarding Opening Balance (optional when creating new member)
  const [includeOnboardOpening, setIncludeOnboardOpening] = useState(false);
  const [onboardOpeningDate, setOnboardOpeningDate] = useState(dashboard.todayDate);
  const [onboardOpeningDirection, setOnboardOpeningDirection] = useState<'RECEIVABLE' | 'PAYABLE'>(
    'RECEIVABLE'
  );
  const [onboardOpeningAmount, setOnboardOpeningAmount] = useState('');
  const [onboardOpeningDescription, setOnboardOpeningDescription] = useState('');

  // Standalone Configure Opening Balance form
  const [obTargetUsername, setObTargetUsername] = useState(
    dashboard.members[0]?.username || currentUser.username
  );
  const [obDate, setObDate] = useState(dashboard.todayDate);
  const [obDirection, setObDirection] = useState<'RECEIVABLE' | 'PAYABLE'>('RECEIVABLE');
  const [obAmount, setObAmount] = useState('');
  const [obDescription, setObDescription] = useState('');

  // Member Exit inline workflow
  const [exitTargetMember, setExitTargetMember] = useState<MemberProfile | null>(null);
  const [exitDateInput, setExitDateInput] = useState(dashboard.todayDate);
  const [exitNoteInput, setExitNoteInput] = useState('');

  // Password Reset & 1-Time Reset Code (Administrator only)
  const [resetTargetUser, setResetTargetUser] = useState<PublicUserAccount | null>(null);
  const [resetPwdMode, setResetPwdMode] = useState<'auto' | 'custom'>('auto');
  const [resetCustomPwd, setResetCustomPwd] = useState('');
  const [showResetCustomPwd, setShowResetCustomPwd] = useState(false);
  const [issuedResetCode, setIssuedResetCode] = useState<{
    username: string;
    resetCode: string;
    expiresAt: string;
  } | null>(null);
  const [copiedResetCode, setCopiedResetCode] = useState(false);

  // Edit Member inline state
  const [editingMember, setEditingMember] = useState<(MemberProfile & { loginId: string }) | null>(
    null
  );

  // Selected target member for Permissions / Controls
  const [selectedPermUser, setSelectedPermUser] = useState('SALMAN');

  // One-time Credential Confirmation panel (held strictly in JS memory, never persisted)
  const [credentialConfirmation, setCredentialConfirmation] =
    useState<CredentialConfirmation | null>(null);
  const [copiedCredentials, setCopiedCredentials] = useState(false);

  // Settings form state
  const [settingsForm, setSettingsForm] = useState<MessSettings>(dashboard.inspection.settings);

  // Adjustments form state
  const [adjMonth, setAdjMonth] = useState(
    dashboard.selectedMonth === 'ALL' ? dashboard.todayDate.slice(0, 7) : dashboard.selectedMonth
  );
  const [adjMember, setAdjMember] = useState(
    dashboard.members[0]?.username || currentUser.username
  );
  const [adjType, setAdjType] = useState<AdjustmentType>('CREDIT');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');

  // Backup / Restore & System Health state
  const [restoreCandidate, setRestoreCandidate] = useState<DatabaseBackupPayload | null>(null);
  const [restoreValidation, setRestoreValidation] = useState<{
    valid: boolean;
    errors: string[];
    summary: Record<string, number>;
  } | null>(null);
  const [driveBackups, setDriveBackups] = useState<DriveBackupFileInfo[]>([]);
  const [driveBackupsLoading, setDriveBackupsLoading] = useState(false);
  const [systemHealth, setSystemHealth] = useState<SystemHealthSummary | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);

  // Log filters
  const [logFilter, setLogFilter] = useState('');

  // Apps Script viewer
  const [activeGasFile, setActiveGasFile] = useState(APPS_SCRIPT_BUNDLE[0].filename);
  const [copiedGas, setCopiedGas] = useState(false);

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

  const loadConsole = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminConsoleApi(dashboard.inspection.spreadsheetId);
      setMembers(data.members);
      setUsers(data.users);
      setPermissions(data.permissions);
      setActivityLogs(data.activityLogs);
      setLoginHistory(data.loginHistory);
      const nonAdmin = data.members.find((m) => m.role !== 'MASTER_ADMIN');
      if (nonAdmin && !data.permissions[selectedPermUser]) {
        setSelectedPermUser(nonAdmin.username);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Admin Control Center.');
    } finally {
      setLoading(false);
    }
  }, [dashboard.inspection.spreadsheetId, selectedPermUser]);

  const loadDriveBackups = useCallback(async () => {
    setDriveBackupsLoading(true);
    try {
      const res = await listDriveBackupsApi(dashboard.inspection.spreadsheetId);
      setDriveBackups(res.files);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to list Google Drive backups.');
    } finally {
      setDriveBackupsLoading(false);
    }
  }, [dashboard.inspection.spreadsheetId]);

  const loadSystemHealth = useCallback(async () => {
    setHealthLoading(true);
    setError(null);
    try {
      const res = await fetchSystemHealthApi(dashboard.inspection.spreadsheetId);
      setSystemHealth(res.health);
      setDriveBackups(res.driveBackups);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load System Health telemetry.');
    } finally {
      setHealthLoading(false);
    }
  }, [dashboard.inspection.spreadsheetId]);

  useEffect(() => {
    loadConsole();
  }, [loadConsole]);

  useEffect(() => {
    if (section === 'health') {
      loadSystemHealth();
    } else if (section === 'backup') {
      loadDriveBackups();
    }
  }, [section, loadSystemHealth, loadDriveBackups]);

  useEffect(() => {
    setSettingsForm(dashboard.inspection.settings);
  }, [dashboard.inspection.settings]);

  const editableMembers = useMemo(
    () => members.filter((m) => m.role !== 'MASTER_ADMIN'),
    [members]
  );

  const unclaimedUsers = useMemo(
    () => users.filter((u) => !u.hasPassword && u.role !== 'MASTER_ADMIN'),
    [users]
  );

  useEffect(() => {
    if (
      unclaimedUsers.length > 0 &&
      !unclaimedUsers.some((u) => u.username === existingTargetUsername)
    ) {
      setExistingTargetUsername(unclaimedUsers[0].username);
    } else if (unclaimedUsers.length === 0 && accountMode === 'existing') {
      setAccountMode('new');
    }
  }, [unclaimedUsers, existingTargetUsername, accountMode]);

  const openingBalanceRecords = useMemo(
    () => dashboard.adjustments.filter((a) => a.type === 'OPENING_BALANCE'),
    [dashboard.adjustments]
  );

  const pendingDisputesCount = useMemo(
    () => (dashboard.disputes || []).filter((d) => d.status === 'PENDING').length,
    [dashboard.disputes]
  );

  const activePermMap: PermissionMap =
    permissions[selectedPermUser] || { ...DEFAULT_MEMBER_PERMISSIONS };

  const filteredPermDefinitions = useMemo(() => {
    if (permGroupFilter === 'ALL') return PERMISSION_DEFINITIONS;
    return PERMISSION_DEFINITIONS.filter((def) => def.group === permGroupFilter);
  }, [permGroupFilter]);

  const togglePermissionLocal = (key: PermissionKey) => {
    const target = members.find((m) => m.username === selectedPermUser);
    if (target?.role === 'MASTER_ADMIN') return;
    setPermissions((prev) => ({
      ...prev,
      [selectedPermUser]: {
        ...(prev[selectedPermUser] || DEFAULT_MEMBER_PERMISSIONS),
        [key]: !(prev[selectedPermUser]?.[key] ?? DEFAULT_MEMBER_PERMISSIONS[key]),
      },
    }));
  };

  const requestSavePermissions = () => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Save Permissions for ${selectedPermUser}`,
      targetTab: 'PERMISSIONS',
      description:
        'Persists all 21 permission toggles to the PERMISSIONS sheet. Backend API routes enforce these immediately.',
      details: [`Target Account: ${selectedPermUser}`],
      confirmLabel: 'Save Permission Matrix',
      action: async () => {
        setBusy(true);
        try {
          await updateMemberPermissionsApi(
            dashboard.inspection.spreadsheetId,
            selectedPermUser,
            activePermMap
          );
          setNotice(`Permissions updated for ${selectedPermUser}.`);
          await loadConsole();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleGenerateLoginId = async (baseInput?: string) => {
    const base =
      (
        baseInput ??
        (accountMode === 'existing' ? existingTargetUsername : newUsername || newFullName)
      )
        .trim()
        .toUpperCase();
    if (!base) {
      setError('Select a member or enter a Member Key / Name first to generate a Login ID.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await generateLoginIdApi(dashboard.inspection.spreadsheetId, base);
      setCustomLoginId(res.loginId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Login ID.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!credentialConfirmation) return;
    const text = [
      'THE MESS (MEAL 2027) — Member Credentials',
      `Member Name: ${credentialConfirmation.memberName} (${credentialConfirmation.memberId})`,
      `Login ID: ${credentialConfirmation.loginId}`,
      `Temporary Password: ${credentialConfirmation.temporaryPassword}`,
      'Note: You will be required to change this password on first login.',
    ].join('\n');
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedCredentials(true);
    setTimeout(() => setCopiedCredentials(false), 2000);
  };

  const handleCopyResetCode = async () => {
    if (!issuedResetCode) return;
    const text = [
      'THE MESS (MEAL 2027) — One-Time Recovery Code',
      `Member: ${issuedResetCode.username}`,
      `Reset Code: ${issuedResetCode.resetCode}`,
      `Expires: ${formatDhakaDateTime(issuedResetCode.expiresAt)}`,
    ].join('\n');
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedResetCode(true);
    setTimeout(() => setCopiedResetCode(false), 2000);
  };

  const handleCreateMemberAccount = (e: FormEvent) => {
    e.preventDefault();
    if (!isMasterAdmin) {
      setError('Only the Administrator can create member login accounts.');
      return;
    }
    setError(null);
    setNotice(null);

    const targetName =
      accountMode === 'existing'
        ? existingTargetUsername.trim().toUpperCase()
        : newUsername.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');

    if (!targetName || targetName.length < 3) {
      setError(
        accountMode === 'existing'
          ? 'Select an unclaimed member profile first.'
          : 'Member Key must be at least 3 alphanumeric characters.'
      );
      return;
    }
    if (accountMode === 'new' && !newFullName.trim()) {
      setError('Full Name is required for a new member.');
      return;
    }
    if (passwordMode === 'custom' && customPassword.length < 10) {
      setError(
        'Custom password must be at least 10 characters with uppercase, lowercase, and a number.'
      );
      return;
    }

    let onboardingObPayload:
      | {
          amount: number;
          direction: 'RECEIVABLE' | 'PAYABLE';
          openingDate: string;
          description: string;
        }
      | undefined;

    if (accountMode === 'new' && includeOnboardOpening) {
      const parsedObAmt = Number(onboardOpeningAmount);
      if (!Number.isFinite(parsedObAmt) || parsedObAmt <= 0) {
        setError('Enter a positive BDT amount for onboarding Opening Balance.');
        return;
      }
      if (!onboardOpeningDate) {
        setError('Select an Opening Balance date.');
        return;
      }
      onboardingObPayload = {
        amount: parsedObAmt,
        direction: onboardOpeningDirection,
        openingDate: onboardOpeningDate,
        description:
          onboardOpeningDescription.trim() ||
          `Initial ${onboardOpeningDirection.toLowerCase()} opening balance for ${targetName}`,
      };
    }

    const previewLoginId =
      customLoginId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || `${targetName}001`;

    setConfirmState({
      open: true,
      title:
        accountMode === 'existing'
          ? `Provision Login Account for ${targetName}`
          : `Create New Member & Login (${targetName})`,
      targetTab: onboardingObPayload
        ? 'USERS, MEMBERS, PERMISSIONS & ADJUSTMENTS'
        : 'USERS, MEMBERS & PERMISSIONS',
      description:
        'Generates an individual salted scrypt credential with MUST_CHANGE_PASSWORD=TRUE so the member must set their personal password on first login.',
      details: [
        `Target Member: ${targetName}`,
        `Assigned Login ID: ${previewLoginId}${customLoginId.trim() ? '' : ' (or next unique ID)'}`,
        `Temporary Password Mode: ${passwordMode === 'auto' ? 'Auto-Generated Strong Password' : 'Admin Custom Password'}`,
        ...(onboardingObPayload
          ? [
              `Opening Balance: ${onboardingObPayload.direction} ${formatBDT(onboardingObPayload.amount)} (${onboardingObPayload.openingDate})`,
            ]
          : []),
      ],
      confirmLabel: 'Create Account & Generate Credentials',
      action: async () => {
        setBusy(true);
        try {
          const res = await createMemberAccountApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            mode: accountMode,
            memberUsername: accountMode === 'existing' ? targetName : undefined,
            username: accountMode === 'new' ? targetName : undefined,
            fullName: accountMode === 'new' ? newFullName.trim() : undefined,
            phone: accountMode === 'new' ? newPhone.trim() : undefined,
            email: accountMode === 'new' ? newEmail.trim() : undefined,
            roomOrUnit: accountMode === 'new' ? newRoom.trim() : undefined,
            joinDate: accountMode === 'new' ? newJoinDate : undefined,
            accountStatus: accountMode === 'new' ? newAccountStatus : undefined,
            loginId: customLoginId.trim() || undefined,
            passwordMode,
            customPassword: passwordMode === 'custom' ? customPassword : undefined,
            openingBalance: onboardingObPayload,
          });
          setCredentialConfirmation(res.credentials);
          setNewUsername('');
          setNewFullName('');
          setNewPhone('');
          setNewEmail('');
          setNewRoom('');
          setNewJoinDate(dashboard.todayDate);
          setNewAccountStatus('ACTIVE');
          setCustomLoginId('');
          setCustomPassword('');
          setIncludeOnboardOpening(false);
          setOnboardOpeningAmount('');
          setOnboardOpeningDescription('');
          setNotice(
            `Account created for ${res.credentials.memberName} (${res.credentials.loginId}). Copy and share the temporary password privately.`
          );
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleConfigureOpeningBalance = (e: FormEvent) => {
    e.preventDefault();
    if (!isMasterAdmin) {
      setError('Only the Administrator can configure opening balances.');
      return;
    }
    setError(null);
    setNotice(null);
    const parsedAmt = Number(obAmount);
    if (!obTargetUsername || !obDate || !Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setError('Select a member, opening date, and a positive BDT amount.');
      return;
    }
    if (obDescription.trim().length < 3) {
      setError('Provide a brief audit description (3+ characters).');
      return;
    }

    setConfirmState({
      open: true,
      title: `Configure Opening Balance (${obTargetUsername})`,
      targetTab: 'ADJUSTMENTS (OPENING_BALANCE)',
      description:
        'Creates an immutable OPENING_BALANCE record for the member’s opening month. Positive Receivable increases member balance; Payable reduces it.',
      details: [
        `Member: ${obTargetUsername}`,
        `Opening Date: ${obDate} (Month ${obDate.slice(0, 7)})`,
        `Direction: ${obDirection} (${obDirection === 'RECEIVABLE' ? '+' : '-'}${formatBDT(parsedAmt)})`,
        `Description: ${obDescription.trim()}`,
      ],
      confirmLabel: 'Lock Opening Balance',
      action: async () => {
        setBusy(true);
        try {
          const res = await configureOpeningBalanceApi(obTargetUsername, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            openingDate: obDate,
            direction: obDirection,
            amount: parsedAmt,
            description: obDescription.trim(),
          });
          setObAmount('');
          setObDescription('');
          setNotice(
            `Opening balance ${res.id} recorded for ${obTargetUsername} (${res.direction} ${formatBDT(Math.abs(res.amount))}).`
          );
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestLifecycleTransition = (
    member: MemberProfile,
    action: 'SUSPEND' | 'REACTIVATE'
  ) => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title:
        action === 'SUSPEND'
          ? `Suspend Member (${member.username})`
          : `Reactivate Member (${member.username})`,
      targetTab: 'MEMBERS & USERS',
      description:
        action === 'SUSPEND'
          ? 'Temporarily suspends login access and blocks new deposits, expenses, or meal schedules while preserving all historical financial rows.'
          : 'Restores ACTIVE lifecycle state and sign-in access for this suspended member.',
      details: [`Member: ${member.fullName} (${member.memberId})`],
      confirmLabel: action === 'SUSPEND' ? 'Suspend Member' : 'Reactivate Member',
      destructive: action === 'SUSPEND',
      reasonInput:
        action === 'SUSPEND'
          ? {
              label: 'Suspension Reason',
              placeholder: 'e.g., Temporary out-of-station leave for 2 months',
              required: true,
              minLength: 4,
            }
          : undefined,
      action: async (reason) => {
        setBusy(true);
        try {
          const res = await updateMemberLifecycleApi(member.username, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            action,
            reason: reason || undefined,
          });
          setNotice(`${member.username} lifecycle updated to ${res.lifecycleState}.`);
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleFinalizeMemberExit = (e: FormEvent) => {
    e.preventDefault();
    if (!exitTargetMember || !isMasterAdmin) return;
    if (!exitDateInput) {
      setError('Select an official exit date.');
      return;
    }
    const summary = dashboard.memberSummaries.find(
      (s) => s.username === exitTargetMember.username
    );
    const previewBal = summary ? summary.balance : 0;

    setConfirmState({
      open: true,
      title: `Finalize Member Exit (${exitTargetMember.username})`,
      targetTab: 'MEMBERS, USERS & ACTIVITY_LOG',
      description:
        'Marks the member EXITED, records final balance and settlement status, disables login sessions, and preserves 100% of historical transactions and statements.',
      details: [
        `Member: ${exitTargetMember.fullName} (${exitTargetMember.memberId})`,
        `Exit Date: ${exitDateInput}`,
        `Current Net Balance: ${formatBDT(previewBal)} (${
          summary?.settlementStatus || (previewBal > 0 ? 'RECEIVABLE' : previewBal < 0 ? 'PAYABLE' : 'SETTLED')
        })`,
        `Note: ${exitNoteInput.trim() || 'Final mess exit recorded by Administrator'}`,
      ],
      confirmLabel: 'Finalize Exit & Lock Account',
      destructive: true,
      action: async () => {
        setBusy(true);
        try {
          const res = await finalizeMemberExitApi(exitTargetMember.username, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            exitDate: exitDateInput,
            note: exitNoteInput.trim() || undefined,
          });
          setNotice(
            `${exitTargetMember.username} exited (${res.exitDate}) with final balance ${formatBDT(
              res.finalBalance
            )} (${res.settlementStatus}). Historical ledger preserved.`
          );
          setExitTargetMember(null);
          setExitNoteInput('');
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleResetMemberPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser || !isMasterAdmin) return;
    setError(null);
    setNotice(null);
    if (resetPwdMode === 'custom' && resetCustomPwd.length < 10) {
      setError(
        'Custom temporary password must be at least 10 characters with uppercase, lowercase, and a number.'
      );
      return;
    }

    setConfirmState({
      open: true,
      title: `Reset Password for ${resetTargetUser.loginId || resetTargetUser.username}`,
      targetTab: 'USERS',
      description:
        'Replaces the member password with a new temporary password, marks MUST_CHANGE_PASSWORD=TRUE, clears any lockouts, and immediately revokes all existing active sessions.',
      details: [
        `Member: ${resetTargetUser.fullName} (${resetTargetUser.memberId})`,
        `Login ID: ${resetTargetUser.loginId || resetTargetUser.username}`,
        `Password Mode: ${resetPwdMode === 'auto' ? 'Auto-Generated Strong Password' : 'Custom Temporary Password'}`,
      ],
      confirmLabel: 'Reset Password & Revoke Sessions',
      action: async () => {
        setBusy(true);
        try {
          const res = await resetMemberPasswordApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            username: resetTargetUser.username,
            passwordMode: resetPwdMode,
            customPassword: resetPwdMode === 'custom' ? resetCustomPwd : undefined,
          });
          setCredentialConfirmation(res.credentials);
          setResetTargetUser(null);
          setResetCustomPwd('');
          setNotice(
            `Temporary password reset issued for ${res.credentials.loginId}. Active sessions were terminated.`
          );
          await loadConsole();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestIssueResetCode = (user: PublicUserAccount) => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: `Issue 1-Time Reset Code (${user.loginId || user.username})`,
      targetTab: 'USERS',
      description:
        'Generates a short-lived one-time password recovery code that lets the member reset their password from the Sign-In screen.',
      details: [
        `Member: ${user.fullName} (${user.memberId})`,
        `Login ID: ${user.loginId || user.username}`,
      ],
      confirmLabel: 'Generate Reset Code',
      action: async () => {
        setBusy(true);
        try {
          const res = await issueResetCodeApi(
            dashboard.inspection.spreadsheetId,
            user.username
          );
          setIssuedResetCode(res);
          setNotice(`One-time recovery code issued for ${user.loginId || user.username}.`);
          await loadConsole();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleSaveMemberEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingMember || !isMasterAdmin) return;
    setConfirmState({
      open: true,
      title: `Update Member Profile (${editingMember.username})`,
      targetTab: 'MEMBERS & USERS',
      description: 'Updates member profile details, Login ID, email address, and assigned role.',
      details: [
        `Username: ${editingMember.username}`,
        `Login ID: ${editingMember.loginId || 'Unassigned'}`,
        `Full Name: ${editingMember.fullName}`,
        `Email: ${editingMember.email || '—'}`,
      ],
      confirmLabel: 'Save Profile',
      action: async () => {
        setBusy(true);
        try {
          await updateMemberProfileApi(editingMember.username, {
            spreadsheetId: dashboard.inspection.spreadsheetId,
            fullName: editingMember.fullName,
            phone: editingMember.phone,
            email: editingMember.email,
            roomOrUnit: editingMember.roomOrUnit,
            loginId: editingMember.loginId.trim() || undefined,
            role: editingMember.role as UserRole,
          });
          setEditingMember(null);
          setNotice(`Updated profile for ${editingMember.username}.`);
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestToggleStatus = (uname: string, active: boolean) => {
    setConfirmState({
      open: true,
      title: `${active ? 'Activate' : 'Disable'} ${uname}`,
      targetTab: 'USERS & MEMBERS',
      description: active
        ? 'Restores sign-in access for this member account.'
        : 'Suspends sign-in access immediately while preserving all historical data.',
      details: [`Member: ${uname}`],
      confirmLabel: active ? 'Activate Account' : 'Disable Account',
      destructive: !active,
      action: async () => {
        setBusy(true);
        try {
          await toggleUserStatusApi(dashboard.inspection.spreadsheetId, uname, active);
          setNotice(`${uname} is now ${active ? 'ACTIVE' : 'INACTIVE'}.`);
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestUnlock = (uname: string) => {
    setConfirmState({
      open: true,
      title: `Unlock ${uname}`,
      targetTab: 'USERS',
      description: 'Clears failed login counters and temporary lockout window.',
      details: [`Member: ${uname}`],
      confirmLabel: 'Unlock User',
      action: async () => {
        setBusy(true);
        try {
          await unlockUserApi(dashboard.inspection.spreadsheetId, uname);
          setNotice(`Unlocked ${uname}.`);
          await loadConsole();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestSaveSettings = (e: FormEvent) => {
    e.preventDefault();
    setConfirmState({
      open: true,
      title: 'Save Platform Configuration',
      targetTab: 'SETTINGS',
      description:
        'Writes updated operational, meal rate category exclusions, closing automation, and security policies to SETTINGS.',
      details: [
        `Active Month: ${settingsForm.activeMonth}`,
        `Excluded Categories: ${settingsForm.excludedExpenseCategories.join(', ') || 'None'}`,
        `Cut-offs: Lunch ${settingsForm.lunchCutoffTime} · Dinner ${settingsForm.dinnerCutoffTime}`,
      ],
      confirmLabel: 'Save Settings',
      action: async () => {
        setBusy(true);
        try {
          await updateSettingsApi(dashboard.inspection.spreadsheetId, settingsForm);
          setNotice('System settings saved to SETTINGS sheet.');
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleAddAdjustment = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const num = Number(adjAmount);
    if (
      !/^\d{4}-\d{2}$/.test(adjMonth) ||
      !Number.isFinite(num) ||
      num === 0 ||
      !adjReason.trim()
    ) {
      setError('Month (YYYY-MM), non-zero signed BDT amount, and reason are required.');
      return;
    }
    const reqId = generateClientRequestId('ADJ');
    setConfirmState({
      open: true,
      title: `Record Balance Adjustment (${adjMember})`,
      targetTab: 'ADJUSTMENTS',
      description:
        'Appends a transparent carry-forward, credit, deduction, or correction entry to the ADJUSTMENTS sheet.',
      details: [
        `Month: ${adjMonth}`,
        `Member: ${adjMember}`,
        `Type: ${adjType} · Amount: ${formatBDT(num)}`,
        `Reason: ${adjReason.trim()}`,
      ],
      confirmLabel: 'Save Adjustment',
      action: async () => {
        setBusy(true);
        try {
          const res = await addAdjustmentApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            month: adjMonth,
            username: adjMember,
            type: adjType as 'CARRY_FORWARD' | 'CREDIT' | 'DEDUCTION' | 'CORRECTION',
            amount: num,
            reason: adjReason.trim(),
            clientRequestId: reqId,
          });
          setAdjAmount('');
          setAdjReason('');
          setNotice(`Adjustment ${res.id} recorded.`);
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestVoidAdjustment = (id: string, summary: string) => {
    setConfirmState({
      open: true,
      title: `Void Adjustment (${id})`,
      targetTab: 'ADJUSTMENTS',
      description:
        'Marks this balance adjustment VOID without deleting the historical row. Excluded from member balances and logged in ACTIVITY_LOG.',
      details: [summary],
      confirmLabel: 'Confirm Void Adjustment',
      destructive: true,
      reasonInput: {
        label: 'Audit Reason for Voiding',
        placeholder: 'e.g., Superseded by updated carry-forward adjustment',
        required: true,
        minLength: 4,
      },
      action: async (reason = '') => {
        setBusy(true);
        try {
          await voidAdjustmentApi(id, dashboard.inspection.spreadsheetId, reason);
          setNotice(`Adjustment ${id} marked VOID.`);
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleDownloadBackup = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await exportDatabaseBackupApi(dashboard.inspection.spreadsheetId);
      const blob = new Blob([JSON.stringify(res.backup, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `THE_MESS_BACKUP_${dashboard.todayDate}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotice(`Full ${DATABASE_SHEETS.length}-sheet JSON backup downloaded.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunDriveBackup = () => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: 'Create Google Drive JSON Backup',
      targetTab: 'Google Drive (MEAL 2027/Database Backups)',
      description: `Exports a complete ${DATABASE_SHEETS.length}-sheet JSON snapshot directly to Google Drive and records backup status in SETTINGS.`,
      details: [`Spreadsheet: ${dashboard.inspection.spreadsheetTitle}`],
      confirmLabel: 'Run Drive Backup Now',
      action: async () => {
        setBusy(true);
        try {
          const res = await runDriveBackupApi(dashboard.inspection.spreadsheetId);
          setNotice(`Drive backup saved: ${res.file.name}`);
          await Promise.all([loadDriveBackups(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestRestoreDriveBackup = (file: DriveBackupFileInfo) => {
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: 'Restore Database from Google Drive Backup',
      targetTab: `ALL ${DATABASE_SHEETS.length} MASTER SHEETS`,
      description: `Validates schema and Administrator integrity in the selected Drive snapshot, then restores all ${DATABASE_SHEETS.length} spreadsheet tabs.`,
      details: [
        `Backup File: ${file.name}`,
        `Created: ${formatDhakaDateTime(file.createdTime)}`,
      ],
      confirmLabel: 'Validate & Restore from Drive',
      destructive: true,
      action: async () => {
        setBusy(true);
        try {
          await restoreDriveBackupApi(dashboard.inspection.spreadsheetId, file.fileId);
          setNotice(`Database restored from Google Drive backup "${file.name}".`);
          await Promise.all([loadConsole(), loadDriveBackups(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleSaveBackupSchedule = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateSettingsApi(dashboard.inspection.spreadsheetId, {
        autoBackupEnabled: settingsForm.autoBackupEnabled,
        autoBackupTime: settingsForm.autoBackupTime,
      });
      setNotice('Automated daily Drive backup settings saved.');
      await Promise.all([loadConsole(), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save backup schedule.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveHealthEvent = async (eventId: string) => {
    setBusy(true);
    setError(null);
    try {
      await resolveSystemHealthEventApi(dashboard.inspection.spreadsheetId, eventId);
      setNotice(`Marked system incident ${eventId} resolved.`);
      await loadSystemHealth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resolve incident.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadBackupFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setRestoreValidation(null);
    setRestoreCandidate(null);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as DatabaseBackupPayload;
      const validation = await validateDatabaseBackupApi(parsed);
      setRestoreCandidate(parsed);
      setRestoreValidation(validation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON backup file.');
    }
  };

  const requestRestoreBackup = () => {
    if (!restoreCandidate || !restoreValidation?.valid) return;
    setConfirmState({
      open: true,
      title: 'Restore Full Master Database from Backup',
      targetTab: `ALL ${DATABASE_SHEETS.length} MASTER SHEETS`,
      description: `Replaces all rows across all ${DATABASE_SHEETS.length} database tabs with the validated JSON backup. Ensure you have exported a fresh backup first.`,
      details: [
        `Exported At: ${formatDhakaDateTime(restoreCandidate.exportedAt)}`,
        `Exported By: ${restoreCandidate.exportedBy}`,
        `Total Sheets: ${Object.keys(restoreValidation.summary).length}`,
      ],
      confirmLabel: 'Confirm Full Restore',
      destructive: true,
      action: async () => {
        setBusy(true);
        try {
          await restoreDatabaseBackupApi(dashboard.inspection.spreadsheetId, restoreCandidate);
          setRestoreCandidate(null);
          setRestoreValidation(null);
          setNotice('Database successfully restored from validated backup.');
          await Promise.all([loadConsole(), onRefresh()]);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestDisconnectWorkspace = () => {
    if (!onDisconnectWorkspace) return;
    setConfirmState({
      open: true,
      title: 'Disconnect Database Workspace Connection',
      targetTab: 'SERVER SESSION & WORKSPACE',
      description:
        'Clears the active workspace binding and signs out the current Administrator session. Spreadsheet data remains preserved.',
      details: [
        `Spreadsheet: ${dashboard.inspection.spreadsheetTitle}`,
        `Sheets Preserved: ${DATABASE_SHEETS.length} tabs in Google Drive`,
      ],
      confirmLabel: 'Disconnect & Sign Out',
      destructive: true,
      action: async () => {
        setBusy(true);
        try {
          await onDisconnectWorkspace();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const toggleExcludedCategory = (cat: string) => {
    setSettingsForm((prev) => {
      const exists = prev.excludedExpenseCategories.includes(cat);
      return {
        ...prev,
        excludedExpenseCategories: exists
          ? prev.excludedExpenseCategories.filter((c) => c !== cat)
          : [...prev.excludedExpenseCategories, cat],
      };
    });
  };

  const filteredActivityLogs = useMemo(() => {
    const q = logFilter.trim().toLowerCase();
    if (!q) return activityLogs;
    return activityLogs.filter((l) =>
      `${l.actor} ${l.module} ${l.action} ${l.recordId} ${l.details} ${l.oldValue || ''} ${l.newValue || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [activityLogs, logFilter]);

  const activeGasEntry =
    APPS_SCRIPT_BUNDLE.find((f) => f.filename === activeGasFile) || APPS_SCRIPT_BUNDLE[0];

  const latestCashRec = dashboard.cashReconciliations?.[0] || null;
  const latestDailyClose = dashboard.dailyClosings?.[0] || null;

  return (
    <div className="space-y-6">
      {/* Main Admin Workspace Surface */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
            {notice}
          </div>
        )}

        {/* One-time Credential Display Banner */}
        {credentialConfirmation && (
          <div className="mb-6 rounded-xl border border-[#0F766E] bg-teal-50/70 p-5 dark:border-teal-700 dark:bg-teal-950/40">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="flex items-center gap-2 font-display text-sm font-bold text-[#0F766E] dark:text-[#14B8A6]">
                  <Sparkles className="h-4 w-4" />
                  {credentialConfirmation.actionType === 'CREATED'
                    ? 'New Member Credentials Ready (Displayed Once)'
                    : 'Temporary Password Reset Issued (Displayed Once)'}
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Share these credentials privately with{' '}
                  <span className="font-semibold text-[#0B1324] dark:text-white">
                    {credentialConfirmation.memberName}
                  </span>
                  . Only salted scrypt hashes are persisted in the USERS sheet.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCredentials}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E]"
                >
                  {copiedCredentials ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedCredentials ? 'Copied' : 'Copy Credentials'}
                </button>
                <button
                  type="button"
                  onClick={() => setCredentialConfirmation(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 text-slate-500 hover:bg-white dark:border-slate-700 dark:text-slate-300"
                  aria-label="Dismiss credential confirmation"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Member ID
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-[#0B1324] dark:text-slate-100">
                  {credentialConfirmation.memberId} ({credentialConfirmation.username})
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Login ID
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-[#0F766E] dark:text-[#14B8A6]">
                  {credentialConfirmation.loginId}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Temporary Password
                </div>
                <div className="mt-1 select-all font-mono text-sm font-bold text-[#0B1324] dark:text-white">
                  {credentialConfirmation.temporaryPassword}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* One-time Reset Code Confirmation Banner */}
        {issuedResetCode && (
          <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/30">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="font-display text-sm font-bold text-amber-900 dark:text-amber-200">
                  One-Time Recovery Code for {issuedResetCode.username}
                </div>
                <div className="mt-1 font-mono text-xs text-amber-800 dark:text-amber-300">
                  Code: <span className="select-all font-bold">{issuedResetCode.resetCode}</span> ·
                  Expires {formatDhakaDateTime(issuedResetCode.expiresAt)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyResetCode}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white"
                >
                  {copiedResetCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedResetCode ? 'Copied' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={() => setIssuedResetCode(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-amber-300 text-amber-800 hover:bg-white dark:border-amber-700 dark:text-amber-200"
                  aria-label="Dismiss reset code"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-xs text-slate-400">
            Loading Administrator Console from THE MESS Database...
          </div>
        ) : section === 'overview' ? (
          /* 1. Admin Overview */
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                  Administrator Control Center ({DATABASE_SHEETS.length} Sheets)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Connected database: {dashboard.inspection.spreadsheetTitle}. Complete operational,
                  lifecycle, reconciliation, and security authority for THE MESS Administrator.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadConsole}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh Console
                </button>
                <a
                  href={dashboard.inspection.spreadsheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B1324] px-3.5 text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E]"
                >
                  Open Google Sheet <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Pending Approvals &amp; Disputes
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {dashboard.pendingApprovalsCount + pendingDisputesCount}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {dashboard.pendingApprovalsCount} txns · {pendingDisputesCount} disputes
                </div>
                <button
                  type="button"
                  onClick={() => navigateSection('admin_verification')}
                  className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                >
                  Open Verification Queue <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Member Directory &amp; Logins
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {users.filter((u) => u.hasPassword).length} / {members.length}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {unclaimedUsers.length} unclaimed profile(s)
                </div>
                <button
                  type="button"
                  onClick={() => navigateSection('admin_members')}
                  className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                >
                  Manage Members &amp; Lifecycle <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Latest Cash Reconciliation
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {latestCashRec ? latestCashRec.status : 'UNCOUNTED'}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {latestCashRec
                    ? `${latestCashRec.date} · Var ${formatBDT(latestCashRec.difference)}`
                    : 'No physical count saved yet'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFinancialTab('cash_reconciliation');
                    navigateSection('admin_financial');
                  }}
                  className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                >
                  Open Cash &amp; Daily Closing <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Latest Operational Daily Close
                </div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                  {latestDailyClose ? latestDailyClose.date : 'NONE'}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {latestDailyClose
                    ? `${latestDailyClose.totalMeals} meals · Cash ${formatBDT(latestDailyClose.closingCashSnapshot)}`
                    : 'No daily closing snapshot yet'}
                </div>
                <button
                  type="button"
                  onClick={() => navigateSection('admin_closing')}
                  className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                >
                  Monthly Closing &amp; Statements <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* 18-Sheet Database Health Grid */}
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                  Database Schema Health ({DATABASE_SHEETS.length} Sheets Verified)
                </h3>
                <button
                  type="button"
                  onClick={onNavigateReports}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
                >
                  Open Financial Reports &amp; Exports <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                {DATABASE_SHEETS.map((sheet) => {
                  const info = dashboard.inspection.sheets[sheet];
                  return (
                    <div
                      key={sheet}
                      className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-3 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-mono text-[11px] font-bold text-[#0B1324] dark:text-slate-100">
                          {sheet}
                        </span>
                        <Database className="h-3.5 w-3.5 shrink-0 text-[#0F766E] dark:text-[#14B8A6]" />
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {info?.exists ? `${info.rowCount} rows` : 'Missing'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : section === 'members' ? (
          /* 2. Member Directory, Onboarding, Opening Balance & Lifecycle */
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                Member Onboarding, Opening Balances &amp; Lifecycle Management
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Onboard members with isolated Login IDs, configure immutable Opening Receivable /
                Payable balances, suspend/reactivate accounts, or finalize member exits while
                preserving 100% of historical ledgers.
              </p>
            </div>

            {isMasterAdmin ? (
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                {/* Create Member / Provision Login Form */}
                <form
                  onSubmit={handleCreateMemberAccount}
                  className="space-y-4 rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 xl:col-span-7 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                      <UserPlus className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
                      Create Member Account &amp; Login ID
                    </div>
                    <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
                      <button
                        type="button"
                        disabled={unclaimedUsers.length === 0}
                        onClick={() => {
                          setAccountMode('existing');
                          setCustomLoginId('');
                        }}
                        className={`h-8 rounded-md px-3 text-xs font-semibold disabled:opacity-40 ${
                          accountMode === 'existing'
                            ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Unclaimed ({unclaimedUsers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMode('new');
                          setCustomLoginId('');
                        }}
                        className={`h-8 rounded-md px-3 text-xs font-semibold ${
                          accountMode === 'new'
                            ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        New Member
                      </button>
                    </div>
                  </div>

                  {accountMode === 'existing' && unclaimedUsers.length > 0 ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Select Member Without Login
                        </label>
                        <select
                          value={existingTargetUsername}
                          onChange={(e) => {
                            setExistingTargetUsername(e.target.value);
                            setCustomLoginId('');
                          }}
                          className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        >
                          {unclaimedUsers.map((u) => (
                            <option key={u.username} value={u.username}>
                              {u.username} ({u.memberId}) — {u.fullName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-end">
                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Generates an individual Login ID and temporary password for{' '}
                          <span className="font-mono font-bold text-[#0F766E] dark:text-[#14B8A6]">
                            {existingTargetUsername}
                          </span>
                          .
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <input
                        type="text"
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value.toUpperCase())}
                        placeholder="Member Key (e.g. RAHIM)"
                        required
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={newFullName}
                        onChange={(e) => setNewFullName(e.target.value)}
                        placeholder="Full Name"
                        required
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <input
                        type="email"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        placeholder="Statement Email"
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={newPhone}
                        onChange={(e) => setNewPhone(e.target.value)}
                        placeholder="Phone (e.g. +88017...)"
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={newRoom}
                        onChange={(e) => setNewRoom(e.target.value)}
                        placeholder="Room / Seat (e.g. Room 302)"
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <input
                        type="date"
                        value={newJoinDate}
                        onChange={(e) => setNewJoinDate(e.target.value)}
                        title="Join Date"
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <select
                        value={newAccountStatus}
                        onChange={(e) =>
                          setNewAccountStatus(e.target.value as 'ACTIVE' | 'INACTIVE')
                        }
                        title="Account Status"
                        className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        <option value="ACTIVE">Status: ACTIVE</option>
                        <option value="INACTIVE">Status: INACTIVE</option>
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Login ID (Unique Member Identifier)
                      </label>
                      <div className="mt-1 flex gap-2">
                        <input
                          type="text"
                          value={customLoginId}
                          onChange={(e) => setCustomLoginId(e.target.value.toUpperCase())}
                          placeholder="Leave blank or click Generate"
                          className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleGenerateLoginId()}
                          className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                          Generate
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Temporary Password
                        </label>
                        <div className="flex gap-2 text-[11px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setPasswordMode('auto')}
                            className={
                              passwordMode === 'auto'
                                ? 'text-[#0F766E] underline dark:text-[#14B8A6]'
                                : 'text-slate-500'
                            }
                          >
                            Auto-Generate
                          </button>
                          <button
                            type="button"
                            onClick={() => setPasswordMode('custom')}
                            className={
                              passwordMode === 'custom'
                                ? 'text-[#0F766E] underline dark:text-[#14B8A6]'
                                : 'text-slate-500'
                            }
                          >
                            Set Custom
                          </button>
                        </div>
                      </div>
                      {passwordMode === 'auto' ? (
                        <div className="mt-1 flex h-10 items-center rounded-lg border border-dashed border-slate-300 bg-white px-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Cryptographically strong 12-char temporary password generated automatically
                        </div>
                      ) : (
                        <div className="relative mt-1">
                          <input
                            type={showCustomPwd ? 'text' : 'password'}
                            value={customPassword}
                            onChange={(e) => setCustomPassword(e.target.value)}
                            placeholder="Min 10 chars (Upper, lower, digit)"
                            required
                            className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-9 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowCustomPwd((p) => !p)}
                            className="absolute right-2.5 top-2.5 text-slate-400"
                            aria-label="Toggle custom password visibility"
                          >
                            {showCustomPwd ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {accountMode === 'new' && (
                    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-800">
                      <label className="flex items-center gap-2 text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                        <input
                          type="checkbox"
                          checked={includeOnboardOpening}
                          onChange={(e) => setIncludeOnboardOpening(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                        />
                        Configure initial Opening Balance upon onboarding
                      </label>
                      {includeOnboardOpening && (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                          <input
                            type="date"
                            value={onboardOpeningDate}
                            onChange={(e) => setOnboardOpeningDate(e.target.value)}
                            className="h-9 rounded-md border border-slate-300 bg-[#F7F7F5] px-2.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <select
                            value={onboardOpeningDirection}
                            onChange={(e) =>
                              setOnboardOpeningDirection(
                                e.target.value as 'RECEIVABLE' | 'PAYABLE'
                              )
                            }
                            className="h-9 rounded-md border border-slate-300 bg-[#F7F7F5] px-2.5 text-xs font-semibold dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value="RECEIVABLE">Receivable (+ Credit)</option>
                            <option value="PAYABLE">Payable (- Due)</option>
                          </select>
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={onboardOpeningAmount}
                            onChange={(e) => setOnboardOpeningAmount(e.target.value)}
                            placeholder="Amount (৳)"
                            className="h-9 rounded-md border border-slate-300 bg-[#F7F7F5] px-2.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            value={onboardOpeningDescription}
                            onChange={(e) => setOnboardOpeningDescription(e.target.value)}
                            placeholder="Description / Note"
                            className="h-9 rounded-md border border-slate-300 bg-[#F7F7F5] px-2.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {accountMode === 'existing'
                        ? 'Provision Member Login'
                        : 'Create Member & Generate Login'}
                    </button>
                  </div>
                </form>

                {/* Configure Member Opening Balance Card */}
                <form
                  onSubmit={handleConfigureOpeningBalance}
                  className="space-y-3 rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 xl:col-span-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                    Configure Member Opening Balance
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Establish initial pre-platform receivable (+) or payable (-) balances. Once
                    recorded as <span className="font-mono">OPENING_BALANCE</span>, entries cannot
                    be silently overwritten.
                  </p>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Member
                      </label>
                      <select
                        value={obTargetUsername}
                        onChange={(e) => setObTargetUsername(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        {members.map((m) => (
                          <option key={m.username} value={m.username}>
                            {m.username} — {m.fullName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Opening Date
                      </label>
                      <input
                        type="date"
                        value={obDate}
                        onChange={(e) => setObDate(e.target.value)}
                        required
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Direction
                      </label>
                      <select
                        value={obDirection}
                        onChange={(e) =>
                          setObDirection(e.target.value as 'RECEIVABLE' | 'PAYABLE')
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        <option value="RECEIVABLE">Receivable (+ Mess owes member)</option>
                        <option value="PAYABLE">Payable (- Member owes mess)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Amount (BDT ৳)
                      </label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        required
                        value={obAmount}
                        onChange={(e) => setObAmount(e.target.value)}
                        placeholder="0.00"
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Approval &amp; Audit Description
                    </label>
                    <input
                      type="text"
                      required
                      value={obDescription}
                      onChange={(e) => setObDescription(e.target.value)}
                      placeholder="e.g., Prior mess sheet closing balance carried onto MEAL 2027"
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0B1324] px-4 text-xs font-semibold text-white hover:bg-[#16223C] disabled:opacity-50 dark:bg-[#0F766E]"
                    >
                      <Save className="h-3.5 w-3.5" /> Record Opening Balance
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                Only the Administrator may create member logins, configure opening balances, or
                finalize exits.
              </div>
            )}

            {/* Existing Opening Balances Audit List */}
            {openingBalanceRecords.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="border-b border-slate-100 px-4 py-3 text-xs font-bold text-[#0B1324] dark:border-slate-800 dark:text-slate-100">
                  Configured Opening Balances ({openingBalanceRecords.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <th className="px-4 py-2">ID / Month</th>
                        <th className="px-3 py-2">Member</th>
                        <th className="px-3 py-2">Description</th>
                        <th className="px-3 py-2 text-right">Signed Amount</th>
                        <th className="px-4 py-2 text-right">Status / Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {openingBalanceRecords.map((ob) => {
                        const isVoid = ob.status === 'VOID';
                        return (
                          <tr key={ob.id}>
                            <td className="px-4 py-2.5 font-mono">
                              <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                                {ob.month}
                              </div>
                              <div className="text-[11px] text-slate-400">{ob.id}</div>
                            </td>
                            <td className="px-3 py-2.5 font-mono font-bold text-[#0B1324] dark:text-slate-100">
                              {ob.username}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                              {ob.reason}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums ${
                                isVoid
                                  ? 'text-slate-400 line-through'
                                  : ob.amount >= 0
                                  ? 'text-[#0F766E] dark:text-[#14B8A6]'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {ob.amount > 0 ? '+' : ''}
                              {formatBDT(ob.amount)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {isVoid ? (
                                <span className="rounded-md border border-slate-300 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                                  VOID
                                </span>
                              ) : (
                                isMasterAdmin && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      requestVoidAdjustment(
                                        ob.id,
                                        `Opening Balance for ${ob.username} (${formatBDT(ob.amount)})`
                                      )
                                    }
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 px-2 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                                  >
                                    <Ban className="h-3 w-3" /> Void
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Edit Member Inline Panel */}
            {editingMember && (
              <form
                onSubmit={handleSaveMemberEdit}
                className="space-y-3 rounded-xl border border-[#0F766E] bg-teal-50/40 p-4 dark:border-teal-800 dark:bg-teal-950/30"
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-[#0F766E] dark:text-[#14B8A6]">
                    Edit Member Profile: {editingMember.username} ({editingMember.memberId})
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingMember(null)}
                    className="text-xs text-slate-500 hover:text-[#0B1324]"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                  <input
                    type="text"
                    value={editingMember.loginId}
                    onChange={(e) =>
                      setEditingMember({ ...editingMember, loginId: e.target.value.toUpperCase() })
                    }
                    placeholder="Login ID"
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={editingMember.fullName}
                    onChange={(e) =>
                      setEditingMember({ ...editingMember, fullName: e.target.value })
                    }
                    placeholder="Full Name"
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="email"
                    value={editingMember.email}
                    onChange={(e) => setEditingMember({ ...editingMember, email: e.target.value })}
                    placeholder="Email"
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={editingMember.phone}
                    onChange={(e) => setEditingMember({ ...editingMember, phone: e.target.value })}
                    placeholder="Phone"
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={editingMember.roomOrUnit}
                    onChange={(e) =>
                      setEditingMember({ ...editingMember, roomOrUnit: e.target.value })
                    }
                    placeholder="Room"
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <select
                    value={editingMember.role}
                    disabled={editingMember.role === 'MASTER_ADMIN'}
                    onChange={(e) =>
                      setEditingMember({ ...editingMember, role: e.target.value as UserRole })
                    }
                    className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="MEMBER">MEMBER</option>
                    {editingMember.role === 'MASTER_ADMIN' && (
                      <option value="MASTER_ADMIN">ADMINISTRATOR</option>
                    )}
                  </select>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Member Changes
                  </button>
                </div>
              </form>
            )}

            {/* Finalize Member Exit Inline Panel */}
            {exitTargetMember && (
              <form
                onSubmit={handleFinalizeMemberExit}
                className="space-y-3 rounded-xl border border-red-300 bg-red-50/60 p-4 dark:border-red-900 dark:bg-red-950/30"
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-red-700 dark:text-red-300">
                    Finalize Member Exit: {exitTargetMember.fullName} ({exitTargetMember.username})
                  </div>
                  <button
                    type="button"
                    onClick={() => setExitTargetMember(null)}
                    className="text-xs text-slate-500 hover:text-[#0B1324]"
                  >
                    Cancel
                  </button>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Records exit date, freezes final receivable/payable balance &amp; settlement
                  status, disables sign-in access, and keeps all historical statements and records
                  intact.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Exit Date
                    </label>
                    <input
                      type="date"
                      required
                      value={exitDateInput}
                      onChange={(e) => setExitDateInput(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Exit / Settlement Note
                    </label>
                    <input
                      type="text"
                      value={exitNoteInput}
                      onChange={(e) => setExitNoteInput(e.target.value)}
                      placeholder="e.g., Relocated; final mess balance settled via bKash"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-end sm:col-span-3">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Finalize Exit
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Member Directory & Lifecycle Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-4 py-2.5">Member &amp; ID</th>
                    <th className="px-3 py-2.5">Contact &amp; Email</th>
                    <th className="px-3 py-2.5">Lifecycle &amp; Exit Settlement</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {members.map((m) => {
                    const user = users.find((u) => u.username === m.username);
                    const lc = m.lifecycleState || 'ACTIVE';
                    const isMasterRow = m.role === 'MASTER_ADMIN';
                    return (
                      <tr key={m.memberId}>
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                            {m.username}{' '}
                            <span className="font-normal text-slate-400">({m.memberId})</span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">{m.fullName}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-[#0F766E] dark:text-[#14B8A6]">
                            Login ID: {user?.loginId || 'UNASSIGNED'} · Joined{' '}
                            {m.joinedAt ? m.joinedAt.slice(0, 10) : 'Initial'}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                          <div>{m.email || 'No statement email'}</div>
                          <div className="text-[11px] text-slate-400">
                            {m.phone || '—'} · {m.roomOrUnit || '—'}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              lc === 'ACTIVE'
                                ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                                : lc === 'SUSPENDED'
                                ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {lc}
                          </span>
                          {lc === 'EXITED' && (
                            <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Exited {m.exitDate || '—'} · Final{' '}
                              {m.finalBalance !== null ? formatBDT(m.finalBalance) : '—'} (
                              {m.settlementStatus || 'SETTLED'})
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isMasterAdmin && (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingMember({ ...m, loginId: user?.loginId || '' })
                                }
                                className="inline-flex h-8 items-center rounded-md border border-slate-200 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                              >
                                Edit Profile
                              </button>
                              {!isMasterRow && lc === 'ACTIVE' && (
                                <button
                                  type="button"
                                  onClick={() => requestLifecycleTransition(m, 'SUSPEND')}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 px-2.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 dark:border-amber-900 dark:text-amber-300"
                                >
                                  <UserMinus className="h-3 w-3" /> Suspend
                                </button>
                              )}
                              {!isMasterRow && lc === 'SUSPENDED' && (
                                <button
                                  type="button"
                                  onClick={() => requestLifecycleTransition(m, 'REACTIVATE')}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-[#0F766E]/30 px-2.5 text-[11px] font-semibold text-[#0F766E] hover:bg-teal-50 dark:border-teal-800 dark:text-[#14B8A6]"
                                >
                                  <UserCheck className="h-3 w-3" /> Reactivate
                                </button>
                              )}
                              {!isMasterRow && lc !== 'EXITED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExitTargetMember(m);
                                    setExitDateInput(dashboard.todayDate);
                                    setExitNoteInput('');
                                  }}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                                >
                                  <LogOut className="h-3 w-3" /> Finalize Exit
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : section === 'credentials' ? (
          /* 3. Login Credentials & Recovery Center */
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                  Login Credentials, Password Resets &amp; Recovery Codes
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Manage individual member Login IDs, issue salted scrypt temporary passwords,
                  generate 1-time reset codes, clear lockouts, or disable sign-in access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateSection('admin_members')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 text-xs font-semibold text-white hover:bg-[#0D625B]"
              >
                <UserPlus className="h-3.5 w-3.5" /> Create / Provision Account
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Active Credentials
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                  {users.filter((u) => u.hasPassword && u.status === 'ACTIVE').length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Unclaimed Profiles
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {unclaimedUsers.length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Pending Pw Change
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-amber-700 tabular-nums dark:text-amber-300">
                  {users.filter((u) => u.mustChangePassword).length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Locked / Disabled
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-red-600 tabular-nums dark:text-red-400">
                  {
                    users.filter((u) =>
                      ['LOCKED', 'INACTIVE', 'SUSPENDED', 'EXITED'].includes(u.status)
                    ).length
                  }
                </div>
              </div>
            </div>

            {resetTargetUser && (
              <form
                onSubmit={handleResetMemberPassword}
                className="space-y-3 rounded-xl border border-[#0F766E] bg-teal-50/40 p-4 dark:border-teal-800 dark:bg-teal-950/30"
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-[#0F766E] dark:text-[#14B8A6]">
                    Reset Password for {resetTargetUser.fullName} (
                    {resetTargetUser.loginId || resetTargetUser.username})
                  </div>
                  <button
                    type="button"
                    onClick={() => setResetTargetUser(null)}
                    className="text-xs text-slate-500 hover:text-[#0B1324]"
                  >
                    Cancel
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-[#0B1324] dark:text-slate-200">
                    <input
                      type="radio"
                      checked={resetPwdMode === 'auto'}
                      onChange={() => setResetPwdMode('auto')}
                    />
                    Auto-generate strong temporary password
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-medium text-[#0B1324] dark:text-slate-200">
                    <input
                      type="radio"
                      checked={resetPwdMode === 'custom'}
                      onChange={() => setResetPwdMode('custom')}
                    />
                    Set custom temporary password
                  </label>
                </div>
                {resetPwdMode === 'custom' && (
                  <div className="relative max-w-sm">
                    <input
                      type={showResetCustomPwd ? 'text' : 'password'}
                      value={resetCustomPwd}
                      onChange={(e) => setResetCustomPwd(e.target.value)}
                      placeholder="New temporary password (10+ chars)"
                      required
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-9 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetCustomPwd((p) => !p)}
                      className="absolute right-2.5 top-2.5 text-slate-400"
                      aria-label="Toggle reset password visibility"
                    >
                      {showResetCustomPwd ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white"
                  >
                    <KeyRound className="h-3.5 w-3.5" /> Issue Temporary Password
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-4 py-2.5">Member &amp; Login ID</th>
                    <th className="px-3 py-2.5">Status &amp; Flags</th>
                    <th className="px-3 py-2.5">Last Login / Security</th>
                    <th className="px-4 py-2.5 text-right">Credential Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {users.map((u) => {
                    const isMasterRow = u.role === 'MASTER_ADMIN';
                    return (
                      <tr key={u.userId}>
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                            {u.loginId || 'UNASSIGNED'}{' '}
                            <span className="font-normal text-slate-400">
                              ({u.username} · {u.memberId})
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">{u.fullName}</div>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              u.status === 'ACTIVE'
                                ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                                : u.status === 'LOCKED' || u.status === 'SUSPENDED'
                                ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                                : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {u.status}
                          </span>
                          <div className="mt-1 font-mono text-[10px] text-slate-400">
                            {u.hasPassword ? 'Salted Hash Set' : 'No Password'}
                            {u.mustChangePassword ? ' · Must Change' : ''}
                            {u.hasActiveResetToken ? ' · Active Reset Code' : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          <div>{u.lastLoginAt ? formatDhakaDateTime(u.lastLoginAt) : 'Never signed in'}</div>
                          <div className="text-[10px] text-slate-400">
                            Failed attempts: {u.failedAttempts}
                            {u.lockedUntil ? ` · Locked until ${formatDhakaDateTime(u.lockedUntil)}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isMasterAdmin && !isMasterRow ? (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {!u.hasPassword ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAccountMode('existing');
                                    setExistingTargetUsername(u.username);
                                    navigateSection('admin_members');
                                  }}
                                  className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white"
                                >
                                  <UserPlus className="h-3 w-3" /> Provision Login
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResetTargetUser(u);
                                      setResetPwdMode('auto');
                                      setResetCustomPwd('');
                                    }}
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                                  >
                                    <KeyRound className="h-3 w-3" /> Reset Password
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => requestIssueResetCode(u)}
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[11px] font-semibold text-[#0F766E] hover:bg-slate-50 dark:border-slate-700 dark:text-[#14B8A6]"
                                  >
                                    <RotateCcw className="h-3 w-3" /> Reset Code
                                  </button>
                                </>
                              )}
                              {u.status === 'LOCKED' && (
                                <button
                                  type="button"
                                  onClick={() => requestUnlock(u.username)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-300 px-2.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300"
                                >
                                  <LockOpen className="h-3 w-3" /> Unlock
                                </button>
                              )}
                              {u.status !== 'EXITED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    requestToggleStatus(u.username, u.status !== 'ACTIVE')
                                  }
                                  className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold ${
                                    u.status === 'ACTIVE'
                                      ? 'border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400'
                                      : 'border-[#0F766E]/30 text-[#0F766E] hover:bg-teal-50 dark:border-teal-800 dark:text-[#14B8A6]'
                                  }`}
                                >
                                  {u.status === 'ACTIVE' ? (
                                    <>
                                      <UserX className="h-3 w-3" /> Disable
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="h-3 w-3" /> Activate
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="font-mono text-[11px] text-[#0F766E] dark:text-[#14B8A6]">
                              Member (Admin) · Protected
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : section === 'permissions' ? (
          /* 4. 21-Key RBAC Permissions Matrix */
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                  Member Permissions &amp; Module Controls
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Configure granular 21-key access controls for non-admin members. Enforced directly
                  by backend API middleware on every request.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedPermUser}
                  onChange={(e) => setSelectedPermUser(e.target.value)}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {editableMembers.map((m) => (
                    <option key={m.username} value={m.username}>
                      {m.username} — {m.fullName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={requestSavePermissions}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" /> Save Permissions
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-[#F7F7F5] p-1 dark:border-slate-800 dark:bg-slate-900">
              {(
                [
                  { id: 'ALL', label: 'All 21 Permissions' },
                  { id: 'Module Access', label: 'Module Access' },
                  { id: 'Deposit Controls', label: 'Deposit Controls' },
                  { id: 'Expense Controls', label: 'Expense Controls' },
                  { id: 'Meal & Schedule Controls', label: 'Meal & Schedule' },
                  { id: 'Reports & Administration', label: 'Reports & Admin' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPermGroupFilter(tab.id)}
                  className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
                    permGroupFilter === tab.id
                      ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                      : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredPermDefinitions.map((def) => {
                const enabled = Boolean(activePermMap[def.key]);
                return (
                  <label
                    key={def.key}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-4 transition-colors ${
                      enabled
                        ? 'border-[#0F766E]/40 bg-teal-50/40 dark:border-teal-800 dark:bg-teal-950/30'
                        : 'border-slate-200 bg-[#F7F7F5] dark:border-slate-800 dark:bg-slate-900'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                        {def.label}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                        {def.group} · {def.key}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() => togglePermissionLocal(def.key)}
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        ) : section === 'verification' ? (
          /* 5. Payment Verification, Disputes & Transaction Recovery */
          <AdminVerificationCenter dashboard={dashboard} onRefresh={onRefresh} />
        ) : section === 'financial' ? (
          /* 6. Cash Reconciliation, Daily Closing, Adjustments, Policies, Cut-offs & Logs */
          <div className="space-y-6">
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-[#F7F7F5] p-1 dark:border-slate-800 dark:bg-slate-900">
              {(
                [
                  { id: 'cash_reconciliation', label: 'Cash Reconciliation', icon: Calculator },
                  { id: 'daily_closing', label: 'Daily Closing', icon: CalendarCheck2 },
                  { id: 'adjustments', label: 'Balance Adjustments', icon: FileText },
                  { id: 'policy', label: 'Policy & Meal Rate', icon: Shield },
                  { id: 'cutoffs', label: 'Meal Cut-offs', icon: Lock },
                  { id: 'audit_logs', label: 'Audit Logs (Diffs)', icon: Activity },
                  { id: 'login_history', label: 'Login History', icon: KeyRound },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFinancialTab(tab.id)}
                    className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
                      financialTab === tab.id
                        ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                        : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {financialTab === 'cash_reconciliation' ? (
              <AdminCashAndDailyOps
                dashboard={dashboard}
                mode="cash_reconciliation"
                onRefresh={onRefresh}
              />
            ) : financialTab === 'daily_closing' ? (
              <AdminCashAndDailyOps
                dashboard={dashboard}
                mode="daily_closing"
                onRefresh={onRefresh}
              />
            ) : financialTab === 'adjustments' ? (
              <div className="space-y-6">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                    Member Balance Adjustments &amp; Carry-Forward Records
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Append transparent credits, deductions, carry-forwards, or corrections, or void
                    existing adjustments with full audit preservation.
                  </p>
                </div>

                <form
                  onSubmit={handleAddAdjustment}
                  className="space-y-3 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                    <input
                      type="month"
                      value={adjMonth}
                      onChange={(e) => setAdjMonth(e.target.value)}
                      required
                      className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <select
                      value={adjMember}
                      onChange={(e) => setAdjMember(e.target.value)}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {members.map((m) => (
                        <option key={m.username} value={m.username}>
                          {m.username}
                        </option>
                      ))}
                    </select>
                    <select
                      value={adjType}
                      onChange={(e) => setAdjType(e.target.value as AdjustmentType)}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="CREDIT">Credit (+)</option>
                      <option value="DEDUCTION">Deduction (-)</option>
                      <option value="CARRY_FORWARD">Carry Forward</option>
                      <option value="CORRECTION">Audited Correction</option>
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      value={adjAmount}
                      onChange={(e) => setAdjAmount(e.target.value)}
                      placeholder="Signed BDT (+/-)"
                      required
                      className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Adjustment
                    </button>
                  </div>
                  <input
                    type="text"
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Transparent audit reason (e.g. Utility bill split or guest meal correction)"
                    required
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </form>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <th className="px-4 py-2.5">ID / Month</th>
                        <th className="px-3 py-2.5">Member &amp; Status</th>
                        <th className="px-3 py-2.5">Type &amp; Reason</th>
                        <th className="px-3 py-2.5 text-right">Amount (৳)</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {dashboard.adjustments.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-8 text-center text-slate-400 dark:text-slate-500"
                          >
                            No adjustment records in this selected period.
                          </td>
                        </tr>
                      ) : (
                        dashboard.adjustments.map((adj) => {
                          const isVoid = adj.status === 'VOID';
                          return (
                            <tr key={adj.id}>
                              <td className="px-4 py-2.5 font-mono">
                                <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                                  {adj.month}
                                </div>
                                <div className="text-[11px] text-slate-400">{adj.id}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                                  {adj.username}
                                </div>
                                <span
                                  className={`mt-1 inline-block rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    isVoid
                                      ? 'border-slate-300 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                                      : 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                                  }`}
                                >
                                  {adj.status || 'ACTIVE'}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                <div>
                                  <span className="font-mono font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                                    {adj.type}
                                  </span>{' '}
                                  · {adj.reason}
                                </div>
                                {isVoid && adj.voidReason && (
                                  <div className="mt-0.5 text-[11px] text-red-600 dark:text-red-400">
                                    Voided by {adj.voidedBy || 'Admin'}: {adj.voidReason}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums ${
                                  isVoid
                                    ? 'text-slate-400 line-through opacity-60'
                                    : adj.amount >= 0
                                    ? 'text-[#0F766E] dark:text-[#14B8A6]'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {adj.amount > 0 ? '+' : ''}
                                {formatBDT(adj.amount)}
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {!isVoid && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      requestVoidAdjustment(
                                        adj.id,
                                        `${adj.username} (${adj.month}): ${formatBDT(adj.amount)} — ${adj.reason}`
                                      )
                                    }
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 px-2 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                                  >
                                    <Ban className="h-3 w-3" /> Void
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : financialTab === 'policy' ? (
              <form onSubmit={requestSaveSettings} className="space-y-6">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                    Financial Policy, Meal Rate Exclusions &amp; Approval Workflow
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Configure active month, deposit/expense approval gates, meal rate category
                    exclusions, and MEAL 2027 PDF statement branding.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Brand Name
                    </label>
                    <input
                      type="text"
                      value={settingsForm.brandName}
                      onChange={(e) => setSettingsForm({ ...settingsForm, brandName: e.target.value })}
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Default Active Month (YYYY-MM)
                    </label>
                    <input
                      type="month"
                      value={settingsForm.activeMonth}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, activeMonth: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Statement Title Branding
                    </label>
                    <input
                      type="text"
                      value={settingsForm.statementBrandName}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, statementBrandName: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Statement Subtitle
                    </label>
                    <input
                      type="text"
                      value={settingsForm.statementTagline}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, statementTagline: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs font-bold text-[#0B1324] dark:text-slate-100">
                    Transaction Approval &amp; Carry-Forward Policy
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settingsForm.requireTransactionApproval}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          requireTransactionApproval: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                    />
                    Require Administrator approval for member-submitted deposits &amp; expenses
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settingsForm.autoApproveAdminEntries}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          autoApproveAdminEntries: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                    />
                    Auto-approve entries created directly by the Administrator
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settingsForm.carryForwardEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          carryForwardEnabled: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                    />
                    Automatically carry forward closing balance to next month
                  </label>
                </div>

                <div>
                  <div className="text-xs font-bold text-[#0B1324] dark:text-slate-100">
                    Excluded Expense Categories (Excluded from Per-Meal Rate Divisor)
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {EXPENSE_CATEGORIES.map((cat) => {
                      const excluded = settingsForm.excludedExpenseCategories.includes(cat);
                      return (
                        <label
                          key={cat}
                          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                            excluded
                              ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={excluded}
                            onChange={() => toggleExcludedCategory(cat)}
                            className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                          />
                          {cat}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D625B]"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Financial Policy
                  </button>
                </div>
              </form>
            ) : financialTab === 'cutoffs' ? (
              <form onSubmit={requestSaveSettings} className="space-y-6">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                    Lunch &amp; Dinner Cut-Off Schedules (Asia/Dhaka)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Control daily schedule cut-off deadlines for members. The Administrator retains
                    override capability at all times.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Lunch Cut-off (24h BST)
                    </label>
                    <input
                      type="time"
                      value={settingsForm.lunchCutoffTime}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, lunchCutoffTime: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Dinner Cut-off (24h BST)
                    </label>
                    <input
                      type="time"
                      value={settingsForm.dinnerCutoffTime}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, dinnerCutoffTime: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Max Future Schedule Days
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={settingsForm.maxFutureDays}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          maxFutureDays: Math.max(1, Number(e.target.value) || 14),
                        })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settingsForm.lockTodayAfterCutoff}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          lockTodayAfterCutoff: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                    />
                    Enforce today’s Lunch &amp; Dinner cut-off locks for non-admin members
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settingsForm.allowPastDateSchedule}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          allowPastDateSchedule: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                    />
                    Allow non-admin members to edit past schedule dates
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settingsForm.allowFutureDateSchedule}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          allowFutureDateSchedule: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                    />
                    Allow members to pre-schedule future dates (up to {settingsForm.maxFutureDays}{' '}
                    days)
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D625B]"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Cut-off Rules
                  </button>
                </div>
              </form>
            ) : financialTab === 'audit_logs' ? (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                      Immutable Financial Audit Log (Old &amp; New Diffs)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Every create, edit, approval, void, dispute resolution, and reconciliation in{' '}
                      <span className="font-mono">ACTIVITY_LOG</span>.
                    </p>
                  </div>
                  <input
                    type="search"
                    value={logFilter}
                    onChange={(e) => setLogFilter(e.target.value)}
                    placeholder="Filter actor, module, Record ID, or diff..."
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs sm:w-72 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <th className="px-4 py-2.5">Time (BST)</th>
                        <th className="px-3 py-2.5">Actor / Module</th>
                        <th className="px-3 py-2.5">Record &amp; Details</th>
                        <th className="px-4 py-2.5">Old / New Values</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredActivityLogs.slice(0, 120).map((log) => (
                        <tr key={log.id} className="align-top">
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDhakaDateTime(log.timestamp)}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                              {log.actor}
                            </div>
                            <div className="font-mono text-[10px] text-[#0F766E] dark:text-[#14B8A6]">
                              {log.module} · {log.action}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                            <div className="font-mono text-[11px] font-semibold text-[#0B1324] dark:text-slate-100">
                              {log.recordId}
                            </div>
                            <div>{log.details}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[10px]">
                            {log.oldValue && (
                              <div className="mb-1 break-all rounded border border-red-200 bg-red-50/70 px-2 py-1 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                                OLD: {log.oldValue}
                              </div>
                            )}
                            {log.newValue && (
                              <div className="break-all rounded border border-teal-200 bg-teal-50/70 px-2 py-1 text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/30 dark:text-[#14B8A6]">
                                NEW: {log.newValue}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                    Authentication &amp; Login History
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Live sign-in, failed attempt, lockout, password reset, and logout audit from{' '}
                    <span className="font-mono">LOGIN_HISTORY</span>.
                  </p>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <th className="px-4 py-2.5">Timestamp (BST)</th>
                        <th className="px-3 py-2.5">User / Role</th>
                        <th className="px-3 py-2.5">Outcome</th>
                        <th className="px-4 py-2.5">Details &amp; Source</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {loginHistory.slice(0, 100).map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDhakaDateTime(entry.timestamp)}
                          </td>
                          <td className="px-3 py-2.5 font-mono">
                            <div className="font-bold text-[#0B1324] dark:text-slate-100">
                              {entry.username}
                            </div>
                            <div className="text-[10px] text-slate-400">{entry.role}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                                entry.outcome === 'SUCCESS'
                                  ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                                  : entry.outcome === 'LOCKED' || entry.outcome === 'DENIED'
                                  ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                                  : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {entry.outcome}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                            <div>{entry.reason}</div>
                            <div className="font-mono text-[10px] text-slate-400">{entry.source}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : section === 'closing' ? (
          /* 7. Monthly Closing & Lock */
          <MonthlyClosingPanel
            dashboard={dashboard}
            currentUser={currentUser}
            focusMode="closing"
            onRefresh={onRefresh}
          />
        ) : section === 'statements' ? (
          /* 8. Private Monthly Statements & Email Dispatch */
          <MonthlyClosingPanel
            dashboard={dashboard}
            currentUser={currentUser}
            focusMode="statements"
            onRefresh={onRefresh}
          />
        ) : section === 'backup' ? (
          /* 9. Backup & Validated Restore */
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                Admin Database Backup, Automated Drive Sync &amp; Validated Restore
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Export an atomic {DATABASE_SHEETS.length}-sheet JSON snapshot locally or to Google
                Drive, schedule daily automatic Drive backups, or validate &amp; restore a backup
                file.
              </p>
            </div>

            {/* Automated Daily Drive Backup Schedule */}
            <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                    Automated Daily Google Drive Backup
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Last backup:{' '}
                    <span className="font-mono">
                      {settingsForm.lastBackupAt
                        ? `${formatDhakaDateTime(settingsForm.lastBackupAt)} (${settingsForm.lastBackupStatus || 'OK'})`
                        : 'Not yet recorded'}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRunDriveBackup}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
                >
                  <CloudUpload className="h-3.5 w-3.5" /> Run Drive Backup Now
                </button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-200 pt-3.5 text-xs dark:border-slate-800">
                <label className="flex items-center gap-2 font-medium text-[#0B1324] dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={settingsForm.autoBackupEnabled}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, autoBackupEnabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                  />
                  Enable daily automated Drive backup
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Time (BST):</span>
                  <input
                    type="time"
                    value={settingsForm.autoBackupTime}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, autoBackupTime: e.target.value })
                    }
                    className="h-8 rounded-md border border-slate-300 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveBackupSchedule}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Save className="h-3.5 w-3.5" /> Save Schedule
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                  1. Export Local JSON Backup
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Downloads all {DATABASE_SHEETS.length} Google Spreadsheet tabs (including salted
                  hashes, reconciliations, closings, disputes, and telemetry) as{' '}
                  <span className="font-mono">THE_MESS_BACKUP_V1</span>.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDownloadBackup}
                  className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-[#0B1324] px-4 text-xs font-semibold text-white hover:bg-[#16223C] disabled:opacity-50 dark:bg-[#0F766E]"
                >
                  <HardDriveDownload className="h-4 w-4" />
                  Export JSON Backup
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="font-display text-sm font-bold text-[#0B1324] dark:text-slate-100">
                  2. Upload &amp; Validate Local Backup File
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Checks schema headers, format version, and an active{' '}
                  <span className="font-mono">MASTER_ADMIN</span> record before unlocking
                  restore.
                </p>
                <label className="mt-4 inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">
                  <Upload className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
                  Choose Backup JSON
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => handleUploadBackupFile(e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {restoreValidation && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div
                      className={`text-sm font-bold ${
                        restoreValidation.valid
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {restoreValidation.valid
                        ? 'Backup Validated — Ready to Restore'
                        : 'Backup Validation Failed'}
                    </div>
                    {restoreCandidate && (
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        Exported {formatDhakaDateTime(restoreCandidate.exportedAt)} by{' '}
                        {restoreCandidate.exportedBy}
                      </div>
                    )}
                  </div>
                  {restoreValidation.valid && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={requestRestoreBackup}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      Execute Validated Restore
                    </button>
                  )}
                </div>

                {restoreValidation.errors.length > 0 && (
                  <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-red-600 dark:text-red-400">
                    {restoreValidation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                )}

                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {Object.entries(restoreValidation.summary).map(([sheet, count]) => (
                    <div
                      key={sheet}
                      className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-2.5 text-center dark:border-slate-800 dark:bg-slate-800"
                    >
                      <div className="truncate font-mono text-[10px] font-bold text-[#0B1324] dark:text-slate-100">
                        {sheet}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-[#0F766E] dark:text-[#14B8A6]">
                        {count} rows
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Google Drive Backup History */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                <div>
                  <div className="text-xs font-bold text-[#0B1324] dark:text-slate-100">
                    Google Drive Snapshot History (MEAL 2027/Database Backups)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {driveBackups.length} cloud backup snapshot(s) found
                  </div>
                </div>
                <button
                  type="button"
                  onClick={loadDriveBackups}
                  disabled={driveBackupsLoading}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3 w-3 ${driveBackupsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                      <th className="px-4 py-2.5">Snapshot Filename</th>
                      <th className="px-3 py-2.5">Created (BST)</th>
                      <th className="px-3 py-2.5 text-right">Size</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {driveBackups.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-6 text-center text-slate-400 dark:text-slate-500"
                        >
                          No Google Drive backups archived yet. Click &ldquo;Run Drive Backup
                          Now&rdquo;.
                        </td>
                      </tr>
                    ) : (
                      driveBackups.map((file) => (
                        <tr key={file.fileId}>
                          <td className="px-4 py-2.5 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                            {file.name}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {file.createdTime ? formatDhakaDateTime(file.createdTime) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            {Math.max(1, Math.round(file.sizeBytes / 1024))} KB
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-2">
                              {file.webViewLink && (
                                <a
                                  href={file.webViewLink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#0F766E] hover:bg-slate-50 dark:border-slate-700 dark:text-[#14B8A6]"
                                >
                                  Drive <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => requestRestoreDriveBackup(file)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 px-2 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                              >
                                <RotateCcw className="h-3 w-3" /> Restore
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
        ) : (
          /* 10. System Health, Security & Maintenance, and Apps Script (.gs) */
          <div className="space-y-6">
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-[#F7F7F5] p-1 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setHealthTab('telemetry')}
                className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
                  healthTab === 'telemetry'
                    ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                    : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
                }`}
              >
                Quotas &amp; Health Incidents
              </button>
              <button
                type="button"
                onClick={() => setHealthTab('security')}
                className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
                  healthTab === 'security'
                    ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                    : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
                }`}
              >
                Security &amp; Maintenance
              </button>
              <button
                type="button"
                onClick={() => setHealthTab('apps_script')}
                className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${
                  healthTab === 'apps_script'
                    ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                    : 'text-slate-600 hover:text-[#0B1324] dark:text-slate-300'
                }`}
              >
                Apps Script (.gs) Bundle
              </button>
            </div>

            {healthTab === 'telemetry' ? (
              <div className="space-y-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                      System Health, Email Quota &amp; Sheet Capacity
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Live diagnostics from SYSTEM_HEALTH, EMAIL_LOG, Google Drive backups, and{' '}
                      {DATABASE_SHEETS.length}-sheet capacity limits.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadSystemHealth}
                    disabled={healthLoading}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
                    Refresh Telemetry
                  </button>
                </div>

                {healthLoading && !systemHealth ? (
                  <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    Inspecting sheet cell utilization, email quota, and health logs...
                  </div>
                ) : systemHealth ? (
                  <>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                      <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                          <span>Daily Email Quota</span>
                          <span className="font-mono text-[#0F766E] dark:text-[#14B8A6]">
                            {systemHealth.emailQuota.sentToday} /{' '}
                            {systemHealth.emailQuota.dailyLimit}
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-sm bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full bg-[#0F766E] transition-all dark:bg-[#14B8A6]"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round(
                                  (systemHealth.emailQuota.sentToday /
                                    Math.max(1, systemHealth.emailQuota.dailyLimit)) *
                                    100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                        <div className="mt-2.5 flex justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          <span>Rem: {systemHealth.emailQuota.remainingEstimate}</span>
                          <span>
                            Fail: {systemHealth.emailQuota.failedToday} · Skip:{' '}
                            {systemHealth.emailQuota.skippedToday}
                          </span>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                          <span>Google Drive Backups</span>
                          <span className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {systemHealth.backupStatus.autoBackupEnabled ? 'AUTO ON' : 'MANUAL'}
                          </span>
                        </div>
                        <div className="mt-2 font-mono text-lg font-bold text-[#0B1324] dark:text-slate-100">
                          {systemHealth.backupStatus.driveBackupCount} Snapshot(s)
                        </div>
                        <div className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {systemHealth.backupStatus.lastBackupAt
                            ? `Last: ${formatDhakaDateTime(systemHealth.backupStatus.lastBackupAt)}`
                            : 'No Drive backup recorded yet'}
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                          <span>Maintenance &amp; Incidents</span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              systemHealth.maintenanceMode
                                ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                            }`}
                          >
                            {systemHealth.maintenanceMode ? 'MAINTENANCE' : 'OPERATIONAL'}
                          </span>
                        </div>
                        <div className="mt-2 font-mono text-lg font-bold text-[#0B1324] dark:text-slate-100">
                          {systemHealth.unresolvedErrorCount} Unresolved Incident(s)
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          Cells: {systemHealth.sheetCapacity.totalCells.toLocaleString()} (
                          {systemHealth.sheetCapacity.utilizationPct}% of 10M)
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                        <div className="flex items-center gap-2 text-xs font-bold text-[#0B1324] dark:text-slate-100">
                          <Activity className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                          {DATABASE_SHEETS.length}-Sheet Capacity Breakdown (
                          {systemHealth.sheetCapacity.utilizationPct}% used)
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                              <th className="px-4 py-2">Sheet Tab</th>
                              <th className="px-3 py-2 text-right">Rows</th>
                              <th className="px-3 py-2 text-right">Cols</th>
                              <th className="px-4 py-2 text-right">Cells</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {systemHealth.sheetCapacity.sheets.map((s) => (
                              <tr key={s.name}>
                                <td className="px-4 py-2 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                                  {s.name}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                  {s.rowCount.toLocaleString()}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  {s.columnCount}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums text-[#0F766E] dark:text-[#14B8A6]">
                                  {s.cellCount.toLocaleString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {systemHealth.recentEmailFailures.length > 0 && (
                      <div className="rounded-xl border border-red-200 bg-red-50/40 p-4 dark:border-red-900/60 dark:bg-red-950/20">
                        <div className="text-xs font-bold text-red-700 dark:text-red-300">
                          Recent Email Delivery Failures / Skips
                        </div>
                        <div className="mt-2 space-y-1.5 text-xs">
                          {systemHealth.recentEmailFailures.map((f, idx) => (
                            <div
                              key={`${f.closingId}-${f.memberName}-${idx}`}
                              className="flex flex-wrap justify-between gap-2 rounded border border-red-200/70 bg-white px-3 py-2 font-mono text-[11px] dark:border-red-900/50 dark:bg-slate-900"
                            >
                              <span>
                                {f.memberName} ({f.email || 'no email'}) · {f.status}
                              </span>
                              <span className="text-red-600 dark:text-red-400">
                                {f.errorMessage || f.closingId}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="border-b border-slate-100 px-4 py-3 text-xs font-bold text-[#0B1324] dark:border-slate-800 dark:text-slate-100">
                        SYSTEM_HEALTH Execution &amp; Runtime Log
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                              <th className="px-4 py-2.5">Timestamp (BST)</th>
                              <th className="px-3 py-2.5">Component / Status</th>
                              <th className="px-3 py-2.5">Message</th>
                              <th className="px-4 py-2.5 text-right">Resolution</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {systemHealth.recentErrors.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={4}
                                  className="px-4 py-6 text-center text-slate-400 dark:text-slate-500"
                                >
                                  Zero execution errors or quota warnings logged in SYSTEM_HEALTH.
                                </td>
                              </tr>
                            ) : (
                              systemHealth.recentErrors.map((ev) => (
                                <tr key={ev.eventId}>
                                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                    <div>{formatDhakaDateTime(ev.timestamp)}</div>
                                    <div className="text-[10px] opacity-75">{ev.eventId}</div>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <div className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                                      {ev.component}
                                    </div>
                                    <span
                                      className={`mt-1 inline-block rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                        ev.status === 'ERROR'
                                          ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                                          : ev.status === 'WARNING'
                                          ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                          : 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                                      }`}
                                    >
                                      {ev.status}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                                    {ev.message}
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    {ev.resolved ? (
                                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                                        <CheckCircle2 className="h-3.5 w-3.5" /> Resolved
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleResolveHealthEvent(ev.eventId)}
                                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                                      >
                                        Mark Resolved
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            ) : healthTab === 'security' ? (
              <div className="space-y-6">
                <form onSubmit={requestSaveSettings} className="space-y-5">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                      Session Security, Quota Guards &amp; Maintenance Mode
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Configure session timeouts, brute-force lockouts, daily email quota caps, and
                      maintenance mode pause controls.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Session TTL (Minutes)
                      </label>
                      <input
                        type="number"
                        min={15}
                        max={1440}
                        value={settingsForm.sessionTtlMinutes}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            sessionTtlMinutes: Math.max(15, Number(e.target.value) || 240),
                          })
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Max Failed Logins
                      </label>
                      <input
                        type="number"
                        min={3}
                        max={20}
                        value={settingsForm.maxLoginAttempts}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            maxLoginAttempts: Math.max(3, Number(e.target.value) || 5),
                          })
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Lockout Duration (Min)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={240}
                        value={settingsForm.lockoutMinutes}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            lockoutMinutes: Math.max(5, Number(e.target.value) || 15),
                          })
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Daily Email Quota
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={1500}
                        value={settingsForm.dailyEmailQuota}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            dailyEmailQuota: Math.max(10, Number(e.target.value) || 100),
                          })
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900 dark:bg-amber-950/20">
                    <label className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-300">
                      <input
                        type="checkbox"
                        checked={settingsForm.maintenanceMode}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, maintenanceMode: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-[#0F766E]"
                      />
                      Enable Maintenance Mode (Pauses member sign-ins; Administrator stays active)
                    </label>
                    <input
                      type="text"
                      value={settingsForm.maintenanceMessage}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, maintenanceMessage: e.target.value })
                      }
                      placeholder="Maintenance announcement shown on sign-in screen..."
                      className="h-10 w-full rounded-lg border border-amber-200 bg-white px-3 text-xs dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D625B]"
                    >
                      <Save className="h-3.5 w-3.5" /> Save Security Policy
                    </button>
                  </div>
                </form>

                {onDisconnectWorkspace && isMasterAdmin && (
                  <div className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50/40 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-red-900/60 dark:bg-red-950/20">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold text-red-700 dark:text-red-300">
                        <AlertTriangle className="h-4 w-4" />
                        Disconnect Owner Google Workspace Connection
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        Detaches server-side Google OAuth tokens so you can re-bind a new Google
                        Spreadsheet or Workspace account. All Drive spreadsheets remain preserved.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={requestDisconnectWorkspace}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Disconnect Workspace
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Standalone Google Apps Script Deployment Guide */
              <div className="space-y-6">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
                    Standalone Google Apps Script Deployment &amp; Maintenance Guide
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Deploy these files at script.google.com to run THE MESS (MEAL 2027)
                    monthly email automation natively as a Google Apps Script Web App.
                  </p>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                  <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                    Deployment &amp; Testing Checklist
                  </div>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>
                      Open <span className="font-mono">script.google.com</span> and create a project
                      named <span className="font-mono">THE MESS — MEAL 2027</span>.
                    </li>
                    <li>
                      Copy each <span className="font-mono">.gs</span> and{' '}
                      <span className="font-mono">.html</span> file below into matching project
                      files.
                    </li>
                    <li>
                      Run <span className="font-mono">ensureMasterSpreadsheet_()</span> once and run{' '}
                      <span className="font-mono">installMonthlyAutoCloseTrigger()</span> to enable
                      automated monthly closing and private email dispatch.
                    </li>
                    <li>
                      Run <span className="font-mono">runMeal2027StatementSelfTests_()</span> to
                      verify individual statement math and privacy isolation assertions.
                    </li>
                  </ol>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {APPS_SCRIPT_BUNDLE.map((file) => (
                    <button
                      key={file.filename}
                      type="button"
                      onClick={() => setActiveGasFile(file.filename)}
                      className={`h-8 rounded-md px-2.5 font-mono text-[11px] font-medium ${
                        activeGasFile === file.filename
                          ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                          : 'border border-slate-200 bg-white text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {file.filename}
                    </button>
                  ))}
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between border-b border-slate-200 bg-[#F7F7F5] px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <span className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                        {activeGasEntry.filename}
                      </span>
                      <span className="ml-2 text-slate-500 dark:text-slate-400">
                        {activeGasEntry.description}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard
                            .writeText(activeGasEntry.content)
                            .catch(() => undefined);
                          setCopiedGas(true);
                          setTimeout(() => setCopiedGas(false), 1600);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        {copiedGas ? (
                          <Check className="h-3 w-3 text-[#0F766E]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const blob = new Blob([activeGasEntry.content], {
                            type: 'text/plain;charset=utf-8',
                          });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = activeGasEntry.filename;
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(url);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0B1324] px-2.5 text-[11px] font-semibold text-white dark:bg-[#0F766E]"
                      >
                        <Download className="h-3 w-3" /> Download
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-96 overflow-auto bg-[#0B1324] p-4 font-mono text-[11px] leading-relaxed text-slate-200">
                    {activeGasEntry.content}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab={confirmState?.targetTab || 'ADMIN'}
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
            setError(err instanceof Error ? err.message : 'Admin update failed.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
