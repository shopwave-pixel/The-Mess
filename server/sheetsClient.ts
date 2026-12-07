import crypto from 'crypto';
import {
  handleLocalSheetsRequest,
  LOCAL_WORKSPACE_TOKEN,
} from './localWorkbook.ts';
import {
  DATABASE_SHEETS,
  DEFAULT_MEMBER_PERMISSIONS,
  MASTER_ADMIN_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  type AccountStatus,
  type ActivityLogEntry,
  type AdjustmentEntry,
  type AdjustmentStatus,
  type AdjustmentType,
  type CashReconciliationEntry,
  type CategoryBreakdownItem,
  type DailyClosingEntry,
  type DailySeriesPoint,
  type DatabaseBackupPayload,
  type DatabaseSheetName,
  type DepositEntry,
  type DisputeRequestEntry,
  type DisputeStatus,
  type DisputeTargetType,
  type EmailDeliveryStatus,
  type EmailLogEntry,
  type ExpenseEntry,
  type LoginHistoryEntry,
  type MealEntry,
  type MealScheduleEntry,
  type MemberLifecycleState,
  type MemberProfile,
  type MemberStatementSnapshot,
  type MemberSummary,
  type MessDashboardData,
  type MessSettings,
  type MonthComparisonRow,
  type MonthlyClosingRecord,
  type MonthlyValidationResult,
  type NotificationEntry,
  type PaymentMethod,
  type PermissionKey,
  type PermissionMap,
  type PublicUserAccount,
  type SheetCapacityInfo,
  type SheetHealth,
  type SpreadsheetInspection,
  type SystemHealthEvent,
  type TodayMealOverviewRow,
  type TransactionStatus,
  type UserRole,
} from '../src/types/mess.ts';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export class SheetsApiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

export function extractSpreadsheetId(rawInput: string): string | null {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (/^[a-zA-Z0-9-_]{15,120}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname !== 'docs.google.com') return null;
    const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,120})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function normalizeUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '');
}

export function parseNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw === null || raw === undefined) return 0;
  const cleaned = String(raw).replace(/[৳$,\s]/g, '').replace(/BDT|TK\.?/gi, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function quoteTab(tabTitle: string): string {
  return `'${tabTitle.replace(/'/g, "''")}'`;
}

export function generateId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function getDhakaClock(): { todayDate: string; tomorrowDate: string; dhakaTimeHHMM: string } {
  const now = new Date();
  const fmtDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const fmtTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const todayDate = fmtDate.format(now);
  const tomorrowDate = fmtDate.format(new Date(now.getTime() + 86400000));
  return { todayDate, tomorrowDate, dhakaTimeHHMM: fmtTime.format(now) };
}

export function defaultSettings(): MessSettings {
  const { todayDate } = getDhakaClock();
  return {
    brandName: 'THE MESS',
    currency: 'BDT',
    activeMonth: todayDate.slice(0, 7),
    lunchCutoffTime: '10:00',
    dinnerCutoffTime: '16:30',
    lockTodayAfterCutoff: true,
    allowPastDateSchedule: false,
    allowFutureDateSchedule: true,
    maxFutureDays: 30,
    sessionTtlMinutes: 480,
    maxLoginAttempts: 5,
    lockoutMinutes: 15,
    excludedExpenseCategories: [],
    carryForwardEnabled: true,
    autoCloseEnabled: true,
    autoCloseDay: 1,
    autoCloseTime: '09:00',
    statementBrandName: 'MEAL 2027',
    statementTagline: 'Smart Mess Management',
    requireTransactionApproval: false,
    autoApproveAdminEntries: true,
    autoBackupEnabled: true,
    autoBackupTime: '23:00',
    lastAutoBackupDate: '',
    lastBackupAt: '',
    lastBackupStatus: 'NEVER',
    lastBackupFileId: '',
    dailyEmailQuota: 100,
    maintenanceMode: false,
    maintenanceMessage:
      'System is undergoing scheduled maintenance by the Administrator. Please try again shortly.',
  };
}

export async function sheetsFetch<T>(
  googleToken: string,
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    try {
      return await handleLocalSheetsRequest<T>(path, options);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Local workspace storage error.';
      throw new SheetsApiError(msg, msg.includes('not found') ? 404 : 500);
    }
  }
  const res = await fetch(`${SHEETS_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${googleToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: { message: text } };
  }
  if (!res.ok) {
    throw new SheetsApiError(
      json?.error?.message || `Google Sheets API error (${res.status})`,
      res.status
    );
  }
  return json as T;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties: { title: string };
  sheets: Array<{ properties: { sheetId: number; title: string } }>;
}

export async function readValuesBatch(
  googleToken: string,
  spreadsheetId: string,
  ranges: string[]
): Promise<Record<string, string[][]>> {
  if (ranges.length === 0) return {};
  const qs = new URLSearchParams();
  ranges.forEach((r) => qs.append('ranges', r));
  const data = await sheetsFetch<{ valueRanges?: Array<{ range: string; values?: string[][] }> }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values:batchGet?${qs.toString()}`
  );
  const out: Record<string, string[][]> = {};
  (data.valueRanges || []).forEach((vr, idx) => {
    out[ranges[idx]] = vr.values || [];
  });
  return out;
}

export function buildSeedSheetRows(): Record<DatabaseSheetName, string[][]> {
  const now = new Date().toISOString();
  const s = defaultSettings();
  const permHeaders = ['username', ...PERMISSION_DEFINITIONS.map((p) => p.key)];

  return {
    USERS: [
      [
        'userId',
        'memberId',
        'username',
        'role',
        'status',
        'passwordHash',
        'mustChangePassword',
        'failedAttempts',
        'lockedUntil',
        'lastLoginAt',
        'resetTokenHash',
        'resetExpiresAt',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
        'loginId',
      ],
    ],
    MEMBERS: [
      [
        'memberId',
        'username',
        'fullName',
        'phone',
        'email',
        'roomOrUnit',
        'role',
        'status',
        'joinedAt',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
        'lifecycleState',
        'exitDate',
        'finalBalance',
        'settlementStatus',
      ],
    ],
    DEPOSITS: [
      [
        'depositId',
        'date',
        'month',
        'memberId',
        'username',
        'amount',
        'description',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
        'paymentMethod',
        'transactionRef',
        'receiptFileId',
        'receiptUrl',
        'approvalStatus',
        'reviewedBy',
        'reviewedAt',
        'reviewNote',
      ],
    ],
    EXPENSES: [
      [
        'expenseId',
        'date',
        'month',
        'category',
        'description',
        'paidByMemberId',
        'paidByUsername',
        'amount',
        'note',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
        'paymentMethod',
        'transactionRef',
        'receiptFileId',
        'receiptUrl',
        'approvalStatus',
        'reviewedBy',
        'reviewedAt',
        'reviewNote',
      ],
    ],
    MEALS: [
      [
        'mealId',
        'date',
        'month',
        'memberId',
        'username',
        'lunch',
        'dinner',
        'totalMeals',
        'note',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
      ],
    ],
    MEAL_STATUS: [
      [
        'scheduleId',
        'date',
        'memberId',
        'username',
        'lunchOn',
        'dinnerOn',
        'overriddenByAdmin',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
      ],
    ],
    PERMISSIONS: [permHeaders],
    SETTINGS: [
      ['key', 'value', 'updatedBy', 'updatedAt'],
      ['brandName', s.brandName, 'SYSTEM', now],
      ['currency', 'BDT', 'SYSTEM', now],
      ['activeMonth', s.activeMonth, 'SYSTEM', now],
      ['lunchCutoffTime', s.lunchCutoffTime, 'SYSTEM', now],
      ['dinnerCutoffTime', s.dinnerCutoffTime, 'SYSTEM', now],
      ['lockTodayAfterCutoff', String(s.lockTodayAfterCutoff), 'SYSTEM', now],
      ['allowPastDateSchedule', String(s.allowPastDateSchedule), 'SYSTEM', now],
      ['allowFutureDateSchedule', String(s.allowFutureDateSchedule), 'SYSTEM', now],
      ['maxFutureDays', String(s.maxFutureDays), 'SYSTEM', now],
      ['sessionTtlMinutes', String(s.sessionTtlMinutes), 'SYSTEM', now],
      ['maxLoginAttempts', String(s.maxLoginAttempts), 'SYSTEM', now],
      ['lockoutMinutes', String(s.lockoutMinutes), 'SYSTEM', now],
      ['excludedExpenseCategories', s.excludedExpenseCategories.join(','), 'SYSTEM', now],
      ['carryForwardEnabled', String(s.carryForwardEnabled), 'SYSTEM', now],
      ['autoCloseEnabled', String(s.autoCloseEnabled), 'SYSTEM', now],
      ['autoCloseDay', String(s.autoCloseDay), 'SYSTEM', now],
      ['autoCloseTime', s.autoCloseTime, 'SYSTEM', now],
      ['statementBrandName', s.statementBrandName, 'SYSTEM', now],
      ['statementTagline', s.statementTagline, 'SYSTEM', now],
      ['requireTransactionApproval', String(s.requireTransactionApproval), 'SYSTEM', now],
      ['autoApproveAdminEntries', String(s.autoApproveAdminEntries), 'SYSTEM', now],
      ['autoBackupEnabled', String(s.autoBackupEnabled), 'SYSTEM', now],
      ['autoBackupTime', s.autoBackupTime, 'SYSTEM', now],
      ['lastAutoBackupDate', s.lastAutoBackupDate, 'SYSTEM', now],
      ['lastBackupAt', s.lastBackupAt, 'SYSTEM', now],
      ['lastBackupStatus', s.lastBackupStatus, 'SYSTEM', now],
      ['lastBackupFileId', s.lastBackupFileId, 'SYSTEM', now],
      ['dailyEmailQuota', String(s.dailyEmailQuota), 'SYSTEM', now],
      ['maintenanceMode', String(s.maintenanceMode), 'SYSTEM', now],
      ['maintenanceMessage', s.maintenanceMessage, 'SYSTEM', now],
    ],
    ACTIVITY_LOG: [
      ['logId', 'timestamp', 'actor', 'module', 'action', 'recordId', 'details', 'outcome', 'oldValue', 'newValue'],
    ],
    LOGIN_HISTORY: [
      ['loginId', 'timestamp', 'username', 'role', 'outcome', 'reason', 'source'],
    ],
    ADJUSTMENTS: [
      [
        'adjustmentId',
        'month',
        'memberId',
        'username',
        'type',
        'amount',
        'reason',
        'sourceClosingId',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
        'status',
        'voidReason',
        'voidedBy',
        'voidedAt',
      ],
    ],
    MONTHLY_CLOSINGS: [
      ['closingId', 'month', 'status', 'mealRate', 'totalDeposits', 'totalEligibleExpenses', 'totalExcludedExpenses', 'totalMeals', 'totalLunch', 'totalDinner', 'remainingCash', 'snapshotJson', 'closedBy', 'closedAt', 'reopenedBy', 'reopenedAt', 'reopenReason'],
    ],
    EMAIL_LOG: [
      ['CLOSING_ID', 'MEMBER_ID', 'MEMBER_NAME', 'EMAIL', 'SUBJECT', 'SENT_AT', 'STATUS', 'ERROR_MESSAGE', 'PDF_FILE_ID'],
    ],
    NOTIFICATIONS: [
      ['notificationId', 'targetUsername', 'category', 'title', 'message', 'readByJson', 'createdBy', 'createdAt'],
    ],
    SYSTEM_HEALTH: [
      ['eventId', 'timestamp', 'source', 'component', 'status', 'message', 'detailsJson', 'resolved'],
    ],
    CASH_RECONCILIATION: [
      [
        'reconciliationId',
        'date',
        'month',
        'recordedCash',
        'physicalCash',
        'difference',
        'status',
        'explanation',
        'countedBy',
        'countedAt',
        'updatedBy',
        'updatedAt',
      ],
    ],
    DAILY_CLOSINGS: [
      [
        'dailyClosingId',
        'date',
        'month',
        'totalDeposits',
        'totalExpenses',
        'totalLunch',
        'totalDinner',
        'totalMeals',
        'closingCashSnapshot',
        'status',
        'notes',
        'closedBy',
        'closedAt',
      ],
    ],
    DISPUTE_REQUESTS: [
      [
        'disputeId',
        'month',
        'targetRecordType',
        'targetRecordId',
        'memberId',
        'username',
        'requestedAmountDelta',
        'description',
        'attachmentFileId',
        'attachmentUrl',
        'status',
        'reviewedBy',
        'reviewedAt',
        'reviewNote',
        'resolutionAdjustmentId',
        'createdAt',
        'updatedAt',
      ],
    ],
  };
}

