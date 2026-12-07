export type UserRole = 'MASTER_ADMIN' | 'MEMBER';
export type MemberLifecycleState = 'ACTIVE' | 'SUSPENDED' | 'EXITED';
export type AccountStatus = 'ACTIVE' | 'INACTIVE' | 'UNCLAIMED' | 'LOCKED' | 'SUSPENDED' | 'EXITED';

export type NavSection =
  | 'overview'
  | 'deposits'
  | 'expenses'
  | 'meals'
  | 'schedule'
  | 'reports'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'admin_overview'
  | 'admin_members'
  | 'admin_credentials'
  | 'admin_permissions'
  | 'admin_verification'
  | 'admin_financial'
  | 'admin_closing'
  | 'admin_statements'
  | 'admin_backup'
  | 'admin_health'
  | 'admin_apps_script';

export type PermissionKey =
  | 'view_dashboard'
  | 'view_all_financials'
  | 'view_deposits'
  | 'add_own_deposits'
  | 'edit_own_deposits'
  | 'edit_others_deposits'
  | 'delete_deposits'
  | 'view_expenses'
  | 'add_expenses'
  | 'edit_expenses'
  | 'delete_expenses'
  | 'view_meals'
  | 'add_own_meals'
  | 'edit_own_meals'
  | 'edit_others_meals'
  | 'delete_meals'
  | 'change_own_schedule'
  | 'view_reports'
  | 'export_reports'
  | 'manage_members'
  | 'access_admin_settings';

export const PERMISSION_DEFINITIONS: Array<{
  key: PermissionKey;
  label: string;
  group:
    | 'Module Access'
    | 'Deposit Controls'
    | 'Expense Controls'
    | 'Meal & Schedule Controls'
    | 'Reports & Administration';
}> = [
  { key: 'view_dashboard', label: 'View dashboard', group: 'Module Access' },
  {
    key: 'view_all_financials',
    label: 'View all member financial records',
    group: 'Module Access',
  },
  { key: 'view_deposits', label: 'View deposits module', group: 'Deposit Controls' },
  { key: 'add_own_deposits', label: 'Add own deposits', group: 'Deposit Controls' },
  { key: 'edit_own_deposits', label: 'Edit own deposits', group: 'Deposit Controls' },
  { key: 'edit_others_deposits', label: 'Edit others’ deposits', group: 'Deposit Controls' },
  { key: 'delete_deposits', label: 'Delete deposits', group: 'Deposit Controls' },
  { key: 'view_expenses', label: 'View expenses module', group: 'Expense Controls' },
  { key: 'add_expenses', label: 'Add expenses', group: 'Expense Controls' },
  { key: 'edit_expenses', label: 'Edit expenses', group: 'Expense Controls' },
  { key: 'delete_expenses', label: 'Delete expenses', group: 'Expense Controls' },
  { key: 'view_meals', label: 'View meals module', group: 'Meal & Schedule Controls' },
  { key: 'add_own_meals', label: 'Add own meal records', group: 'Meal & Schedule Controls' },
  { key: 'edit_own_meals', label: 'Edit own meal records', group: 'Meal & Schedule Controls' },
  { key: 'edit_others_meals', label: 'Edit others’ meal records', group: 'Meal & Schedule Controls' },
  { key: 'delete_meals', label: 'Delete meal records', group: 'Meal & Schedule Controls' },
  {
    key: 'change_own_schedule',
    label: 'Change own meal schedule (Lunch/Dinner ON/OFF)',
    group: 'Meal & Schedule Controls',
  },
  { key: 'view_reports', label: 'View reports', group: 'Reports & Administration' },
  { key: 'export_reports', label: 'Export reports (PDF / CSV)', group: 'Reports & Administration' },
  { key: 'manage_members', label: 'Access member management', group: 'Reports & Administration' },
  { key: 'access_admin_settings', label: 'Access system settings', group: 'Reports & Administration' },
];

export type PermissionMap = Record<PermissionKey, boolean>;

export const DEFAULT_MEMBER_PERMISSIONS: PermissionMap = {
  view_dashboard: true,
  view_all_financials: true,
  view_deposits: true,
  add_own_deposits: false,
  edit_own_deposits: false,
  edit_others_deposits: false,
  delete_deposits: false,
  view_expenses: true,
  add_expenses: false,
  edit_expenses: false,
  delete_expenses: false,
  view_meals: true,
  add_own_meals: false,
  edit_own_meals: false,
  edit_others_meals: false,
  delete_meals: false,
  change_own_schedule: true,
  view_reports: true,
  export_reports: false,
  manage_members: false,
  access_admin_settings: false,
};

