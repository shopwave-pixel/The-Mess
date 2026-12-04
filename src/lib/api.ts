import { getGoogleAccessToken } from './googleAuth';
import type {
  ActivityLogEntry,
  AuthSessionUser,
  CashReconciliationEntry,
  CredentialConfirmation,
  DailyClosingEntry,
  DailyClosingPreview,
  DatabaseBackupPayload,
  DisputeRequestEntry,
  DisputeTargetType,
  DriveBackupFileInfo,
  EmailLogEntry,
  LoginHistoryEntry,
  MemberProfile,
  MessDashboardData,
  MessSettings,
  MonthlyClosingRecord,
  MonthlyValidationResult,
  PaymentMethod,
  PermissionMap,
  PublicUserAccount,
  SpreadsheetInspection,
  SystemHealthSummary,
  TransactionRecoveryTimeline,
  TransactionStatus,
  UserRole,
  WorkspacePublicStatus,
} from '../types/mess';

// Non-secret runtime session identifier for remembering newly created DB within server memory
const RUNTIME_CLIENT_KEY =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `cli-${Date.now()}`;

let messSessionToken: string | null = null;

export function setMessSessionToken(token: string | null) {
  messSessionToken = token;
}

export function getMessSessionToken(): string | null {
  return messSessionToken;
}