/**
 * Automatically creates a brand-new database named "THE MESS — MEAL 2027 DATABASE"
 * containing all 18 normalized database sheets with frozen header rows.
 */
export async function createMasterSpreadsheet(googleToken: string): Promise<SpreadsheetInspection> {
  const created = await sheetsFetch<SpreadsheetMetadata>(googleToken, '', {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: 'THE MESS — MEAL 2027 DATABASE',
        locale: 'en_US',
        timeZone: 'Asia/Dhaka',
      },
      sheets: DATABASE_SHEETS.map((title) => ({
        properties: {
          title,
          gridProperties: { frozenRowCount: 1 },
        },
      })),
    }),
  });

  const spreadsheetId = created.spreadsheetId;
  const seedRows = buildSeedSheetRows();

  await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: DATABASE_SHEETS.map((sheetName) => ({
        range: `${quoteTab(sheetName)}!A1`,
        values: seedRows[sheetName],
      })),
    }),
  });

  return inspectSpreadsheet(googleToken, spreadsheetId);
}

/**
 * Ensures all 10 required tabs exist on an attached master database spreadsheet.
 */
export async function ensureMasterSchema(
  googleToken: string,
  spreadsheetId: string
): Promise<SpreadsheetInspection> {
  const current = await inspectSpreadsheet(googleToken, spreadsheetId);
  const seedRows = buildSeedSheetRows();
  const requests: any[] = [];
  const dataUpdates: Array<{ range: string; values: string[][] }> = [];

  for (const name of DATABASE_SHEETS) {
    if (!current.sheets[name].exists) {
      requests.push({
        addSheet: {
          properties: {
            title: name,
            gridProperties: { frozenRowCount: 1 },
          },
        },
      });
      dataUpdates.push({
        range: `${quoteTab(name)}!A1`,
        values: seedRows[name],
      });
    }
  }

  if (requests.length > 0) {
    await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });
    await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'RAW', data: dataUpdates }),
    });
  }

  // Upgrade existing sheet headers & missing SETTINGS rows cleanly without touching existing records
  const upgraded = await inspectSpreadsheet(googleToken, spreadsheetId);
  const upgradeWrites: Array<{ range: string; values: string[][] }> = [];
  const actHeaders = upgraded.sheets.ACTIVITY_LOG?.headers || [];
  if (actHeaders.length > 0 && actHeaders.length < 10) {
    upgradeWrites.push({
      range: `'ACTIVITY_LOG'!I1:J1`,
      values: [['oldValue', 'newValue']],
    });
  }
  const userHeaders = upgraded.sheets.USERS?.headers || [];
  if (userHeaders.length > 0 && userHeaders.length < 17) {
    upgradeWrites.push({
      range: `'USERS'!Q1`,
      values: [['loginId']],
    });
  }
  const depHeaders = upgraded.sheets.DEPOSITS?.headers || [];
  if (depHeaders.length > 0 && depHeaders.length < 19) {
    upgradeWrites.push({
      range: `'DEPOSITS'!L1:S1`,
      values: [['paymentMethod', 'transactionRef', 'receiptFileId', 'receiptUrl', 'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote']],
    });
  }
  const expHeaders = upgraded.sheets.EXPENSES?.headers || [];
  if (expHeaders.length > 0 && expHeaders.length < 21) {
    upgradeWrites.push({
      range: `'EXPENSES'!N1:U1`,
      values: [['paymentMethod', 'transactionRef', 'receiptFileId', 'receiptUrl', 'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote']],
    });
  }
  const adjHeaders = upgraded.sheets.ADJUSTMENTS?.headers || [];
  if (adjHeaders.length > 0 && adjHeaders.length < 16) {
    upgradeWrites.push({
      range: `'ADJUSTMENTS'!M1:P1`,
      values: [['status', 'voidReason', 'voidedBy', 'voidedAt']],
    });
  }
  const memHeaders = upgraded.sheets.MEMBERS?.headers || [];
  if (memHeaders.length > 0 && memHeaders.length < 17) {
    upgradeWrites.push({
      range: `'MEMBERS'!N1:Q1`,
      values: [['lifecycleState', 'exitDate', 'finalBalance', 'settlementStatus']],
    });
  }

  try {
    const settingsRes = await sheetsFetch<{ values?: string[][] }>(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'SETTINGS'!A1:D80`)}`
    );
    const existingRows = settingsRes.values || [];
    const existingKeys = new Set(existingRows.slice(1).map((r) => String(r[0] || '').trim()));
    const missingSettings = seedRows.SETTINGS.slice(1).filter((r) => !existingKeys.has(r[0]));
    if (missingSettings.length > 0) {
      const startRow = existingRows.length + 1;
      upgradeWrites.push({
        range: `'SETTINGS'!A${startRow}:D${startRow + missingSettings.length - 1}`,
        values: missingSettings,
      });
    }
  } catch {}

  if (upgradeWrites.length > 0) {
    await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'RAW', data: upgradeWrites }),
    });
    return inspectSpreadsheet(googleToken, spreadsheetId);
  }

  return upgraded;
}

function parseSettings(rows: string[][]): MessSettings {
  const s = defaultSettings();
  for (let i = 1; i < rows.length; i++) {
    const k = String(rows[i]?.[0] || '').trim();
    const v = String(rows[i]?.[1] || '').trim();
    if (!k) continue;
    if (k === 'brandName' && v) s.brandName = v;
    if (k === 'activeMonth' && /^\d{4}-\d{2}$/.test(v)) s.activeMonth = v;
    if (k === 'lunchCutoffTime' && /^\d{2}:\d{2}$/.test(v)) s.lunchCutoffTime = v;
    if (k === 'dinnerCutoffTime' && /^\d{2}:\d{2}$/.test(v)) s.dinnerCutoffTime = v;
    if (k === 'lockTodayAfterCutoff' && v) s.lockTodayAfterCutoff = v.toLowerCase() === 'true';
    if (k === 'allowPastDateSchedule' && v) s.allowPastDateSchedule = v.toLowerCase() === 'true';
    if (k === 'allowFutureDateSchedule' && v) s.allowFutureDateSchedule = v.toLowerCase() === 'true';
    if (k === 'maxFutureDays' && v) s.maxFutureDays = Math.max(1, Number(v) || 30);
    if (k === 'sessionTtlMinutes' && v) s.sessionTtlMinutes = Math.max(15, Number(v) || 480);
    if (k === 'maxLoginAttempts' && v) s.maxLoginAttempts = Math.max(3, Number(v) || 5);
    if (k === 'lockoutMinutes' && v) s.lockoutMinutes = Math.max(5, Number(v) || 15);
    if (k === 'excludedExpenseCategories') {
      s.excludedExpenseCategories = v
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
    }
    if (k === 'carryForwardEnabled' && v) s.carryForwardEnabled = v.toLowerCase() === 'true';
    if (k === 'autoCloseEnabled' && v) s.autoCloseEnabled = v.toLowerCase() === 'true';
    if (k === 'autoCloseDay' && v) s.autoCloseDay = Math.min(28, Math.max(1, Number(v) || 1));
    if (k === 'autoCloseTime' && /^\d{2}:\d{2}$/.test(v)) s.autoCloseTime = v;
    if (k === 'statementBrandName' && v) s.statementBrandName = v;
    if (k === 'statementTagline' && v) s.statementTagline = v;
    if (k === 'requireTransactionApproval' && v) {
      s.requireTransactionApproval = v.toLowerCase() === 'true';
    }
    if (k === 'autoApproveAdminEntries' && v) {
      s.autoApproveAdminEntries = v.toLowerCase() === 'true';
    }
    if (k === 'autoBackupEnabled' && v) s.autoBackupEnabled = v.toLowerCase() === 'true';
    if (k === 'autoBackupTime' && /^\d{2}:\d{2}$/.test(v)) s.autoBackupTime = v;
    if (k === 'lastAutoBackupDate') s.lastAutoBackupDate = v;
    if (k === 'lastBackupAt') s.lastBackupAt = v;
    if (k === 'lastBackupStatus' && v) s.lastBackupStatus = v;
    if (k === 'lastBackupFileId') s.lastBackupFileId = v;
    if (k === 'dailyEmailQuota' && v) s.dailyEmailQuota = Math.max(10, Number(v) || 100);
    if (k === 'maintenanceMode' && v) s.maintenanceMode = v.toLowerCase() === 'true';
    if (k === 'maintenanceMessage' && v) s.maintenanceMessage = v;
  }
  return s;
}