export const MASTER_ADMIN_PERMISSIONS: PermissionMap = PERMISSION_DEFINITIONS.reduce(
  (acc, item) => {
    acc[item.key] = true;
    return acc;
  },
  {} as PermissionMap
);

export const EXPENSE_CATEGORIES = [
  'Bazar',
  'Meat & Fish',
  'Vegetables',
  'Rice & Groceries',
  'Cooking Oil & Spices',
  'Gas & Utility',
  'Housekeeping',
  'Other',
] as const;

export const DATABASE_SHEETS = [
  'USERS',
  'MEMBERS',
  'DEPOSITS',
  'EXPENSES',
  'MEALS',
  'MEAL_STATUS',
  'PERMISSIONS',
  'SETTINGS',
  'ACTIVITY_LOG',
  'LOGIN_HISTORY',
  'ADJUSTMENTS',
  'MONTHLY_CLOSINGS',
  'EMAIL_LOG',
  'NOTIFICATIONS',
  'SYSTEM_HEALTH',
  'CASH_RECONCILIATION',
  'DAILY_CLOSINGS',
  'DISPUTE_REQUESTS',
] as const;

export type DatabaseSheetName = (typeof DATABASE_SHEETS)[number];

export type PaymentMethod =
  | 'CASH'
  | 'BKASH'
  | 'NAGAD'
  | 'ROCKET'
  | 'BANK_TRANSFER'
  | 'OTHER';

export const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'CASH', label: 'Cash' },
  { value: 'BKASH', label: 'bKash' },
  { value: 'NAGAD', label: 'Nagad' },
  { value: 'ROCKET', label: 'Rocket' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'OTHER', label: 'Other' },
];

export type TransactionStatus = 'APPROVED' | 'PENDING' | 'REJECTED' | 'VOID';
export type AdjustmentStatus = 'ACTIVE' | 'VOID';

export interface SheetHealth {
  name: DatabaseSheetName;
  exists: boolean;
  headers: string[];
  rowCount: number;
}