export function generateClientRequestId(prefix = 'REQ'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}-${rand}`;
}

export class ApiError extends Error {
  status: number;
  retryAfterSec?: number;
  ownerSetupRequired?: boolean;

  constructor(
    message: string,
    status: number,
    retryAfterSec?: number,
    ownerSetupRequired?: boolean
  ) {
    super(message);
    this.status = status;
    this.retryAfterSec = retryAfterSec;
    this.ownerSetupRequired = ownerSetupRequired;
  }
}

async function apiRequest<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    requireGoogle?: boolean;
    requireMessSession?: boolean;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Key': RUNTIME_CLIENT_KEY,
  };

  const gToken = getGoogleAccessToken();
  if (options.requireGoogle === true) {
    if (!gToken) {
      throw new ApiError('Google Workspace authorization is missing or expired. Sign in again.', 401);
    }
    headers['Authorization'] = `Bearer ${gToken}`;
  } else if (gToken) {
    // Attach owner token if available in memory without requiring Google OAuth for member sessions
    headers['Authorization'] = `Bearer ${gToken}`;
  }

  if (options.requireMessSession) {
    if (!messSessionToken) {
      throw new ApiError('Mess session expired. Please sign in again.', 401);
    }
    headers['X-Mess-Session'] = messSessionToken;
  }

  const response = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    retryAfterSec?: number;
    ownerSetupRequired?: boolean;
  } & T;

  if (!response.ok) {
    throw new ApiError(
      payload.error || `Request failed (${response.status})`,
      response.status,
      payload.retryAfterSec,
      payload.ownerSetupRequired
    );
  }

  return payload as T;
}

// 1. Workspace Readiness & Spreadsheet Provisioning
export async function fetchWorkspaceStatusApi(): Promise<WorkspacePublicStatus> {
  return apiRequest('/api/sheets/workspace-status', {
    requireGoogle: false,
    requireMessSession: false,
  });
}

export async function disconnectOwnerWorkspaceApi(): Promise<{ ok: boolean }> {
  return apiRequest('/api/sheets/disconnect-owner', {
    method: 'POST',
    body: {},
    requireGoogle: false,
    requireMessSession: true,
  });
}

export async function getSessionDatabaseApi(): Promise<{ spreadsheetId: string }> {
  return apiRequest('/api/sheets/session-db', {
    requireGoogle: true,
    requireMessSession: false,
  });
}

export async function createMasterDatabaseApi(): Promise<{ inspection: SpreadsheetInspection }> {
  return apiRequest('/api/sheets/create-master-db', {
    method: 'POST',
    body: {},
    requireGoogle: true,
  });
}

export async function inspectSpreadsheetApi(
  spreadsheetUrlOrId: string,
  ensureSchema = false
): Promise<{ inspection: SpreadsheetInspection }> {
  return apiRequest('/api/sheets/inspect', {
    method: 'POST',
    body: { spreadsheetUrlOrId, ensureSchema },
    requireGoogle: true,
  });
}

// 2. Authentication & Session (Login ID + Password, Member-First)
export async function setupAdminAccountApi(
  spreadsheetId: string,
  adminPassword: string,
  fullName: string,
  loginId?: string,
  openingBalances?: Array<{
    username: string;
    amount: number;
    direction: 'RECEIVABLE' | 'PAYABLE';
    openingDate?: string;
    description?: string;
  }>
): Promise<{ token: string; user: AuthSessionUser; inspection: SpreadsheetInspection }> {
  return apiRequest('/api/auth/setup-admin', {
    method: 'POST',
    body: { spreadsheetId, adminPassword, fullName, loginId, openingBalances },
    requireGoogle: true,
  });
}

export async function loginMessUserApi(
  loginId: string,
  password: string,
  spreadsheetId?: string
): Promise<{ token: string; user: AuthSessionUser }> {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: { spreadsheetId: spreadsheetId || undefined, loginId, password },
    requireGoogle: false,
  });
}

export async function resetPasswordWithCodeApi(
  loginId: string,
  resetCode: string,
  newPassword: string,
  spreadsheetId?: string
): Promise<{ ok: boolean; message: string }> {
  return apiRequest('/api/auth/reset-password', {
    method: 'POST',
    body: { spreadsheetId: spreadsheetId || undefined, loginId, resetCode, newPassword },
    requireGoogle: false,
  });
}

export async function logoutMessUserApi(spreadsheetId?: string): Promise<void> {
  await apiRequest('/api/auth/logout', {
    method: 'POST',
    body: { spreadsheetId: spreadsheetId || undefined },
    requireGoogle: false,
    requireMessSession: false,
  }).catch(() => undefined);
  setMessSessionToken(null);
}

export async function changeOwnPasswordApi(
  spreadsheetId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; token?: string; expiresAt?: number }> {
  const res = await apiRequest<{ ok: boolean; token?: string; expiresAt?: number }>(
    '/api/auth/change-password',
    {
      method: 'POST',
      body: { spreadsheetId, currentPassword, newPassword },
      requireMessSession: true,
    }
  );
  if (res.token) {
    setMessSessionToken(res.token);
  }
  return res;
}

// 3. Dashboard Aggregation & Member Activity
export async function fetchMessDashboardApi(
  spreadsheetId: string,
  month?: string
): Promise<{ dashboard: MessDashboardData; currentUser: AuthSessionUser }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  if (month) qs.set('month', month);
  return apiRequest(`/api/mess/dashboard?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function fetchMyActivityApi(
  spreadsheetId: string
): Promise<{ logs: ActivityLogEntry[] }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/mess/my-activity?${qs.toString()}`, {
    requireMessSession: true,
  });
}

// 3b. Payment & Dispute Attachment Upload & Authenticated Preview
export async function uploadReceiptImageApi(payload: {
  spreadsheetId: string;
  kind: 'DEPOSIT' | 'EXPENSE' | 'DISPUTE';
  fileName: string;
  base64Data: string;
}): Promise<{ ok: boolean; fileId: string; receiptUrl: string; webViewLink: string }> {
  return apiRequest('/api/mess/receipts/upload', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function fetchAttachmentObjectUrlApi(
  spreadsheetId: string,
  urlOrFileId: string
): Promise<string> {
  if (!messSessionToken) {
    throw new ApiError('Mess session expired. Please sign in again.', 401);
  }
  const fileId = urlOrFileId.includes('/api/mess/attachments/')
    ? urlOrFileId.split('/api/mess/attachments/')[1].split('?')[0]
    : urlOrFileId;
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  const headers: Record<string, string> = {
    'X-Mess-Session': messSessionToken,
    'X-Client-Key': RUNTIME_CLIENT_KEY,
  };
  const gToken = getGoogleAccessToken();
  if (gToken) headers['Authorization'] = `Bearer ${gToken}`;

  const response = await fetch(
    `/api/mess/attachments/${encodeURIComponent(fileId)}?${qs.toString()}`,
    { headers }
  );
  if (!response.ok) {
    const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(
      errPayload.error || `Unable to load attachment (${response.status})`,
      response.status
    );
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

// 4. Deposits CRUD, Verification, Approval & Void
export async function addDepositApi(payload: {
  spreadsheetId: string;
  date: string;
  username: string;
  amount: number;
  description: string;
  paymentMethod?: PaymentMethod;
  transactionRef?: string;
  receiptFileId?: string;
  receiptUrl?: string;
  clientRequestId?: string;
}): Promise<{ ok: boolean; id: string; approvalStatus: TransactionStatus }> {
  return apiRequest('/api/mess/deposits', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function updateDepositApi(
  id: string,
  payload: {
    spreadsheetId: string;
    date: string;
    username: string;
    amount: number;
    description: string;
    paymentMethod?: PaymentMethod;
    transactionRef?: string;
    receiptFileId?: string;
    receiptUrl?: string;
  }
): Promise<{ ok: boolean; approvalStatus: TransactionStatus }> {
  return apiRequest(`/api/mess/deposits/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    requireMessSession: true,
  });
}