export interface StoredUserRecord {
  rowNumber: number;
  userId: string;
  memberId: string;
  loginId: string;
  username: string;
  role: UserRole;
  status: AccountStatus;
  passwordHash: string;
  mustChangePassword: boolean;
  failedAttempts: number;
  lockedUntil: string;
  lastLoginAt: string;
  resetTokenHash: string;
  resetExpiresAt: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export function parseUsers(rows: string[][]): StoredUserRecord[] {
  if (rows.length <= 1) return [];
  const out: StoredUserRecord[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const username = normalizeUsername(r[2]);
    if (!username) continue;
    const roleRaw = String(r[3] || '').trim().toUpperCase();
    const role: UserRole =
      roleRaw === 'MASTER_ADMIN' || username === 'MRINAL' ? 'MASTER_ADMIN' : 'MEMBER';
    const statusRaw = String(r[4] || '').trim().toUpperCase();
    const passwordHash = String(r[5] || '').trim();
    const mustChangePassword = String(r[6] || '').trim().toLowerCase() === 'true';
    const failedAttempts = Number(r[7] || 0) || 0;
    const lockedUntil = String(r[8] || '').trim();
    const lastLoginAt = String(r[9] || '').trim();
    const resetTokenHash = String(r[10] || '').trim();
    const resetExpiresAt = String(r[11] || '').trim();
    const loginId = String(r[16] || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');

    let status: AccountStatus = 'UNCLAIMED';
    if (role !== 'MASTER_ADMIN' && statusRaw === 'INACTIVE') {
      status = 'INACTIVE';
    } else if (lockedUntil && new Date(lockedUntil).getTime() > Date.now()) {
      status = 'LOCKED';
    } else if (passwordHash.startsWith('scrypt:')) {
      status = 'ACTIVE';
    }

    out.push({
      rowNumber: i + 1,
      userId: String(r[0] || `USR-${i}`),
      memberId: String(r[1] || ''),
      loginId,
      username,
      role,
      status,
      passwordHash,
      mustChangePassword,
      failedAttempts,
      lockedUntil,
      lastLoginAt,
      resetTokenHash,
      resetExpiresAt,
      createdBy: String(r[12] || 'SYSTEM'),
      createdAt: String(r[13] || ''),
      updatedBy: String(r[14] || ''),
      updatedAt: String(r[15] || ''),
    });
  }
  return out;
}

export function parseMembers(rows: string[][]): (MemberProfile & { rowNumber: number })[] {
  if (rows.length <= 1) return [];
  const out: (MemberProfile & { rowNumber: number })[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const username = normalizeUsername(r[1]);
    if (!username) continue;
    const roleRaw = String(r[6] || '').trim().toUpperCase();
    const role: UserRole =
      roleRaw === 'MASTER_ADMIN' || username === 'MRINAL' ? 'MASTER_ADMIN' : 'MEMBER';
    const statusRaw = String(r[7] || '').trim().toUpperCase();
    const rawLifecycle = String(r[13] || '').trim().toUpperCase();
    let lifecycleState: MemberLifecycleState = 'ACTIVE';
    if (role !== 'MASTER_ADMIN') {
      if (rawLifecycle === 'EXITED') lifecycleState = 'EXITED';
      else if (rawLifecycle === 'SUSPENDED' || (!rawLifecycle && statusRaw === 'INACTIVE')) {
        lifecycleState = 'SUSPENDED';
      }
    }
    const status: 'ACTIVE' | 'INACTIVE' =
      role === 'MASTER_ADMIN'
        ? 'ACTIVE'
        : lifecycleState !== 'ACTIVE' || statusRaw === 'INACTIVE'
        ? 'INACTIVE'
        : 'ACTIVE';
    const rawFinalBal = String(r[15] || '').trim();
    const finalBalance = rawFinalBal !== '' ? parseNumber(rawFinalBal) : null;
    const settRaw = String(r[16] || '').trim().toUpperCase();
    const settlementStatus: MemberProfile['settlementStatus'] =
      settRaw === 'PAYABLE' || settRaw === 'RECEIVABLE' || settRaw === 'SETTLED' ? settRaw : '';

    out.push({
      rowNumber: i + 1,
      memberId: String(r[0] || `MEM-${i}`),
      username,
      fullName: String(r[2] || username),
      phone: String(r[3] || ''),
      email: String(r[4] || ''),
      roomOrUnit: String(r[5] || ''),
      role,
      status,
      lifecycleState,
      exitDate: String(r[14] || '').trim(),
      finalBalance,
      settlementStatus,
      joinedAt: String(r[8] || ''),
      createdBy: String(r[9] || 'SYSTEM'),
      createdAt: String(r[10] || ''),
      updatedBy: String(r[11] || ''),
      updatedAt: String(r[12] || ''),
    });
  }
  return out;
}

export async function inspectSpreadsheet(
  googleToken: string,
  spreadsheetId: string
): Promise<SpreadsheetInspection> {
  const meta = await sheetsFetch<SpreadsheetMetadata>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title)`
  );

  const byUpper = new Map<string, string>();
  (meta.sheets || []).forEach((s) => {
    byUpper.set(s.properties.title.trim().toUpperCase(), s.properties.title);
  });

  const ranges: string[] = [];
  const rangeByName = new Map<DatabaseSheetName, string>();
  for (const name of DATABASE_SHEETS) {
    const actual = byUpper.get(name);
    if (actual) {
      const rng = `${quoteTab(actual)}!A1:Z`;
      ranges.push(rng);
      rangeByName.set(name, rng);
    }
  }

  const batch = await readValuesBatch(googleToken, spreadsheetId, ranges);
  const rowsOf = (name: DatabaseSheetName) => {
    const r = rangeByName.get(name);
    return r ? batch[r] || [] : [];
  };

  const sheets = {} as Record<DatabaseSheetName, SheetHealth>;
  for (const name of DATABASE_SHEETS) {
    const exists = byUpper.has(name);
    const rows = rowsOf(name);
    sheets[name] = {
      name,
      exists,
      headers: (rows[0] || []).map((c) => String(c || '').trim()),
      rowCount: Math.max(0, rows.length - 1),
    };
  }

  const users = parseUsers(rowsOf('USERS'));
  const members = parseMembers(rowsOf('MEMBERS'));
  const adminAccount = users.find((u) => u.role === 'MASTER_ADMIN' && u.passwordHash.startsWith('scrypt:'));
  const hasAdminAccount = Boolean(adminAccount);
  const schemaComplete = DATABASE_SHEETS.every((n) => sheets[n].exists);

  const usernameSet = new Set<string>();
  members.forEach((m) => usernameSet.add(m.username));
  users.forEach((u) => usernameSet.add(u.username));

  return {
    spreadsheetId,
    spreadsheetTitle: meta.properties?.title || 'THE MESS — MEAL 2027 DATABASE',
    spreadsheetUrl:
      meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
    sheets,
    schemaComplete,
    hasAdminAccount,
    availableUsernames: Array.from(usernameSet),
    settings: parseSettings(rowsOf('SETTINGS')),
  };
}

export async function readUsers(googleToken: string, spreadsheetId: string): Promise<StoredUserRecord[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'USERS'!A1:Q`)}`
  );
  return parseUsers(res.values || []);
}

export async function readMembers(
  googleToken: string,
  spreadsheetId: string
): Promise<(MemberProfile & { rowNumber: number })[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MEMBERS'!A1:Q`)}`
  );
  return parseMembers(res.values || []);
}

export async function upsertUserRecord(
  googleToken: string,
  spreadsheetId: string,
  rec: Omit<StoredUserRecord, 'rowNumber'>,
  existingRowNumber?: number
): Promise<void> {
  const values = [
    [
      rec.userId,
      rec.memberId,
      rec.username,
      rec.role,
      rec.status,
      rec.passwordHash,
      String(Boolean(rec.mustChangePassword)),
      String(rec.failedAttempts || 0),
      rec.lockedUntil || '',
      rec.lastLoginAt || '',
      rec.resetTokenHash || '',
      rec.resetExpiresAt || '',
      rec.createdBy || 'SYSTEM',
      rec.createdAt || new Date().toISOString(),
      rec.updatedBy || 'SYSTEM',
      rec.updatedAt || new Date().toISOString(),
      rec.loginId || '',
    ],
  ];

  if (existingRowNumber && existingRowNumber >= 2) {
    const range = `'USERS'!A${existingRowNumber}:Q${existingRowNumber}`;
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      { method: 'PUT', body: JSON.stringify({ values }) }
    );
  } else {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'USERS'!A:Q`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: 'POST', body: JSON.stringify({ values }) }
    );
  }
}

export async function upsertMemberProfile(
  googleToken: string,
  spreadsheetId: string,
  rec: Omit<MemberProfile, 'rowNumber'>,
  existingRowNumber?: number
): Promise<void> {
  const lifecycleState: MemberLifecycleState =
    rec.role === 'MASTER_ADMIN' || rec.username === 'MRINAL'
      ? 'ACTIVE'
      : rec.lifecycleState || (rec.status === 'INACTIVE' ? 'SUSPENDED' : 'ACTIVE');
  const values = [
    [
      rec.memberId,
      rec.username,
      rec.fullName,
      rec.phone,
      rec.email,
      rec.roomOrUnit,
      rec.role,
      rec.status,
      rec.joinedAt,
      rec.createdBy,
      rec.createdAt,
      rec.updatedBy,
      rec.updatedAt,
      lifecycleState,
      rec.exitDate || '',
      rec.finalBalance !== null && rec.finalBalance !== undefined ? String(rec.finalBalance) : '',
      rec.settlementStatus || '',
    ],
  ];
  if (existingRowNumber && existingRowNumber >= 2) {
    const range = `'MEMBERS'!A${existingRowNumber}:Q${existingRowNumber}`;
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      { method: 'PUT', body: JSON.stringify({ values }) }
    );
  } else {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MEMBERS'!A:Q`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: 'POST', body: JSON.stringify({ values }) }
    );
  }
}

export async function readAllPermissions(
  googleToken: string,
  spreadsheetId: string
): Promise<Record<string, PermissionMap>> {
  const map: Record<string, PermissionMap> = {};
  try {
    const [permRes, users] = await Promise.all([
      sheetsFetch<{ values?: string[][] }>(
        googleToken,
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'PERMISSIONS'!A1:Z`)}`
      ),
      readUsers(googleToken, spreadsheetId).catch(() => []),
    ]);
    const masterUsernames = new Set(
      users.filter((u) => u.role === 'MASTER_ADMIN').map((u) => u.username)
    );
    masterUsernames.forEach((uname) => {
      map[uname] = { ...MASTER_ADMIN_PERMISSIONS };
    });

    const rows = permRes.values || [];
    if (rows.length <= 1) return map;
    const headers = rows[0].map((h) => String(h || '').trim());
    for (let r = 1; r < rows.length; r++) {
      const uname = normalizeUsername(rows[r]?.[0]);
      if (!uname) continue;
      if (masterUsernames.has(uname) || uname === 'MRINAL') {
        map[uname] = { ...MASTER_ADMIN_PERMISSIONS };
        continue;
      }
      const p: PermissionMap = { ...DEFAULT_MEMBER_PERMISSIONS };
      for (let c = 1; c < headers.length; c++) {
        const key = headers[c] as PermissionKey;
        if (key in p) {
          p[key] = String(rows[r]?.[c] || '').trim().toLowerCase() === 'true';
        }
      }
      map[uname] = p;
    }
  } catch {}
  return map;
}

export async function saveMemberPermissions(
  googleToken: string,
  spreadsheetId: string,
  targetUsername: string,
  updates: Partial<PermissionMap>
): Promise<PermissionMap> {
  const uname = normalizeUsername(targetUsername);
  const [members, users, allPerms] = await Promise.all([
    readMembers(googleToken, spreadsheetId),
    readUsers(googleToken, spreadsheetId).catch(() => []),
    readAllPermissions(googleToken, spreadsheetId),
  ]);
  const masterSet = new Set(
    [
      ...users.filter((u) => u.role === 'MASTER_ADMIN').map((u) => u.username),
      ...members.filter((m) => m.role === 'MASTER_ADMIN').map((m) => m.username),
    ].filter(Boolean)
  );
  if (uname === 'MRINAL' || masterSet.has(uname)) {
    throw new SheetsApiError('Administrator privileges cannot be modified.', 403);
  }

  const current = allPerms[uname] || { ...DEFAULT_MEMBER_PERMISSIONS };
  const updated: PermissionMap = { ...current };
  PERMISSION_DEFINITIONS.forEach((def) => {
    if (def.key in updates) updated[def.key] = Boolean(updates[def.key]);
  });

  const names = Array.from(new Set([...masterSet, ...members.map((m) => m.username), uname]));

  const headers = ['username', ...PERMISSION_DEFINITIONS.map((p) => p.key)];
  const rows = [
    headers,
    ...names.map((name) => {
      const permObj =
        masterSet.has(name) || name === 'MRINAL'
          ? MASTER_ADMIN_PERMISSIONS
          : name === uname
          ? updated
          : allPerms[name] || DEFAULT_MEMBER_PERMISSIONS;
      return [name, ...PERMISSION_DEFINITIONS.map((p) => (permObj[p.key] ? 'TRUE' : 'FALSE'))];
    }),
  ];

  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'PERMISSIONS'!A1`)}?valueInputOption=RAW`,
    { method: 'PUT', body: JSON.stringify({ values: rows }) }
  );
  return updated;
}

export async function appendActivityLog(
  googleToken: string,
  spreadsheetId: string,
  entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>
): Promise<void> {
  try {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'ACTIVITY_LOG'!A:J`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({
          values: [
            [
              generateId('LOG'),
              new Date().toISOString(),
              entry.actor,
              entry.module,
              entry.action,
              entry.recordId || '',
              entry.details,
              entry.outcome,
              entry.oldValue || '',
              entry.newValue || '',
            ],
          ],
        }),
      }
    );
  } catch {}
}

export async function appendLoginHistory(
  googleToken: string,
  spreadsheetId: string,
  entry: Omit<LoginHistoryEntry, 'id' | 'timestamp' | 'source'>
): Promise<void> {
  try {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'LOGIN_HISTORY'!A:G`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({
          values: [
            [
              generateId('LGN'),
              new Date().toISOString(),
              entry.username,
              entry.role,
              entry.outcome,
              entry.reason,
              'WEB_APP',
            ],
          ],
        }),
      }
    );
  } catch {}
}