export interface MessSettings {
  brandName: string;
  currency: 'BDT';
  activeMonth: string; // YYYY-MM
  lunchCutoffTime: string; // HH:mm
  dinnerCutoffTime: string; // HH:mm
  lockTodayAfterCutoff: boolean;
  allowPastDateSchedule: boolean;
  allowFutureDateSchedule: boolean;
  maxFutureDays: number;
  sessionTtlMinutes: number;
  maxLoginAttempts: number;
  lockoutMinutes: number;
  excludedExpenseCategories: string[];
  carryForwardEnabled: boolean;
  autoCloseEnabled: boolean;
  autoCloseDay: number;
  autoCloseTime: string;
  statementBrandName: string;
  statementTagline: string;
  requireTransactionApproval: boolean;
  autoApproveAdminEntries: boolean;
  autoBackupEnabled: boolean;
  autoBackupTime: string; // HH:mm Asia/Dhaka
  lastAutoBackupDate: string; // YYYY-MM-DD
  lastBackupAt: string;
  lastBackupStatus: string;
  lastBackupFileId: string;
  dailyEmailQuota: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

export interface SpreadsheetInspection {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  sheets: Record<DatabaseSheetName, SheetHealth>;
  schemaComplete: boolean;
  hasAdminAccount: boolean;
  availableUsernames: string[];
  settings: MessSettings;
}

export interface MemberProfile {
  memberId: string;
  username: string;
  fullName: string;
  phone: string;
  email: string;
  roomOrUnit: string;
  role: UserRole;
  status: 'ACTIVE' | 'INACTIVE';
  lifecycleState: MemberLifecycleState;
  exitDate: string;
  finalBalance: number | null;
  settlementStatus: 'PAYABLE' | 'RECEIVABLE' | 'SETTLED' | '';
  joinedAt: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface DepositEntry {
  id: string;
  rowNumber: number;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  memberId: string;
  username: string;
  amount: number;
  description: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  paymentMethod: PaymentMethod;
  transactionRef: string;
  receiptFileId: string;
  receiptUrl: string;
  approvalStatus: TransactionStatus;
  reviewedBy: string;
  reviewedAt: string;
  reviewNote: string;
}

export interface ExpenseEntry {
  id: string;
  rowNumber: number;
  date: string;
  month: string;
  category: string;
  description: string;
  paidByMemberId: string;
  paidByUsername: string;
  amount: number;
  note: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  paymentMethod: PaymentMethod;
  transactionRef: string;
  receiptFileId: string;
  receiptUrl: string;
  approvalStatus: TransactionStatus;
  reviewedBy: string;
  reviewedAt: string;
  reviewNote: string;
}

export interface MealEntry {
  id: string;
  rowNumber: number;
  date: string;
  month: string;
  memberId: string;
  username: string;
  lunch: 0 | 1;
  dinner: 0 | 1;
  totalMeals: number; // lunch + dinner (0..2)
  note: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface MealScheduleEntry {
  id: string;
  rowNumber: number;
  date: string; // YYYY-MM-DD
  memberId: string;
  username: string;
  lunchOn: boolean;
  dinnerOn: boolean;
  overriddenByAdmin: boolean;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export type AdjustmentType =
  | 'OPENING_BALANCE'
  | 'CARRY_FORWARD'
  | 'CREDIT'
  | 'DEDUCTION'
  | 'CORRECTION';

export interface AdjustmentEntry {
  id: string;
  rowNumber: number;
  month: string; // YYYY-MM
  memberId: string;
  username: string;
  type: AdjustmentType;
  amount: number; // positive or negative signed BDT
  reason: string;
  sourceClosingId: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  status: AdjustmentStatus;
  voidReason: string;
  voidedBy: string;
  voidedAt: string;
}

export interface MemberStatementSnapshot {
  memberId: string;
  username: string;
  fullName: string;
  email: string;
  month: string;
  monthLabel: string;
  openingBalance?: number;
  previousBalance: number;
  totalDeposit: number;
  lunchCount: number;
  dinnerCount: number;
  totalMeals: number;
  teamTotalMeals: number;
  teamMealRate: number;
  mealCost: number;
  adjustments: number;
  currentMonthNet: number;
  closingBalance: number;
  settlementStatus: 'PAYABLE' | 'RECEIVABLE' | 'SETTLED';
  teamTotalDeposits: number;
  teamEligibleExpenses: number;
  teamExcludedExpenses: number;
  teamTotalLunch: number;
  teamTotalDinner: number;
  teamRemainingCash: number;
  closingDate: string;
}

export interface MonthlyClosingRecord {
  closingId: string;
  rowNumber: number;
  month: string;
  status: 'CLOSED' | 'REOPENED';
  mealRate: number;
  totalDeposits: number;
  totalEligibleExpenses: number;
  totalExcludedExpenses: number;
  totalMeals: number;
  totalLunch: number;
  totalDinner: number;
  remainingCash: number;
  snapshotJson: string;
  closedBy: string;
  closedAt: string;
  reopenedBy: string;
  reopenedAt: string;
  reopenReason: string;
}

export type EmailDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export interface EmailLogEntry {
  rowNumber: number;
  closingId: string;
  memberId: string;
  memberName: string;
  email: string;
  subject: string;
  sentAt: string;
  status: EmailDeliveryStatus;
  errorMessage: string;
  pdfFileId: string;
}

export interface NotificationEntry {
  id: string;
  rowNumber: number;
  targetUsername: string; // 'ALL' or username
  category: 'CLOSING' | 'FINANCIAL' | 'MEAL' | 'SECURITY' | 'SYSTEM';
  title: string;
  message: string;
  readBy: string[];
  createdBy: string;
  createdAt: string;
}

export interface MonthlyValidationResult {
  month: string;
  valid: boolean;
  alreadyClosed: boolean;
  errors: string[];
  warnings: string[];
  duplicateIds: string[];
  missingEmails: string[];
  previews: MemberStatementSnapshot[];
}

export interface MemberSummary {
  memberId: string;
  username: string;
  fullName: string;
  email: string;
  role: UserRole;
  accountStatus: AccountStatus;
  lifecycleState: MemberLifecycleState;
  exitDate: string;
  openingBalance: number;
  previousBalance: number;
  totalDeposit: number;
  lunchCount: number;
  dinnerCount: number;
  totalMeals: number;
  mealCost: number;
  adjustments: number;
  currentMonthNet: number;
  balance: number; // previousBalance + totalDeposit - mealCost + adjustments
  settlementStatus: 'PAYABLE' | 'RECEIVABLE' | 'SETTLED';
  expensePaid: number;
}

export interface DailySeriesPoint {
  date: string;
  lunchCount: number;
  dinnerCount: number;
  totalMeals: number;
  expense: number;
  deposit: number;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  percentage: number;
  includedInMealRate: boolean;
}

export interface TodayMealOverviewRow {
  username: string;
  fullName: string;
  todayLunchOn: boolean;
  todayDinnerOn: boolean;
  tomorrowLunchOn: boolean;
  tomorrowDinnerOn: boolean;
  todayActualLunch: 0 | 1 | null;
  todayActualDinner: 0 | 1 | null;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  module: string;
  action: string;
  recordId: string;
  details: string;
  outcome: string;
  oldValue?: string;
  newValue?: string;
}

export interface LoginHistoryEntry {
  id: string;
  timestamp: string;
  username: string;
  role: string;
  outcome: 'SUCCESS' | 'DENIED' | 'LOCKED' | 'LOGOUT' | 'RESET';
  reason: string;
  source: string;
}

export interface PublicUserAccount {
  userId: string;
  memberId: string;
  loginId: string;
  username: string;
  fullName: string;
  email: string;
  role: UserRole;
  status: AccountStatus;
  hasPassword: boolean;
  mustChangePassword: boolean;
  failedAttempts: number;
  lockedUntil: string;
  lastLoginAt: string;
  hasActiveResetToken: boolean;
  resetExpiresAt: string;
  updatedAt: string;
}

export interface AuthSessionUser {
  userId: string;
  memberId: string;
  loginId: string;
  username: string;
  fullName: string;
  role: UserRole;
  mustChangePassword: boolean;
  permissions: PermissionMap;
  expiresAt: number;
}

export interface CredentialConfirmation {
  memberId: string;
  memberName: string;
  username: string;
  loginId: string;
  temporaryPassword: string;
  actionType: 'CREATED' | 'PASSWORD_RESET';
}

export interface DatabaseBackupPayload {
  format: 'THE_MESS_BACKUP_V1' | 'MRINAL_MESS_BACKUP_V1';
  exportedAt: string;
  exportedBy: string;
  spreadsheetTitle: string;
  sheets: Record<DatabaseSheetName, string[][]>;
}

export interface MessDashboardData {
  inspection: SpreadsheetInspection;
  availableMonths: string[];
  selectedMonth: string; // 'YYYY-MM' or 'ALL'
  selectedMonthClosed: boolean;
  selectedMonthClosing: MonthlyClosingRecord | null;
  closedMonths: MonthlyClosingRecord[];
  todayDate: string;
  tomorrowDate: string;
  dhakaTimeHHMM: string;
  cutoffState: {
    lunchLockedForMembers: boolean;
    dinnerLockedForMembers: boolean;
    lunchCutoffTime: string;
    dinnerCutoffTime: string;
    lockTodayAfterCutoff: boolean;
  };
  kpis: {
    totalDeposits: number;
    totalExpenses: number;
    eligibleExpenses: number;
    excludedExpenses: number;
    remainingCash: number;
    totalMeals: number;
    totalLunch: number;
    totalDinner: number;
    mealRate: number;
    activeMembers: number;
    todayScheduledLunch: number;
    todayScheduledDinner: number;
    todayActualLunch: number;
    todayActualDinner: number;
  };
  pendingSummary: {
    depositAmount: number;
    depositCount: number;
    expenseAmount: number;
    expenseCount: number;
    rejectedDepositCount: number;
    rejectedExpenseCount: number;
    voidDepositCount: number;
    voidExpenseCount: number;
  };
  pendingApprovalsCount: number;
  members: MemberProfile[];
  memberSummaries: MemberSummary[];
  todayMealOverview: TodayMealOverviewRow[];
  deposits: DepositEntry[];
  expenses: ExpenseEntry[];
  meals: MealEntry[];
  mealSchedules: MealScheduleEntry[];
  adjustments: AdjustmentEntry[];
  notifications: NotificationEntry[];
  unreadNotificationCount: number;
  dailySeries: DailySeriesPoint[];
  categoryBreakdown: CategoryBreakdownItem[];
  recentActivity: ActivityLogEntry[];
  monthlyComparison: MonthComparisonRow[];
  dailyClosings: DailyClosingEntry[];
  cashReconciliations: CashReconciliationEntry[];
  disputes: DisputeRequestEntry[];
}

export interface CashReconciliationEntry {
  reconciliationId: string;
  rowNumber: number;
  date: string;
  month: string;
  recordedCash: number;
  physicalCash: number;
  difference: number;
  status: 'MATCHED' | 'OVERAGE' | 'SHORTAGE';
  explanation: string;
  countedBy: string;
  countedAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface DailyClosingEntry {
  dailyClosingId: string;
  rowNumber: number;
  date: string;
  month: string;
  totalDeposits: number;
  totalExpenses: number;
  totalLunch: number;
  totalDinner: number;
  totalMeals: number;
  closingCashSnapshot: number;
  status: 'CLOSED';
  notes: string;
  closedBy: string;
  closedAt: string;
}

export interface DailyClosingPreview {
  date: string;
  month: string;
  alreadyClosed: boolean;
  existingClosing: DailyClosingEntry | null;
  totalDeposits: number;
  depositCount: number;
  totalExpenses: number;
  expenseCount: number;
  totalLunch: number;
  totalDinner: number;
  totalMeals: number;
  closingCashSnapshot: number;
  pendingCount: number;
}

export type DisputeStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type DisputeTargetType = 'DEPOSIT' | 'EXPENSE' | 'MEAL' | 'ADJUSTMENT';

export interface DisputeRequestEntry {
  disputeId: string;
  rowNumber: number;
  month: string;
  targetRecordType: DisputeTargetType;
  targetRecordId: string;
  memberId: string;
  username: string;
  requestedAmountDelta: number;
  description: string;
  attachmentFileId: string;
  attachmentUrl: string;
  status: DisputeStatus;
  reviewedBy: string;
  reviewedAt: string;
  reviewNote: string;
  resolutionAdjustmentId: string;
  createdAt: string;
  updatedAt: string;
}

export interface MonthComparisonRow {
  month: string;
  monthLabel: string;
  status: 'OPEN' | 'CLOSED' | 'REOPENED';
  totalDeposits: number;
  totalExpenses: number;
  eligibleExpenses: number;
  excludedExpenses: number;
  totalLunch: number;
  totalDinner: number;
  totalMeals: number;
  mealRate: number;
  remainingCash: number;
  activeMembersCount: number;
}

export interface TransactionRecoveryTimeline {
  recordId: string;
  module: string;
  currentSnapshot: Record<string, unknown> | null;
  versions: ActivityLogEntry[];
}

export interface WorkspacePublicStatus {
  initialized: boolean;
  databaseCreated?: boolean;
  hasAdminAccount: boolean;
  spreadsheetTitle?: string;
  brandName: string;
  tagline?: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  ownerConnected: boolean;
}

export interface SystemHealthEvent {
  eventId: string;
  timestamp: string;
  source: string;
  component: string;
  status: 'OK' | 'WARNING' | 'ERROR';
  message: string;
  detailsJson: string;
  resolved: boolean;
}

export interface DriveBackupFileInfo {
  fileId: string;
  name: string;
  createdTime: string;
  sizeBytes: number;
  webViewLink: string;
}

export interface SheetCapacityInfo {
  name: DatabaseSheetName;
  exists: boolean;
  rowCount: number;
  columnCount: number;
  cellCount: number;
}

export interface SystemHealthSummary {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  emailQuota: {
    dailyLimit: number;
    sentToday: number;
    failedToday: number;
    skippedToday: number;
    remainingEstimate: number;
  };
  backupStatus: {
    autoBackupEnabled: boolean;
    autoBackupTime: string;
    lastAutoBackupDate: string;
    lastBackupAt: string;
    lastBackupStatus: string;
    lastBackupFileId: string;
    driveBackupCount: number;
  };
  sheetCapacity: {
    totalCells: number;
    maxSpreadsheetCells: number;
    utilizationPct: number;
    sheets: SheetCapacityInfo[];
  };
  recentErrors: SystemHealthEvent[];
  unresolvedErrorCount: number;
  recentEmailFailures: EmailLogEntry[];
}