export async function reviewDepositApi(
  id: string,
  payload: {
    spreadsheetId: string;
    decision: 'APPROVED' | 'REJECTED';
    note?: string;
  }
): Promise<{ ok: boolean; approvalStatus: TransactionStatus }> {
  return apiRequest(`/api/mess/deposits/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function voidDepositApi(
  id: string,
  spreadsheetId: string,
  reason: string
): Promise<{ ok: boolean; approvalStatus: TransactionStatus }> {
  return apiRequest(`/api/mess/deposits/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: { spreadsheetId, reason },
    requireMessSession: true,
  });
}

// 5. Expenses CRUD, Verification, Approval & Void
export async function addExpenseApi(payload: {
  spreadsheetId: string;
  date: string;
  category: string;
  description: string;
  paidByUsername: string;
  amount: number;
  note: string;
  paymentMethod?: PaymentMethod;
  transactionRef?: string;
  receiptFileId?: string;
  receiptUrl?: string;
  clientRequestId?: string;
}): Promise<{ ok: boolean; id: string; approvalStatus: TransactionStatus }> {
  return apiRequest('/api/mess/expenses', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function updateExpenseApi(
  id: string,
  payload: {
    spreadsheetId: string;
    date: string;
    category: string;
    description: string;
    paidByUsername: string;
    amount: number;
    note: string;
    paymentMethod?: PaymentMethod;
    transactionRef?: string;
    receiptFileId?: string;
    receiptUrl?: string;
  }
): Promise<{ ok: boolean; approvalStatus: TransactionStatus }> {
  return apiRequest(`/api/mess/expenses/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    requireMessSession: true,
  });
}

export async function reviewExpenseApi(
  id: string,
  payload: {
    spreadsheetId: string;
    decision: 'APPROVED' | 'REJECTED';
    note?: string;
  }
): Promise<{ ok: boolean; approvalStatus: TransactionStatus }> {
  return apiRequest(`/api/mess/expenses/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function voidExpenseApi(
  id: string,
  spreadsheetId: string,
  reason: string
): Promise<{ ok: boolean; approvalStatus: TransactionStatus }> {
  return apiRequest(`/api/mess/expenses/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: { spreadsheetId, reason },
    requireMessSession: true,
  });
}

// 6. Meals (LUNCH & DINNER ONLY, 0/1) & Meal ON/OFF Schedule
export async function saveActualMealsApi(payload: {
  spreadsheetId: string;
  date: string;
  entries: Array<{ username: string; lunch: 0 | 1; dinner: 0 | 1; note?: string }>;
}): Promise<{ ok: boolean }> {
  return apiRequest('/api/mess/meals', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function deleteActualMealApi(
  id: string,
  spreadsheetId: string
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/mess/meals/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: { spreadsheetId },
    requireMessSession: true,
  });
}

export async function updateMealScheduleApi(payload: {
  spreadsheetId: string;
  date: string;
  username: string;
  lunchOn: boolean;
  dinnerOn: boolean;
}): Promise<{ ok: boolean; id: string; overriddenByAdmin?: boolean }> {
  return apiRequest('/api/mess/schedule', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

// 7. Master Admin Control Center & Member Lifecycle
export async function fetchAdminConsoleApi(spreadsheetId: string): Promise<{
  members: MemberProfile[];
  users: PublicUserAccount[];
  permissions: Record<string, PermissionMap>;
  activityLogs: ActivityLogEntry[];
  loginHistory: LoginHistoryEntry[];
}> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/admin/console?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function createMemberApi(payload: {
  spreadsheetId: string;
  username: string;
  fullName: string;
  phone: string;
  email: string;
  roomOrUnit: string;
  openingBalance?: {
    amount: number;
    direction: 'RECEIVABLE' | 'PAYABLE';
    openingDate?: string;
    description?: string;
  };
}): Promise<{ ok: boolean; memberId: string; username: string }> {
  return apiRequest('/api/admin/members', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function generateLoginIdApi(
  spreadsheetId: string,
  baseName: string
): Promise<{ loginId: string }> {
  return apiRequest('/api/admin/accounts/generate-login-id', {
    method: 'POST',
    body: { spreadsheetId, baseName },
    requireMessSession: true,
  });
}

export async function createMemberAccountApi(payload: {
  spreadsheetId: string;
  mode: 'existing' | 'new';
  memberUsername?: string;
  username?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  roomOrUnit?: string;
  loginId?: string;
  passwordMode: 'auto' | 'custom';
  customPassword?: string;
  openingBalance?: {
    amount: number;
    direction: 'RECEIVABLE' | 'PAYABLE';
    openingDate?: string;
    description?: string;
  };
}): Promise<{ ok: boolean; credentials: CredentialConfirmation }> {
  return apiRequest('/api/admin/accounts/create', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function configureOpeningBalanceApi(
  username: string,
  payload: {
    spreadsheetId: string;
    openingDate: string;
    direction: 'RECEIVABLE' | 'PAYABLE';
    amount: number;
    description: string;
  }
): Promise<{ ok: boolean; id: string; amount: number; direction: 'RECEIVABLE' | 'PAYABLE' }> {
  return apiRequest(`/api/admin/members/${encodeURIComponent(username)}/opening-balance`, {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function updateMemberLifecycleApi(
  username: string,
  payload: {
    spreadsheetId: string;
    action: 'SUSPEND' | 'REACTIVATE';
    reason?: string;
  }
): Promise<{ ok: boolean; lifecycleState: string; status: string }> {
  return apiRequest(`/api/admin/members/${encodeURIComponent(username)}/lifecycle`, {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function finalizeMemberExitApi(
  username: string,
  payload: {
    spreadsheetId: string;
    exitDate: string;
    note?: string;
  }
): Promise<{
  ok: boolean;
  lifecycleState: 'EXITED';
  exitDate: string;
  finalBalance: number;
  settlementStatus: 'PAYABLE' | 'RECEIVABLE' | 'SETTLED';
}> {
  return apiRequest(`/api/admin/members/${encodeURIComponent(username)}/exit`, {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function resetMemberPasswordApi(payload: {
  spreadsheetId: string;
  username: string;
  passwordMode: 'auto' | 'custom';
  customPassword?: string;
}): Promise<{ ok: boolean; credentials: CredentialConfirmation }> {
  return apiRequest('/api/admin/accounts/reset-password', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function updateMemberProfileApi(
  username: string,
  payload: {
    spreadsheetId: string;
    fullName: string;
    phone: string;
    email: string;
    roomOrUnit: string;
    loginId?: string;
    role: UserRole;
  }
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/members/${encodeURIComponent(username)}`, {
    method: 'PUT',
    body: payload,
    requireMessSession: true,
  });
}

export async function updateMemberPermissionsApi(
  spreadsheetId: string,
  username: string,
  permissions: PermissionMap
): Promise<{ ok: boolean; permissions: PermissionMap }> {
  return apiRequest('/api/admin/permissions', {
    method: 'PUT',
    body: { spreadsheetId, username, permissions },
    requireMessSession: true,
  });
}

export async function toggleUserStatusApi(
  spreadsheetId: string,
  username: string,
  active: boolean
): Promise<{ ok: boolean; status: string }> {
  return apiRequest('/api/admin/toggle-status', {
    method: 'POST',
    body: { spreadsheetId, username, active },
    requireMessSession: true,
  });
}

export async function unlockUserApi(
  spreadsheetId: string,
  username: string
): Promise<{ ok: boolean }> {
  return apiRequest('/api/admin/unlock-user', {
    method: 'POST',
    body: { spreadsheetId, username },
    requireMessSession: true,
  });
}

export async function issueResetCodeApi(
  spreadsheetId: string,
  username: string
): Promise<{ username: string; resetCode: string; expiresAt: string }> {
  return apiRequest('/api/admin/issue-reset', {
    method: 'POST',
    body: { spreadsheetId, username },
    requireMessSession: true,
  });
}

export async function updateSettingsApi(
  spreadsheetId: string,
  settings: Partial<MessSettings>
): Promise<{ ok: boolean; settings: MessSettings }> {
  return apiRequest('/api/admin/settings', {
    method: 'PUT',
    body: { spreadsheetId, settings },
    requireMessSession: true,
  });
}

// 8. PDF Receipts, Monthly Statements & Authorized Ledger Exports
async function downloadAuthenticatedPdf(url: string, fallbackFilename: string): Promise<void> {
  if (!messSessionToken) {
    throw new ApiError('Mess session expired. Please sign in again.', 401);
  }
  const headers: Record<string, string> = {
    'X-Mess-Session': messSessionToken,
    'X-Client-Key': RUNTIME_CLIENT_KEY,
  };
  const gToken = getGoogleAccessToken();
  if (gToken) headers['Authorization'] = `Bearer ${gToken}`;

  const response = await fetch(url, { headers });
  if (!response.ok) {
    const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(errPayload.error || `PDF download failed (${response.status})`, response.status);
  }
  const blob = await response.blob();
  const disp = response.headers.get('content-disposition') || '';
  const match = disp.match(/filename="([^"]+)"/i);
  const filename = match ? match[1] : fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function downloadTransactionReceiptPdfApi(
  spreadsheetId: string,
  kind: 'DEPOSIT' | 'EXPENSE',
  id: string
): Promise<void> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  await downloadAuthenticatedPdf(
    `/api/mess/receipt/${kind}/${encodeURIComponent(id)}?${qs.toString()}`,
    `MRINAL_MESS_${kind}_${id}.pdf`
  );
}

export async function downloadIndividualStatementPdfApi(
  spreadsheetId: string,
  month: string,
  username: string
): Promise<void> {
  const qs = new URLSearchParams({ month, username });
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  await downloadAuthenticatedPdf(
    `/api/admin/closing/pdf?${qs.toString()}`,
    `MEAL_2027_${username}_${month}.pdf`
  );
}

export async function downloadLedgerReportPdfApi(
  spreadsheetId: string,
  month: string,
  fromDate?: string,
  toDate?: string
): Promise<void> {
  const qs = new URLSearchParams({ month: month || 'ALL' });
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  if (fromDate) qs.set('fromDate', fromDate);
  if (toDate) qs.set('toDate', toDate);
  await downloadAuthenticatedPdf(
    `/api/mess/reports/export/pdf?${qs.toString()}`,
    `MRINAL_MESS_REPORT_${fromDate || month || 'ALL'}.pdf`
  );
}

export async function exportLedgerReportGoogleSheetApi(payload: {
  spreadsheetId: string;
  month: string;
  fromDate?: string;
  toDate?: string;
}): Promise<{ ok: boolean; spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  return apiRequest('/api/mess/reports/export/google-sheet', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

// 9. Adjustments, Closed-Month Corrections & Voiding
export async function addAdjustmentApi(payload: {
  spreadsheetId: string;
  month: string;
  username: string;
  type: 'CARRY_FORWARD' | 'CREDIT' | 'DEDUCTION' | 'CORRECTION';
  amount: number;
  reason: string;
  clientRequestId?: string;
}): Promise<{ ok: boolean; id: string; closedMonthCorrection?: boolean }> {
  return apiRequest('/api/mess/adjustments', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function voidAdjustmentApi(
  id: string,
  spreadsheetId: string,
  reason: string
): Promise<{ ok: boolean; status: string }> {
  return apiRequest(`/api/mess/adjustments/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: { spreadsheetId, reason },
    requireMessSession: true,
  });
}

// 10. Cash Reconciliation, Daily Closing, Transaction Recovery & Disputes
export async function fetchCashReconciliationApi(
  spreadsheetId: string,
  date?: string
): Promise<{
  date: string;
  recordedCashUpToDate: number;
  totalDepositsUpToDate: number;
  totalExpensesUpToDate: number;
  history: CashReconciliationEntry[];
}> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  if (date) qs.set('date', date);
  return apiRequest(`/api/admin/cash-reconciliation?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function saveCashReconciliationApi(payload: {
  spreadsheetId: string;
  date: string;
  physicalCash: number;
  explanation: string;
}): Promise<{ ok: boolean; entry: CashReconciliationEntry }> {
  return apiRequest('/api/admin/cash-reconciliation', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function fetchDailyClosingsApi(
  spreadsheetId: string,
  date?: string
): Promise<{ preview: DailyClosingPreview; history: DailyClosingEntry[] }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  if (date) qs.set('date', date);
  return apiRequest(`/api/admin/daily-closings?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function closeDailyOperationsApi(payload: {
  spreadsheetId: string;
  date: string;
  notes?: string;
}): Promise<{ ok: boolean; entry: DailyClosingEntry }> {
  return apiRequest('/api/admin/daily-closings', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function fetchTransactionRecoveryApi(
  spreadsheetId: string,
  recordId: string
): Promise<TransactionRecoveryTimeline> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(
    `/api/admin/transaction-recovery/${encodeURIComponent(recordId)}?${qs.toString()}`,
    { requireMessSession: true }
  );
}

export async function createRecoveryCorrectionApi(payload: {
  spreadsheetId: string;
  originalRecordId: string;
  username: string;
  month: string;
  amount: number;
  entryMode: 'CORRECTION' | 'DEPOSIT' | 'EXPENSE';
  reason: string;
}): Promise<{ ok: boolean; createdRecordId: string; originalRecordId: string }> {
  return apiRequest('/api/admin/transaction-recovery/correct', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function fetchDisputesApi(
  spreadsheetId: string
): Promise<{ disputes: DisputeRequestEntry[] }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/mess/disputes?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function submitDisputeApi(payload: {
  spreadsheetId: string;
  targetRecordType: DisputeTargetType;
  targetRecordId: string;
  requestedAmountDelta: number;
  description: string;
  attachmentFileId?: string;
  attachmentUrl?: string;
}): Promise<{ ok: boolean; dispute: DisputeRequestEntry }> {
  return apiRequest('/api/mess/disputes', {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

export async function reviewDisputeApi(
  disputeId: string,
  payload: {
    spreadsheetId: string;
    decision: 'APPROVED' | 'REJECTED';
    reviewNote: string;
    approvedDelta?: number;
  }
): Promise<{ ok: boolean; status: 'APPROVED' | 'REJECTED'; resolutionAdjustmentId: string }> {
  return apiRequest(`/api/mess/disputes/${encodeURIComponent(disputeId)}/review`, {
    method: 'POST',
    body: payload,
    requireMessSession: true,
  });
}

// 11. Notifications
export async function markNotificationReadApi(
  spreadsheetId: string,
  notificationId: string
): Promise<{ ok: boolean }> {
  return apiRequest('/api/mess/notifications/read', {
    method: 'POST',
    body: { spreadsheetId, notificationId },
    requireMessSession: true,
  });
}

export async function markAllNotificationsReadApi(
  spreadsheetId: string
): Promise<{ ok: boolean }> {
  return apiRequest('/api/mess/notifications/read-all', {
    method: 'POST',
    body: { spreadsheetId },
    requireMessSession: true,
  });
}

// 12. MEAL 2027 Monthly Closing & Private Email Statement Dispatch
export async function fetchClosingValidationApi(
  spreadsheetId: string,
  month: string
): Promise<{
  validation: MonthlyValidationResult;
  closing: MonthlyClosingRecord | null;
  emailLogs: EmailLogEntry[];
}> {
  const qs = new URLSearchParams({ month });
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/admin/closing/validate?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function generateClosingPdfsDriveApi(
  spreadsheetId: string,
  month: string
): Promise<{ ok: boolean; archived: Array<{ username: string; pdfFileId: string }> }> {
  return apiRequest('/api/admin/closing/generate-pdfs', {
    method: 'POST',
    body: { spreadsheetId, month },
    requireMessSession: true,
  });
}

export async function closeMonthApi(
  spreadsheetId: string,
  month: string
): Promise<{ ok: boolean; closing: MonthlyClosingRecord }> {
  return apiRequest('/api/admin/closing/close', {
    method: 'POST',
    body: { spreadsheetId, month },
    requireMessSession: true,
  });
}

export async function reopenMonthApi(
  spreadsheetId: string,
  month: string,
  reason: string
): Promise<{ ok: boolean; closing: MonthlyClosingRecord }> {
  return apiRequest('/api/admin/closing/reopen', {
    method: 'POST',
    body: { spreadsheetId, month, reason },
    requireMessSession: true,
  });
}

export async function sendMonthlyStatementsApi(
  spreadsheetId: string,
  month: string,
  mode: 'send' | 'retry'
): Promise<{
  ok: boolean;
  closingId: string;
  sent: string[];
  failed: Array<{ username: string; error: string }>;
  skipped: Array<{ username: string; reason: string }>;
}> {
  return apiRequest('/api/admin/closing/send-emails', {
    method: 'POST',
    body: { spreadsheetId, month, mode },
    requireMessSession: true,
  });
}

// 13. Admin-Controlled Backup (Local & Google Drive) & Validated Restore
export async function exportDatabaseBackupApi(
  spreadsheetId: string
): Promise<{ ok: boolean; backup: DatabaseBackupPayload }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/admin/backup?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function runDriveBackupApi(
  spreadsheetId: string
): Promise<{ ok: boolean; file: DriveBackupFileInfo }> {
  return apiRequest('/api/admin/backup/drive', {
    method: 'POST',
    body: { spreadsheetId },
    requireMessSession: true,
  });
}

export async function listDriveBackupsApi(
  spreadsheetId: string
): Promise<{ files: DriveBackupFileInfo[] }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/admin/backups/drive?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function restoreDriveBackupApi(
  spreadsheetId: string,
  fileId: string
): Promise<{ ok: boolean; summary: Record<string, number> }> {
  return apiRequest('/api/admin/restore/drive', {
    method: 'POST',
    body: { spreadsheetId, fileId },
    requireMessSession: true,
  });
}

export async function validateDatabaseBackupApi(
  backup: unknown
): Promise<{ valid: boolean; errors: string[]; summary: Record<string, number> }> {
  return apiRequest('/api/admin/restore/validate', {
    method: 'POST',
    body: { backup },
    requireMessSession: true,
  });
}

export async function restoreDatabaseBackupApi(
  spreadsheetId: string,
  backup: DatabaseBackupPayload
): Promise<{ ok: boolean; summary: Record<string, number> }> {
  return apiRequest('/api/admin/restore', {
    method: 'POST',
    body: { spreadsheetId, backup },
    requireMessSession: true,
  });
}

// 14. Master Admin System Health & Quotas
export async function fetchSystemHealthApi(
  spreadsheetId: string
): Promise<{ health: SystemHealthSummary; driveBackups: DriveBackupFileInfo[] }> {
  const qs = new URLSearchParams();
  if (spreadsheetId) qs.set('spreadsheetId', spreadsheetId);
  return apiRequest(`/api/admin/system-health?${qs.toString()}`, {
    requireMessSession: true,
  });
}

export async function resolveSystemHealthEventApi(
  spreadsheetId: string,
  eventId: string
): Promise<{ ok: boolean }> {
  return apiRequest('/api/admin/system-health/resolve', {
    method: 'POST',
    body: { spreadsheetId, eventId },
    requireMessSession: true,
  });
}