export async function readLogsAndHistory(
  googleToken: string,
  spreadsheetId: string
): Promise<{ activityLogs: ActivityLogEntry[]; loginHistory: LoginHistoryEntry[] }> {
  const batch = await readValuesBatch(googleToken, spreadsheetId, [
    `'ACTIVITY_LOG'!A1:J500`,
    `'LOGIN_HISTORY'!A1:G500`,
  ]);
  const actRows = batch[`'ACTIVITY_LOG'!A1:J500`] || [];
  const logRows = batch[`'LOGIN_HISTORY'!A1:G500`] || [];

  const activityLogs: ActivityLogEntry[] = actRows
    .slice(1)
    .filter((r) => r && r[0])
    .map((r) => ({
      id: String(r[0]),
      timestamp: String(r[1] || ''),
      actor: String(r[2] || ''),
      module: String(r[3] || ''),
      action: String(r[4] || ''),
      recordId: String(r[5] || ''),
      details: String(r[6] || ''),
      outcome: String(r[7] || ''),
      oldValue: String(r[8] || ''),
      newValue: String(r[9] || ''),
    }))
    .reverse();

  const loginHistory: LoginHistoryEntry[] = logRows
    .slice(1)
    .filter((r) => r && r[0])
    .map((r) => ({
      id: String(r[0]),
      timestamp: String(r[1] || ''),
      username: String(r[2] || ''),
      role: String(r[3] || ''),
      outcome: (String(r[4] || 'SUCCESS').toUpperCase() as LoginHistoryEntry['outcome']) || 'SUCCESS',
      reason: String(r[5] || ''),
      source: String(r[6] || 'WEB_APP'),
    }))
    .reverse();

  return { activityLogs, loginHistory };
}

export async function saveSettings(
  googleToken: string,
  spreadsheetId: string,
  settings: MessSettings,
  actor: string
): Promise<void> {
  const now = new Date().toISOString();
  const rows = [
    ['key', 'value', 'updatedBy', 'updatedAt'],
    ['brandName', settings.brandName, actor, now],
    ['currency', 'BDT', actor, now],
    ['activeMonth', settings.activeMonth, actor, now],
    ['lunchCutoffTime', settings.lunchCutoffTime, actor, now],
    ['dinnerCutoffTime', settings.dinnerCutoffTime, actor, now],
    ['lockTodayAfterCutoff', String(Boolean(settings.lockTodayAfterCutoff)), actor, now],
    ['allowPastDateSchedule', String(Boolean(settings.allowPastDateSchedule)), actor, now],
    ['allowFutureDateSchedule', String(Boolean(settings.allowFutureDateSchedule)), actor, now],
    ['maxFutureDays', String(settings.maxFutureDays), actor, now],
    ['sessionTtlMinutes', String(settings.sessionTtlMinutes), actor, now],
    ['maxLoginAttempts', String(settings.maxLoginAttempts), actor, now],
    ['lockoutMinutes', String(settings.lockoutMinutes), actor, now],
    ['excludedExpenseCategories', (settings.excludedExpenseCategories || []).join(','), actor, now],
    ['carryForwardEnabled', String(Boolean(settings.carryForwardEnabled)), actor, now],
    ['autoCloseEnabled', String(Boolean(settings.autoCloseEnabled)), actor, now],
    ['autoCloseDay', String(settings.autoCloseDay || 1), actor, now],
    ['autoCloseTime', settings.autoCloseTime || '09:00', actor, now],
    ['statementBrandName', settings.statementBrandName || 'MEAL 2027', actor, now],
    ['statementTagline', settings.statementTagline || 'Smart Mess Management', actor, now],
    ['requireTransactionApproval', String(Boolean(settings.requireTransactionApproval)), actor, now],
    ['autoApproveAdminEntries', String(Boolean(settings.autoApproveAdminEntries)), actor, now],
    ['autoBackupEnabled', String(Boolean(settings.autoBackupEnabled)), actor, now],
    ['autoBackupTime', settings.autoBackupTime || '23:00', actor, now],
    ['lastAutoBackupDate', settings.lastAutoBackupDate || '', actor, now],
    ['lastBackupAt', settings.lastBackupAt || '', actor, now],
    ['lastBackupStatus', settings.lastBackupStatus || 'NEVER', actor, now],
    ['lastBackupFileId', settings.lastBackupFileId || '', actor, now],
    ['dailyEmailQuota', String(settings.dailyEmailQuota || 100), actor, now],
    ['maintenanceMode', String(Boolean(settings.maintenanceMode)), actor, now],
    [
      'maintenanceMessage',
      settings.maintenanceMessage ||
        'System is undergoing scheduled maintenance by the Administrator. Please try again shortly.',
      actor,
      now,
    ],
  ];
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'SETTINGS'!A1:D${rows.length}`)}?valueInputOption=RAW`,
    { method: 'PUT', body: JSON.stringify({ values: rows }) }
  );
}

async function getSheetNumericId(
  googleToken: string,
  spreadsheetId: string,
  sheetTitle: DatabaseSheetName
): Promise<number> {
  const meta = await sheetsFetch<SpreadsheetMetadata>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`
  );
  const found = (meta.sheets || []).find(
    (s) => s.properties.title.trim().toUpperCase() === sheetTitle
  );
  if (!found) {
    throw new SheetsApiError(`Sheet ${sheetTitle} not found.`, 404);
  }
  return found.properties.sheetId;
}

export async function deleteRowByNumber(
  googleToken: string,
  spreadsheetId: string,
  sheetTitle: DatabaseSheetName,
  rowNumber: number
): Promise<void> {
  const sheetId = await getSheetNumericId(googleToken, spreadsheetId, sheetTitle);
  await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: rowNumber - 1,
              endIndex: rowNumber,
            },
          },
        },
      ],
    }),
  });
}

function parsePaymentMethod(raw: unknown): PaymentMethod {
  const up = String(raw || '').trim().toUpperCase();
  if (
    up === 'CASH' ||
    up === 'BKASH' ||
    up === 'NAGAD' ||
    up === 'ROCKET' ||
    up === 'BANK_TRANSFER' ||
    up === 'OTHER'
  ) {
    return up;
  }
  return 'CASH';
}

function parseTxStatus(raw: unknown): TransactionStatus {
  const up = String(raw || '').trim().toUpperCase();
  if (up === 'APPROVED' || up === 'PENDING' || up === 'REJECTED' || up === 'VOID') {
    return up;
  }
  return 'APPROVED';
}

function parseAdjStatus(raw: unknown): AdjustmentStatus {
  return String(raw || '').trim().toUpperCase() === 'VOID' ? 'VOID' : 'ACTIVE';
}

export async function readAllMessData(
  googleToken: string,
  spreadsheetId: string,
  monthFilter: string,
  viewerUsername = '__SYSTEM_ADMIN__'
): Promise<MessDashboardData> {
  const inspection = await inspectSpreadsheet(googleToken, spreadsheetId);
  const ranges = [
    `'USERS'!A1:Q`,
    `'MEMBERS'!A1:Q`,
    `'DEPOSITS'!A1:S`,
    `'EXPENSES'!A1:U`,
    `'MEALS'!A1:M`,
    `'MEAL_STATUS'!A1:K`,
    `'ACTIVITY_LOG'!A1:J250`,
    `'ADJUSTMENTS'!A1:P`,
    `'MONTHLY_CLOSINGS'!A1:Q`,
    `'NOTIFICATIONS'!A1:H200`,
    `'CASH_RECONCILIATION'!A1:L`,
    `'DAILY_CLOSINGS'!A1:M`,
    `'DISPUTE_REQUESTS'!A1:Q`,
  ];
  const batch = await readValuesBatch(googleToken, spreadsheetId, ranges);

  const users = parseUsers(batch[ranges[0]] || []);
  const members = parseMembers(batch[ranges[1]] || []).map(({ rowNumber: _rn, ...m }) => m);
  const depRows = batch[ranges[2]] || [];
  const expRows = batch[ranges[3]] || [];
  const mealRows = batch[ranges[4]] || [];
  const schedRows = batch[ranges[5]] || [];
  const actRows = batch[ranges[6]] || [];
  const adjRows = batch[ranges[7]] || [];
  const closingRows = batch[ranges[8]] || [];
  const notifRows = batch[ranges[9]] || [];
  const reconRows = batch[ranges[10]] || [];
  const dailyCloseRows = batch[ranges[11]] || [];
  const disputeRows = batch[ranges[12]] || [];

  const deposits: DepositEntry[] = depRows
    .slice(1)
    .map((r, idx): DepositEntry | null => {
      const date = String(r[1] || '').trim();
      const username = normalizeUsername(r[4]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !username) return null;
      return {
        id: String(r[0]),
        rowNumber: idx + 2,
        date,
        month: String(r[2] || date.slice(0, 7)),
        memberId: String(r[3] || ''),
        username,
        amount: parseNumber(r[5]),
        description: String(r[6] || ''),
        createdBy: String(r[7] || ''),
        createdAt: String(r[8] || ''),
        updatedBy: String(r[9] || ''),
        updatedAt: String(r[10] || ''),
        paymentMethod: parsePaymentMethod(r[11]),
        transactionRef: String(r[12] || ''),
        receiptFileId: String(r[13] || ''),
        receiptUrl: String(r[14] || ''),
        approvalStatus: parseTxStatus(r[15]),
        reviewedBy: String(r[16] || ''),
        reviewedAt: String(r[17] || ''),
        reviewNote: String(r[18] || ''),
      };
    })
    .filter((x): x is DepositEntry => x !== null);

  const expenses: ExpenseEntry[] = expRows
    .slice(1)
    .map((r, idx): ExpenseEntry | null => {
      const date = String(r[1] || '').trim();
      const paidByUsername = normalizeUsername(r[6]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !paidByUsername) return null;
      return {
        id: String(r[0]),
        rowNumber: idx + 2,
        date,
        month: String(r[2] || date.slice(0, 7)),
        category: String(r[3] || 'Bazar'),
        description: String(r[4] || ''),
        paidByMemberId: String(r[5] || ''),
        paidByUsername,
        amount: parseNumber(r[7]),
        note: String(r[8] || ''),
        createdBy: String(r[9] || ''),
        createdAt: String(r[10] || ''),
        updatedBy: String(r[11] || ''),
        updatedAt: String(r[12] || ''),
        paymentMethod: parsePaymentMethod(r[13]),
        transactionRef: String(r[14] || ''),
        receiptFileId: String(r[15] || ''),
        receiptUrl: String(r[16] || ''),
        approvalStatus: parseTxStatus(r[17]),
        reviewedBy: String(r[18] || ''),
        reviewedAt: String(r[19] || ''),
        reviewNote: String(r[20] || ''),
      };
    })
    .filter((x): x is ExpenseEntry => x !== null);

  const meals: MealEntry[] = mealRows
    .slice(1)
    .map((r, idx): MealEntry | null => {
      const date = String(r[1] || '').trim();
      const username = normalizeUsername(r[4]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !username) return null;
      const lunch: 0 | 1 = Number(r[5]) === 1 ? 1 : 0;
      const dinner: 0 | 1 = Number(r[6]) === 1 ? 1 : 0;
      return {
        id: String(r[0]),
        rowNumber: idx + 2,
        date,
        month: String(r[2] || date.slice(0, 7)),
        memberId: String(r[3] || ''),
        username,
        lunch,
        dinner,
        totalMeals: lunch + dinner,
        note: String(r[8] || ''),
        createdBy: String(r[9] || ''),
        createdAt: String(r[10] || ''),
        updatedBy: String(r[11] || ''),
        updatedAt: String(r[12] || ''),
      };
    })
    .filter((x): x is MealEntry => x !== null);

  const mealSchedules: MealScheduleEntry[] = schedRows
    .slice(1)
    .map((r, idx): MealScheduleEntry | null => {
      const date = String(r[1] || '').trim();
      const username = normalizeUsername(r[3]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !username) return null;
      return {
        id: String(r[0]),
        rowNumber: idx + 2,
        date,
        memberId: String(r[2] || ''),
        username,
        lunchOn: String(r[4] || '').toUpperCase() === 'TRUE',
        dinnerOn: String(r[5] || '').toUpperCase() === 'TRUE',
        overriddenByAdmin: String(r[6] || '').toUpperCase() === 'TRUE',
        createdBy: String(r[7] || ''),
        createdAt: String(r[8] || ''),
        updatedBy: String(r[9] || ''),
        updatedAt: String(r[10] || ''),
      };
    })
    .filter((x): x is MealScheduleEntry => x !== null);

  const adjustments: AdjustmentEntry[] = adjRows
    .slice(1)
    .map((r, idx): AdjustmentEntry | null => {
      const month = String(r[1] || '').trim();
      const username = normalizeUsername(r[3]);
      if (!/^\d{4}-\d{2}$/.test(month) || !username) return null;
      return {
        id: String(r[0]),
        rowNumber: idx + 2,
        month,
        memberId: String(r[2] || ''),
        username,
        type: (String(r[4] || 'CORRECTION').toUpperCase() as AdjustmentType) || 'CORRECTION',
        amount: parseNumber(r[5]),
        reason: String(r[6] || ''),
        sourceClosingId: String(r[7] || ''),
        createdBy: String(r[8] || ''),
        createdAt: String(r[9] || ''),
        updatedBy: String(r[10] || ''),
        updatedAt: String(r[11] || ''),
        status: parseAdjStatus(r[12]),
        voidReason: String(r[13] || ''),
        voidedBy: String(r[14] || ''),
        voidedAt: String(r[15] || ''),
      };
    })
    .filter((x): x is AdjustmentEntry => x !== null);

  const closings: MonthlyClosingRecord[] = closingRows
    .slice(1)
    .map((r, idx): MonthlyClosingRecord | null => {
      const month = String(r[1] || '').trim();
      if (!/^\d{4}-\d{2}$/.test(month) || !r[0]) return null;
      return {
        closingId: String(r[0]),
        rowNumber: idx + 2,
        month,
        status: String(r[2] || '').toUpperCase() === 'REOPENED' ? 'REOPENED' : 'CLOSED',
        mealRate: parseNumber(r[3]),
        totalDeposits: parseNumber(r[4]),
        totalEligibleExpenses: parseNumber(r[5]),
        totalExcludedExpenses: parseNumber(r[6]),
        totalMeals: parseNumber(r[7]),
        totalLunch: parseNumber(r[8]),
        totalDinner: parseNumber(r[9]),
        remainingCash: parseNumber(r[10]),
        snapshotJson: String(r[11] || '[]'),
        closedBy: String(r[12] || ''),
        closedAt: String(r[13] || ''),
        reopenedBy: String(r[14] || ''),
        reopenedAt: String(r[15] || ''),
        reopenReason: String(r[16] || ''),
      };
    })
    .filter((x): x is MonthlyClosingRecord => x !== null);

  const notifications: NotificationEntry[] = notifRows
    .slice(1)
    .map((r, idx): NotificationEntry | null => {
      if (!r || !r[0]) return null;
      let readBy: string[] = [];
      try {
        const parsed = JSON.parse(String(r[5] || '[]'));
        if (Array.isArray(parsed)) readBy = parsed.map((x) => String(x));
      } catch {}
      const target = String(r[1] || 'ALL').toUpperCase();
      if (target !== 'ALL' && target !== viewerUsername) return null;
      return {
        id: String(r[0]),
        rowNumber: idx + 2,
        targetUsername: target,
        category: (String(r[2] || 'SYSTEM').toUpperCase() as NotificationEntry['category']) || 'SYSTEM',
        title: String(r[3] || ''),
        message: String(r[4] || ''),
        readBy,
        createdBy: String(r[6] || ''),
        createdAt: String(r[7] || ''),
      };
    })
    .filter((x): x is NotificationEntry => x !== null)
    .reverse()
    .slice(0, 40);

  const recentActivity: ActivityLogEntry[] = actRows
    .slice(1)
    .filter((r) => r && r[0])
    .map((r) => ({
      id: String(r[0]),
      timestamp: String(r[1] || ''),
      actor: String(r[2] || ''),
      module: String(r[3] || ''),
      action: String(r[4] || ''),
      recordId: String(r[5] || ''),
      details: String(r[6] || ''),
      outcome: String(r[7] || ''),
      oldValue: String(r[8] || ''),
      newValue: String(r[9] || ''),
    }))
    .reverse()
    .slice(0, 25);

  const cashReconciliations: CashReconciliationEntry[] = reconRows
    .slice(1)
    .map((r, idx): CashReconciliationEntry | null => {
      if (!r || !r[0]) return null;
      const diff = parseNumber(r[5]);
      const stRaw = String(r[6] || '').trim().toUpperCase();
      const status: CashReconciliationEntry['status'] =
        stRaw === 'OVERAGE' || stRaw === 'SHORTAGE' || stRaw === 'MATCHED'
          ? stRaw
          : Math.abs(diff) < 0.01
          ? 'MATCHED'
          : diff > 0
          ? 'OVERAGE'
          : 'SHORTAGE';
      return {
        reconciliationId: String(r[0]),
        rowNumber: idx + 2,
        date: String(r[1] || ''),
        month: String(r[2] || String(r[1] || '').slice(0, 7)),
        recordedCash: parseNumber(r[3]),
        physicalCash: parseNumber(r[4]),
        difference: diff,
        status,
        explanation: String(r[7] || ''),
        countedBy: String(r[8] || ''),
        countedAt: String(r[9] || ''),
        updatedBy: String(r[10] || ''),
        updatedAt: String(r[11] || ''),
      };
    })
    .filter((x): x is CashReconciliationEntry => x !== null)
    .sort((a, b) => b.date.localeCompare(a.date));

  const dailyClosings: DailyClosingEntry[] = dailyCloseRows
    .slice(1)
    .map((r, idx): DailyClosingEntry | null => {
      if (!r || !r[0]) return null;
      return {
        dailyClosingId: String(r[0]),
        rowNumber: idx + 2,
        date: String(r[1] || ''),
        month: String(r[2] || String(r[1] || '').slice(0, 7)),
        totalDeposits: parseNumber(r[3]),
        totalExpenses: parseNumber(r[4]),
        totalLunch: parseNumber(r[5]),
        totalDinner: parseNumber(r[6]),
        totalMeals: parseNumber(r[7]),
        closingCashSnapshot: parseNumber(r[8]),
        status: 'CLOSED',
        notes: String(r[10] || ''),
        closedBy: String(r[11] || ''),
        closedAt: String(r[12] || ''),
      };
    })
    .filter((x): x is DailyClosingEntry => x !== null)
    .sort((a, b) => b.date.localeCompare(a.date));

  const disputes: DisputeRequestEntry[] = disputeRows
    .slice(1)
    .map((r, idx): DisputeRequestEntry | null => {
      if (!r || !r[0]) return null;
      const typeRaw = String(r[2] || 'DEPOSIT').trim().toUpperCase();
      const targetRecordType: DisputeTargetType =
        typeRaw === 'EXPENSE' || typeRaw === 'MEAL' || typeRaw === 'ADJUSTMENT' ? typeRaw : 'DEPOSIT';
      const stRaw = String(r[10] || 'PENDING').trim().toUpperCase();
      const status: DisputeStatus =
        stRaw === 'APPROVED' || stRaw === 'REJECTED' ? stRaw : 'PENDING';
      const username = normalizeUsername(r[5]);
      const isViewerAdmin =
        viewerUsername === '__SYSTEM_ADMIN__' ||
        viewerUsername === 'MRINAL' ||
        users.some((u) => u.username === viewerUsername && u.role === 'MASTER_ADMIN');
      if (!isViewerAdmin && username !== viewerUsername) return null;
      return {
        disputeId: String(r[0]),
        rowNumber: idx + 2,
        month: String(r[1] || ''),
        targetRecordType,
        targetRecordId: String(r[3] || ''),
        memberId: String(r[4] || ''),
        username,
        requestedAmountDelta: parseNumber(r[6]),
        description: String(r[7] || ''),
        attachmentFileId: String(r[8] || ''),
        attachmentUrl: String(r[9] || ''),
        status,
        reviewedBy: String(r[11] || ''),
        reviewedAt: String(r[12] || ''),
        reviewNote: String(r[13] || ''),
        resolutionAdjustmentId: String(r[14] || ''),
        createdAt: String(r[15] || ''),
        updatedAt: String(r[16] || ''),
      };
    })
    .filter((x): x is DisputeRequestEntry => x !== null)
    .reverse();

  const monthSet = new Set<string>([inspection.settings.activeMonth]);
  deposits.forEach((d) => monthSet.add(d.month));
  expenses.forEach((e) => monthSet.add(e.month));
  meals.forEach((m) => monthSet.add(m.month));
  adjustments.forEach((a) => monthSet.add(a.month));
  closings.forEach((c) => monthSet.add(c.month));
  const availableMonths = Array.from(monthSet).filter(Boolean).sort().reverse();

  const selectedMonth = monthFilter || inspection.settings.activeMonth || 'ALL';
  const matches = (m: string) => selectedMonth === 'ALL' || m === selectedMonth;
  const fDeposits = deposits.filter((d) => matches(d.month));
  const fExpenses = expenses.filter((e) => matches(e.month));
  const fMeals = meals.filter((m) => matches(m.month));
  const fAdjustments = adjustments.filter((a) => matches(a.month));

  // Financial math strictly uses APPROVED deposits/expenses & ACTIVE adjustments
  const approvedDeposits = fDeposits.filter((d) => d.approvalStatus === 'APPROVED');
  const approvedExpenses = fExpenses.filter((e) => e.approvalStatus === 'APPROVED');
  const activeAdjustments = fAdjustments.filter((a) => a.status !== 'VOID');

  const excludedSet = new Set(
    (inspection.settings.excludedExpenseCategories || []).map((c) => c.toLowerCase())
  );

  const totalDeposits = approvedDeposits.reduce((acc, d) => acc + d.amount, 0);
  const totalExpenses = approvedExpenses.reduce((acc, e) => acc + e.amount, 0);
  const eligibleExpenses = approvedExpenses
    .filter((e) => !excludedSet.has(e.category.toLowerCase()))
    .reduce((acc, e) => acc + e.amount, 0);
  const excludedExpenses = totalExpenses - eligibleExpenses;
  const totalLunch = fMeals.reduce((acc, m) => acc + m.lunch, 0);
  const totalDinner = fMeals.reduce((acc, m) => acc + m.dinner, 0);
  const totalMeals = totalLunch + totalDinner;
  const mealRate = totalMeals > 0 ? eligibleExpenses / totalMeals : 0;
  const remainingCash = totalDeposits - totalExpenses;

  const pendingDeposits = fDeposits.filter((d) => d.approvalStatus === 'PENDING');
  const pendingExpenses = fExpenses.filter((e) => e.approvalStatus === 'PENDING');
  const pendingSummary = {
    depositAmount: pendingDeposits.reduce((acc, d) => acc + d.amount, 0),
    depositCount: pendingDeposits.length,
    expenseAmount: pendingExpenses.reduce((acc, e) => acc + e.amount, 0),
    expenseCount: pendingExpenses.length,
    rejectedDepositCount: fDeposits.filter((d) => d.approvalStatus === 'REJECTED').length,
    rejectedExpenseCount: fExpenses.filter((e) => e.approvalStatus === 'REJECTED').length,
    voidDepositCount: fDeposits.filter((d) => d.approvalStatus === 'VOID').length,
    voidExpenseCount: fExpenses.filter((e) => e.approvalStatus === 'VOID').length,
  };
  const pendingApprovalsCount =
    deposits.filter((d) => d.approvalStatus === 'PENDING').length +
    expenses.filter((e) => e.approvalStatus === 'PENDING').length;

  const getMemberConfiguredOpeningBalance = (uname: string): number =>
    adjustments
      .filter((a) => a.username === uname && a.status !== 'VOID' && a.type === 'OPENING_BALANCE')
      .reduce((acc, a) => acc + a.amount, 0);

  // Determine previous carried-forward + immutable opening balance cleanly per member without double-counting
  const computePreviousBalance = (uname: string): number => {
    const totalOpening = getMemberConfiguredOpeningBalance(uname);
    if (selectedMonth === 'ALL') {
      return totalOpening;
    }

    const selectedOpening = activeAdjustments
      .filter((a) => a.username === uname && a.type === 'OPENING_BALANCE')
      .reduce((acc, a) => acc + a.amount, 0);

    if (!inspection.settings.carryForwardEnabled) {
      return selectedOpening;
    }

    const explicitCarry = activeAdjustments
      .filter((a) => a.username === uname && a.type === 'CARRY_FORWARD')
      .reduce((acc, a) => acc + a.amount, 0);

    // Check the latest prior CLOSED snapshot chronologically before selectedMonth
    const priorClosed = closings
      .filter((c) => c.status === 'CLOSED' && c.month < selectedMonth)
      .sort((a, b) => b.month.localeCompare(a.month))[0];
    const postClosingCorrections = priorClosed
      ? adjustments
          .filter(
            (a) =>
              a.status !== 'VOID' &&
              a.month === priorClosed.month &&
              a.username === uname &&
              a.type === 'CORRECTION' &&
              a.sourceClosingId === priorClosed.closingId
          )
          .reduce((acc, a) => acc + a.amount, 0)
      : 0;

    let priorBase = 0;
    const allPriorMonths = Array.from(
      new Set([
        ...deposits.map((d) => d.month),
        ...expenses.map((e) => e.month),
        ...meals.map((m) => m.month),
        ...adjustments.map((a) => a.month),
      ])
    )
      .filter((m) => m && m < selectedMonth)
      .sort();

    let afterClosedMonths = allPriorMonths;
    if (explicitCarry !== 0) {
      priorBase = explicitCarry + postClosingCorrections;
      afterClosedMonths = priorClosed ? allPriorMonths.filter((pm) => pm > priorClosed.month) : [];
    } else if (priorClosed) {
      try {
        const snaps = JSON.parse(priorClosed.snapshotJson) as MemberStatementSnapshot[];
        const found = snaps.find((s) => s.username === uname);
        if (found && Number.isFinite(found.closingBalance)) {
          priorBase = found.closingBalance + postClosingCorrections;
          afterClosedMonths = allPriorMonths.filter((pm) => pm > priorClosed.month);
        }
      } catch {}
    }

    let running = priorBase;
    for (const pm of afterClosedMonths) {
      const pDep = deposits
        .filter((d) => d.month === pm && d.username === uname && d.approvalStatus === 'APPROVED')
        .reduce((s, d) => s + d.amount, 0);
      const pEligExp = expenses
        .filter(
          (e) =>
            e.month === pm &&
            e.approvalStatus === 'APPROVED' &&
            !excludedSet.has(e.category.toLowerCase())
        )
        .reduce((s, e) => s + e.amount, 0);
      const pAllMeals = meals.filter((m) => m.month === pm);
      const pTotMeals = pAllMeals.reduce((s, m) => s + m.totalMeals, 0);
      const pRate = pTotMeals > 0 ? pEligExp / pTotMeals : 0;
      const pMemMeals = pAllMeals
        .filter((m) => m.username === uname)
        .reduce((s, m) => s + m.totalMeals, 0);
      const pAdj = adjustments
        .filter(
          (a) =>
            a.month === pm &&
            a.username === uname &&
            a.status !== 'VOID' &&
            a.type !== 'CARRY_FORWARD'
        )
        .reduce((s, a) => s + a.amount, 0);
      running += pDep - pMemMeals * pRate + pAdj;
    }
    return running + selectedOpening;
  };

  const memberSummaries: MemberSummary[] = members.map((m) => {
    const userRec = users.find((u) => u.username === m.username);
    const totalDep = approvedDeposits
      .filter((d) => d.username === m.username)
      .reduce((acc, d) => acc + d.amount, 0);
    const mMeals = fMeals.filter((x) => x.username === m.username);
    const lunchCount = mMeals.reduce((acc, x) => acc + x.lunch, 0);
    const dinnerCount = mMeals.reduce((acc, x) => acc + x.dinner, 0);
    const totalM = lunchCount + dinnerCount;
    const mealCost = totalM * mealRate;
    const openingBalance = getMemberConfiguredOpeningBalance(m.username);
    const previousBalance = computePreviousBalance(m.username);
    const memberAdjs = activeAdjustments
      .filter(
        (a) =>
          a.username === m.username &&
          a.type !== 'CARRY_FORWARD' &&
          a.type !== 'OPENING_BALANCE'
      )
      .reduce((acc, a) => acc + a.amount, 0);
    const currentMonthNet = totalDep - mealCost + memberAdjs;
    const balance = previousBalance + currentMonthNet;
    const settlementStatus: MemberSummary['settlementStatus'] =
      Math.abs(balance) < 0.01 ? 'SETTLED' : balance > 0 ? 'RECEIVABLE' : 'PAYABLE';
    const expensePaid = approvedExpenses
      .filter((e) => e.paidByUsername === m.username)
      .reduce((acc, e) => acc + e.amount, 0);

    let accountStatus: AccountStatus =
      userRec?.status || (m.status === 'INACTIVE' ? 'INACTIVE' : 'UNCLAIMED');
    if (m.lifecycleState === 'EXITED') accountStatus = 'EXITED';
    else if (m.lifecycleState === 'SUSPENDED') accountStatus = 'SUSPENDED';

    return {
      memberId: m.memberId,
      username: m.username,
      fullName: m.fullName,
      email: m.email || '',
      role: m.role,
      accountStatus,
      lifecycleState: m.lifecycleState,
      exitDate: m.exitDate || '',
      openingBalance,
      previousBalance,
      totalDeposit: totalDep,
      lunchCount,
      dinnerCount,
      totalMeals: totalM,
      mealCost,
      adjustments: memberAdjs,
      currentMonthNet,
      balance,
      settlementStatus,
      expensePaid,
    };
  });

  const { todayDate, tomorrowDate, dhakaTimeHHMM } = getDhakaClock();
  const lockToday = inspection.settings.lockTodayAfterCutoff;
  const lunchLockedForMembers = lockToday && dhakaTimeHHMM >= inspection.settings.lunchCutoffTime;
  const dinnerLockedForMembers = lockToday && dhakaTimeHHMM >= inspection.settings.dinnerCutoffTime;

  const todayMeals = meals.filter((m) => m.date === todayDate);
  const todaySchedules = mealSchedules.filter((s) => s.date === todayDate);

  const todayMealOverview: TodayMealOverviewRow[] = members
    .filter((m) => m.lifecycleState === 'ACTIVE')
    .map((m) => {
      const ts = todaySchedules.find((s) => s.username === m.username);
      const tms = mealSchedules.find((s) => s.date === tomorrowDate && s.username === m.username);
      const ta = todayMeals.find((x) => x.username === m.username);
      return {
        username: m.username,
        fullName: m.fullName,
        todayLunchOn: ts ? ts.lunchOn : false,
        todayDinnerOn: ts ? ts.dinnerOn : false,
        tomorrowLunchOn: tms ? tms.lunchOn : false,
        tomorrowDinnerOn: tms ? tms.dinnerOn : false,
        todayActualLunch: ta ? ta.lunch : null,
        todayActualDinner: ta ? ta.dinner : null,
      };
    });

  const dailyMap = new Map<string, DailySeriesPoint>();
  const ensurePt = (date: string) => {
    let pt = dailyMap.get(date);
    if (!pt) {
      pt = { date, lunchCount: 0, dinnerCount: 0, totalMeals: 0, expense: 0, deposit: 0 };
      dailyMap.set(date, pt);
    }
    return pt;
  };
  fMeals.forEach((m) => {
    const p = ensurePt(m.date);
    p.lunchCount += m.lunch;
    p.dinnerCount += m.dinner;
    p.totalMeals += m.totalMeals;
  });
  approvedExpenses.forEach((e) => {
    ensurePt(e.date).expense += e.amount;
  });
  approvedDeposits.forEach((d) => {
    ensurePt(d.date).deposit += d.amount;
  });

  const catSums = new Map<string, number>();
  approvedExpenses.forEach((e) => {
    catSums.set(e.category, (catSums.get(e.category) || 0) + e.amount);
  });
  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(catSums.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      percentage: totalExpenses > 0 ? (amount / totalExpenses) * 100 : 0,
      includedInMealRate: !excludedSet.has(category.toLowerCase()),
    }))
    .sort((a, b) => b.amount - a.amount);

  const monthlyComparison: MonthComparisonRow[] = availableMonths.map((mCode) => {
    const mDep = deposits
      .filter((d) => d.month === mCode && d.approvalStatus === 'APPROVED')
      .reduce((acc, d) => acc + d.amount, 0);
    const mExpList = expenses.filter((e) => e.month === mCode && e.approvalStatus === 'APPROVED');
    const mTotExp = mExpList.reduce((acc, e) => acc + e.amount, 0);
    const mEligExp = mExpList
      .filter((e) => !excludedSet.has(e.category.toLowerCase()))
      .reduce((acc, e) => acc + e.amount, 0);
    const mMealsList = meals.filter((m) => m.month === mCode);
    const mLunch = mMealsList.reduce((acc, m) => acc + m.lunch, 0);
    const mDinner = mMealsList.reduce((acc, m) => acc + m.dinner, 0);
    const mTotalMeals = mLunch + mDinner;
    const mClosing = closings
      .filter((c) => c.month === mCode)
      .sort((a, b) => b.rowNumber - a.rowNumber)[0];
    const [yy, mm] = mCode.split('-').map(Number);
    const monthLabel =
      yy && mm
        ? new Date(yy, mm - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
        : mCode;
    return {
      month: mCode,
      monthLabel,
      status: mClosing ? mClosing.status : 'OPEN',
      totalDeposits: mDep,
      totalExpenses: mTotExp,
      eligibleExpenses: mEligExp,
      excludedExpenses: mTotExp - mEligExp,
      totalLunch: mLunch,
      totalDinner: mDinner,
      totalMeals: mTotalMeals,
      mealRate: mTotalMeals > 0 ? mEligExp / mTotalMeals : 0,
      remainingCash: mDep - mTotExp,
      activeMembersCount: members.filter(
        (mem) =>
          mem.lifecycleState === 'ACTIVE' ||
          deposits.some((d) => d.month === mCode && d.username === mem.username) ||
          mMealsList.some((ml) => ml.username === mem.username)
      ).length,
    };
  });

  const closedMonths = closings.filter((c) => c.status === 'CLOSED');
  const selectedMonthClosing =
    selectedMonth === 'ALL'
      ? null
      : closings
          .filter((c) => c.month === selectedMonth)
          .sort((a, b) => b.rowNumber - a.rowNumber)[0] || null;
  const selectedMonthClosed = Boolean(selectedMonthClosing && selectedMonthClosing.status === 'CLOSED');

  return {
    inspection,
    availableMonths,
    selectedMonth,
    selectedMonthClosed,
    selectedMonthClosing,
    closedMonths,
    todayDate,
    tomorrowDate,
    dhakaTimeHHMM,
    cutoffState: {
      lunchLockedForMembers,
      dinnerLockedForMembers,
      lunchCutoffTime: inspection.settings.lunchCutoffTime,
      dinnerCutoffTime: inspection.settings.dinnerCutoffTime,
      lockTodayAfterCutoff: lockToday,
    },
    kpis: {
      totalDeposits,
      totalExpenses,
      eligibleExpenses,
      excludedExpenses,
      remainingCash,
      totalMeals,
      totalLunch,
      totalDinner,
      mealRate,
      activeMembers: members.filter((m) => m.lifecycleState === 'ACTIVE' && m.status === 'ACTIVE').length,
      todayScheduledLunch: todaySchedules.filter((s) => s.lunchOn).length,
      todayScheduledDinner: todaySchedules.filter((s) => s.dinnerOn).length,
      todayActualLunch: todayMeals.reduce((acc, m) => acc + m.lunch, 0),
      todayActualDinner: todayMeals.reduce((acc, m) => acc + m.dinner, 0),
    },
    pendingSummary,
    pendingApprovalsCount,
    members,
    memberSummaries,
    todayMealOverview,
    deposits: fDeposits.sort((a, b) => b.date.localeCompare(a.date)),
    expenses: fExpenses.sort((a, b) => b.date.localeCompare(a.date)),
    meals: fMeals.sort((a, b) => b.date.localeCompare(a.date)),
    mealSchedules: mealSchedules.sort((a, b) => b.date.localeCompare(a.date)),
    adjustments: fAdjustments,
    notifications,
    unreadNotificationCount: notifications.filter((n) => !n.readBy.includes(viewerUsername)).length,
    dailySeries: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    categoryBreakdown,
    recentActivity,
    monthlyComparison,
    dailyClosings,
    cashReconciliations,
    disputes,
  };
}

export async function addDepositRecord(
  googleToken: string,
  spreadsheetId: string,
  input: {
    date: string;
    memberId: string;
    username: string;
    amount: number;
    description: string;
    paymentMethod: PaymentMethod;
    transactionRef: string;
    receiptFileId: string;
    receiptUrl: string;
    approvalStatus: TransactionStatus;
    reviewedBy?: string;
    reviewedAt?: string;
    reviewNote?: string;
    actor: string;
  }
): Promise<string> {
  const id = generateId('DEP');
  const now = new Date().toISOString();
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'DEPOSITS'!A:S`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({
        values: [
          [
            id,
            input.date,
            input.date.slice(0, 7),
            input.memberId,
            input.username,
            String(input.amount),
            input.description,
            input.actor,
            now,
            input.actor,
            now,
            input.paymentMethod,
            input.transactionRef,
            input.receiptFileId,
            input.receiptUrl,
            input.approvalStatus,
            input.reviewedBy || '',
            input.reviewedAt || '',
            input.reviewNote || '',
          ],
        ],
      }),
    }
  );
  return id;
}

export async function updateDepositRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: DepositEntry,
  input: {
    date: string;
    memberId: string;
    username: string;
    amount: number;
    description: string;
    paymentMethod: PaymentMethod;
    transactionRef: string;
    receiptFileId: string;
    receiptUrl: string;
    approvalStatus: TransactionStatus;
    reviewedBy: string;
    reviewedAt: string;
    reviewNote: string;
    actor: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  const range = `'DEPOSITS'!A${existing.rowNumber}:S${existing.rowNumber}`;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [
          [
            existing.id,
            input.date,
            input.date.slice(0, 7),
            input.memberId,
            input.username,
            String(input.amount),
            input.description,
            existing.createdBy,
            existing.createdAt,
            input.actor,
            now,
            input.paymentMethod,
            input.transactionRef,
            input.receiptFileId,
            input.receiptUrl,
            input.approvalStatus,
            input.reviewedBy,
            input.reviewedAt,
            input.reviewNote,
          ],
        ],
      }),
    }
  );
}

export async function reviewDepositRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: DepositEntry,
  input: { status: TransactionStatus; reviewer: string; note: string }
): Promise<void> {
  const now = new Date().toISOString();
  const range = `'DEPOSITS'!J${existing.rowNumber}:S${existing.rowNumber}`;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [
          [
            input.reviewer,
            now,
            existing.paymentMethod,
            existing.transactionRef,
            existing.receiptFileId,
            existing.receiptUrl,
            input.status,
            input.reviewer,
            now,
            input.note,
          ],
        ],
      }),
    }
  );
}

export async function addExpenseRecord(
  googleToken: string,
  spreadsheetId: string,
  input: {
    date: string;
    category: string;
    description: string;
    paidByMemberId: string;
    paidByUsername: string;
    amount: number;
    note: string;
    paymentMethod: PaymentMethod;
    transactionRef: string;
    receiptFileId: string;
    receiptUrl: string;
    approvalStatus: TransactionStatus;
    reviewedBy?: string;
    reviewedAt?: string;
    reviewNote?: string;
    actor: string;
  }
): Promise<string> {
  const id = generateId('EXP');
  const now = new Date().toISOString();
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'EXPENSES'!A:U`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({
        values: [
          [
            id,
            input.date,
            input.date.slice(0, 7),
            input.category,
            input.description,
            input.paidByMemberId,
            input.paidByUsername,
            String(input.amount),
            input.note,
            input.actor,
            now,
            input.actor,
            now,
            input.paymentMethod,
            input.transactionRef,
            input.receiptFileId,
            input.receiptUrl,
            input.approvalStatus,
            input.reviewedBy || '',
            input.reviewedAt || '',
            input.reviewNote || '',
          ],
        ],
      }),
    }
  );
  return id;
}

export async function updateExpenseRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: ExpenseEntry,
  input: {
    date: string;
    category: string;
    description: string;
    paidByMemberId: string;
    paidByUsername: string;
    amount: number;
    note: string;
    paymentMethod: PaymentMethod;
    transactionRef: string;
    receiptFileId: string;
    receiptUrl: string;
    approvalStatus: TransactionStatus;
    reviewedBy: string;
    reviewedAt: string;
    reviewNote: string;
    actor: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  const range = `'EXPENSES'!A${existing.rowNumber}:U${existing.rowNumber}`;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [
          [
            existing.id,
            input.date,
            input.date.slice(0, 7),
            input.category,
            input.description,
            input.paidByMemberId,
            input.paidByUsername,
            String(input.amount),
            input.note,
            existing.createdBy,
            existing.createdAt,
            input.actor,
            now,
            input.paymentMethod,
            input.transactionRef,
            input.receiptFileId,
            input.receiptUrl,
            input.approvalStatus,
            input.reviewedBy,
            input.reviewedAt,
            input.reviewNote,
          ],
        ],
      }),
    }
  );
}

export async function reviewExpenseRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: ExpenseEntry,
  input: { status: TransactionStatus; reviewer: string; note: string }
): Promise<void> {
  const now = new Date().toISOString();
  const range = `'EXPENSES'!L${existing.rowNumber}:U${existing.rowNumber}`;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [
          [
            input.reviewer,
            now,
            existing.paymentMethod,
            existing.transactionRef,
            existing.receiptFileId,
            existing.receiptUrl,
            input.status,
            input.reviewer,
            now,
            input.note,
          ],
        ],
      }),
    }
  );
}

export async function upsertMealRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: MealEntry | undefined,
  input: {
    date: string;
    memberId: string;
    username: string;
    lunch: 0 | 1;
    dinner: 0 | 1;
    note: string;
    actor: string;
  }
): Promise<string> {
  const now = new Date().toISOString();
  const totalMeals = input.lunch + input.dinner;
  if (existing) {
    const range = `'MEALS'!A${existing.rowNumber}:M${existing.rowNumber}`;
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({
          values: [
            [
              existing.id,
              input.date,
              input.date.slice(0, 7),
              input.memberId,
              input.username,
              String(input.lunch),
              String(input.dinner),
              String(totalMeals),
              input.note,
              existing.createdBy,
              existing.createdAt,
              input.actor,
              now,
            ],
          ],
        }),
      }
    );
    return existing.id;
  }

  const id = generateId('MEAL');
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MEALS'!A:M`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({
        values: [
          [
            id,
            input.date,
            input.date.slice(0, 7),
            input.memberId,
            input.username,
            String(input.lunch),
            String(input.dinner),
            String(totalMeals),
            input.note,
            input.actor,
            now,
            input.actor,
            now,
          ],
        ],
      }),
    }
  );
  return id;
}

export async function deleteMealRecord(
  googleToken: string,
  spreadsheetId: string,
  rowNumber: number
): Promise<void> {
  await deleteRowByNumber(googleToken, spreadsheetId, 'MEALS', rowNumber);
}

export async function upsertScheduleRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: MealScheduleEntry | undefined,
  input: {
    date: string;
    memberId: string;
    username: string;
    lunchOn: boolean;
    dinnerOn: boolean;
    overriddenByAdmin: boolean;
    actor: string;
  }
): Promise<string> {
  const now = new Date().toISOString();
  if (existing) {
    const range = `'MEAL_STATUS'!A${existing.rowNumber}:K${existing.rowNumber}`;
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({
          values: [
            [
              existing.id,
              input.date,
              input.memberId,
              input.username,
              input.lunchOn ? 'TRUE' : 'FALSE',
              input.dinnerOn ? 'TRUE' : 'FALSE',
              input.overriddenByAdmin ? 'TRUE' : 'FALSE',
              existing.createdBy,
              existing.createdAt,
              input.actor,
              now,
            ],
          ],
        }),
      }
    );
    return existing.id;
  }

  const id = generateId('SCH');
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MEAL_STATUS'!A:K`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({
        values: [
          [
            id,
            input.date,
            input.memberId,
            input.username,
            input.lunchOn ? 'TRUE' : 'FALSE',
            input.dinnerOn ? 'TRUE' : 'FALSE',
            input.overriddenByAdmin ? 'TRUE' : 'FALSE',
            input.actor,
            now,
            input.actor,
            now,
          ],
        ],
      }),
    }
  );
  return id;
}

export function toPublicUsers(
  users: StoredUserRecord[],
  members: MemberProfile[]
): PublicUserAccount[] {
  return members.map((m) => {
    const found = users.find((u) => u.username === m.username);
    if (!found) {
      return {
        userId: '',
        memberId: m.memberId,
        loginId: '',
        username: m.username,
        fullName: m.fullName,
        email: m.email || '',
        role: m.role,
        status: m.status === 'INACTIVE' ? 'INACTIVE' : 'UNCLAIMED',
        hasPassword: false,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: '',
        lastLoginAt: '',
        hasActiveResetToken: false,
        resetExpiresAt: '',
        updatedAt: m.updatedAt,
      };
    }
    const resetActive =
      Boolean(found.resetTokenHash) &&
      Boolean(found.resetExpiresAt) &&
      new Date(found.resetExpiresAt).getTime() > Date.now();
    return {
      userId: found.userId,
      memberId: found.memberId || m.memberId,
      loginId: found.loginId || (found.passwordHash.startsWith('scrypt:') ? found.username : ''),
      username: found.username,
      fullName: m.fullName,
      email: m.email || '',
      role: found.role,
      status: found.status,
      hasPassword: found.passwordHash.startsWith('scrypt:'),
      mustChangePassword: found.mustChangePassword,
      failedAttempts: found.failedAttempts,
      lockedUntil: found.lockedUntil,
      lastLoginAt: found.lastLoginAt,
      hasActiveResetToken: resetActive,
      resetExpiresAt: found.resetExpiresAt,
      updatedAt: found.updatedAt,
    };
  });
}

export async function appendSystemHealthEvent(
  googleToken: string,
  spreadsheetId: string,
  event: {
    source: string;
    component: string;
    status: 'OK' | 'WARNING' | 'ERROR';
    message: string;
    detailsJson?: string;
    resolved?: boolean;
  }
): Promise<void> {
  try {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'SYSTEM_HEALTH'!A:H`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({
          values: [
            [
              generateId('HLT'),
              new Date().toISOString(),
              event.source,
              event.component,
              event.status,
              event.message.slice(0, 350),
              (event.detailsJson || '').slice(0, 1200),
              event.resolved ? 'TRUE' : 'FALSE',
            ],
          ],
        }),
      }
    );
  } catch {}
}

export async function readSystemHealthEvents(
  googleToken: string,
  spreadsheetId: string
): Promise<Array<SystemHealthEvent & { rowNumber: number }>> {
  try {
    const res = await sheetsFetch<{ values?: string[][] }>(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'SYSTEM_HEALTH'!A1:H500`)}`
    );
    return (res.values || [])
      .slice(1)
      .map((r, idx): (SystemHealthEvent & { rowNumber: number }) | null => {
        if (!r || !r[0]) return null;
        const st = String(r[4] || 'ERROR').toUpperCase();
        return {
          rowNumber: idx + 2,
          eventId: String(r[0]),
          timestamp: String(r[1] || ''),
          source: String(r[2] || 'NODE_API'),
          component: String(r[3] || 'SYSTEM'),
          status: st === 'OK' || st === 'WARNING' || st === 'ERROR' ? st : 'ERROR',
          message: String(r[5] || ''),
          detailsJson: String(r[6] || ''),
          resolved: String(r[7] || '').toUpperCase() === 'TRUE',
        };
      })
      .filter((x): x is SystemHealthEvent & { rowNumber: number } => x !== null)
      .reverse();
  } catch {
    return [];
  }
}

export async function resolveSystemHealthEvent(
  googleToken: string,
  spreadsheetId: string,
  eventId: string
): Promise<boolean> {
  const events = await readSystemHealthEvents(googleToken, spreadsheetId);
  const found = events.find((e) => e.eventId === eventId);
  if (!found) return false;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'SYSTEM_HEALTH'!H${found.rowNumber}`)}?valueInputOption=RAW`,
    { method: 'PUT', body: JSON.stringify({ values: [['TRUE']] }) }
  );
  return true;
}

export async function readSpreadsheetCapacity(
  googleToken: string,
  spreadsheetId: string,
  inspection: SpreadsheetInspection
): Promise<{ totalCells: number; maxSpreadsheetCells: number; utilizationPct: number; sheets: SheetCapacityInfo[] }> {
  const meta = await sheetsFetch<{
    sheets?: Array<{
      properties: { title: string; gridProperties?: { rowCount?: number; columnCount?: number } };
    }>;
  }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(title,gridProperties(rowCount,columnCount))`
  );
  const byTitle = new Map<string, { rows: number; cols: number }>();
  (meta.sheets || []).forEach((s) => {
    byTitle.set(s.properties.title.trim().toUpperCase(), {
      rows: s.properties.gridProperties?.rowCount || 1000,
      cols: s.properties.gridProperties?.columnCount || 26,
    });
  });

  let totalCells = 0;
  const sheets: SheetCapacityInfo[] = DATABASE_SHEETS.map((name) => {
    const h = inspection.sheets[name];
    const grid = byTitle.get(name);
    const colCount = Math.max(h?.headers.length || 0, grid?.cols || 26);
    const dataRows = (h?.rowCount || 0) + 1;
    const cellCount = dataRows * colCount;
    totalCells += cellCount;
    return {
      name,
      exists: Boolean(h?.exists),
      rowCount: h?.rowCount || 0,
      columnCount: h?.headers.length || 0,
      cellCount,
    };
  });

  const maxSpreadsheetCells = 10_000_000;
  const utilizationPct = Number(((totalCells / maxSpreadsheetCells) * 100).toFixed(4));
  return { totalCells, maxSpreadsheetCells, utilizationPct, sheets };
}

export async function readUserActivityLogs(
  googleToken: string,
  spreadsheetId: string,
  username: string
): Promise<ActivityLogEntry[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'ACTIVITY_LOG'!A1:J1000`)}`
  );
  const unameRegex = new RegExp(`\\b${username.replace(/[^A-Z0-9_]/gi, '')}\\b`, 'i');
  const selfVisibleModules = new Set([
    'DEPOSITS',
    'MEAL_STATUS',
    'MEALS',
    'ACCOUNTS',
    'AUTH',
    'ADJUSTMENTS',
    'DISPUTES',
    'MEMBERS',
  ]);
  return (res.values || [])
    .slice(1)
    .filter((r) => r && r[0])
    .map((r) => ({
      id: String(r[0]),
      timestamp: String(r[1] || ''),
      actor: String(r[2] || ''),
      module: String(r[3] || ''),
      action: String(r[4] || ''),
      recordId: String(r[5] || ''),
      details: String(r[6] || ''),
      outcome: String(r[7] || ''),
      oldValue: String(r[8] || ''),
      newValue: String(r[9] || ''),
    }))
    .filter(
      (entry) =>
        entry.actor === username ||
        (selfVisibleModules.has(entry.module) && unameRegex.test(entry.details))
    )
    .reverse()
    .slice(0, 150);
}

export async function readRecordHistory(
  googleToken: string,
  spreadsheetId: string,
  recordId: string
): Promise<ActivityLogEntry[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'ACTIVITY_LOG'!A1:J2000`)}`
  );
  const needle = String(recordId || '').trim().toUpperCase();
  if (!needle) return [];
  return (res.values || [])
    .slice(1)
    .filter((r) => r && r[0])
    .map((r) => ({
      id: String(r[0]),
      timestamp: String(r[1] || ''),
      actor: String(r[2] || ''),
      module: String(r[3] || ''),
      action: String(r[4] || ''),
      recordId: String(r[5] || ''),
      details: String(r[6] || ''),
      outcome: String(r[7] || ''),
      oldValue: String(r[8] || ''),
      newValue: String(r[9] || ''),
    }))
    .filter(
      (entry) =>
        entry.recordId.trim().toUpperCase() === needle ||
        entry.details.toUpperCase().includes(needle)
    )
    .reverse();
}

export async function addCashReconciliationRecord(
  googleToken: string,
  spreadsheetId: string,
  input: {
    date: string;
    recordedCash: number;
    physicalCash: number;
    explanation: string;
    actor: string;
  }
): Promise<CashReconciliationEntry> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'CASH_RECONCILIATION'!A1:L`)}`
  ).catch(() => ({ values: [] }));
  const rows = res.values || [];
  const existingIdx = rows.findIndex((r, idx) => idx >= 1 && String(r[1] || '').trim() === input.date);

  const now = new Date().toISOString();
  const difference = Number((input.physicalCash - input.recordedCash).toFixed(2));
  const status: CashReconciliationEntry['status'] =
    Math.abs(difference) < 0.01 ? 'MATCHED' : difference > 0 ? 'OVERAGE' : 'SHORTAGE';
  const month = input.date.slice(0, 7);

  if (existingIdx >= 1) {
    const existing = rows[existingIdx];
    const reconciliationId = String(existing[0] || generateId('REC'));
    const countedBy = String(existing[8] || input.actor);
    const countedAt = String(existing[9] || now);
    const rowValues = [
      reconciliationId,
      input.date,
      month,
      String(input.recordedCash.toFixed(2)),
      String(input.physicalCash.toFixed(2)),
      String(difference.toFixed(2)),
      status,
      input.explanation,
      countedBy,
      countedAt,
      input.actor,
      now,
    ];
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'CASH_RECONCILIATION'!A${existingIdx + 1}:L${existingIdx + 1}`)}?valueInputOption=RAW`,
      { method: 'PUT', body: JSON.stringify({ values: [rowValues] }) }
    );
    return {
      reconciliationId,
      rowNumber: existingIdx + 1,
      date: input.date,
      month,
      recordedCash: Number(input.recordedCash.toFixed(2)),
      physicalCash: Number(input.physicalCash.toFixed(2)),
      difference,
      status,
      explanation: input.explanation,
      countedBy,
      countedAt,
      updatedBy: input.actor,
      updatedAt: now,
    };
  }

  const reconciliationId = generateId('REC');
  const rowValues = [
    reconciliationId,
    input.date,
    month,
    String(input.recordedCash.toFixed(2)),
    String(input.physicalCash.toFixed(2)),
    String(difference.toFixed(2)),
    status,
    input.explanation,
    input.actor,
    now,
    input.actor,
    now,
  ];
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'CASH_RECONCILIATION'!A:L`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: [rowValues] }) }
  );
  return {
    reconciliationId,
    rowNumber: rows.length + 1,
    date: input.date,
    month,
    recordedCash: Number(input.recordedCash.toFixed(2)),
    physicalCash: Number(input.physicalCash.toFixed(2)),
    difference,
    status,
    explanation: input.explanation,
    countedBy: input.actor,
    countedAt: now,
    updatedBy: input.actor,
    updatedAt: now,
  };
}

export async function addDailyClosingRecord(
  googleToken: string,
  spreadsheetId: string,
  input: {
    date: string;
    totalDeposits: number;
    totalExpenses: number;
    totalLunch: number;
    totalDinner: number;
    totalMeals: number;
    closingCashSnapshot: number;
    notes: string;
    actor: string;
  }
): Promise<DailyClosingEntry> {
  const dailyClosingId = generateId('DCL');
  const now = new Date().toISOString();
  const month = input.date.slice(0, 7);
  const row = [
    dailyClosingId,
    input.date,
    month,
    String(input.totalDeposits.toFixed(2)),
    String(input.totalExpenses.toFixed(2)),
    String(input.totalLunch),
    String(input.totalDinner),
    String(input.totalMeals),
    String(input.closingCashSnapshot.toFixed(2)),
    'CLOSED',
    input.notes,
    input.actor,
    now,
  ];
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'DAILY_CLOSINGS'!A:M`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: [row] }) }
  );
  return {
    dailyClosingId,
    rowNumber: 0,
    date: input.date,
    month,
    totalDeposits: Number(input.totalDeposits.toFixed(2)),
    totalExpenses: Number(input.totalExpenses.toFixed(2)),
    totalLunch: input.totalLunch,
    totalDinner: input.totalDinner,
    totalMeals: input.totalMeals,
    closingCashSnapshot: Number(input.closingCashSnapshot.toFixed(2)),
    status: 'CLOSED',
    notes: input.notes,
    closedBy: input.actor,
    closedAt: now,
  };
}

export async function addDisputeRequestRecord(
  googleToken: string,
  spreadsheetId: string,
  input: {
    month: string;
    targetRecordType: DisputeTargetType;
    targetRecordId: string;
    memberId: string;
    username: string;
    requestedAmountDelta: number;
    description: string;
    attachmentFileId: string;
    attachmentUrl: string;
  }
): Promise<DisputeRequestEntry> {
  const disputeId = generateId('DSP');
  const now = new Date().toISOString();
  const row = [
    disputeId,
    input.month,
    input.targetRecordType,
    input.targetRecordId,
    input.memberId,
    input.username,
    String(input.requestedAmountDelta),
    input.description,
    input.attachmentFileId,
    input.attachmentUrl,
    'PENDING',
    '',
    '',
    '',
    '',
    now,
    now,
  ];
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'DISPUTE_REQUESTS'!A:Q`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: [row] }) }
  );
  return {
    disputeId,
    rowNumber: 0,
    month: input.month,
    targetRecordType: input.targetRecordType,
    targetRecordId: input.targetRecordId,
    memberId: input.memberId,
    username: input.username,
    requestedAmountDelta: input.requestedAmountDelta,
    description: input.description,
    attachmentFileId: input.attachmentFileId,
    attachmentUrl: input.attachmentUrl,
    status: 'PENDING',
    reviewedBy: '',
    reviewedAt: '',
    reviewNote: '',
    resolutionAdjustmentId: '',
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateDisputeReviewRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: DisputeRequestEntry,
  input: {
    status: 'APPROVED' | 'REJECTED';
    reviewer: string;
    reviewNote: string;
    resolutionAdjustmentId: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  const range = `'DISPUTE_REQUESTS'!K${existing.rowNumber}:Q${existing.rowNumber}`;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [
          [
            input.status,
            input.reviewer,
            now,
            input.reviewNote,
            input.resolutionAdjustmentId,
            existing.createdAt,
            now,
          ],
        ],
      }),
    }
  );
}
