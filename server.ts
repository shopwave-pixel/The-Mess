import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  checkLoginThrottle,
  clearLoginFailures,
  generateOneTimeResetCode,
  generateStrongTempPassword,
  generateUniqueLoginId,
  hashOneTimeToken,
  hashPassword,
  normalizeLoginId,
  recordLoginFailure,
  revokeAllUserSessions,
  revokeSessionToken,
  signSessionToken,
  validatePasswordStrength,
  verifyPassword,
  verifySessionToken,
  type SignedSessionPayload,
} from './server/cryptoAuth.ts';
import {
  addCashReconciliationRecord,
  addDailyClosingRecord,
  addDepositRecord,
  addDisputeRequestRecord,
  addExpenseRecord,
  appendActivityLog,
  appendLoginHistory,
  appendSystemHealthEvent,
  createMasterSpreadsheet,
  deleteMealRecord,
  ensureMasterSchema,
  extractSpreadsheetId,
  generateId,
  getDhakaClock,
  inspectSpreadsheet,
  normalizeUsername,
  readAllMessData,
  readAllPermissions,
  readLogsAndHistory,
  readMembers,
  readRecordHistory,
  readSpreadsheetCapacity,
  readSystemHealthEvents,
  readUserActivityLogs,
  readUsers,
  resolveSystemHealthEvent,
  reviewDepositRecord,
  reviewExpenseRecord,
  saveMemberPermissions,
  saveSettings,
  SheetsApiError,
  toPublicUsers,
  updateDepositRecord,
  updateDisputeReviewRecord,
  updateExpenseRecord,
  upsertMemberProfile,
  upsertMealRecord,
  upsertScheduleRecord,
  upsertUserRecord,
} from './server/sheetsClient.ts';
import {
  addAdjustmentRecord,
  assertMonthEditable,
  closeMonthLedger,
  createNotification,
  exportFullBackup,
  generateAndArchiveClosingPdfs,
  isMonthClosed,
  markAllNotificationsRead,
  markNotificationRead,
  readAllEmailLogsRaw,
  reopenMonthLedger,
  restoreFullBackup,
  sendMonthlyStatementsBatch,
  validateAndPreviewMonth,
  validateBackupPayload,
  voidAdjustmentRecord,
} from './server/messMonthlyOps.ts';
import {
  buildStatementPdfFilename,
  downloadDriveBackupJson,
  downloadDriveFileBinary,
  exportReportToNewGoogleSheet,
  generateLedgerReportPdfBuffer,
  generateReceiptPdfBuffer,
  generateStatementPdfBuffer,
  listDriveBackups,
  uploadBackupJsonToDrive,
  uploadReceiptImageToDrive,
} from './server/pdfAndEmail.ts';
import {
  DEFAULT_MEMBER_PERMISSIONS,
  MASTER_ADMIN_PERMISSIONS,
  type AdjustmentType,
  type DailyClosingPreview,
  type DisputeTargetType,
  type MessSettings,
  type PaymentMethod,
  type PermissionKey,
  type PermissionMap,
  type SpreadsheetInspection,
  type SystemHealthSummary,
  type TransactionStatus,
  type UserRole,
} from './src/types/mess.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// Runtime memory index of created/connected MRINAL MESS spreadsheets (never persisted or exposed unauthenticated)
const activeSpreadsheetByIpOrSub = new Map<string, string>();
let activeOwnerWorkspace: {
  spreadsheetId: string;
  ownerToken: string;
  updatedAt: number;
} | null = null;

function registerOwnerWorkspace(spreadsheetId: string, ownerToken: string) {
  if (!spreadsheetId || !ownerToken) return;
  activeOwnerWorkspace = {
    spreadsheetId,
    ownerToken,
    updatedAt: Date.now(),
  };
}

const recentClientRequests = new Map<string, { expiresAt: number; payload: unknown }>();
const pendingClientRequests = new Set<string>();
const recentReceiptOwners = new Map<string, { username: string; expiresAt: number }>();
const autoBackupInFlight = new Set<string>();

function pruneIdempotencyCaches() {
  const now = Date.now();
  for (const [k, v] of recentClientRequests.entries()) {
    if (v.expiresAt <= now) recentClientRequests.delete(k);
  }
  for (const [k, v] of recentReceiptOwners.entries()) {
    if (v.expiresAt <= now) recentReceiptOwners.delete(k);
  }
}

function getIdempotencyKey(req: AuthenticatedRequest, scope: string, spreadsheetId: string): string | null {
  const raw = String(req.body?.clientRequestId || req.headers['x-idempotency-key'] || '').trim();
  if (!raw || raw.length < 6) return null;
  return `${scope}:${spreadsheetId}:${req.messUser?.username || 'anon'}:${raw.slice(0, 80)}`;
}

function parsePaymentMethodInput(raw: unknown): PaymentMethod {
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

function normalizeTxRef(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 64);
}

function normalizeReceiptAttachment(fileIdRaw: unknown, urlRaw: unknown): { fileId: string; url: string } {
  const fileId = String(fileIdRaw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 128);
  if (!fileId) return { fileId: '', url: '' };
  const rawUrl = String(urlRaw || '').trim();
  const safeUrl =
    rawUrl.startsWith('/api/mess/attachments/') || rawUrl.startsWith('https://drive.google.com/')
      ? rawUrl.slice(0, 260)
      : `/api/mess/attachments/${fileId}`;
  return { fileId, url: safeUrl };
}

interface AuthenticatedRequest extends Request {
  googleToken?: string;
  hasClientGoogleToken?: boolean;
  messUser?: SignedSessionPayload;
  userPermissions?: PermissionMap;
  inspection?: SpreadsheetInspection;
}

function getGoogleToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string' || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 10 ? token : null;
}

function requireGoogleToken(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = getGoogleToken(req);
  if (!token) {
    res.status(401).json({ error: 'Google account authorization is required.' });
    return;
  }
  req.googleToken = token;
  req.hasClientGoogleToken = true;
  next();
}

function requireWorkspaceGoogleToken(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const clientToken = getGoogleToken(req);
  if (clientToken) {
    req.googleToken = clientToken;
    req.hasClientGoogleToken = true;
    next();
    return;
  }
  if (activeOwnerWorkspace?.ownerToken) {
    req.googleToken = activeOwnerWorkspace.ownerToken;
    req.hasClientGoogleToken = false;
    next();
    return;
  }
  res.status(401).json({
    error:
      'Workspace database is not connected yet. Master Admin (MRINAL) must complete Owner Workspace Setup first.',
    ownerSetupRequired: true,
  });
}

function resolveTargetSpreadsheetId(req: AuthenticatedRequest, rawCandidate?: unknown): string | null {
  const explicit = extractSpreadsheetId(String(rawCandidate || ''));
  if (!req.hasClientGoogleToken && activeOwnerWorkspace?.spreadsheetId) {
    // Members sign in via Login ID + Password without client-side spreadsheet IDs; bind strictly to owner workspace
    return activeOwnerWorkspace.spreadsheetId;
  }
  return explicit || activeOwnerWorkspace?.spreadsheetId || null;
}

function requireMessSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const sessionHeader = req.headers['x-mess-session'];
  const token = typeof sessionHeader === 'string' ? sessionHeader.trim() : '';
  const verified = verifySessionToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.messUser = verified;
  next();
}

async function resolveSpreadsheetContext(
  req: AuthenticatedRequest,
  spreadsheetId: string
): Promise<{
  inspection: SpreadsheetInspection;
  permissions: PermissionMap;
  mustChangePassword: boolean;
  memberId: string;
  loginId: string;
  fullName: string;
}> {
  const inspection = await inspectSpreadsheet(req.googleToken!, spreadsheetId);
  if (!inspection.schemaComplete) {
    throw new SheetsApiError('Spreadsheet is missing required MRINAL MESS schema sheets.', 400);
  }
  if (req.hasClientGoogleToken && req.googleToken) {
    registerOwnerWorkspace(spreadsheetId, req.googleToken);
  }
  if (inspection.settings.maintenanceMode && req.messUser!.username !== 'MRINAL') {
    throw new SheetsApiError(
      inspection.settings.maintenanceMessage ||
        'System is undergoing scheduled maintenance by Master Admin. Please try again shortly.',
      503
    );
  }
  const [users, members, allPerms] = await Promise.all([
    readUsers(req.googleToken!, spreadsheetId),
    readMembers(req.googleToken!, spreadsheetId),
    readAllPermissions(req.googleToken!, spreadsheetId),
  ]);

  const account = users.find((u) => u.username === req.messUser!.username);
  if (!account || account.status === 'INACTIVE' || account.status === 'LOCKED') {
    throw new SheetsApiError('Account is disabled or locked. Contact Master Admin (MRINAL).', 403);
  }
  const member = members.find((m) => m.username === req.messUser!.username);
  if (member && account.username !== 'MRINAL') {
    if (member.lifecycleState === 'EXITED') {
      throw new SheetsApiError(
        'This member account has exited and been finalized. Historical records remain preserved.',
        403
      );
    }
    if (member.lifecycleState === 'SUSPENDED' || member.status === 'INACTIVE') {
      throw new SheetsApiError(
        'Member account is suspended or disabled. Contact Master Admin (MRINAL).',
        403
      );
    }
  }
  if (account.mustChangePassword) {
    throw new SheetsApiError('Password change is required on first login before accessing workspace data.', 403);
  }

  const permissions =
    req.messUser!.username === 'MRINAL'
      ? { ...MASTER_ADMIN_PERMISSIONS }
      : allPerms[req.messUser!.username] || { ...DEFAULT_MEMBER_PERMISSIONS };

  req.inspection = inspection;
  req.userPermissions = permissions;
  return {
    inspection,
    permissions,
    mustChangePassword: account.mustChangePassword,
    memberId: account.memberId || member?.memberId || 'MEM-001',
    loginId: account.loginId || account.username,
    fullName: member?.fullName || account.username,
  };
}

function assertPerm(permissions: PermissionMap, key: PermissionKey, role: string, username: string) {
  if (role === 'MASTER_ADMIN' && username === 'MRINAL') return;
  if (!permissions[key]) {
    throw new SheetsApiError(`Permission denied (${key}). Contact MRINAL.`, 403);
  }
}

function assertMasterAdminOnly(req: AuthenticatedRequest) {
  if (!req.messUser || req.messUser.role !== 'MASTER_ADMIN' || req.messUser.username !== 'MRINAL') {
    throw new SheetsApiError(
      'Only Master Admin (MRINAL) is authorized to create or manage member accounts and credentials.',
      403
    );
  }
}

function handleError(res: Response, err: unknown) {
  if (err instanceof SheetsApiError) {
    res
      .status(err.status >= 400 && err.status < 600 ? err.status : 500)
      .json({ error: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(500).json({ error: msg });
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.ip || 'unknown';
}

// 1. Create Brand-New "MRINAL MESS — MASTER DATABASE" Google Spreadsheet
app.post('/api/sheets/create-master-db', requireGoogleToken, async (req: AuthenticatedRequest, res) => {
  try {
    const inspection = await createMasterSpreadsheet(req.googleToken!);
    const clientKey = String(req.headers['x-client-key'] || getClientIp(req));
    activeSpreadsheetByIpOrSub.set(clientKey, inspection.spreadsheetId);
    registerOwnerWorkspace(inspection.spreadsheetId, req.googleToken!);
    res.json({ inspection });
  } catch (err) {
    handleError(res, err);
  }
});

// 2. Public non-sensitive workspace readiness status (no spreadsheetId or token exposure)
app.get('/api/sheets/workspace-status', async (_req, res) => {
  if (!activeOwnerWorkspace?.spreadsheetId || !activeOwnerWorkspace?.ownerToken) {
    res.json({
      initialized: false,
      hasAdminAccount: false,
      brandName: 'MEAL 2027',
      maintenanceMode: false,
      maintenanceMessage: '',
      ownerConnected: false,
    });
    return;
  }
  try {
    const insp = await inspectSpreadsheet(
      activeOwnerWorkspace.ownerToken,
      activeOwnerWorkspace.spreadsheetId
    );
    res.json({
      initialized: insp.schemaComplete,
      hasAdminAccount: insp.hasAdminAccount,
      brandName: insp.settings.brandName || 'MEAL 2027',
      maintenanceMode: insp.settings.maintenanceMode,
      maintenanceMessage: insp.settings.maintenanceMessage,
      ownerConnected: true,
    });
  } catch {
    activeOwnerWorkspace = null;
    res.json({
      initialized: false,
      hasAdminAccount: false,
      brandName: 'MEAL 2027',
      maintenanceMode: false,
      maintenanceMessage: '',
      ownerConnected: false,
    });
  }
});

// 2b. Get runtime-remembered spreadsheet ID if owner connected in this session
app.get('/api/sheets/session-db', requireGoogleToken, (req, res) => {
  const clientKey = String(req.headers['x-client-key'] || getClientIp(req));
  res.json({
    spreadsheetId:
      activeSpreadsheetByIpOrSub.get(clientKey) || activeOwnerWorkspace?.spreadsheetId || '',
  });
});

// 2c. Owner unlink workspace session
app.post('/api/sheets/disconnect-owner', requireMessSession, (req: AuthenticatedRequest, res) => {
  try {
    assertMasterAdminOnly(req);
    activeOwnerWorkspace = null;
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// 3. Inspect or Upgrade an Existing "MRINAL MESS — MASTER DATABASE"
app.post('/api/sheets/inspect', requireGoogleToken, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = extractSpreadsheetId(String(req.body?.spreadsheetUrlOrId || ''));
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Enter a valid Google Spreadsheet URL or ID.' });
      return;
    }
    const ensure = Boolean(req.body?.ensureSchema);
    const inspection = ensure
      ? await ensureMasterSchema(req.googleToken!, spreadsheetId)
      : await inspectSpreadsheet(req.googleToken!, spreadsheetId);

    const clientKey = String(req.headers['x-client-key'] || getClientIp(req));
    activeSpreadsheetByIpOrSub.set(clientKey, inspection.spreadsheetId);
    registerOwnerWorkspace(inspection.spreadsheetId, req.googleToken!);
    res.json({ inspection });
  } catch (err) {
    handleError(res, err);
  }
});

// 4. First-Time Master Admin (MRINAL) Setup (with optional Initial Opening Balances)
app.post('/api/auth/setup-admin', requireGoogleToken, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const adminPassword = String(req.body?.adminPassword || '');
    const fullName = String(req.body?.fullName || 'Mrinal').trim().slice(0, 80) || 'Mrinal';
    const requestedLoginId = normalizeLoginId(req.body?.loginId || 'MRINAL001');
    const openingBalances = Array.isArray(req.body?.openingBalances)
      ? (req.body.openingBalances as Array<{
          username: string;
          amount: number;
          direction: 'RECEIVABLE' | 'PAYABLE';
          openingDate?: string;
          description?: string;
        }>)
      : [];

    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }
    if (!requestedLoginId || requestedLoginId.length < 4) {
      res.status(400).json({ error: 'Admin Login ID must be at least 4 alphanumeric characters (e.g., MRINAL001).' });
      return;
    }
    const pwdErr = validatePasswordStrength(adminPassword);
    if (pwdErr) {
      res.status(400).json({ error: pwdErr });
      return;
    }

    const inspection = await ensureMasterSchema(req.googleToken!, spreadsheetId);
    registerOwnerWorkspace(spreadsheetId, req.googleToken!);
    if (inspection.hasAdminAccount) {
      res.status(409).json({ error: 'Master Admin (MRINAL) is already initialized.' });
      return;
    }

    const existingUsers = await readUsers(req.googleToken!, spreadsheetId);
    const existingMembers = await readMembers(req.googleToken!, spreadsheetId);
    const adminHash = await hashPassword(adminPassword);
    const now = new Date().toISOString();

    const mrinalMem = existingMembers.find((m) => m.username === 'MRINAL');
    if (mrinalMem) {
      await upsertMemberProfile(
        req.googleToken!,
        spreadsheetId,
        { ...mrinalMem, fullName, updatedBy: 'MRINAL', updatedAt: now },
        mrinalMem.rowNumber
      );
    }

    const mrinalUser = existingUsers.find((u) => u.username === 'MRINAL');
    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        userId: mrinalUser?.userId || 'USR-001',
        memberId: mrinalMem?.memberId || 'MEM-001',
        loginId: requestedLoginId,
        username: 'MRINAL',
        role: 'MASTER_ADMIN',
        status: 'ACTIVE',
        passwordHash: adminHash,
        mustChangePassword: false,
        failedAttempts: 0,
        lockedUntil: '',
        lastLoginAt: now,
        resetTokenHash: '',
        resetExpiresAt: '',
        createdBy: 'SYSTEM',
        createdAt: mrinalUser?.createdAt || now,
        updatedBy: 'MRINAL',
        updatedAt: now,
      },
      mrinalUser?.rowNumber
    );

    for (const [idx, mem] of (['SALMAN', 'SAJIB'] as const).entries()) {
      if (!existingUsers.some((u) => u.username === mem)) {
        const memRec = existingMembers.find((m) => m.username === mem);
        await upsertUserRecord(req.googleToken!, spreadsheetId, {
          userId: `USR-00${idx + 2}`,
          memberId: memRec?.memberId || `MEM-00${idx + 2}`,
          loginId: '',
          username: mem,
          role: 'MEMBER',
          status: 'UNCLAIMED',
          passwordHash: '',
          mustChangePassword: true,
          failedAttempts: 0,
          lockedUntil: '',
          lastLoginAt: '',
          resetTokenHash: '',
          resetExpiresAt: '',
          createdBy: 'SYSTEM',
          createdAt: now,
          updatedBy: 'SYSTEM',
          updatedAt: now,
        });
      }
    }

    const { todayDate } = getDhakaClock();
    for (const ob of openingBalances) {
      const uname = normalizeUsername(ob.username);
      const amt = Number(ob.amount);
      const memRec = existingMembers.find((m) => m.username === uname);
      if (!memRec || !Number.isFinite(amt) || amt <= 0) continue;
      const dir = ob.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
      const signed = dir === 'PAYABLE' ? -Math.abs(amt) : Math.abs(amt);
      const obDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ob.openingDate || ''))
        ? String(ob.openingDate)
        : todayDate;
      const desc = String(ob.description || `Initial ${dir.toLowerCase()} opening balance`).trim().slice(0, 180);
      await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
        month: obDate.slice(0, 7),
        memberId: memRec.memberId,
        username: uname,
        type: 'OPENING_BALANCE',
        amount: Number(signed.toFixed(2)),
        reason: `[OPENING BALANCE | ${obDate} | Approved by MRINAL] ${desc}`,
        sourceClosingId: `OPEN-${obDate}`,
        actor: 'MRINAL',
      });
    }

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: 'MRINAL',
        module: 'SYSTEM',
        action: 'INITIALIZE_ADMIN',
        recordId: requestedLoginId,
        details: `Initialized Master Admin credentials (${requestedLoginId}) and seeded SALMAN & SAJIB profiles.`,
        outcome: 'SUCCESS',
      }),
      appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${requestedLoginId} (MRINAL)`,
        role: 'MASTER_ADMIN',
        outcome: 'SUCCESS',
        reason: 'Initial Master Admin setup',
      }),
    ]);

    const { token, expiresAt } = signSessionToken(
      'MRINAL',
      'MASTER_ADMIN',
      inspection.settings.sessionTtlMinutes
    );

    res.json({
      token,
      user: {
        userId: mrinalUser?.userId || 'USR-001',
        memberId: mrinalMem?.memberId || 'MEM-001',
        loginId: requestedLoginId,
        username: 'MRINAL',
        fullName,
        role: 'MASTER_ADMIN',
        mustChangePassword: false,
        permissions: { ...MASTER_ADMIN_PERMISSIONS },
        expiresAt,
      },
      inspection: await inspectSpreadsheet(req.googleToken!, spreadsheetId),
    });
  } catch (err) {
    handleError(res, err);
  }
});

// 5. Individual Account Sign-In (Login ID + Password, never Email)
app.post('/api/auth/login', requireWorkspaceGoogleToken, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const rawLoginInput = String(req.body?.loginId ?? req.body?.username ?? '').trim();
    const password = String(req.body?.password || '');

    if (!spreadsheetId || !rawLoginInput || !password) {
      res.status(400).json({ error: 'Login ID and password are required.' });
      return;
    }

    if (rawLoginInput.includes('@')) {
      res.status(400).json({
        error: 'Sign in using your assigned Login ID (for example, SALMAN001), not your email address.',
      });
      return;
    }

    const loginId = normalizeLoginId(rawLoginInput);
    if (!loginId) {
      res.status(400).json({ error: 'Enter a valid Login ID.' });
      return;
    }

    const clientIp = getClientIp(req);
    const ipKey = `login:ip:${clientIp}`;
    const userKey = `login:id:${spreadsheetId}:${loginId}`;
    const ipCheck = checkLoginThrottle(ipKey);
    const userCheck = checkLoginThrottle(userKey);
    if (!ipCheck.allowed || !userCheck.allowed) {
      const wait = Math.max(ipCheck.retryAfterSec, userCheck.retryAfterSec);
      res.status(429).json({
        error: `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`,
        retryAfterSec: wait,
      });
      return;
    }

    const inspection = await inspectSpreadsheet(req.googleToken!, spreadsheetId);
    if (!inspection.schemaComplete) {
      res.status(400).json({ error: 'Database schema incomplete.' });
      return;
    }

    const [users, members] = await Promise.all([
      readUsers(req.googleToken!, spreadsheetId),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const account = users.find(
      (u) => (u.loginId && u.loginId === loginId) || (!u.loginId && u.username === loginId)
    );
    const member = account ? members.find((m) => m.username === account.username) : undefined;

    if (!account || !account.passwordHash.startsWith('scrypt:')) {
      recordLoginFailure(ipKey, inspection.settings.maxLoginAttempts || 5, inspection.settings.lockoutMinutes || 15);
      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: loginId,
        role: account?.role || 'UNKNOWN',
        outcome: 'DENIED',
        reason: account ? 'Account credentials not provisioned yet' : 'Unknown Login ID',
      });
      res.status(401).json({
        error: account
          ? 'This member account has not been activated yet. Ask Master Admin (MRINAL) to issue credentials.'
          : 'Invalid Login ID or password.',
      });
      return;
    }

    if (member && member.lifecycleState === 'EXITED' && account.username !== 'MRINAL') {
      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: 'DENIED',
        reason: 'Member account exited and finalized',
      });
      res.status(403).json({
        error: 'This member account has been finalized and exited. Historical statements remain preserved.',
      });
      return;
    }

    if (
      account.status === 'INACTIVE' ||
      (member && (member.status === 'INACTIVE' || member.lifecycleState === 'SUSPENDED') && account.username !== 'MRINAL')
    ) {
      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: 'DENIED',
        reason: 'Account suspended or disabled by Master Admin',
      });
      res.status(403).json({
        error: 'This account is suspended or disabled. Contact Master Admin (MRINAL) to reactivate it.',
      });
      return;
    }

    if (inspection.settings.maintenanceMode && account.username !== 'MRINAL') {
      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: 'DENIED',
        reason: 'Maintenance mode active (MRINAL only)',
      });
      res.status(503).json({
        error:
          inspection.settings.maintenanceMessage ||
          'System is undergoing scheduled maintenance by Master Admin. Please try again shortly.',
        maintenanceMode: true,
      });
      return;
    }

    if (account.lockedUntil && new Date(account.lockedUntil).getTime() > Date.now()) {
      const wait = Math.ceil((new Date(account.lockedUntil).getTime() - Date.now()) / 1000);
      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: 'LOCKED',
        reason: 'Account locked window active',
      });
      res.status(429).json({
        error: `Account temporarily locked due to failed login attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`,
        retryAfterSec: wait,
      });
      return;
    }

    const ok = await verifyPassword(password, account.passwordHash);
    if (!ok) {
      const maxAtt = inspection.settings.maxLoginAttempts || 5;
      const lockMin = inspection.settings.lockoutMinutes || 15;
      const ipFail = recordLoginFailure(ipKey, maxAtt, lockMin);
      const uFail = recordLoginFailure(userKey, maxAtt, lockMin);
      const fails = account.failedAttempts + 1;
      const shouldLock = fails >= maxAtt || uFail.locked;
      const lockedUntil = shouldLock ? new Date(Date.now() + lockMin * 60 * 1000).toISOString() : '';

      await upsertUserRecord(
        req.googleToken!,
        spreadsheetId,
        {
          ...account,
          status: shouldLock ? 'LOCKED' : 'ACTIVE',
          failedAttempts: fails,
          lockedUntil,
          updatedBy: account.username,
          updatedAt: new Date().toISOString(),
        },
        account.rowNumber
      );

      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: shouldLock ? 'LOCKED' : 'DENIED',
        reason: shouldLock ? `Locked after ${fails} failed attempts` : `Invalid password (${fails}/${maxAtt})`,
      });

      if (shouldLock || ipFail.locked) {
        res.status(429).json({
          error: `Account locked for ${lockMin} minutes due to multiple failed attempts.`,
          retryAfterSec: lockMin * 60,
        });
        return;
      }
      res.status(401).json({
        error: `Invalid Login ID or password. ${Math.max(0, maxAtt - fails)} attempt(s) remaining.`,
      });
      return;
    }

    clearLoginFailures(ipKey);
    clearLoginFailures(userKey);
    const now = new Date().toISOString();
    const resolvedLoginId = account.loginId || account.username;

    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        ...account,
        loginId: resolvedLoginId,
        status: 'ACTIVE',
        failedAttempts: 0,
        lockedUntil: '',
        lastLoginAt: now,
        updatedBy: account.username,
        updatedAt: now,
      },
      account.rowNumber
    );

    const allPerms = await readAllPermissions(req.googleToken!, spreadsheetId);
    const permissions =
      account.username === 'MRINAL'
        ? { ...MASTER_ADMIN_PERMISSIONS }
        : allPerms[account.username] || { ...DEFAULT_MEMBER_PERMISSIONS };

    await Promise.all([
      appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${resolvedLoginId} (${account.username})`,
        role: account.role,
        outcome: 'SUCCESS',
        reason: account.mustChangePassword
          ? 'Authenticated with temporary password (rotation required)'
          : 'Credentials verified',
      }),
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: account.username,
        module: 'AUTH',
        action: 'LOGIN',
        recordId: resolvedLoginId,
        details: `Signed in via Login ID ${resolvedLoginId} (${account.role}).`,
        outcome: 'SUCCESS',
      }),
    ]);

    const { token, expiresAt } = signSessionToken(
      account.username,
      account.role,
      inspection.settings.sessionTtlMinutes
    );

    res.json({
      token,
      user: {
        userId: account.userId,
        memberId: account.memberId || member?.memberId || '',
        loginId: resolvedLoginId,
        username: account.username,
        fullName: member?.fullName || account.username,
        role: account.role,
        mustChangePassword: account.mustChangePassword,
        permissions,
        expiresAt,
      },
    });
  } catch (err) {
    handleError(res, err);
  }
});

// 6. Activate / Reset Password via Single-Use Admin Code (kept for backwards compatibility)
app.post('/api/auth/reset-password', requireWorkspaceGoogleToken, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const identifier = normalizeLoginId(req.body?.loginId || req.body?.username);
    const resetCode = String(req.body?.resetCode || '').trim().toUpperCase();
    const newPassword = String(req.body?.newPassword || '');

    if (!spreadsheetId || !identifier || !resetCode || !newPassword) {
      res.status(400).json({ error: 'Login ID, one-time code, and new password are required.' });
      return;
    }

    const throttleKey = `reset:${getClientIp(req)}:${spreadsheetId}:${identifier}`;
    const throttle = checkLoginThrottle(throttleKey);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Too many invalid reset attempts. Try again in ${Math.ceil(throttle.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }

    const pwdErr = validatePasswordStrength(newPassword);
    if (pwdErr) {
      res.status(400).json({ error: pwdErr });
      return;
    }

    const users = await readUsers(req.googleToken!, spreadsheetId);
    const account = users.find((u) => u.loginId === identifier || u.username === identifier);
    if (!account || !account.resetTokenHash || !account.resetExpiresAt) {
      recordLoginFailure(throttleKey);
      res.status(400).json({ error: 'No active one-time code exists for this account.' });
      return;
    }
    if (new Date(account.resetExpiresAt).getTime() <= Date.now()) {
      recordLoginFailure(throttleKey);
      res.status(400).json({ error: 'One-time code expired. Ask MRINAL for new credentials.' });
      return;
    }

    const providedDigest = hashOneTimeToken(resetCode);
    const bufA = Buffer.from(providedDigest, 'hex');
    const bufB = Buffer.from(account.resetTokenHash, 'hex');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      recordLoginFailure(throttleKey);
      await appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: 'DENIED',
        reason: 'Invalid reset code',
      });
      res.status(401).json({ error: 'Invalid one-time code.' });
      return;
    }

    clearLoginFailures(throttleKey);
    const now = new Date().toISOString();
    const newHash = await hashPassword(newPassword);
    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        ...account,
        status: 'ACTIVE',
        passwordHash: newHash,
        mustChangePassword: false,
        failedAttempts: 0,
        lockedUntil: '',
        resetTokenHash: '',
        resetExpiresAt: '',
        updatedBy: account.username,
        updatedAt: now,
      },
      account.rowNumber
    );
    revokeAllUserSessions(account.username);

    await Promise.all([
      appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${account.loginId || account.username} (${account.username})`,
        role: account.role,
        outcome: 'RESET',
        reason: 'Activated/reset via one-time code',
      }),
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: account.username,
        module: 'AUTH',
        action: 'PASSWORD_RESET',
        recordId: account.userId,
        details: 'Password configured via one-time code.',
        outcome: 'SUCCESS',
      }),
    ]);

    res.json({ ok: true, message: 'Password configured successfully. You can now sign in.' });
  } catch (err) {
    handleError(res, err);
  }
});

// 7. Logout
app.post('/api/auth/logout', async (req, res) => {
  const token =
    typeof req.headers['x-mess-session'] === 'string' ? req.headers['x-mess-session'].trim() : '';
  const verified = verifySessionToken(token);
  revokeSessionToken(token);
  const googleToken = getGoogleToken(req) || activeOwnerWorkspace?.ownerToken || '';
  const spreadsheetId =
    resolveTargetSpreadsheetId(req, req.body?.spreadsheetId) || activeOwnerWorkspace?.spreadsheetId || '';
  if (verified && googleToken && spreadsheetId) {
    await appendLoginHistory(googleToken, spreadsheetId, {
      username: verified.username,
      role: verified.role,
      outcome: 'LOGOUT',
      reason: 'User signed out',
    });
  }
  res.json({ ok: true });
});

// 8. Change Own Password (strictly scoped to authenticated user's own account)
app.post(
  '/api/auth/change-password',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (!spreadsheetId || !currentPassword || !newPassword) {
        res.status(400).json({ error: 'Current password and new password are required.' });
        return;
      }
      const pwdErr = validatePasswordStrength(newPassword);
      if (pwdErr) {
        res.status(400).json({ error: pwdErr });
        return;
      }

      const [inspection, users, members] = await Promise.all([
        inspectSpreadsheet(req.googleToken!, spreadsheetId),
        readUsers(req.googleToken!, spreadsheetId),
        readMembers(req.googleToken!, spreadsheetId),
      ]);
      const account = users.find((u) => u.username === req.messUser!.username);
      const member = account ? members.find((m) => m.username === account.username) : undefined;
      if (
        !account ||
        account.status === 'INACTIVE' ||
        (member && member.status === 'INACTIVE' && account.username !== 'MRINAL')
      ) {
        res.status(403).json({ error: 'Account is disabled or unavailable.' });
        return;
      }
      if (account.lockedUntil && new Date(account.lockedUntil).getTime() > Date.now()) {
        res.status(429).json({ error: 'Account is temporarily locked. Contact Master Admin (MRINAL).' });
        return;
      }
      if (!(await verifyPassword(currentPassword, account.passwordHash))) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (account.mustChangePassword && newPassword === currentPassword) {
        res.status(400).json({
          error: 'New password must be different from your temporary password.',
        });
        return;
      }

      const wasMustChange = account.mustChangePassword;
      const now = new Date().toISOString();
      await upsertUserRecord(
        req.googleToken!,
        spreadsheetId,
        {
          ...account,
          status: 'ACTIVE',
          passwordHash: await hashPassword(newPassword),
          mustChangePassword: false,
          failedAttempts: 0,
          lockedUntil: '',
          updatedBy: account.username,
          updatedAt: now,
        },
        account.rowNumber
      );

      revokeAllUserSessions(account.username);
      const { token: freshToken, expiresAt } = signSessionToken(
        account.username,
        account.role,
        inspection.settings.sessionTtlMinutes
      );

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: account.username,
          module: 'AUTH',
          action: wasMustChange ? 'FIRST_LOGIN_PASSWORD_CHANGE' : 'CHANGE_PASSWORD',
          recordId: account.loginId || account.userId,
          details: wasMustChange
            ? `Completed mandatory first-login password setup for ${account.loginId || account.username}.`
            : `Changed personal password for ${account.loginId || account.username}.`,
          outcome: 'SUCCESS',
        }),
        appendLoginHistory(req.googleToken!, spreadsheetId, {
          username: `${account.loginId || account.username} (${account.username})`,
          role: account.role,
          outcome: 'RESET',
          reason: wasMustChange ? 'First-login password updated' : 'User updated own password',
        }),
      ]);

      res.json({ ok: true, token: freshToken, expiresAt });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Helper for scheduled/manual Google Drive backup execution
async function executeDriveBackupJob(
  googleToken: string,
  spreadsheetId: string,
  actor: string,
  inspection: SpreadsheetInspection,
  isAuto: boolean
) {
  const { todayDate } = getDhakaClock();
  const backup = await exportFullBackup(googleToken, spreadsheetId, actor, inspection.spreadsheetTitle);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `MRINAL_MESS_${isAuto ? 'AUTO' : 'MANUAL'}_BACKUP_${todayDate}_${stamp}.json`;
  const uploaded = await uploadBackupJsonToDrive(googleToken, backup, fileName);

  const nextSettings: MessSettings = {
    ...inspection.settings,
    lastAutoBackupDate: isAuto ? todayDate : inspection.settings.lastAutoBackupDate,
    lastBackupAt: new Date().toISOString(),
    lastBackupStatus: 'OK',
    lastBackupFileId: uploaded.fileId,
  };
  await saveSettings(googleToken, spreadsheetId, nextSettings, actor);
  await Promise.all([
    appendActivityLog(googleToken, spreadsheetId, {
      actor,
      module: 'BACKUP',
      action: isAuto ? 'AUTO_DRIVE_BACKUP' : 'MANUAL_DRIVE_BACKUP',
      recordId: uploaded.fileId,
      details: `${isAuto ? 'Automated daily' : 'Manual'} JSON backup saved to Drive (${uploaded.name}).`,
      outcome: 'SUCCESS',
    }),
    appendSystemHealthEvent(googleToken, spreadsheetId, {
      source: 'NODE_API',
      component: 'DRIVE_BACKUP',
      status: 'OK',
      message: `${isAuto ? 'Automated daily' : 'Manual'} backup completed (${uploaded.name}).`,
      detailsJson: JSON.stringify({ fileId: uploaded.fileId, sizeBytes: uploaded.sizeBytes }),
      resolved: true,
    }),
  ]);
  return uploaded;
}

// 9. Dashboard Aggregation (+ Automatic Daily Drive Backup Check for Master Admin)
app.get(
  '/api/mess/dashboard',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      const month = String(req.query?.month || '');
      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
      assertPerm(ctx.permissions, 'view_dashboard', req.messUser!.role, req.messUser!.username);

      const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
      const { todayDate, dhakaTimeHHMM } = getDhakaClock();
      const s = ctx.inspection.settings;
      const autoKey = `${spreadsheetId}:${todayDate}`;
      if (
        isMaster &&
        s.autoBackupEnabled &&
        s.lastAutoBackupDate !== todayDate &&
        dhakaTimeHHMM >= (s.autoBackupTime || '23:00') &&
        !autoBackupInFlight.has(autoKey)
      ) {
        autoBackupInFlight.add(autoKey);
        executeDriveBackupJob(req.googleToken!, spreadsheetId, 'SYSTEM_AUTO', ctx.inspection, true)
          .catch(async (backupErr) => {
            const msg = backupErr instanceof Error ? backupErr.message : 'Auto backup error';
            await Promise.all([
              saveSettings(
                req.googleToken!,
                spreadsheetId,
                {
                  ...ctx.inspection.settings,
                  lastAutoBackupDate: todayDate,
                  lastBackupAt: new Date().toISOString(),
                  lastBackupStatus: 'FAILED',
                },
                'SYSTEM_AUTO'
              ).catch(() => undefined),
              appendSystemHealthEvent(req.googleToken!, spreadsheetId, {
                source: 'NODE_API',
                component: 'AUTO_DRIVE_BACKUP',
                status: 'ERROR',
                message: `Automated daily Drive backup failed: ${msg}`,
                detailsJson: JSON.stringify({ date: todayDate }),
              }),
            ]);
          })
          .finally(() => {
            setTimeout(() => autoBackupInFlight.delete(autoKey), 60_000);
          });
      }

      const data = await readAllMessData(req.googleToken!, spreadsheetId, month, req.messUser!.username);
      if (!isMaster) {
        if (!ctx.permissions.view_deposits) data.deposits = [];
        if (!ctx.permissions.view_expenses) data.expenses = [];
        if (!ctx.permissions.view_meals) data.meals = [];
        if (!ctx.permissions.view_all_financials) {
          data.memberSummaries = data.memberSummaries.filter(
            (m) => m.username === req.messUser!.username
          );
          data.deposits = data.deposits.filter((d) => d.username === req.messUser!.username);
        }
      }

      res.json({
        dashboard: data,
        currentUser: {
          userId: '',
          memberId: ctx.memberId,
          loginId: ctx.loginId,
          username: req.messUser!.username,
          fullName: ctx.fullName,
          role: req.messUser!.role,
          mustChangePassword: ctx.mustChangePassword,
          permissions: ctx.permissions,
          expiresAt: req.messUser!.expiresAt,
        },
      });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 9b. Member Activity History (own activity + member-targeted approvals/overrides)
app.get(
  '/api/mess/my-activity',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      await resolveSpreadsheetContext(req, spreadsheetId);
      const logs = await readUserActivityLogs(req.googleToken!, spreadsheetId, req.messUser!.username);
      res.json({ logs });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 9c. Receipt Image Upload & Secure Authenticated Proxy Download
app.post(
  '/api/mess/receipts/upload',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      pruneIdempotencyCaches();
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const rawKind = String(req.body?.kind || 'DEPOSIT').toUpperCase();
      const kind: 'DEPOSIT' | 'EXPENSE' | 'DISPUTE' =
        rawKind === 'EXPENSE' ? 'EXPENSE' : rawKind === 'DISPUTE' ? 'DISPUTE' : 'DEPOSIT';
      const fileName = String(req.body?.fileName || 'receipt').slice(0, 100);
      const base64Data = String(req.body?.base64Data || '');
      if (!spreadsheetId || !base64Data) {
        res.status(400).json({ error: 'Spreadsheet ID and receipt image data are required.' });
        return;
      }

      const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
      const isMaster = req.messUser!.username === 'MRINAL';
      if (!isMaster) {
        if (kind === 'DEPOSIT') {
          if (!ctx.permissions.add_own_deposits && !ctx.permissions.edit_own_deposits && !ctx.permissions.edit_others_deposits) {
            res.status(403).json({ error: 'You are not permitted to upload deposit receipt screenshots.' });
            return;
          }
        } else if (kind === 'EXPENSE') {
          if (!ctx.permissions.add_expenses && !ctx.permissions.edit_expenses) {
            res.status(403).json({ error: 'You are not permitted to upload expense receipt screenshots.' });
            return;
          }
        }
      }

      const uploaded = await uploadReceiptImageToDrive(req.googleToken!, {
        fileName,
        base64Data,
        kind,
      });

      recentReceiptOwners.set(uploaded.fileId, {
        username: req.messUser!.username,
        expiresAt: Date.now() + 30 * 60 * 1000,
      });

      await appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: kind === 'DISPUTE' ? 'DISPUTES' : kind === 'EXPENSE' ? 'EXPENSES' : 'DEPOSITS',
        action: 'UPLOAD_RECEIPT',
        recordId: uploaded.fileId,
        details: `Uploaded ${kind.toLowerCase()} evidence image (${fileName}) to Drive.`,
        outcome: 'SUCCESS',
      });

      res.json({
        ok: true,
        fileId: uploaded.fileId,
        receiptUrl: `/api/mess/attachments/${encodeURIComponent(uploaded.fileId)}`,
        webViewLink: uploaded.webViewLink,
      });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.get(
  '/api/mess/attachments/:fileId',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      const fileId = String(req.params.fileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!spreadsheetId || !fileId) {
        res.status(400).json({ error: 'Valid spreadsheetId and attachment fileId are required.' });
        return;
      }
      const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
      const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
      const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username);
      const dep = allData.deposits.find((d) => d.receiptFileId === fileId);
      const exp = allData.expenses.find((e) => e.receiptFileId === fileId);
      const dispute = allData.disputes.find((d) => d.attachmentFileId === fileId);
      const tempOwner = recentReceiptOwners.get(fileId);

      if (!isMaster) {
        if (dep) {
          assertPerm(ctx.permissions, 'view_deposits', req.messUser!.role, req.messUser!.username);
          if (!ctx.permissions.view_all_financials && dep.username !== req.messUser!.username) {
            res.status(403).json({ error: 'Access denied to another member’s deposit receipt.' });
            return;
          }
        } else if (exp) {
          assertPerm(ctx.permissions, 'view_expenses', req.messUser!.role, req.messUser!.username);
        } else if (dispute) {
          if (dispute.username !== req.messUser!.username) {
            res.status(403).json({ error: 'Access denied to another member’s dispute attachment.' });
            return;
          }
        } else if (!tempOwner || tempOwner.username !== req.messUser!.username) {
          res.status(404).json({ error: 'Attachment not found or access denied.' });
          return;
        }
      }

      const file = await downloadDriveFileBinary(req.googleToken!, fileId);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(file.buffer);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 10. Deposits CRUD + Approval + Void
app.post('/api/mess/deposits', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  pruneIdempotencyCaches();
  let idemKey: string | null = null;
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const date = String(req.body?.date || '').trim();
    const username = normalizeUsername(req.body?.username);
    const amount = Number(req.body?.amount);
    const description = String(req.body?.description || '').trim().slice(0, 160);
    const paymentMethod = parsePaymentMethodInput(req.body?.paymentMethod);
    const transactionRef = normalizeTxRef(req.body?.transactionRef);
    const attachment = normalizeReceiptAttachment(req.body?.receiptFileId, req.body?.receiptUrl);

    if (!spreadsheetId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !username || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valid date, member, and positive BDT amount are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.username === 'MRINAL';
    if (!isMaster) {
      assertPerm(ctx.permissions, 'add_own_deposits', req.messUser!.role, req.messUser!.username);
      if (username !== req.messUser!.username) {
        res.status(403).json({ error: 'Members can only add deposits for their own account.' });
        return;
      }
    }

    idemKey = getIdempotencyKey(req, 'ADD_DEP', spreadsheetId);
    if (idemKey) {
      const cached = recentClientRequests.get(idemKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }
      if (pendingClientRequests.has(idemKey)) {
        res.status(409).json({ error: 'Duplicate submission already in progress.' });
        return;
      }
      pendingClientRequests.add(idemKey);
    }

    const [members, allData] = await Promise.all([
      readMembers(req.googleToken!, spreadsheetId),
      readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username),
    ]);
    const target = members.find((m) => m.username === username);
    if (!target) {
      res.status(404).json({ error: `Member ${username} not found.` });
      return;
    }
    if (target.lifecycleState === 'EXITED') {
      res.status(409).json({
        error: `Member ${username} has finalized exit (${target.exitDate || 'archived'}). Historical records remain preserved, but new deposits are blocked.`,
      });
      return;
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, date.slice(0, 7));

    // Server-side duplicate deposit checks
    if (transactionRef) {
      const refDup = allData.deposits.find(
        (d) =>
          d.approvalStatus !== 'VOID' &&
          d.approvalStatus !== 'REJECTED' &&
          d.transactionRef.trim().toUpperCase() === transactionRef
      );
      if (refDup) {
        res.status(409).json({
          error: `Duplicate transaction reference ${transactionRef} already recorded under ${refDup.id}.`,
        });
        return;
      }
    } else {
      const exactDup = allData.deposits.find(
        (d) =>
          d.approvalStatus !== 'VOID' &&
          d.approvalStatus !== 'REJECTED' &&
          d.date === date &&
          d.username === username &&
          Math.abs(d.amount - amount) < 0.01 &&
          d.paymentMethod === paymentMethod &&
          (d.description || '').trim().toLowerCase() === description.toLowerCase()
      );
      if (exactDup) {
        res.status(409).json({
          error: `Duplicate deposit detected for ${username} on ${date} (৳${amount.toFixed(2)}). Add a unique Transaction Ref or distinct note if intentional.`,
        });
        return;
      }
    }

    const needsApproval =
      ctx.inspection.settings.requireTransactionApproval &&
      !(isMaster && ctx.inspection.settings.autoApproveAdminEntries);
    const approvalStatus: TransactionStatus = needsApproval ? 'PENDING' : 'APPROVED';
    const now = new Date().toISOString();

    const id = await addDepositRecord(req.googleToken!, spreadsheetId, {
      date,
      memberId: target.memberId,
      username,
      amount,
      description,
      paymentMethod,
      transactionRef,
      receiptFileId: attachment.fileId,
      receiptUrl: attachment.url,
      approvalStatus,
      reviewedBy: needsApproval ? '' : req.messUser!.username,
      reviewedAt: needsApproval ? '' : now,
      reviewNote: needsApproval ? '' : 'Auto-approved',
      actor: req.messUser!.username,
    });

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'DEPOSITS',
        action: 'ADD_DEPOSIT',
        recordId: id,
        details: `${username} deposit ৳${amount.toFixed(2)} on ${date} [${paymentMethod}${transactionRef ? ` Ref:${transactionRef}` : ''}] — Status: ${approvalStatus}`,
        outcome: 'SUCCESS',
        oldValue: '',
        newValue: JSON.stringify({
          id,
          date,
          username,
          amount,
          description,
          paymentMethod,
          transactionRef,
          approvalStatus,
        }),
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername: username,
        category: 'FINANCIAL',
        title: needsApproval ? 'Deposit Submitted (Pending Approval)' : 'Deposit Approved & Recorded',
        message: needsApproval
          ? `Your ৳${amount.toFixed(2)} (${paymentMethod}) deposit on ${date} (${id}) is awaiting Master Admin approval.`
          : `৳${amount.toFixed(2)} (${paymentMethod}) deposit recorded & approved for ${username} on ${date} (${id}).`,
        actor: req.messUser!.username,
      }),
      ...(needsApproval && req.messUser!.username !== 'MRINAL'
        ? [
            createNotification(req.googleToken!, spreadsheetId, {
              targetUsername: 'MRINAL',
              category: 'FINANCIAL',
              title: `Deposit Approval Needed (${username})`,
              message: `${username} submitted ৳${amount.toFixed(2)} (${paymentMethod}${transactionRef ? ` · ${transactionRef}` : ''}) on ${date} (${id}).`,
              actor: req.messUser!.username,
            }),
          ]
        : []),
    ]);

    const responsePayload = { ok: true, id, approvalStatus };
    if (idemKey) {
      recentClientRequests.set(idemKey, { expiresAt: Date.now() + 10 * 60 * 1000, payload: responsePayload });
    }
    res.json(responsePayload);
  } catch (err) {
    handleError(res, err);
  } finally {
    if (idemKey) pendingClientRequests.delete(idemKey);
  }
});

app.put('/api/mess/deposits/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const id = String(req.params.id || '');
    const date = String(req.body?.date || '').trim();
    const username = normalizeUsername(req.body?.username);
    const amount = Number(req.body?.amount);
    const description = String(req.body?.description || '').trim().slice(0, 160);
    const paymentMethod = parsePaymentMethodInput(req.body?.paymentMethod);
    const transactionRef = normalizeTxRef(req.body?.transactionRef);
    const attachment = normalizeReceiptAttachment(req.body?.receiptFileId, req.body?.receiptUrl);

    if (!spreadsheetId || !id || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !username || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valid deposit ID, date, member, and amount are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.username === 'MRINAL';
    const [allData, members] = await Promise.all([
      readAllMessData(req.googleToken!, spreadsheetId, 'ALL'),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const existing = allData.deposits.find((d) => d.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Deposit record not found.' });
      return;
    }
    if (existing.approvalStatus === 'VOID') {
      res.status(409).json({ error: 'Voided deposit records are immutable and cannot be edited.' });
      return;
    }
    const target = members.find((m) => m.username === username);
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.lifecycleState === 'EXITED') {
      res.status(409).json({
        error: `Member ${username} has exited the mess. Historical transactions cannot be reassigned to exited members.`,
      });
      return;
    }

    if (!isMaster) {
      const own = existing.username === req.messUser!.username && username === req.messUser!.username;
      assertPerm(ctx.permissions, own ? 'edit_own_deposits' : 'edit_others_deposits', req.messUser!.role, req.messUser!.username);
    }

    if (transactionRef) {
      const refDup = allData.deposits.find(
        (d) =>
          d.id !== id &&
          d.approvalStatus !== 'VOID' &&
          d.approvalStatus !== 'REJECTED' &&
          d.transactionRef.trim().toUpperCase() === transactionRef
      );
      if (refDup) {
        res.status(409).json({
          error: `Duplicate transaction reference ${transactionRef} already exists on ${refDup.id}.`,
        });
        return;
      }
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
    if (date.slice(0, 7) !== existing.month) {
      await assertMonthEditable(req.googleToken!, spreadsheetId, date.slice(0, 7));
    }

    const resetToPending =
      !isMaster && ctx.inspection.settings.requireTransactionApproval;
    const nextStatus: TransactionStatus = resetToPending ? 'PENDING' : existing.approvalStatus;
    const finalAttachment = attachment.fileId
      ? attachment
      : { fileId: existing.receiptFileId, url: existing.receiptUrl };

    await updateDepositRecord(req.googleToken!, spreadsheetId, existing, {
      date,
      memberId: target.memberId,
      username,
      amount,
      description,
      paymentMethod,
      transactionRef,
      receiptFileId: finalAttachment.fileId,
      receiptUrl: finalAttachment.url,
      approvalStatus: nextStatus,
      reviewedBy: resetToPending ? '' : existing.reviewedBy,
      reviewedAt: resetToPending ? '' : existing.reviewedAt,
      reviewNote: resetToPending ? 'Re-submitted for approval after edit' : existing.reviewNote,
      actor: req.messUser!.username,
    });

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'DEPOSITS',
      action: 'EDIT_DEPOSIT',
      recordId: id,
      details: `Updated ${username} deposit on ${date} to ৳${amount.toFixed(2)} (${paymentMethod})`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({
        date: existing.date,
        username: existing.username,
        amount: existing.amount,
        description: existing.description,
        paymentMethod: existing.paymentMethod,
        transactionRef: existing.transactionRef,
        approvalStatus: existing.approvalStatus,
      }),
      newValue: JSON.stringify({
        date,
        username,
        amount,
        description,
        paymentMethod,
        transactionRef,
        approvalStatus: nextStatus,
      }),
    });

    res.json({ ok: true, approvalStatus: nextStatus });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/mess/deposits/:id/review', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const id = String(req.params.id || '');
    const decisionRaw = String(req.body?.decision || '').toUpperCase();
    const note = String(req.body?.note || '').trim().slice(0, 200);
    if (!spreadsheetId || !id || (decisionRaw !== 'APPROVED' && decisionRaw !== 'REJECTED')) {
      res.status(400).json({ error: 'Spreadsheet ID, deposit ID, and decision (APPROVED or REJECTED) are required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL');
    const existing = allData.deposits.find((d) => d.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Deposit record not found.' });
      return;
    }
    if (existing.approvalStatus === 'VOID') {
      res.status(409).json({ error: 'Cannot approve or reject a voided deposit.' });
      return;
    }
    if (decisionRaw === 'REJECTED' && note.length < 3) {
      res.status(400).json({ error: 'Provide a short reason when rejecting a deposit.' });
      return;
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
    const status = decisionRaw as TransactionStatus;
    await reviewDepositRecord(req.googleToken!, spreadsheetId, existing, {
      status,
      reviewer: req.messUser!.username,
      note: note || (status === 'APPROVED' ? 'Verified by Master Admin' : 'Rejected by Master Admin'),
    });

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'DEPOSITS',
        action: status === 'APPROVED' ? 'APPROVE_DEPOSIT' : 'REJECT_DEPOSIT',
        recordId: id,
        details: `${status} deposit ${id} for ${existing.username} (৳${existing.amount.toFixed(2)})${note ? ` — ${note}` : ''}`,
        outcome: 'SUCCESS',
        oldValue: JSON.stringify({ approvalStatus: existing.approvalStatus }),
        newValue: JSON.stringify({ approvalStatus: status, note }),
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername: existing.username,
        category: 'FINANCIAL',
        title: `Deposit ${status === 'APPROVED' ? 'Approved' : 'Rejected'} (${id})`,
        message: `Master Admin marked your deposit of ৳${existing.amount.toFixed(2)} (${existing.date}) as ${status}.${note ? ` Note: ${note}` : ''}`,
        actor: req.messUser!.username,
      }),
    ]);

    res.json({ ok: true, approvalStatus: status });
  } catch (err) {
    handleError(res, err);
  }
});

async function handleVoidDeposit(req: AuthenticatedRequest, res: Response, requireExplicitReason: boolean) {
  const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
  const id = String(req.params.id || '');
  const rawReason = String(req.body?.reason || '').trim().slice(0, 220);
  if (!spreadsheetId || !id) {
    res.status(400).json({ error: 'Spreadsheet ID and deposit ID are required.' });
    return;
  }
  if (requireExplicitReason && rawReason.length < 4) {
    res.status(400).json({ error: 'Please provide a void/cancellation reason (min 4 characters).' });
    return;
  }
  const reason = rawReason || 'Voided by authorized administrator';

  const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
  const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL');
  const existing = allData.deposits.find((d) => d.id === id);
  if (!existing) {
    res.status(404).json({ error: 'Deposit record not found.' });
    return;
  }
  if (existing.approvalStatus === 'VOID') {
    res.status(409).json({ error: 'This deposit is already voided.' });
    return;
  }

  const isOwnPending =
    existing.username === req.messUser!.username && existing.approvalStatus === 'PENDING';
  if (!isOwnPending) {
    assertPerm(ctx.permissions, 'delete_deposits', req.messUser!.role, req.messUser!.username);
  }

  await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
  await reviewDepositRecord(req.googleToken!, spreadsheetId, existing, {
    status: 'VOID',
    reviewer: req.messUser!.username,
    note: reason,
  });

  await Promise.all([
    appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'DEPOSITS',
      action: 'VOID_DEPOSIT',
      recordId: id,
      details: `Voided deposit ${id} for ${existing.username} (৳${existing.amount.toFixed(2)}, ${existing.date}). Reason: ${reason}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ approvalStatus: existing.approvalStatus, amount: existing.amount }),
      newValue: JSON.stringify({ approvalStatus: 'VOID', reason }),
    }),
    createNotification(req.googleToken!, spreadsheetId, {
      targetUsername: existing.username,
      category: 'FINANCIAL',
      title: `Deposit Voided (${id})`,
      message: `Deposit ${id} (৳${existing.amount.toFixed(2)}, ${existing.date}) was voided by ${req.messUser!.username}. Reason: ${reason}`,
      actor: req.messUser!.username,
    }),
  ]);

  res.json({ ok: true, approvalStatus: 'VOID' });
}

app.post('/api/mess/deposits/:id/void', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    await handleVoidDeposit(req, res, true);
  } catch (err) {
    handleError(res, err);
  }
});

// Preserves historical ledger row using VOID status (never permanently deletes financial rows)
app.delete('/api/mess/deposits/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    await handleVoidDeposit(req, res, false);
  } catch (err) {
    handleError(res, err);
  }
});

// 11. Expenses CRUD + Approval + Void
app.post('/api/mess/expenses', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  pruneIdempotencyCaches();
  let idemKey: string | null = null;
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const date = String(req.body?.date || '').trim();
    const category = String(req.body?.category || 'Bazar').trim().slice(0, 60) || 'Bazar';
    const description = String(req.body?.description || '').trim().slice(0, 160);
    const paidByUsername = normalizeUsername(req.body?.paidByUsername);
    const amount = Number(req.body?.amount);
    const note = String(req.body?.note || '').trim().slice(0, 160);
    const paymentMethod = parsePaymentMethodInput(req.body?.paymentMethod);
    const transactionRef = normalizeTxRef(req.body?.transactionRef);
    const attachment = normalizeReceiptAttachment(req.body?.receiptFileId, req.body?.receiptUrl);

    if (!spreadsheetId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !description || !paidByUsername || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valid date, description, paidBy, and positive BDT amount are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.username === 'MRINAL';
    assertPerm(ctx.permissions, 'add_expenses', req.messUser!.role, req.messUser!.username);

    idemKey = getIdempotencyKey(req, 'ADD_EXP', spreadsheetId);
    if (idemKey) {
      const cached = recentClientRequests.get(idemKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }
      if (pendingClientRequests.has(idemKey)) {
        res.status(409).json({ error: 'Duplicate expense submission already in progress.' });
        return;
      }
      pendingClientRequests.add(idemKey);
    }

    const [members, allData] = await Promise.all([
      readMembers(req.googleToken!, spreadsheetId),
      readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username),
    ]);
    const target = members.find((m) => m.username === paidByUsername);
    if (!target) {
      res.status(404).json({ error: 'Paying member not found.' });
      return;
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, date.slice(0, 7));

    if (transactionRef) {
      const refDup = allData.expenses.find(
        (e) =>
          e.approvalStatus !== 'VOID' &&
          e.approvalStatus !== 'REJECTED' &&
          e.transactionRef.trim().toUpperCase() === transactionRef
      );
      if (refDup) {
        res.status(409).json({
          error: `Duplicate transaction reference ${transactionRef} already recorded under ${refDup.id}.`,
        });
        return;
      }
    } else {
      const exactDup = allData.expenses.find(
        (e) =>
          e.approvalStatus !== 'VOID' &&
          e.approvalStatus !== 'REJECTED' &&
          e.date === date &&
          e.paidByUsername === paidByUsername &&
          e.category.toLowerCase() === category.toLowerCase() &&
          Math.abs(e.amount - amount) < 0.01 &&
          e.description.trim().toLowerCase() === description.toLowerCase()
      );
      if (exactDup) {
        res.status(409).json({
          error: `Duplicate expense detected for "${description}" (৳${amount.toFixed(2)}) on ${date}. Add a unique Transaction Ref or distinct note if intentional.`,
        });
        return;
      }
    }

    const needsApproval =
      ctx.inspection.settings.requireTransactionApproval &&
      !(isMaster && ctx.inspection.settings.autoApproveAdminEntries);
    const approvalStatus: TransactionStatus = needsApproval ? 'PENDING' : 'APPROVED';
    const now = new Date().toISOString();

    const id = await addExpenseRecord(req.googleToken!, spreadsheetId, {
      date,
      category,
      description,
      paidByMemberId: target.memberId,
      paidByUsername,
      amount,
      note,
      paymentMethod,
      transactionRef,
      receiptFileId: attachment.fileId,
      receiptUrl: attachment.url,
      approvalStatus,
      reviewedBy: needsApproval ? '' : req.messUser!.username,
      reviewedAt: needsApproval ? '' : now,
      reviewNote: needsApproval ? '' : 'Auto-approved',
      actor: req.messUser!.username,
    });

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'EXPENSES',
        action: 'ADD_EXPENSE',
        recordId: id,
        details: `${category}: ${description} ৳${amount.toFixed(2)} paid by ${paidByUsername} [${paymentMethod}] — Status: ${approvalStatus}`,
        outcome: 'SUCCESS',
        oldValue: '',
        newValue: JSON.stringify({
          id,
          date,
          category,
          description,
          paidByUsername,
          amount,
          note,
          paymentMethod,
          transactionRef,
          approvalStatus,
        }),
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername: needsApproval ? 'MRINAL' : 'ALL',
        category: 'FINANCIAL',
        title: needsApproval ? `Expense Approval Needed (${paidByUsername})` : 'New Approved Expense',
        message: `${category}: ${description} — ৳${amount.toFixed(2)} paid by ${paidByUsername} (${date}) [${id}].`,
        actor: req.messUser!.username,
      }),
    ]);

    const responsePayload = { ok: true, id, approvalStatus };
    if (idemKey) {
      recentClientRequests.set(idemKey, { expiresAt: Date.now() + 10 * 60 * 1000, payload: responsePayload });
    }
    res.json(responsePayload);
  } catch (err) {
    handleError(res, err);
  } finally {
    if (idemKey) pendingClientRequests.delete(idemKey);
  }
});

app.put('/api/mess/expenses/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const id = String(req.params.id || '');
    const date = String(req.body?.date || '').trim();
    const category = String(req.body?.category || 'Bazar').trim().slice(0, 60) || 'Bazar';
    const description = String(req.body?.description || '').trim().slice(0, 160);
    const paidByUsername = normalizeUsername(req.body?.paidByUsername);
    const amount = Number(req.body?.amount);
    const note = String(req.body?.note || '').trim().slice(0, 160);
    const paymentMethod = parsePaymentMethodInput(req.body?.paymentMethod);
    const transactionRef = normalizeTxRef(req.body?.transactionRef);
    const attachment = normalizeReceiptAttachment(req.body?.receiptFileId, req.body?.receiptUrl);

    if (!spreadsheetId || !id || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !description || !paidByUsername || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valid expense ID, date, description, paidBy, and amount are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.username === 'MRINAL';
    assertPerm(ctx.permissions, 'edit_expenses', req.messUser!.role, req.messUser!.username);

    const [allData, members] = await Promise.all([
      readAllMessData(req.googleToken!, spreadsheetId, 'ALL'),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const existing = allData.expenses.find((e) => e.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Expense record not found.' });
      return;
    }
    if (existing.approvalStatus === 'VOID') {
      res.status(409).json({ error: 'Voided expense records are immutable and cannot be edited.' });
      return;
    }
    const target = members.find((m) => m.username === paidByUsername);
    if (!target) {
      res.status(404).json({ error: 'Paying member not found.' });
      return;
    }

    if (transactionRef) {
      const refDup = allData.expenses.find(
        (e) =>
          e.id !== id &&
          e.approvalStatus !== 'VOID' &&
          e.approvalStatus !== 'REJECTED' &&
          e.transactionRef.trim().toUpperCase() === transactionRef
      );
      if (refDup) {
        res.status(409).json({
          error: `Duplicate transaction reference ${transactionRef} already exists on ${refDup.id}.`,
        });
        return;
      }
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
    if (date.slice(0, 7) !== existing.month) {
      await assertMonthEditable(req.googleToken!, spreadsheetId, date.slice(0, 7));
    }

    const resetToPending = !isMaster && ctx.inspection.settings.requireTransactionApproval;
    const nextStatus: TransactionStatus = resetToPending ? 'PENDING' : existing.approvalStatus;
    const finalAttachment = attachment.fileId
      ? attachment
      : { fileId: existing.receiptFileId, url: existing.receiptUrl };

    await updateExpenseRecord(req.googleToken!, spreadsheetId, existing, {
      date,
      category,
      description,
      paidByMemberId: target.memberId,
      paidByUsername,
      amount,
      note,
      paymentMethod,
      transactionRef,
      receiptFileId: finalAttachment.fileId,
      receiptUrl: finalAttachment.url,
      approvalStatus: nextStatus,
      reviewedBy: resetToPending ? '' : existing.reviewedBy,
      reviewedAt: resetToPending ? '' : existing.reviewedAt,
      reviewNote: resetToPending ? 'Re-submitted for approval after edit' : existing.reviewNote,
      actor: req.messUser!.username,
    });

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'EXPENSES',
      action: 'EDIT_EXPENSE',
      recordId: id,
      details: `Updated "${description}" to ৳${amount.toFixed(2)} (${date}, ${paymentMethod})`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({
        date: existing.date,
        category: existing.category,
        description: existing.description,
        paidByUsername: existing.paidByUsername,
        amount: existing.amount,
        paymentMethod: existing.paymentMethod,
        transactionRef: existing.transactionRef,
        approvalStatus: existing.approvalStatus,
      }),
      newValue: JSON.stringify({
        date,
        category,
        description,
        paidByUsername,
        amount,
        paymentMethod,
        transactionRef,
        approvalStatus: nextStatus,
      }),
    });

    res.json({ ok: true, approvalStatus: nextStatus });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/mess/expenses/:id/review', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const id = String(req.params.id || '');
    const decisionRaw = String(req.body?.decision || '').toUpperCase();
    const note = String(req.body?.note || '').trim().slice(0, 200);
    if (!spreadsheetId || !id || (decisionRaw !== 'APPROVED' && decisionRaw !== 'REJECTED')) {
      res.status(400).json({ error: 'Spreadsheet ID, expense ID, and decision (APPROVED or REJECTED) are required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL');
    const existing = allData.expenses.find((e) => e.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Expense record not found.' });
      return;
    }
    if (existing.approvalStatus === 'VOID') {
      res.status(409).json({ error: 'Cannot approve or reject a voided expense.' });
      return;
    }
    if (decisionRaw === 'REJECTED' && note.length < 3) {
      res.status(400).json({ error: 'Provide a short reason when rejecting an expense.' });
      return;
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
    const status = decisionRaw as TransactionStatus;
    await reviewExpenseRecord(req.googleToken!, spreadsheetId, existing, {
      status,
      reviewer: req.messUser!.username,
      note: note || (status === 'APPROVED' ? 'Verified by Master Admin' : 'Rejected by Master Admin'),
    });

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'EXPENSES',
        action: status === 'APPROVED' ? 'APPROVE_EXPENSE' : 'REJECT_EXPENSE',
        recordId: id,
        details: `${status} expense ${id} ("${existing.description}", ৳${existing.amount.toFixed(2)})${note ? ` — ${note}` : ''}`,
        outcome: 'SUCCESS',
        oldValue: JSON.stringify({ approvalStatus: existing.approvalStatus }),
        newValue: JSON.stringify({ approvalStatus: status, note }),
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername: existing.paidByUsername,
        category: 'FINANCIAL',
        title: `Expense ${status === 'APPROVED' ? 'Approved' : 'Rejected'} (${id})`,
        message: `Expense "${existing.description}" (৳${existing.amount.toFixed(2)}, ${existing.date}) was ${status}.${note ? ` Note: ${note}` : ''}`,
        actor: req.messUser!.username,
      }),
    ]);

    res.json({ ok: true, approvalStatus: status });
  } catch (err) {
    handleError(res, err);
  }
});

async function handleVoidExpense(req: AuthenticatedRequest, res: Response, requireExplicitReason: boolean) {
  const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
  const id = String(req.params.id || '');
  const rawReason = String(req.body?.reason || '').trim().slice(0, 220);
  if (!spreadsheetId || !id) {
    res.status(400).json({ error: 'Spreadsheet ID and expense ID are required.' });
    return;
  }
  if (requireExplicitReason && rawReason.length < 4) {
    res.status(400).json({ error: 'Please provide a void/cancellation reason (min 4 characters).' });
    return;
  }
  const reason = rawReason || 'Voided by authorized administrator';

  const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
  const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL');
  const existing = allData.expenses.find((e) => e.id === id);
  if (!existing) {
    res.status(404).json({ error: 'Expense record not found.' });
    return;
  }
  if (existing.approvalStatus === 'VOID') {
    res.status(409).json({ error: 'This expense is already voided.' });
    return;
  }

  const isOwnPending =
    existing.createdBy === req.messUser!.username && existing.approvalStatus === 'PENDING';
  if (!isOwnPending) {
    assertPerm(ctx.permissions, 'delete_expenses', req.messUser!.role, req.messUser!.username);
  }

  await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
  await reviewExpenseRecord(req.googleToken!, spreadsheetId, existing, {
    status: 'VOID',
    reviewer: req.messUser!.username,
    note: reason,
  });

  await Promise.all([
    appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'EXPENSES',
      action: 'VOID_EXPENSE',
      recordId: id,
      details: `Voided expense ${id} ("${existing.description}", ৳${existing.amount.toFixed(2)}, ${existing.date}). Reason: ${reason}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ approvalStatus: existing.approvalStatus, amount: existing.amount }),
      newValue: JSON.stringify({ approvalStatus: 'VOID', reason }),
    }),
    createNotification(req.googleToken!, spreadsheetId, {
      targetUsername: existing.paidByUsername,
      category: 'FINANCIAL',
      title: `Expense Voided (${id})`,
      message: `Expense ${id} ("${existing.description}", ৳${existing.amount.toFixed(2)}) was voided by ${req.messUser!.username}. Reason: ${reason}`,
      actor: req.messUser!.username,
    }),
  ]);

  res.json({ ok: true, approvalStatus: 'VOID' });
}

app.post('/api/mess/expenses/:id/void', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    await handleVoidExpense(req, res, true);
  } catch (err) {
    handleError(res, err);
  }
});

// Preserves historical ledger row using VOID status (never permanently deletes financial rows)
app.delete('/api/mess/expenses/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    await handleVoidExpense(req, res, false);
  } catch (err) {
    handleError(res, err);
  }
});

// 12. Actual Meals CRUD (LUNCH & DINNER ONLY, 0/1, duplicate prevented per date+member)
app.post('/api/mess/meals', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const date = String(req.body?.date || '').trim();
    const entries = req.body?.entries as Array<{ username: string; lunch: unknown; dinner: unknown; note?: string }> | undefined;
    if (!spreadsheetId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(entries) || entries.length === 0) {
      res.status(400).json({ error: 'Valid date and meal entries are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    await assertMonthEditable(req.googleToken!, spreadsheetId, date.slice(0, 7));

    const [allData, members] = await Promise.all([
      readAllMessData(req.googleToken!, spreadsheetId, 'ALL'),
      readMembers(req.googleToken!, spreadsheetId),
    ]);

    const summaryParts: string[] = [];
    const oldParts: Record<string, { lunch: number; dinner: number }> = {};
    const newParts: Record<string, { lunch: number; dinner: number }> = {};

    for (const entry of entries) {
      const username = normalizeUsername(entry.username);
      const lunch = Number(entry.lunch);
      const dinner = Number(entry.dinner);
      if (!username || ![0, 1].includes(lunch) || ![0, 1].includes(dinner)) {
        res.status(400).json({ error: 'Lunch and Dinner values must strictly be 0 or 1.' });
        return;
      }
      const member = members.find((m) => m.username === username);
      if (!member) {
        res.status(404).json({ error: `Member ${username} not found.` });
        return;
      }
      if (member.lifecycleState === 'EXITED') {
        res.status(409).json({
          error: `Cannot log new meals for EXITED member ${username} (exited ${member.exitDate || 'archived'}).`,
        });
        return;
      }
      const existing = allData.meals.find((m) => m.date === date && m.username === username);

      if (req.messUser!.username !== 'MRINAL') {
        if (username === req.messUser!.username) {
          assertPerm(ctx.permissions, existing ? 'edit_own_meals' : 'add_own_meals', req.messUser!.role, req.messUser!.username);
        } else {
          assertPerm(ctx.permissions, 'edit_others_meals', req.messUser!.role, req.messUser!.username);
        }
      }

      if (existing) {
        oldParts[username] = { lunch: existing.lunch, dinner: existing.dinner };
      }
      newParts[username] = { lunch, dinner };

      await upsertMealRecord(req.googleToken!, spreadsheetId, existing, {
        date,
        memberId: member.memberId,
        username,
        lunch: lunch as 0 | 1,
        dinner: dinner as 0 | 1,
        note: String(entry.note || '').trim().slice(0, 120),
        actor: req.messUser!.username,
      });
      summaryParts.push(`${username}(L:${lunch},D:${dinner})`);
    }

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MEALS',
      action: 'SAVE_ACTUAL_MEALS',
      recordId: date,
      details: `Saved actual meals for ${date}: ${summaryParts.join(' ')}`,
      outcome: 'SUCCESS',
      oldValue: Object.keys(oldParts).length > 0 ? JSON.stringify(oldParts) : '',
      newValue: JSON.stringify(newParts),
    });

    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/mess/meals/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const id = String(req.params.id || '');
    if (!spreadsheetId || !id) {
      res.status(400).json({ error: 'Spreadsheet ID and meal ID are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    assertPerm(ctx.permissions, 'delete_meals', req.messUser!.role, req.messUser!.username);

    const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL');
    const existing = allData.meals.find((m) => m.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Meal entry not found.' });
      return;
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
    await deleteMealRecord(req.googleToken!, spreadsheetId, existing.rowNumber);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MEALS',
      action: 'DELETE_MEAL',
      recordId: id,
      details: `Deleted meal entry for ${existing.username} on ${existing.date}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ date: existing.date, username: existing.username, lunch: existing.lunch, dinner: existing.dinner }),
      newValue: '',
    });

    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// 13. Meal ON/OFF Schedule (MEAL_STATUS, separate from actual MEALS)
app.post('/api/mess/schedule', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const date = String(req.body?.date || '').trim();
    const username = normalizeUsername(req.body?.username);
    const lunchOn = Boolean(req.body?.lunchOn);
    const dinnerOn = Boolean(req.body?.dinnerOn);
    if (!spreadsheetId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !username) {
      res.status(400).json({ error: 'Valid spreadsheetId, date, and member username are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
    const [allData, members] = await Promise.all([
      readAllMessData(req.googleToken!, spreadsheetId, 'ALL'),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const member = members.find((m) => m.username === username);
    if (!member) {
      res.status(404).json({ error: `Member ${username} not found.` });
      return;
    }
    if (member.lifecycleState === 'EXITED') {
      res.status(409).json({
        error: `Member ${username} has exited the mess. Meal scheduling is disabled.`,
      });
      return;
    }
    if (!isMaster && member.lifecycleState === 'SUSPENDED') {
      res.status(403).json({
        error: 'Suspended accounts cannot modify meal schedules. Contact Master Admin (MRINAL).',
      });
      return;
    }
    const existing = allData.mealSchedules.find((s) => s.date === date && s.username === username);

    if (!isMaster) {
      assertPerm(ctx.permissions, 'change_own_schedule', req.messUser!.role, req.messUser!.username);
      if (username !== req.messUser!.username) {
        res.status(403).json({ error: 'Members can only change their own meal schedule.' });
        return;
      }

      const { todayDate, dhakaTimeHHMM } = getDhakaClock();
      const s = ctx.inspection.settings;
      if (date < todayDate && !s.allowPastDateSchedule) {
        res.status(403).json({ error: 'Past-date schedule changes require Master Admin approval.' });
        return;
      }
      if (date > todayDate) {
        if (!s.allowFutureDateSchedule) {
          res.status(403).json({ error: 'Future-date scheduling is disabled by Master Admin.' });
          return;
        }
        const diffDays = Math.round(
          (new Date(date).getTime() - new Date(todayDate).getTime()) / 86400000
        );
        if (diffDays > s.maxFutureDays) {
          res.status(400).json({ error: `Future scheduling is limited to ${s.maxFutureDays} days ahead.` });
          return;
        }
      }
      if (date === todayDate && s.lockTodayAfterCutoff) {
        const prevLunch = existing ? existing.lunchOn : false;
        const prevDinner = existing ? existing.dinnerOn : false;
        if (dhakaTimeHHMM >= s.lunchCutoffTime && lunchOn !== prevLunch) {
          res.status(403).json({
            error: `Today's Lunch schedule locked after ${s.lunchCutoffTime} cut-off.`,
          });
          return;
        }
        if (dhakaTimeHHMM >= s.dinnerCutoffTime && dinnerOn !== prevDinner) {
          res.status(403).json({
            error: `Today's Dinner schedule locked after ${s.dinnerCutoffTime} cut-off.`,
          });
          return;
        }
      }
    }

    await assertMonthEditable(req.googleToken!, spreadsheetId, date.slice(0, 7));

    const overriddenByAdmin = isMaster && username !== req.messUser!.username;
    const id = await upsertScheduleRecord(req.googleToken!, spreadsheetId, existing, {
      date,
      memberId: member.memberId,
      username,
      lunchOn,
      dinnerOn,
      overriddenByAdmin,
      actor: req.messUser!.username,
    });

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'MEAL_STATUS',
        action: overriddenByAdmin ? 'ADMIN_SCHEDULE_OVERRIDE' : 'UPDATE_SCHEDULE',
        recordId: id,
        details: `${username} ${date}: Lunch=${lunchOn ? 'ON' : 'OFF'}, Dinner=${dinnerOn ? 'ON' : 'OFF'}${overriddenByAdmin ? ' (Admin Override)' : ''}`,
        outcome: 'SUCCESS',
        oldValue: existing ? JSON.stringify({ lunchOn: existing.lunchOn, dinnerOn: existing.dinnerOn }) : '',
        newValue: JSON.stringify({ lunchOn, dinnerOn, overriddenByAdmin }),
      }),
      ...(overriddenByAdmin
        ? [
            createNotification(req.googleToken!, spreadsheetId, {
              targetUsername: username,
              category: 'MEAL',
              title: `Meal Schedule Updated by Admin (${date})`,
              message: `Master Admin (${req.messUser!.username}) updated your ${date} meal schedule: Lunch ${lunchOn ? 'ON' : 'OFF'}, Dinner ${dinnerOn ? 'ON' : 'OFF'}.`,
              actor: req.messUser!.username,
            }),
          ]
        : []),
    ]);

    res.json({ ok: true, id, overriddenByAdmin });
  } catch (err) {
    handleError(res, err);
  }
});

// 14. Master Admin Control Center Endpoints
app.get('/api/admin/console', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID required.' });
      return;
    }
    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
    if (!isMaster && !ctx.permissions.manage_members && !ctx.permissions.access_admin_settings) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }

    const [users, members, permissions, logs] = await Promise.all([
      readUsers(req.googleToken!, spreadsheetId),
      readMembers(req.googleToken!, spreadsheetId),
      readAllPermissions(req.googleToken!, spreadsheetId),
      readLogsAndHistory(req.googleToken!, spreadsheetId),
    ]);

    res.json({
      members: members.map(({ rowNumber: _rn, ...m }) => m),
      users: toPublicUsers(users, members),
      permissions,
      activityLogs: logs.activityLogs,
      loginHistory: logs.loginHistory,
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/accounts/generate-login-id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const baseName = String(req.body?.baseName || req.body?.username || '').trim();
    if (!spreadsheetId || !baseName) {
      res.status(400).json({ error: 'Spreadsheet ID and base member name are required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const users = await readUsers(req.googleToken!, spreadsheetId);
    const existingLoginIds = new Set(users.map((u) => u.loginId).filter(Boolean));
    const loginId = generateUniqueLoginId(baseName, existingLoginIds);
    res.json({ loginId });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/accounts/create', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const mode = req.body?.mode === 'new' ? 'new' : 'existing';
    const passwordMode = req.body?.passwordMode === 'custom' ? 'custom' : 'auto';
    const customPassword = String(req.body?.customPassword || '');
    const customLoginIdRaw = req.body?.loginId;

    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }

    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const [existingMembers, existingUsers] = await Promise.all([
      readMembers(req.googleToken!, spreadsheetId),
      readUsers(req.googleToken!, spreadsheetId),
    ]);

    const existingLoginIds = new Set(existingUsers.map((u) => u.loginId).filter(Boolean));
    const now = new Date().toISOString();

    let targetUsername = '';
    let targetMemberId = '';
    let targetFullName = '';

    if (mode === 'existing') {
      targetUsername = normalizeUsername(req.body?.memberUsername || req.body?.username);
      const mem = existingMembers.find((m) => m.username === targetUsername);
      if (!mem) {
        res.status(404).json({ error: 'Selected member profile was not found.' });
        return;
      }
      const existingUser = existingUsers.find((u) => u.username === targetUsername);
      if (existingUser && existingUser.passwordHash.startsWith('scrypt:')) {
        res.status(409).json({
          error: `Login credentials already exist for ${targetUsername} (${existingUser.loginId || targetUsername}). Use Reset Password instead.`,
        });
        return;
      }
      targetMemberId = mem.memberId;
      targetFullName = mem.fullName;
    } else {
      targetUsername = normalizeUsername(req.body?.username);
      targetFullName = String(req.body?.fullName || '').trim().slice(0, 80);
      const phone = String(req.body?.phone || '').trim().slice(0, 30);
      const email = String(req.body?.email || '').trim().slice(0, 80);
      const roomOrUnit = String(req.body?.roomOrUnit || '').trim().slice(0, 40);

      if (!targetUsername || targetUsername.length < 3 || !targetFullName) {
        res.status(400).json({ error: 'Valid Member Key (3+ chars) and Full Name are required.' });
        return;
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (existingMembers.some((m) => m.username === targetUsername)) {
        res.status(409).json({ error: `Member ${targetUsername} already exists.` });
        return;
      }

      targetMemberId = generateId('MEM');
      await upsertMemberProfile(req.googleToken!, spreadsheetId, {
        memberId: targetMemberId,
        username: targetUsername,
        fullName: targetFullName,
        phone,
        email,
        roomOrUnit,
        role: 'MEMBER',
        status: 'ACTIVE',
        joinedAt: now.slice(0, 10),
        createdBy: 'MRINAL',
        createdAt: now,
        updatedBy: 'MRINAL',
        updatedAt: now,
        lifecycleState: 'ACTIVE',
        exitDate: '',
        finalBalance: null,
        settlementStatus: '',
      });
      await saveMemberPermissions(req.googleToken!, spreadsheetId, targetUsername, DEFAULT_MEMBER_PERMISSIONS);

      const ob = req.body?.openingBalance as
        | { amount?: unknown; direction?: unknown; openingDate?: unknown; description?: unknown }
        | undefined;
      if (ob && Number(ob.amount) > 0) {
        const obAmount = Number(ob.amount);
        const dir = String(ob.direction || 'RECEIVABLE').toUpperCase() === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
        const obDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ob.openingDate || ''))
          ? String(ob.openingDate)
          : now.slice(0, 10);
        const signed = dir === 'PAYABLE' ? -Math.abs(obAmount) : Math.abs(obAmount);
        const obReason =
          String(ob.description || '').trim().slice(0, 200) ||
          `Initial opening ${dir.toLowerCase()} balance configured on onboarding (${obDate})`;
        const adjId = await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
          month: obDate.slice(0, 7),
          memberId: targetMemberId,
          username: targetUsername,
          type: 'OPENING_BALANCE',
          amount: signed,
          reason: `${obDate}: ${obReason}`,
          sourceClosingId: '',
          actor: 'MRINAL',
        });
        await appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: 'MRINAL',
          module: 'ADJUSTMENTS',
          action: 'CONFIGURE_OPENING_BALANCE',
          recordId: adjId,
          details: `Configured onboarding opening balance for ${targetUsername}: ${dir} ৳${Math.abs(signed).toFixed(2)} as of ${obDate}.`,
          outcome: 'SUCCESS',
          oldValue: '',
          newValue: JSON.stringify({ openingDate: obDate, direction: dir, amount: signed, description: obReason }),
        });
      }
    }

    const assignedLoginId = customLoginIdRaw
      ? normalizeLoginId(customLoginIdRaw)
      : generateUniqueLoginId(targetUsername, existingLoginIds);

    if (!assignedLoginId || assignedLoginId.length < 4) {
      res.status(400).json({ error: 'Login ID must be at least 4 alphanumeric characters (e.g., SALMAN001).' });
      return;
    }
    const loginCollision = existingUsers.find(
      (u) => u.loginId === assignedLoginId && u.username !== targetUsername
    );
    if (loginCollision) {
      res.status(409).json({ error: `Login ID ${assignedLoginId} is already assigned to another member.` });
      return;
    }

    let temporaryPassword = '';
    if (passwordMode === 'custom') {
      const pwdErr = validatePasswordStrength(customPassword);
      if (pwdErr) {
        res.status(400).json({ error: pwdErr });
        return;
      }
      temporaryPassword = customPassword;
    } else {
      temporaryPassword = generateStrongTempPassword(12);
    }

    const passwordHash = await hashPassword(temporaryPassword);
    const existingUserRow = existingUsers.find((u) => u.username === targetUsername);

    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        userId: existingUserRow?.userId || generateId('USR'),
        memberId: existingUserRow?.memberId || targetMemberId,
        loginId: assignedLoginId,
        username: targetUsername,
        role: targetUsername === 'MRINAL' ? 'MASTER_ADMIN' : 'MEMBER',
        status: 'ACTIVE',
        passwordHash,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: '',
        lastLoginAt: existingUserRow?.lastLoginAt || '',
        resetTokenHash: '',
        resetExpiresAt: '',
        createdBy: existingUserRow?.createdBy || 'MRINAL',
        createdAt: existingUserRow?.createdAt || now,
        updatedBy: 'MRINAL',
        updatedAt: now,
      },
      existingUserRow?.rowNumber
    );

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: 'MRINAL',
        module: 'ACCOUNTS',
        action: 'CREATE_MEMBER_ACCOUNT',
        recordId: assignedLoginId,
        details: `Master Admin created login account ${assignedLoginId} for ${targetUsername} (${targetMemberId}) with MUST_CHANGE_PASSWORD=TRUE.`,
        outcome: 'SUCCESS',
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername,
        category: 'SECURITY',
        title: 'Account Credentials Provisioned',
        message: `Master Admin (MRINAL) issued Login ID ${assignedLoginId}. You will be required to set a new personal password on first login.`,
        actor: 'MRINAL',
      }),
    ]);

    res.json({
      ok: true,
      credentials: {
        memberId: targetMemberId,
        memberName: targetFullName,
        username: targetUsername,
        loginId: assignedLoginId,
        temporaryPassword,
        actionType: 'CREATED',
      },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/accounts/reset-password', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const targetUsername = normalizeUsername(req.body?.username);
    const passwordMode = req.body?.passwordMode === 'custom' ? 'custom' : 'auto';
    const customPassword = String(req.body?.customPassword || '');

    if (!spreadsheetId || !targetUsername) {
      res.status(400).json({ error: 'Spreadsheet ID and target member username are required.' });
      return;
    }

    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    if (targetUsername === 'MRINAL') {
      res.status(400).json({
        error: 'Use Change Own Password in your account menu to update the Master Admin password.',
      });
      return;
    }

    const [users, members] = await Promise.all([
      readUsers(req.googleToken!, spreadsheetId),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const user = users.find((u) => u.username === targetUsername);
    const member = members.find((m) => m.username === targetUsername);
    if (!member && !user) {
      res.status(404).json({ error: 'Member account not found.' });
      return;
    }

    let temporaryPassword = '';
    if (passwordMode === 'custom') {
      const pwdErr = validatePasswordStrength(customPassword);
      if (pwdErr) {
        res.status(400).json({ error: pwdErr });
        return;
      }
      temporaryPassword = customPassword;
    } else {
      temporaryPassword = generateStrongTempPassword(12);
    }

    const existingLoginIds = new Set(users.map((u) => u.loginId).filter(Boolean));
    const resolvedLoginId =
      user?.loginId || generateUniqueLoginId(targetUsername, existingLoginIds);
    const passwordHash = await hashPassword(temporaryPassword);
    const now = new Date().toISOString();
    const nextStatus = user?.status === 'INACTIVE' || member?.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';

    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        userId: user?.userId || generateId('USR'),
        memberId: user?.memberId || member?.memberId || '',
        loginId: resolvedLoginId,
        username: targetUsername,
        role: 'MEMBER',
        status: nextStatus,
        passwordHash,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: '',
        lastLoginAt: user?.lastLoginAt || '',
        resetTokenHash: '',
        resetExpiresAt: '',
        createdBy: user?.createdBy || 'MRINAL',
        createdAt: user?.createdAt || now,
        updatedBy: 'MRINAL',
        updatedAt: now,
      },
      user?.rowNumber
    );

    revokeAllUserSessions(targetUsername);

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: 'MRINAL',
        module: 'ACCOUNTS',
        action: 'ADMIN_RESET_PASSWORD',
        recordId: resolvedLoginId,
        details: `Master Admin issued a temporary password reset for ${resolvedLoginId} (${targetUsername}).`,
        outcome: 'SUCCESS',
      }),
      appendLoginHistory(req.googleToken!, spreadsheetId, {
        username: `${resolvedLoginId} (${targetUsername})`,
        role: 'MEMBER',
        outcome: 'RESET',
        reason: 'Temporary password issued by Master Admin (MRINAL)',
      }),
    ]);

    res.json({
      ok: true,
      credentials: {
        memberId: user?.memberId || member?.memberId || '',
        memberName: member?.fullName || targetUsername,
        username: targetUsername,
        loginId: resolvedLoginId,
        temporaryPassword,
        actionType: 'PASSWORD_RESET',
      },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/members', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const username = normalizeUsername(req.body?.username);
    const fullName = String(req.body?.fullName || '').trim().slice(0, 80);
    const phone = String(req.body?.phone || '').trim().slice(0, 30);
    const email = String(req.body?.email || '').trim().slice(0, 80);
    const roomOrUnit = String(req.body?.roomOrUnit || '').trim().slice(0, 40);

    if (!spreadsheetId || !username || username.length < 3 || !fullName) {
      res.status(400).json({ error: 'Valid username (3+ chars) and full name are required.' });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const existingMembers = await readMembers(req.googleToken!, spreadsheetId);
    if (existingMembers.some((m) => m.username === username)) {
      res.status(409).json({ error: `Member ${username} already exists.` });
      return;
    }

    const now = new Date().toISOString();
    const memberId = generateId('MEM');
    const userId = generateId('USR');

    await upsertMemberProfile(req.googleToken!, spreadsheetId, {
      memberId,
      username,
      fullName,
      phone,
      email,
      roomOrUnit,
      role: 'MEMBER',
      status: 'ACTIVE',
      joinedAt: now.slice(0, 10),
      createdBy: req.messUser!.username,
      createdAt: now,
      updatedBy: req.messUser!.username,
      updatedAt: now,
      lifecycleState: 'ACTIVE',
      exitDate: '',
      finalBalance: null,
      settlementStatus: '',
    });

    await upsertUserRecord(req.googleToken!, spreadsheetId, {
      userId,
      memberId,
      loginId: '',
      username,
      role: 'MEMBER',
      status: 'UNCLAIMED',
      passwordHash: '',
      mustChangePassword: true,
      failedAttempts: 0,
      lockedUntil: '',
      lastLoginAt: '',
      resetTokenHash: '',
      resetExpiresAt: '',
      createdBy: req.messUser!.username,
      createdAt: now,
      updatedBy: req.messUser!.username,
      updatedAt: now,
    });

    await saveMemberPermissions(req.googleToken!, spreadsheetId, username, DEFAULT_MEMBER_PERMISSIONS);

    const ob = req.body?.openingBalance as
      | { amount?: unknown; direction?: unknown; openingDate?: unknown; description?: unknown }
      | undefined;
    if (ob && Number(ob.amount) > 0) {
      const obAmount = Number(ob.amount);
      const dir = String(ob.direction || 'RECEIVABLE').toUpperCase() === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
      const obDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ob.openingDate || ''))
        ? String(ob.openingDate)
        : now.slice(0, 10);
      const signed = dir === 'PAYABLE' ? -Math.abs(obAmount) : Math.abs(obAmount);
      const obReason =
        String(ob.description || '').trim().slice(0, 200) ||
        `Initial opening ${dir.toLowerCase()} balance configured on onboarding (${obDate})`;
      const adjId = await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
        month: obDate.slice(0, 7),
        memberId,
        username,
        type: 'OPENING_BALANCE',
        amount: signed,
        reason: `${obDate}: ${obReason}`,
        sourceClosingId: '',
        actor: req.messUser!.username,
      });
      await appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'ADJUSTMENTS',
        action: 'CONFIGURE_OPENING_BALANCE',
        recordId: adjId,
        details: `Configured onboarding opening balance for ${username}: ${dir} ৳${Math.abs(signed).toFixed(2)} as of ${obDate}.`,
        outcome: 'SUCCESS',
        oldValue: '',
        newValue: JSON.stringify({ openingDate: obDate, direction: dir, amount: signed, description: obReason }),
      });
    }

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MEMBERS',
      action: 'CREATE_MEMBER',
      recordId: memberId,
      details: `Created member ${username} (${fullName})`,
      outcome: 'SUCCESS',
    });

    res.json({ ok: true, memberId, username });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/admin/members/:username', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const targetUsername = normalizeUsername(req.params.username);
    const fullName = String(req.body?.fullName || '').trim().slice(0, 80);
    const phone = String(req.body?.phone || '').trim().slice(0, 30);
    const email = String(req.body?.email || '').trim().slice(0, 80);
    const roomOrUnit = String(req.body?.roomOrUnit || '').trim().slice(0, 40);
    const requestedLoginId = req.body?.loginId !== undefined ? normalizeLoginId(req.body.loginId) : undefined;
    const requestedRole = String(req.body?.role || 'MEMBER').toUpperCase() === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'MEMBER';

    if (!spreadsheetId || !targetUsername || !fullName) {
      res.status(400).json({ error: 'Valid spreadsheetId, username, and fullName are required.' });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (requestedLoginId !== undefined && requestedLoginId.length > 0 && requestedLoginId.length < 4) {
      res.status(400).json({ error: 'Login ID must be at least 4 alphanumeric characters.' });
      return;
    }

    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    if (targetUsername === 'MRINAL' && requestedRole !== 'MASTER_ADMIN') {
      res.status(403).json({ error: 'MRINAL Master Admin authority cannot be removed.' });
      return;
    }
    const finalRole: UserRole = targetUsername === 'MRINAL' ? 'MASTER_ADMIN' : 'MEMBER';

    const [members, users] = await Promise.all([
      readMembers(req.googleToken!, spreadsheetId),
      readUsers(req.googleToken!, spreadsheetId),
    ]);
    const member = members.find((m) => m.username === targetUsername);
    if (!member) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    if (requestedLoginId) {
      const collision = users.find(
        (u) => u.loginId === requestedLoginId && u.username !== targetUsername
      );
      if (collision) {
        res.status(409).json({ error: `Login ID ${requestedLoginId} is already assigned to ${collision.username}.` });
        return;
      }
    }

    const now = new Date().toISOString();
    await upsertMemberProfile(
      req.googleToken!,
      spreadsheetId,
      {
        ...member,
        fullName,
        phone,
        email,
        roomOrUnit,
        role: finalRole,
        updatedBy: req.messUser!.username,
        updatedAt: now,
      },
      member.rowNumber
    );

    const user = users.find((u) => u.username === targetUsername);
    if (user && (user.role !== finalRole || (requestedLoginId && requestedLoginId !== user.loginId))) {
      await upsertUserRecord(
        req.googleToken!,
        spreadsheetId,
        {
          ...user,
          role: finalRole,
          loginId: requestedLoginId || user.loginId,
          updatedBy: req.messUser!.username,
          updatedAt: now,
        },
        user.rowNumber
      );
    }

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MEMBERS',
      action: 'EDIT_MEMBER',
      recordId: member.memberId,
      details: `Updated profile for ${targetUsername}${requestedLoginId ? ` (Login ID: ${requestedLoginId})` : ''}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ fullName: member.fullName, email: member.email, phone: member.phone, roomOrUnit: member.roomOrUnit, role: member.role, loginId: user?.loginId || '' }),
      newValue: JSON.stringify({ fullName, email, phone, roomOrUnit, role: finalRole, loginId: requestedLoginId || user?.loginId || '' }),
    });

    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/admin/permissions', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const username = normalizeUsername(req.body?.username);
    const permissions = req.body?.permissions as Partial<PermissionMap> | undefined;
    if (!spreadsheetId || !username || !permissions) {
      res.status(400).json({ error: 'Valid spreadsheetId, username, and permissions are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    assertPerm(ctx.permissions, 'access_admin_settings', req.messUser!.role, req.messUser!.username);

    const updated = await saveMemberPermissions(req.googleToken!, spreadsheetId, username, permissions);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'PERMISSIONS',
      action: 'UPDATE_PERMISSIONS',
      recordId: username,
      details: `Updated dynamic permission matrix for ${username}.`,
      outcome: 'SUCCESS',
    });

    res.json({ ok: true, permissions: updated });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/toggle-status', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const username = normalizeUsername(req.body?.username);
    const active = Boolean(req.body?.active);
    if (!spreadsheetId || !username) {
      res.status(400).json({ error: 'Valid spreadsheetId and username are required.' });
      return;
    }
    if (username === 'MRINAL') {
      res.status(403).json({ error: 'MRINAL Master Admin cannot be deactivated.' });
      return;
    }

    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const [users, members] = await Promise.all([
      readUsers(req.googleToken!, spreadsheetId),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const now = new Date().toISOString();
    const user = users.find((u) => u.username === username);
    const member = members.find((m) => m.username === username);
    const nextUserStatus = active
      ? user?.passwordHash.startsWith('scrypt:')
        ? 'ACTIVE'
        : 'UNCLAIMED'
      : 'INACTIVE';

    if (user) {
      await upsertUserRecord(
        req.googleToken!,
        spreadsheetId,
        {
          ...user,
          status: nextUserStatus,
          failedAttempts: active ? 0 : user.failedAttempts,
          lockedUntil: active ? '' : user.lockedUntil,
          updatedBy: req.messUser!.username,
          updatedAt: now,
        },
        user.rowNumber
      );
    }
    if (member) {
      await upsertMemberProfile(
        req.googleToken!,
        spreadsheetId,
        {
          ...member,
          status: active ? 'ACTIVE' : 'INACTIVE',
          updatedBy: req.messUser!.username,
          updatedAt: now,
        },
        member.rowNumber
      );
    }

    if (!active) {
      revokeAllUserSessions(username);
    }

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MEMBERS',
      action: active ? 'ACTIVATE_ACCOUNT' : 'DEACTIVATE_ACCOUNT',
      recordId: user?.loginId || username,
      details: `${username} (${user?.loginId || 'no Login ID'}) account status set to ${nextUserStatus}`,
      outcome: 'SUCCESS',
    });

    res.json({ ok: true, status: nextUserStatus });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/unlock-user', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const username = normalizeUsername(req.body?.username);
    if (!spreadsheetId || !username) {
      res.status(400).json({ error: 'Valid spreadsheetId and username required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const users = await readUsers(req.googleToken!, spreadsheetId);
    const user = users.find((u) => u.username === username);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const now = new Date().toISOString();
    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        ...user,
        status: user.passwordHash.startsWith('scrypt:') ? 'ACTIVE' : 'UNCLAIMED',
        failedAttempts: 0,
        lockedUntil: '',
        updatedBy: req.messUser!.username,
        updatedAt: now,
      },
      user.rowNumber
    );

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'USERS',
      action: 'UNLOCK_USER',
      recordId: user.loginId || username,
      details: `Cleared login lockout for ${username}.`,
      outcome: 'SUCCESS',
    });

    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/issue-reset', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const username = normalizeUsername(req.body?.username);
    if (!spreadsheetId || !username) {
      res.status(400).json({ error: 'Valid spreadsheetId and username are required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    assertMasterAdminOnly(req);

    const [users, members] = await Promise.all([
      readUsers(req.googleToken!, spreadsheetId),
      readMembers(req.googleToken!, spreadsheetId),
    ]);
    const user = users.find((u) => u.username === username);
    const member = members.find((m) => m.username === username);
    if (!member && !user) {
      res.status(404).json({ error: 'Member account not found.' });
      return;
    }

    const code = generateOneTimeResetCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    await upsertUserRecord(
      req.googleToken!,
      spreadsheetId,
      {
        userId: user?.userId || generateId('USR'),
        memberId: user?.memberId || member?.memberId || '',
        loginId: user?.loginId || '',
        username,
        role: username === 'MRINAL' ? 'MASTER_ADMIN' : user?.role || 'MEMBER',
        status: user?.status || 'UNCLAIMED',
        passwordHash: user?.passwordHash || '',
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: '',
        lastLoginAt: user?.lastLoginAt || '',
        resetTokenHash: hashOneTimeToken(code),
        resetExpiresAt: expiresAt,
        createdBy: user?.createdBy || req.messUser!.username,
        createdAt: user?.createdAt || now,
        updatedBy: req.messUser!.username,
        updatedAt: now,
      },
      user?.rowNumber
    );

    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'USERS',
      action: 'ISSUE_RESET_CODE',
      recordId: username,
      details: `Issued 15-minute single-use activation/reset code for ${username}.`,
      outcome: 'SUCCESS',
    });

    res.json({ username, resetCode: code, expiresAt });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/admin/settings', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const raw = req.body?.settings as Partial<MessSettings> | undefined;
    if (!spreadsheetId || !raw) {
      res.status(400).json({ error: 'Spreadsheet ID and settings are required.' });
      return;
    }
    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    assertPerm(ctx.permissions, 'access_admin_settings', req.messUser!.role, req.messUser!.username);

    const cur = ctx.inspection.settings;
    const next: MessSettings = {
      brandName: String(raw.brandName || cur.brandName).trim().slice(0, 80) || 'MRINAL MESS',
      currency: 'BDT',
      activeMonth: /^\d{4}-\d{2}$/.test(String(raw.activeMonth || ''))
        ? String(raw.activeMonth)
        : cur.activeMonth,
      lunchCutoffTime: /^\d{2}:\d{2}$/.test(String(raw.lunchCutoffTime || ''))
        ? String(raw.lunchCutoffTime)
        : cur.lunchCutoffTime,
      dinnerCutoffTime: /^\d{2}:\d{2}$/.test(String(raw.dinnerCutoffTime || ''))
        ? String(raw.dinnerCutoffTime)
        : cur.dinnerCutoffTime,
      lockTodayAfterCutoff:
        raw.lockTodayAfterCutoff !== undefined
          ? Boolean(raw.lockTodayAfterCutoff)
          : cur.lockTodayAfterCutoff,
      allowPastDateSchedule:
        raw.allowPastDateSchedule !== undefined
          ? Boolean(raw.allowPastDateSchedule)
          : cur.allowPastDateSchedule,
      allowFutureDateSchedule:
        raw.allowFutureDateSchedule !== undefined
          ? Boolean(raw.allowFutureDateSchedule)
          : cur.allowFutureDateSchedule,
      maxFutureDays: Math.min(90, Math.max(1, Number(raw.maxFutureDays) || cur.maxFutureDays)),
      sessionTtlMinutes: Math.min(
        1440,
        Math.max(15, Number(raw.sessionTtlMinutes) || cur.sessionTtlMinutes)
      ),
      maxLoginAttempts: Math.min(
        20,
        Math.max(3, Number(raw.maxLoginAttempts) || cur.maxLoginAttempts)
      ),
      lockoutMinutes: Math.min(
        120,
        Math.max(5, Number(raw.lockoutMinutes) || cur.lockoutMinutes)
      ),
      excludedExpenseCategories: Array.isArray(raw.excludedExpenseCategories)
        ? raw.excludedExpenseCategories.map((c) => String(c).trim()).filter(Boolean)
        : cur.excludedExpenseCategories,
      carryForwardEnabled:
        raw.carryForwardEnabled !== undefined
          ? Boolean(raw.carryForwardEnabled)
          : cur.carryForwardEnabled,
      autoCloseEnabled:
        raw.autoCloseEnabled !== undefined
          ? Boolean(raw.autoCloseEnabled)
          : cur.autoCloseEnabled,
      autoCloseDay: Math.min(28, Math.max(1, Number(raw.autoCloseDay) || cur.autoCloseDay || 1)),
      autoCloseTime: /^\d{2}:\d{2}$/.test(String(raw.autoCloseTime || ''))
        ? String(raw.autoCloseTime)
        : cur.autoCloseTime || '09:00',
      statementBrandName:
        String(raw.statementBrandName || cur.statementBrandName || 'MEAL 2027').trim().slice(0, 60) ||
        'MEAL 2027',
      statementTagline:
        String(raw.statementTagline || cur.statementTagline || 'Smart Mess Management').trim().slice(0, 80) ||
        'Smart Mess Management',
      requireTransactionApproval:
        raw.requireTransactionApproval !== undefined
          ? Boolean(raw.requireTransactionApproval)
          : cur.requireTransactionApproval,
      autoApproveAdminEntries:
        raw.autoApproveAdminEntries !== undefined
          ? Boolean(raw.autoApproveAdminEntries)
          : cur.autoApproveAdminEntries,
      autoBackupEnabled:
        raw.autoBackupEnabled !== undefined ? Boolean(raw.autoBackupEnabled) : cur.autoBackupEnabled,
      autoBackupTime: /^\d{2}:\d{2}$/.test(String(raw.autoBackupTime || ''))
        ? String(raw.autoBackupTime)
        : cur.autoBackupTime || '23:00',
      lastAutoBackupDate: cur.lastAutoBackupDate || '',
      lastBackupAt: cur.lastBackupAt || '',
      lastBackupStatus: cur.lastBackupStatus || 'NEVER',
      lastBackupFileId: cur.lastBackupFileId || '',
      dailyEmailQuota: Math.min(2000, Math.max(10, Number(raw.dailyEmailQuota) || cur.dailyEmailQuota || 100)),
      maintenanceMode:
        raw.maintenanceMode !== undefined ? Boolean(raw.maintenanceMode) : cur.maintenanceMode,
      maintenanceMessage:
        String(raw.maintenanceMessage || cur.maintenanceMessage || '').trim().slice(0, 240) ||
        'System is undergoing scheduled maintenance by Master Admin. Please try again shortly.',
    };

    await saveSettings(req.googleToken!, spreadsheetId, next, req.messUser!.username);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'SETTINGS',
      action: 'UPDATE_SETTINGS',
      recordId: 'SYSTEM',
      details: `Updated settings (Approval=${next.requireTransactionApproval}, AutoBackup=${next.autoBackupEnabled}@${next.autoBackupTime}, Maintenance=${next.maintenanceMode}).`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify(cur),
      newValue: JSON.stringify(next),
    });

    res.json({ ok: true, settings: next });
  } catch (err) {
    handleError(res, err);
  }
});

// 15. Downloadable PDF Receipts & Vouchers
app.get('/api/mess/receipt/:kind/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    const kindRaw = String(req.params.kind || '').toUpperCase();
    const id = String(req.params.id || '');
    if (!spreadsheetId || !id || (kindRaw !== 'DEPOSIT' && kindRaw !== 'EXPENSE')) {
      res.status(400).json({ error: 'Valid spreadsheetId, receipt type (DEPOSIT/EXPENSE), and record ID are required.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
    const data = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username);

    if (kindRaw === 'DEPOSIT') {
      if (!isMaster) assertPerm(ctx.permissions, 'view_deposits', req.messUser!.role, req.messUser!.username);
      const dep = data.deposits.find((d) => d.id === id);
      if (!dep) {
        res.status(404).json({ error: 'Deposit receipt not found.' });
        return;
      }
      if (!isMaster && !ctx.permissions.view_all_financials && dep.username !== req.messUser!.username) {
        res.status(403).json({ error: 'You are not permitted to download another member’s deposit receipt.' });
        return;
      }
      const member = data.members.find((m) => m.username === dep.username);
      const pdf = await generateReceiptPdfBuffer('DEPOSIT', dep, member?.fullName || dep.username);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="MRINAL_MESS_RECEIPT_${dep.id}.pdf"`);
      res.send(pdf);
      return;
    }

    if (!isMaster) assertPerm(ctx.permissions, 'view_expenses', req.messUser!.role, req.messUser!.username);
    const exp = data.expenses.find((e) => e.id === id);
    if (!exp) {
      res.status(404).json({ error: 'Expense voucher not found.' });
      return;
    }
    const member = data.members.find((m) => m.username === exp.paidByUsername);
    const pdf = await generateReceiptPdfBuffer('EXPENSE', exp, member?.fullName || exp.paidByUsername);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="MRINAL_MESS_VOUCHER_${exp.id}.pdf"`);
    res.send(pdf);
  } catch (err) {
    handleError(res, err);
  }
});

// 16. Balance Carry-Forward, Closed-Month Audited Corrections & Void Adjustments (Master Admin Only)
app.post('/api/mess/adjustments', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  pruneIdempotencyCaches();
  let idemKey: string | null = null;
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const month = String(req.body?.month || '').trim();
    const username = normalizeUsername(req.body?.username);
    const type = String(req.body?.type || 'CORRECTION').toUpperCase() as AdjustmentType;
    const amount = Number(req.body?.amount);
    const reason = String(req.body?.reason || '').trim().slice(0, 220);
    if (
      !spreadsheetId ||
      !/^\d{4}-\d{2}$/.test(month) ||
      !username ||
      !['CARRY_FORWARD', 'CREDIT', 'DEDUCTION', 'CORRECTION'].includes(type) ||
      !Number.isFinite(amount) ||
      amount === 0 ||
      !reason
    ) {
      res.status(400).json({ error: 'Valid month, member, type, non-zero signed amount, and reason are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can record financial adjustments.' });
      return;
    }

    await resolveSpreadsheetContext(req, spreadsheetId);
    idemKey = getIdempotencyKey(req, 'ADD_ADJ', spreadsheetId);
    if (idemKey) {
      const cached = recentClientRequests.get(idemKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }
      pendingClientRequests.add(idemKey);
    }

    const monthClosed = await isMonthClosed(req.googleToken!, spreadsheetId, month);
    if (monthClosed && type !== 'CORRECTION') {
      res.status(403).json({
        error: `Month ${month} is closed. Only audited Admin CORRECTION entries (or reopening the month) are allowed.`,
      });
      return;
    }
    if (monthClosed && reason.length < 8) {
      res.status(400).json({
        error: 'Closed-month audited corrections require a detailed reason (at least 8 characters).',
      });
      return;
    }

    const [members, dash] = await Promise.all([
      readMembers(req.googleToken!, spreadsheetId),
      readAllMessData(req.googleToken!, spreadsheetId, month, req.messUser!.username),
    ]);
    const target = members.find((m) => m.username === username);
    if (!target) {
      res.status(404).json({ error: `Member ${username} not found.` });
      return;
    }

    const sourceClosingId = monthClosed ? dash.selectedMonthClosing?.closingId || '' : '';
    const beforeMember = dash.memberSummaries.find((s) => s.username === username);
    const signedAmount = type === 'DEDUCTION' && amount > 0 ? -amount : amount;

    const id = await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
      month,
      memberId: target.memberId,
      username,
      type,
      amount: signedAmount,
      reason,
      sourceClosingId,
      actor: req.messUser!.username,
    });

    const oldSnapBalance = beforeMember?.balance ?? 0;
    const newEffectiveBalance = oldSnapBalance + signedAmount;

    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'ADJUSTMENTS',
        action: monthClosed ? 'CLOSED_MONTH_ADMIN_CORRECTION' : 'ADD_ADJUSTMENT',
        recordId: id,
        details: `${monthClosed ? '[CLOSED-MONTH CORRECTION] ' : ''}${type} adjustment for ${username} (${month}): ৳${signedAmount.toFixed(2)} — ${reason}`,
        outcome: 'SUCCESS',
        oldValue: JSON.stringify({ month, monthClosed, sourceClosingId, priorBalance: oldSnapBalance }),
        newValue: JSON.stringify({ id, month, username, type, amount: signedAmount, newBalance: newEffectiveBalance, reason }),
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername: username,
        category: 'FINANCIAL',
        title: monthClosed ? `Audited Closed-Month Correction (${month})` : `Balance Adjustment (${month})`,
        message: `${type}: ৳${signedAmount.toFixed(2)} recorded for ${username} by Master Admin (${reason}).`,
        actor: req.messUser!.username,
      }),
    ]);

    const responsePayload = { ok: true, id, closedMonthCorrection: monthClosed };
    if (idemKey) {
      recentClientRequests.set(idemKey, { expiresAt: Date.now() + 10 * 60 * 1000, payload: responsePayload });
    }
    res.json(responsePayload);
  } catch (err) {
    handleError(res, err);
  } finally {
    if (idemKey) pendingClientRequests.delete(idemKey);
  }
});

async function handleVoidAdjustment(req: AuthenticatedRequest, res: Response, requireExplicitReason: boolean) {
  const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
  const id = String(req.params.id || '');
  const rawReason = String(req.body?.reason || '').trim().slice(0, 220);
  if (!spreadsheetId || !id) {
    res.status(400).json({ error: 'Spreadsheet ID and adjustment ID are required.' });
    return;
  }
  if (req.messUser!.username !== 'MRINAL') {
    res.status(403).json({ error: 'Only Master Admin (MRINAL) can void adjustments.' });
    return;
  }
  if (requireExplicitReason && rawReason.length < 4) {
    res.status(400).json({ error: 'Please provide a void reason (min 4 characters).' });
    return;
  }
  const reason = rawReason || 'Voided by Master Admin';

  await resolveSpreadsheetContext(req, spreadsheetId);
  const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL');
  const existing = allData.adjustments.find((a) => a.id === id);
  if (!existing) {
    res.status(404).json({ error: 'Adjustment record not found.' });
    return;
  }
  if (existing.status === 'VOID') {
    res.status(409).json({ error: 'This adjustment is already voided.' });
    return;
  }

  await assertMonthEditable(req.googleToken!, spreadsheetId, existing.month);
  await voidAdjustmentRecord(req.googleToken!, spreadsheetId, existing, {
    actor: req.messUser!.username,
    reason,
  });

  await Promise.all([
    appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'ADJUSTMENTS',
      action: 'VOID_ADJUSTMENT',
      recordId: id,
      details: `Voided ${existing.type} adjustment (৳${existing.amount.toFixed(2)}) for ${existing.username} (${existing.month}). Reason: ${reason}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ status: existing.status, amount: existing.amount, reason: existing.reason }),
      newValue: JSON.stringify({ status: 'VOID', voidReason: reason }),
    }),
    createNotification(req.googleToken!, spreadsheetId, {
      targetUsername: existing.username,
      category: 'FINANCIAL',
      title: `Adjustment Voided (${id})`,
      message: `${existing.type} adjustment of ৳${existing.amount.toFixed(2)} (${existing.month}) was voided by ${req.messUser!.username}. Reason: ${reason}`,
      actor: req.messUser!.username,
    }),
  ]);
  res.json({ ok: true, status: 'VOID' });
}

app.post('/api/mess/adjustments/:id/void', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    await handleVoidAdjustment(req, res, true);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/mess/adjustments/:id', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    await handleVoidAdjustment(req, res, false);
  } catch (err) {
    handleError(res, err);
  }
});

// 17. In-App Notification Center Read Markers
app.post('/api/mess/notifications/read', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const notificationId = String(req.body?.notificationId || '');
    if (!spreadsheetId || !notificationId) {
      res.status(400).json({ error: 'Spreadsheet ID and notification ID are required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    await markNotificationRead(req.googleToken!, spreadsheetId, notificationId, req.messUser!.username);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/mess/notifications/read-all', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    await markAllNotificationsRead(req.googleToken!, spreadsheetId, req.messUser!.username);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// 18. MEAL 2027 Monthly Closing, Validation, Individual PDFs & Private Email Dispatch (Master Admin)
app.get('/api/admin/closing/validate', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    const month = String(req.query?.month || '');
    if (!spreadsheetId || !/^\d{4}-\d{2}$/.test(month)) {
      res.status(400).json({ error: 'Valid spreadsheetId and YYYY-MM month are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can access Monthly Closing Console.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const result = await validateAndPreviewMonth(req.googleToken!, spreadsheetId, month);
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/admin/closing/pdf', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    const month = String(req.query?.month || '');
    const targetUsername = normalizeUsername(req.query?.username);
    if (!spreadsheetId || !/^\d{4}-\d{2}$/.test(month) || !targetUsername) {
      res.status(400).json({ error: 'Valid spreadsheetId, month, and username are required.' });
      return;
    }
    // Strict privacy: members can only download their OWN statement PDF; MRINAL can download any member's individual PDF.
    if (req.messUser!.username !== 'MRINAL' && req.messUser!.username !== targetUsername) {
      res.status(403).json({ error: 'Access denied: you may only download your own personal monthly statement.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const { validation, closing } = await validateAndPreviewMonth(req.googleToken!, spreadsheetId, month);
    let snap = validation.previews.find((p) => p.username === targetUsername);
    if (closing && closing.status === 'CLOSED') {
      try {
        const parsed = JSON.parse(closing.snapshotJson) as typeof validation.previews;
        const found = parsed.find((p) => p.username === targetUsername);
        if (found) snap = found;
      } catch {}
    }
    if (!snap) {
      res.status(404).json({ error: `Statement snapshot not found for ${targetUsername}.` });
      return;
    }

    const dash = await readAllMessData(req.googleToken!, spreadsheetId, month, req.messUser!.username);
    const pdf = await generateStatementPdfBuffer(
      snap,
      dash.inspection.settings.statementBrandName || 'MEAL 2027',
      dash.inspection.settings.statementTagline || 'Smart Mess Management',
      closing?.closingId || `PREVIEW-${month}`
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${buildStatementPdfFilename(snap)}"`);
    res.send(pdf);
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/closing/generate-pdfs', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const month = String(req.body?.month || '');
    if (!spreadsheetId || !/^\d{4}-\d{2}$/.test(month)) {
      res.status(400).json({ error: 'Valid spreadsheetId and YYYY-MM month are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can archive monthly statement PDFs to Google Drive.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const archived = await generateAndArchiveClosingPdfs(req.googleToken!, spreadsheetId, month);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MONTHLY_CLOSINGS',
      action: 'ARCHIVE_STATEMENT_PDFS',
      recordId: month,
      details: `Generated and archived ${archived.length} individual PDF statements to Google Drive (MEAL 2027/Monthly Statements).`,
      outcome: 'SUCCESS',
      oldValue: '',
      newValue: JSON.stringify(archived),
    });
    res.json({ ok: true, archived });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/closing/close', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const month = String(req.body?.month || '');
    if (!spreadsheetId || !/^\d{4}-\d{2}$/.test(month)) {
      res.status(400).json({ error: 'Valid spreadsheetId and YYYY-MM month are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can close and lock a monthly period.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const result = await closeMonthLedger(req.googleToken!, spreadsheetId, month, req.messUser!.username);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MONTHLY_CLOSINGS',
      action: 'CLOSE_MONTH',
      recordId: result.closing.closingId,
      details: `Closed & locked ${month}. Meal Rate: ৳${result.closing.mealRate.toFixed(2)}, Meals: ${result.closing.totalMeals}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ month, status: 'OPEN' }),
      newValue: JSON.stringify({ closingId: result.closing.closingId, month, status: 'CLOSED', mealRate: result.closing.mealRate }),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/closing/reopen', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const month = String(req.body?.month || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 240);
    if (!spreadsheetId || !/^\d{4}-\d{2}$/.test(month) || reason.length < 4) {
      res.status(400).json({ error: 'Valid spreadsheetId, month, and reopen reason (min 4 chars) are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can reopen a closed month.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const reopened = await reopenMonthLedger(req.googleToken!, spreadsheetId, month, reason, req.messUser!.username);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'MONTHLY_CLOSINGS',
      action: 'REOPEN_MONTH',
      recordId: reopened.closingId,
      details: `Reopened closed month ${month}. Reason: ${reason}`,
      outcome: 'SUCCESS',
      oldValue: JSON.stringify({ month, status: 'CLOSED' }),
      newValue: JSON.stringify({ month, status: 'REOPENED', reason }),
    });
    res.json({ ok: true, closing: reopened });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/closing/send-emails', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const month = String(req.body?.month || '');
    const mode = req.body?.mode === 'retry' ? 'retry' : 'send';
    if (!spreadsheetId || !/^\d{4}-\d{2}$/.test(month)) {
      res.status(400).json({ error: 'Valid spreadsheetId and YYYY-MM month are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can dispatch monthly financial statement emails.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const dispatch = await sendMonthlyStatementsBatch(req.googleToken!, spreadsheetId, month, mode, req.messUser!.username);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'EMAIL_LOG',
      action: mode === 'retry' ? 'RETRY_STATEMENT_EMAILS' : 'SEND_STATEMENT_EMAILS',
      recordId: dispatch.closingId,
      details: `Email dispatch (${month}, mode=${mode}): sent=[${dispatch.sent.join(', ')}], failed=${dispatch.failed.length}, skipped=${dispatch.skipped.length}`,
      outcome: dispatch.failed.length > 0 ? 'PARTIAL' : 'SUCCESS',
      oldValue: '',
      newValue: JSON.stringify(dispatch),
    });
    res.json({ ok: true, ...dispatch });
  } catch (err) {
    handleError(res, err);
  }
});

// 19. Admin-Controlled Database Backup (Local JSON & Google Drive) & Validated Restore
app.get('/api/admin/backup', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can export full database backups.' });
      return;
    }
    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const backup = await exportFullBackup(
      req.googleToken!,
      spreadsheetId,
      req.messUser!.username,
      ctx.inspection.spreadsheetTitle
    );
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'BACKUP',
      action: 'EXPORT_BACKUP',
      recordId: spreadsheetId,
      details: `Exported validated full 18-sheet JSON database backup.`,
      outcome: 'SUCCESS',
    });
    res.json({ ok: true, backup });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/backup/drive', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can run Google Drive backups.' });
      return;
    }
    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const file = await executeDriveBackupJob(
      req.googleToken!,
      spreadsheetId,
      req.messUser!.username,
      ctx.inspection,
      false
    );
    res.json({ ok: true, file });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/admin/backups/drive', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can view Google Drive backups.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const files = await listDriveBackups(req.googleToken!);
    res.json({ files });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/restore/drive', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const fileId = String(req.body?.fileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!spreadsheetId || !fileId) {
      res.status(400).json({ error: 'Spreadsheet ID and Drive backup fileId are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can restore from Google Drive backups.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const payload = await downloadDriveBackupJson(req.googleToken!, fileId);
    const summary = await restoreFullBackup(req.googleToken!, spreadsheetId, payload as any);
    await Promise.all([
      appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'BACKUP',
        action: 'RESTORE_DRIVE_BACKUP',
        recordId: fileId,
        details: `Restored validated Drive backup ${fileId} (${Object.keys(summary).length} sheets).`,
        outcome: 'SUCCESS',
        oldValue: '',
        newValue: JSON.stringify(summary),
      }),
      createNotification(req.googleToken!, spreadsheetId, {
        targetUsername: 'ALL',
        category: 'SYSTEM',
        title: 'Database Restored from Drive Backup',
        message: `Master Admin (${req.messUser!.username}) restored database from Google Drive snapshot.`,
        actor: req.messUser!.username,
      }),
    ]);
    res.json({ ok: true, summary });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/restore/validate', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can validate database backups.' });
      return;
    }
    const result = validateBackupPayload(req.body?.backup);
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/restore', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const backup = req.body?.backup;
    if (!spreadsheetId || !backup) {
      res.status(400).json({ error: 'Spreadsheet ID and validated backup JSON are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can restore database backups.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const summary = await restoreFullBackup(req.googleToken!, spreadsheetId, backup);
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'BACKUP',
      action: 'RESTORE_BACKUP',
      recordId: spreadsheetId,
      details: `Restored validated JSON backup (${Object.keys(summary).length} sheets).`,
      outcome: 'SUCCESS',
      oldValue: '',
      newValue: JSON.stringify(summary),
    });
    await createNotification(req.googleToken!, spreadsheetId, {
      targetUsername: 'ALL',
      category: 'SYSTEM',
      title: 'Database Restored from Backup',
      message: `Master Admin (${req.messUser!.username}) completed a validated database restore.`,
      actor: req.messUser!.username,
    });
    res.json({ ok: true, summary });
  } catch (err) {
    handleError(res, err);
  }
});

// 20. Master Admin System Health, Quotas & Capacity Telemetry
app.get('/api/admin/system-health', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet ID is required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can view system health & quotas.' });
      return;
    }

    const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
    const { todayDate } = getDhakaClock();
    const [healthEvents, emailLogs, driveBackups, sheetCapacity] = await Promise.all([
      readSystemHealthEvents(req.googleToken!, spreadsheetId),
      readAllEmailLogsRaw(req.googleToken!, spreadsheetId).catch(() => []),
      listDriveBackups(req.googleToken!).catch(() => []),
      readSpreadsheetCapacity(req.googleToken!, spreadsheetId, ctx.inspection),
    ]);

    const dhakaDateFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const isTodayDhaka = (iso: string) => {
      if (!iso) return false;
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return false;
      return dhakaDateFmt.format(d) === todayDate;
    };

    const sentToday = emailLogs.filter((l) => l.status === 'SENT' && isTodayDhaka(l.sentAt)).length;
    const failedToday = emailLogs.filter((l) => l.status === 'FAILED').length;
    const skippedToday = emailLogs.filter((l) => l.status === 'SKIPPED').length;
    const dailyLimit = ctx.inspection.settings.dailyEmailQuota || 100;

    const recentErrors = healthEvents.slice(0, 60).map(({ rowNumber: _rn, ...rest }) => rest);
    const unresolvedErrorCount = healthEvents.filter((e) => !e.resolved && e.status === 'ERROR').length;

    const health: SystemHealthSummary = {
      maintenanceMode: ctx.inspection.settings.maintenanceMode,
      maintenanceMessage: ctx.inspection.settings.maintenanceMessage,
      emailQuota: {
        dailyLimit,
        sentToday,
        failedToday,
        skippedToday,
        remainingEstimate: Math.max(0, dailyLimit - sentToday),
      },
      backupStatus: {
        autoBackupEnabled: ctx.inspection.settings.autoBackupEnabled,
        autoBackupTime: ctx.inspection.settings.autoBackupTime,
        lastAutoBackupDate: ctx.inspection.settings.lastAutoBackupDate,
        lastBackupAt: ctx.inspection.settings.lastBackupAt,
        lastBackupStatus: ctx.inspection.settings.lastBackupStatus,
        lastBackupFileId: ctx.inspection.settings.lastBackupFileId,
        driveBackupCount: driveBackups.length,
      },
      sheetCapacity,
      recentErrors,
      unresolvedErrorCount,
      recentEmailFailures: emailLogs.filter((l) => l.status === 'FAILED').reverse().slice(0, 20),
    };

    res.json({ health, driveBackups });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/system-health/resolve', requireWorkspaceGoogleToken, requireMessSession, async (req: AuthenticatedRequest, res) => {
  try {
    const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
    const eventId = String(req.body?.eventId || '').trim();
    if (!spreadsheetId || !eventId) {
      res.status(400).json({ error: 'Spreadsheet ID and eventId are required.' });
      return;
    }
    if (req.messUser!.username !== 'MRINAL') {
      res.status(403).json({ error: 'Only Master Admin (MRINAL) can resolve system health events.' });
      return;
    }
    await resolveSpreadsheetContext(req, spreadsheetId);
    const resolved = await resolveSystemHealthEvent(req.googleToken!, spreadsheetId, eventId);
    if (!resolved) {
      res.status(404).json({ error: 'Health event not found.' });
      return;
    }
    await appendActivityLog(req.googleToken!, spreadsheetId, {
      actor: req.messUser!.username,
      module: 'SYSTEM_HEALTH',
      action: 'RESOLVE_ERROR',
      recordId: eventId,
      details: `Marked health incident ${eventId} as resolved.`,
      outcome: 'SUCCESS',
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// 21. Member Onboarding Opening Balance (Immutable OPENING_BALANCE)
app.post(
  '/api/admin/members/:username/opening-balance',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const targetUsername = normalizeUsername(req.params.username);
      const openingDate = String(req.body?.openingDate || '').trim();
      const directionRaw = String(req.body?.direction || '').trim().toUpperCase();
      const rawAmount = Number(req.body?.amount);
      const description = String(req.body?.description || '').trim().slice(0, 200);

      if (
        !spreadsheetId ||
        !targetUsername ||
        !/^\d{4}-\d{2}-\d{2}$/.test(openingDate) ||
        (directionRaw !== 'RECEIVABLE' && directionRaw !== 'PAYABLE') ||
        !Number.isFinite(rawAmount) ||
        rawAmount <= 0 ||
        description.length < 3
      ) {
        res.status(400).json({
          error:
            'Valid member, openingDate (YYYY-MM-DD), direction (RECEIVABLE/PAYABLE), positive amount, and description (min 3 chars) are required.',
        });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const [members, dash] = await Promise.all([
        readMembers(req.googleToken!, spreadsheetId),
        readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username),
      ]);
      const target = members.find((m) => m.username === targetUsername);
      if (!target) {
        res.status(404).json({ error: `Member ${targetUsername} not found.` });
        return;
      }
      if (target.lifecycleState === 'EXITED') {
        res.status(409).json({ error: 'Cannot set opening balance for an exited member.' });
        return;
      }

      const existingOpening = dash.adjustments.find(
        (a) =>
          a.username === targetUsername &&
          a.type === 'OPENING_BALANCE' &&
          a.status !== 'VOID'
      );
      if (existingOpening) {
        res.status(409).json({
          error: `Opening balance (${existingOpening.id}) is already locked for ${targetUsername}. Create a separate CORRECTION entry if an adjustment is needed.`,
        });
        return;
      }

      const signedAmount = directionRaw === 'PAYABLE' ? -Math.abs(rawAmount) : Math.abs(rawAmount);
      const month = openingDate.slice(0, 7);
      const id = await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
        month,
        memberId: target.memberId,
        username: targetUsername,
        type: 'OPENING_BALANCE',
        amount: signedAmount,
        reason: `${openingDate}: ${description}`,
        sourceClosingId: '',
        actor: req.messUser!.username,
      });

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: req.messUser!.username,
          module: 'ADJUSTMENTS',
          action: 'CONFIGURE_OPENING_BALANCE',
          recordId: id,
          details: `Approved opening ${directionRaw} balance of ৳${Math.abs(signedAmount).toFixed(2)} for ${targetUsername} effective ${openingDate} — ${description}`,
          outcome: 'SUCCESS',
          oldValue: '',
          newValue: JSON.stringify({
            id,
            username: targetUsername,
            openingDate,
            direction: directionRaw,
            amount: signedAmount,
            description,
            approvedBy: req.messUser!.username,
          }),
        }),
        createNotification(req.googleToken!, spreadsheetId, {
          targetUsername,
          category: 'FINANCIAL',
          title: `Opening Balance Configured (${openingDate})`,
          message: `Master Admin configured your initial opening ${directionRaw.toLowerCase()} balance of ৳${Math.abs(signedAmount).toFixed(2)} (${description}).`,
          actor: req.messUser!.username,
        }),
      ]);

      res.json({ ok: true, id, amount: signedAmount, direction: directionRaw });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 22. Member Lifecycle Controls (Suspend / Reactivate / Finalize Exit)
app.post(
  '/api/admin/members/:username/lifecycle',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const targetUsername = normalizeUsername(req.params.username);
      const action = String(req.body?.action || '').trim().toUpperCase();
      const reason = String(req.body?.reason || '').trim().slice(0, 200);

      if (!spreadsheetId || !targetUsername || (action !== 'SUSPEND' && action !== 'REACTIVATE')) {
        res.status(400).json({ error: 'Valid spreadsheetId, username, and action (SUSPEND or REACTIVATE) are required.' });
        return;
      }
      if (targetUsername === 'MRINAL') {
        res.status(403).json({ error: 'MRINAL Master Admin account cannot be suspended.' });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const [members, users] = await Promise.all([
        readMembers(req.googleToken!, spreadsheetId),
        readUsers(req.googleToken!, spreadsheetId),
      ]);
      const member = members.find((m) => m.username === targetUsername);
      const user = users.find((u) => u.username === targetUsername);
      if (!member) {
        res.status(404).json({ error: `Member ${targetUsername} not found.` });
        return;
      }
      if (member.lifecycleState === 'EXITED') {
        res.status(409).json({ error: `Member ${targetUsername} has permanently exited and cannot be suspended/reactivated.` });
        return;
      }

      const now = new Date().toISOString();
      const nextLifecycle = action === 'SUSPEND' ? 'SUSPENDED' : 'ACTIVE';
      const nextMemberStatus = action === 'SUSPEND' ? 'INACTIVE' : 'ACTIVE';
      const nextUserStatus =
        action === 'SUSPEND'
          ? 'INACTIVE'
          : user?.passwordHash.startsWith('scrypt:')
          ? 'ACTIVE'
          : 'UNCLAIMED';

      await upsertMemberProfile(
        req.googleToken!,
        spreadsheetId,
        {
          ...member,
          status: nextMemberStatus,
          lifecycleState: nextLifecycle,
          updatedBy: req.messUser!.username,
          updatedAt: now,
        },
        member.rowNumber
      );

      if (user) {
        await upsertUserRecord(
          req.googleToken!,
          spreadsheetId,
          {
            ...user,
            status: nextUserStatus,
            updatedBy: req.messUser!.username,
            updatedAt: now,
          },
          user.rowNumber
        );
      }

      if (action === 'SUSPEND') {
        revokeAllUserSessions(targetUsername);
      }

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: req.messUser!.username,
          module: 'MEMBERS',
          action: action === 'SUSPEND' ? 'SUSPEND_MEMBER' : 'REACTIVATE_MEMBER',
          recordId: member.memberId,
          details: `${action === 'SUSPEND' ? 'Suspended' : 'Reactivated'} member ${targetUsername}${reason ? ` — ${reason}` : ''}.`,
          outcome: 'SUCCESS',
          oldValue: JSON.stringify({ lifecycleState: member.lifecycleState, status: member.status }),
          newValue: JSON.stringify({ lifecycleState: nextLifecycle, status: nextMemberStatus, reason }),
        }),
        createNotification(req.googleToken!, spreadsheetId, {
          targetUsername,
          category: 'SECURITY',
          title: action === 'SUSPEND' ? 'Membership Temporarily Suspended' : 'Membership Reactivated',
          message:
            action === 'SUSPEND'
              ? `Master Admin temporarily suspended your account.${reason ? ` Note: ${reason}` : ''}`
              : 'Master Admin reactivated your membership and sign-in access.',
          actor: req.messUser!.username,
        }),
      ]);

      res.json({ ok: true, lifecycleState: nextLifecycle, status: nextMemberStatus });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/admin/members/:username/exit',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const targetUsername = normalizeUsername(req.params.username);
      const exitDate = String(req.body?.exitDate || '').trim();
      const note = String(req.body?.note || '').trim().slice(0, 220);

      if (!spreadsheetId || !targetUsername || !/^\d{4}-\d{2}-\d{2}$/.test(exitDate)) {
        res.status(400).json({ error: 'Valid spreadsheetId, username, and exitDate (YYYY-MM-DD) are required.' });
        return;
      }
      if (targetUsername === 'MRINAL') {
        res.status(403).json({ error: 'MRINAL Master Admin cannot exit the workspace.' });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const [members, users, allData] = await Promise.all([
        readMembers(req.googleToken!, spreadsheetId),
        readUsers(req.googleToken!, spreadsheetId),
        readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL'),
      ]);
      const member = members.find((m) => m.username === targetUsername);
      const user = users.find((u) => u.username === targetUsername);
      if (!member) {
        res.status(404).json({ error: `Member ${targetUsername} not found.` });
        return;
      }
      if (member.lifecycleState === 'EXITED') {
        res.status(409).json({ error: `Member ${targetUsername} already exited on ${member.exitDate}.` });
        return;
      }

      const summary = allData.memberSummaries.find((s) => s.username === targetUsername);
      const finalBalance = Number((summary?.balance ?? 0).toFixed(2));
      const settlementStatus: 'PAYABLE' | 'RECEIVABLE' | 'SETTLED' =
        finalBalance > 0.01 ? 'RECEIVABLE' : finalBalance < -0.01 ? 'PAYABLE' : 'SETTLED';
      const now = new Date().toISOString();

      await upsertMemberProfile(
        req.googleToken!,
        spreadsheetId,
        {
          ...member,
          status: 'INACTIVE',
          lifecycleState: 'EXITED',
          exitDate,
          finalBalance,
          settlementStatus,
          updatedBy: req.messUser!.username,
          updatedAt: now,
        },
        member.rowNumber
      );

      if (user) {
        await upsertUserRecord(
          req.googleToken!,
          spreadsheetId,
          {
            ...user,
            status: 'INACTIVE',
            updatedBy: req.messUser!.username,
            updatedAt: now,
          },
          user.rowNumber
        );
      }

      revokeAllUserSessions(targetUsername);

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: req.messUser!.username,
          module: 'MEMBERS',
          action: 'FINALIZE_MEMBER_EXIT',
          recordId: member.memberId,
          details: `Finalized exit for ${targetUsername} effective ${exitDate}. Final Balance: ৳${finalBalance.toFixed(2)} (${settlementStatus}).${note ? ` Note: ${note}` : ''}`,
          outcome: 'SUCCESS',
          oldValue: JSON.stringify({ lifecycleState: member.lifecycleState, status: member.status }),
          newValue: JSON.stringify({
            lifecycleState: 'EXITED',
            exitDate,
            finalBalance,
            settlementStatus,
            note,
          }),
        }),
        createNotification(req.googleToken!, spreadsheetId, {
          targetUsername: 'ALL',
          category: 'SYSTEM',
          title: `Member Exit Finalized (${targetUsername})`,
          message: `${member.fullName} (${targetUsername}) exited effective ${exitDate}. All historical statements preserved.`,
          actor: req.messUser!.username,
        }),
      ]);

      res.json({
        ok: true,
        lifecycleState: 'EXITED',
        exitDate,
        finalBalance,
        settlementStatus,
      });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 23. Cash Reconciliation (Recorded vs Physical Cash Count — Never Alters Financial Transactions)
app.get(
  '/api/admin/cash-reconciliation',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      const { todayDate } = getDhakaClock();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.date || ''))
        ? String(req.query?.date)
        : todayDate;

      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL');
      const totalDepositsUpToDate = allData.deposits
        .filter((d) => d.approvalStatus === 'APPROVED' && d.date <= date)
        .reduce((s, d) => s + d.amount, 0);
      const totalExpensesUpToDate = allData.expenses
        .filter((e) => e.approvalStatus === 'APPROVED' && e.date <= date)
        .reduce((s, e) => s + e.amount, 0);
      const recordedCashUpToDate = Number((totalDepositsUpToDate - totalExpensesUpToDate).toFixed(2));

      res.json({
        date,
        recordedCashUpToDate,
        totalDepositsUpToDate: Number(totalDepositsUpToDate.toFixed(2)),
        totalExpensesUpToDate: Number(totalExpensesUpToDate.toFixed(2)),
        history: allData.cashReconciliations,
      });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/admin/cash-reconciliation',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const date = String(req.body?.date || '').trim();
      const physicalCash = Number(req.body?.physicalCash);
      const explanation = String(req.body?.explanation || '').trim().slice(0, 260);

      if (!spreadsheetId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(physicalCash) || physicalCash < 0) {
        res.status(400).json({ error: 'Valid spreadsheetId, date (YYYY-MM-DD), and non-negative physicalCash are required.' });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL');
      const totalDeposits = allData.deposits
        .filter((d) => d.approvalStatus === 'APPROVED' && d.date <= date)
        .reduce((s, d) => s + d.amount, 0);
      const totalExpenses = allData.expenses
        .filter((e) => e.approvalStatus === 'APPROVED' && e.date <= date)
        .reduce((s, e) => s + e.amount, 0);
      const recordedCash = Number((totalDeposits - totalExpenses).toFixed(2));
      const diff = Number((physicalCash - recordedCash).toFixed(2));

      if (Math.abs(diff) >= 0.01 && explanation.length < 5) {
        res.status(400).json({
          error: `Discrepancy of ৳${diff.toFixed(2)} detected. Provide a clear explanation (min 5 chars). Recorded transactions will remain untouched.`,
        });
        return;
      }

      const saved = await addCashReconciliationRecord(req.googleToken!, spreadsheetId, {
        date,
        recordedCash,
        physicalCash: Number(physicalCash.toFixed(2)),
        explanation: explanation || 'Physical drawer count matches recorded team cash.',
        actor: req.messUser!.username,
      });

      await appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'CASH_RECONCILIATION',
        action: 'RECORD_CASH_COUNT',
        recordId: saved.reconciliationId,
        details: `Cash count (${date}): Recorded ৳${saved.recordedCash.toFixed(2)}, Physical ৳${saved.physicalCash.toFixed(2)}, Diff ৳${saved.difference.toFixed(2)} [${saved.status}]. ${saved.explanation}`,
        outcome: 'SUCCESS',
        oldValue: '',
        newValue: JSON.stringify(saved),
      });

      res.json({ ok: true, entry: saved });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 24. Daily Closing Operations (Independent from Monthly Closing)
app.get(
  '/api/admin/daily-closings',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      const { todayDate } = getDhakaClock();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.date || ''))
        ? String(req.query?.date)
        : todayDate;

      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL');
      const existingClosing = allData.dailyClosings.find((d) => d.date === date) || null;
      const dayDeposits = allData.deposits.filter((d) => d.date === date && d.approvalStatus === 'APPROVED');
      const dayExpenses = allData.expenses.filter((e) => e.date === date && e.approvalStatus === 'APPROVED');
      const dayMeals = allData.meals.filter((m) => m.date === date);

      const pendingCount =
        allData.deposits.filter((d) => d.date === date && d.approvalStatus === 'PENDING').length +
        allData.expenses.filter((e) => e.date === date && e.approvalStatus === 'PENDING').length;

      const cumDeposits = allData.deposits
        .filter((d) => d.date <= date && d.approvalStatus === 'APPROVED')
        .reduce((s, d) => s + d.amount, 0);
      const cumExpenses = allData.expenses
        .filter((e) => e.date <= date && e.approvalStatus === 'APPROVED')
        .reduce((s, e) => s + e.amount, 0);

      const totalLunch = dayMeals.reduce((s, m) => s + m.lunch, 0);
      const totalDinner = dayMeals.reduce((s, m) => s + m.dinner, 0);

      const preview: DailyClosingPreview = {
        date,
        month: date.slice(0, 7),
        alreadyClosed: Boolean(existingClosing),
        existingClosing,
        totalDeposits: Number(dayDeposits.reduce((s, d) => s + d.amount, 0).toFixed(2)),
        depositCount: dayDeposits.length,
        totalExpenses: Number(dayExpenses.reduce((s, e) => s + e.amount, 0).toFixed(2)),
        expenseCount: dayExpenses.length,
        totalLunch,
        totalDinner,
        totalMeals: totalLunch + totalDinner,
        closingCashSnapshot: Number((cumDeposits - cumExpenses).toFixed(2)),
        pendingCount,
      };

      res.json({ preview, history: allData.dailyClosings });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/admin/daily-closings',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const date = String(req.body?.date || '').trim();
      const notes = String(req.body?.notes || '').trim().slice(0, 240);

      if (!spreadsheetId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        res.status(400).json({ error: 'Valid spreadsheetId and date (YYYY-MM-DD) are required.' });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL');
      const already = allData.dailyClosings.find((d) => d.date === date);
      if (already) {
        res.status(409).json({
          error: `Daily operations for ${date} are already closed (${already.dailyClosingId}).`,
        });
        return;
      }

      const dayDeposits = allData.deposits
        .filter((d) => d.date === date && d.approvalStatus === 'APPROVED')
        .reduce((s, d) => s + d.amount, 0);
      const dayExpenses = allData.expenses
        .filter((e) => e.date === date && e.approvalStatus === 'APPROVED')
        .reduce((s, e) => s + e.amount, 0);
      const dayMeals = allData.meals.filter((m) => m.date === date);
      const totalLunch = dayMeals.reduce((s, m) => s + m.lunch, 0);
      const totalDinner = dayMeals.reduce((s, m) => s + m.dinner, 0);

      const cumDeposits = allData.deposits
        .filter((d) => d.date <= date && d.approvalStatus === 'APPROVED')
        .reduce((s, d) => s + d.amount, 0);
      const cumExpenses = allData.expenses
        .filter((e) => e.date <= date && e.approvalStatus === 'APPROVED')
        .reduce((s, e) => s + e.amount, 0);
      const closingCashSnapshot = Number((cumDeposits - cumExpenses).toFixed(2));

      const saved = await addDailyClosingRecord(req.googleToken!, spreadsheetId, {
        date,
        totalDeposits: dayDeposits,
        totalExpenses: dayExpenses,
        totalLunch,
        totalDinner,
        totalMeals: totalLunch + totalDinner,
        closingCashSnapshot,
        notes: notes || `Daily operational review finalized for ${date}`,
        actor: req.messUser!.username,
      });

      await appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'DAILY_CLOSINGS',
        action: 'CLOSE_DAILY_OPERATIONS',
        recordId: saved.dailyClosingId,
        details: `Closed daily operations for ${date}: Deposits ৳${saved.totalDeposits.toFixed(2)}, Expenses ৳${saved.totalExpenses.toFixed(2)}, Meals ${saved.totalMeals}, Cash Snapshot ৳${saved.closingCashSnapshot.toFixed(2)}.`,
        outcome: 'SUCCESS',
        oldValue: '',
        newValue: JSON.stringify(saved),
      });

      res.json({ ok: true, entry: saved });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 25. Transaction Recovery & Audited Corrective Entries (Never Overwrites History)
app.get(
  '/api/admin/transaction-recovery/:recordId',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      const recordId = String(req.params.recordId || '').trim();
      if (!spreadsheetId || !recordId) {
        res.status(400).json({ error: 'Spreadsheet ID and recordId are required.' });
        return;
      }
      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const [allData, versions] = await Promise.all([
        readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL'),
        readRecordHistory(req.googleToken!, spreadsheetId, recordId),
      ]);

      const dep = allData.deposits.find((d) => d.id === recordId);
      const exp = allData.expenses.find((e) => e.id === recordId);
      const meal = allData.meals.find((m) => m.id === recordId);
      const adj = allData.adjustments.find((a) => a.id === recordId);

      const module = dep ? 'DEPOSITS' : exp ? 'EXPENSES' : meal ? 'MEALS' : adj ? 'ADJUSTMENTS' : 'RECORD';
      const currentSnapshot = (dep || exp || meal || adj || null) as Record<string, unknown> | null;

      res.json({
        recordId,
        module,
        currentSnapshot,
        versions,
      });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/admin/transaction-recovery/correct',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const originalRecordId = String(req.body?.originalRecordId || '').trim();
      const username = normalizeUsername(req.body?.username);
      const month = String(req.body?.month || '').trim();
      const amount = Number(req.body?.amount);
      const entryMode = String(req.body?.entryMode || 'CORRECTION').trim().toUpperCase();
      const reason = String(req.body?.reason || '').trim().slice(0, 220);

      if (
        !spreadsheetId ||
        !originalRecordId ||
        !username ||
        !/^\d{4}-\d{2}$/.test(month) ||
        !Number.isFinite(amount) ||
        amount === 0 ||
        reason.length < 5
      ) {
        res.status(400).json({
          error:
            'Valid originalRecordId, username, month (YYYY-MM), non-zero amount, and detailed reason (min 5 chars) are required.',
        });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const members = await readMembers(req.googleToken!, spreadsheetId);
      const target = members.find((m) => m.username === username);
      if (!target) {
        res.status(404).json({ error: `Member ${username} not found.` });
        return;
      }

      let createdRecordId = '';
      if (entryMode === 'DEPOSIT') {
        await assertMonthEditable(req.googleToken!, spreadsheetId, month);
        if (amount <= 0) {
          res.status(400).json({ error: 'Corrective deposit amount must be positive.' });
          return;
        }
        const date = `${month}-${getDhakaClock().todayDate.slice(8, 10)}`;
        createdRecordId = await addDepositRecord(req.googleToken!, spreadsheetId, {
          date,
          memberId: target.memberId,
          username,
          amount,
          description: `[RECOVERY FOR ${originalRecordId}] ${reason}`,
          paymentMethod: 'OTHER',
          transactionRef: `RCV_${originalRecordId}`,
          receiptFileId: '',
          receiptUrl: '',
          approvalStatus: 'APPROVED',
          reviewedBy: req.messUser!.username,
          reviewedAt: new Date().toISOString(),
          reviewNote: `Recovery offsetting entry referencing ${originalRecordId}`,
          actor: req.messUser!.username,
        });
      } else if (entryMode === 'EXPENSE') {
        await assertMonthEditable(req.googleToken!, spreadsheetId, month);
        if (amount <= 0) {
          res.status(400).json({ error: 'Corrective expense amount must be positive.' });
          return;
        }
        const date = `${month}-${getDhakaClock().todayDate.slice(8, 10)}`;
        createdRecordId = await addExpenseRecord(req.googleToken!, spreadsheetId, {
          date,
          category: 'Bazar',
          description: `[RECOVERY FOR ${originalRecordId}] ${reason}`,
          paidByMemberId: target.memberId,
          paidByUsername: username,
          amount,
          note: `Audit recovery referencing ${originalRecordId}`,
          paymentMethod: 'OTHER',
          transactionRef: `RCV_${originalRecordId}`,
          receiptFileId: '',
          receiptUrl: '',
          approvalStatus: 'APPROVED',
          reviewedBy: req.messUser!.username,
          reviewedAt: new Date().toISOString(),
          reviewNote: `Recovery offsetting entry referencing ${originalRecordId}`,
          actor: req.messUser!.username,
        });
      } else {
        createdRecordId = await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
          month,
          memberId: target.memberId,
          username,
          type: 'CORRECTION',
          amount,
          reason: `[RECOVERY ${originalRecordId}] ${reason}`,
          sourceClosingId: originalRecordId,
          actor: req.messUser!.username,
        });
      }

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: req.messUser!.username,
          module: 'TRANSACTION_RECOVERY',
          action: 'CREATE_CORRECTIVE_ENTRY',
          recordId: createdRecordId,
          details: `Created audited ${entryMode} recovery entry (${createdRecordId}) referencing ${originalRecordId} for ${username} (${month}): ৳${amount.toFixed(2)} — ${reason}`,
          outcome: 'SUCCESS',
          oldValue: JSON.stringify({ originalRecordId }),
          newValue: JSON.stringify({ createdRecordId, originalRecordId, entryMode, month, username, amount, reason }),
        }),
        createNotification(req.googleToken!, spreadsheetId, {
          targetUsername: username,
          category: 'FINANCIAL',
          title: `Audited Recovery Entry (${originalRecordId})`,
          message: `Master Admin created corrective entry ${createdRecordId} (৳${amount.toFixed(2)}) referencing ${originalRecordId}: ${reason}`,
          actor: req.messUser!.username,
        }),
      ]);

      res.json({ ok: true, createdRecordId, originalRecordId });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 26. Financial Disputes & Correction Requests
app.get(
  '/api/mess/disputes',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      await resolveSpreadsheetContext(req, spreadsheetId);
      const data = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username);
      res.json({ disputes: data.disputes });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/mess/disputes',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const targetRecordTypeRaw = String(req.body?.targetRecordType || '').trim().toUpperCase();
      const targetRecordId = String(req.body?.targetRecordId || '').trim();
      const requestedAmountDelta = Number(req.body?.requestedAmountDelta || 0);
      const description = String(req.body?.description || '').trim().slice(0, 300);
      const attachment = normalizeReceiptAttachment(req.body?.attachmentFileId, req.body?.attachmentUrl);

      if (
        !spreadsheetId ||
        !['DEPOSIT', 'EXPENSE', 'MEAL', 'ADJUSTMENT'].includes(targetRecordTypeRaw) ||
        !targetRecordId ||
        description.length < 5
      ) {
        res.status(400).json({
          error:
            'Valid targetRecordType (DEPOSIT/EXPENSE/MEAL/ADJUSTMENT), targetRecordId, and clear dispute description (min 5 chars) are required.',
        });
        return;
      }
      if (!Number.isFinite(requestedAmountDelta)) {
        res.status(400).json({ error: 'Requested amount adjustment must be a valid number.' });
        return;
      }

      const targetRecordType = targetRecordTypeRaw as DisputeTargetType;
      const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
      const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
      const allData = await readAllMessData(req.googleToken!, spreadsheetId, 'ALL', req.messUser!.username);

      let recordMonth = '';
      let recordOwner = req.messUser!.username;
      if (targetRecordType === 'DEPOSIT') {
        const rec = allData.deposits.find((d) => d.id === targetRecordId);
        if (!rec) {
          res.status(404).json({ error: `Deposit ${targetRecordId} not found.` });
          return;
        }
        recordMonth = rec.month;
        recordOwner = rec.username;
      } else if (targetRecordType === 'EXPENSE') {
        const rec = allData.expenses.find((e) => e.id === targetRecordId);
        if (!rec) {
          res.status(404).json({ error: `Expense ${targetRecordId} not found.` });
          return;
        }
        recordMonth = rec.month;
        recordOwner = req.messUser!.username;
      } else if (targetRecordType === 'MEAL') {
        const rec = allData.meals.find((m) => m.id === targetRecordId);
        if (!rec) {
          res.status(404).json({ error: `Meal record ${targetRecordId} not found.` });
          return;
        }
        recordMonth = rec.month;
        recordOwner = rec.username;
      } else {
        const rec = allData.adjustments.find((a) => a.id === targetRecordId);
        if (!rec) {
          res.status(404).json({ error: `Adjustment ${targetRecordId} not found.` });
          return;
        }
        recordMonth = rec.month;
        recordOwner = rec.username;
      }

      if (!isMaster && recordOwner !== req.messUser!.username) {
        res.status(403).json({
          error: 'Members may only submit correction disputes on shared expenses or their own personal records.',
        });
        return;
      }

      const dispute = await addDisputeRequestRecord(req.googleToken!, spreadsheetId, {
        month: recordMonth || allData.selectedMonth || new Date().toISOString().slice(0, 7),
        targetRecordType,
        targetRecordId,
        memberId: ctx.memberId,
        username: req.messUser!.username,
        requestedAmountDelta: Number(requestedAmountDelta.toFixed(2)),
        description,
        attachmentFileId: attachment.fileId,
        attachmentUrl: attachment.url,
      });

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: req.messUser!.username,
          module: 'DISPUTES',
          action: 'SUBMIT_DISPUTE',
          recordId: dispute.disputeId,
          details: `${req.messUser!.username} submitted dispute ${dispute.disputeId} on ${targetRecordType} ${targetRecordId} (Requested Delta: ৳${dispute.requestedAmountDelta.toFixed(2)}): ${description}`,
          outcome: 'SUCCESS',
          oldValue: '',
          newValue: JSON.stringify(dispute),
        }),
        createNotification(req.googleToken!, spreadsheetId, {
          targetUsername: 'MRINAL',
          category: 'FINANCIAL',
          title: `New Financial Dispute (${req.messUser!.username})`,
          message: `${req.messUser!.username} disputed ${targetRecordType} ${targetRecordId} (${dispute.disputeId}): ${description}`,
          actor: req.messUser!.username,
        }),
      ]);

      res.json({ ok: true, dispute });
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/mess/disputes/:id/review',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const disputeId = String(req.params.id || '').trim();
      const decisionRaw = String(req.body?.decision || '').trim().toUpperCase();
      const reviewNote = String(req.body?.reviewNote || '').trim().slice(0, 260);
      const approvedDeltaInput = req.body?.approvedDelta;

      if (
        !spreadsheetId ||
        !disputeId ||
        (decisionRaw !== 'APPROVED' && decisionRaw !== 'REJECTED') ||
        reviewNote.length < 3
      ) {
        res.status(400).json({
          error: 'Valid dispute ID, decision (APPROVED or REJECTED), and reviewNote (min 3 chars) are required.',
        });
        return;
      }

      await resolveSpreadsheetContext(req, spreadsheetId);
      assertMasterAdminOnly(req);

      const [allData, members] = await Promise.all([
        readAllMessData(req.googleToken!, spreadsheetId, 'ALL', 'MRINAL'),
        readMembers(req.googleToken!, spreadsheetId),
      ]);
      const existing = allData.disputes.find((d) => d.disputeId === disputeId);
      if (!existing) {
        res.status(404).json({ error: 'Dispute request not found.' });
        return;
      }
      if (existing.status !== 'PENDING') {
        res.status(409).json({ error: `Dispute ${disputeId} has already been ${existing.status}.` });
        return;
      }

      let resolutionAdjustmentId = '';
      if (decisionRaw === 'APPROVED') {
        const finalDelta =
          approvedDeltaInput !== undefined && approvedDeltaInput !== '' && Number.isFinite(Number(approvedDeltaInput))
            ? Number(approvedDeltaInput)
            : existing.requestedAmountDelta;

        if (Math.abs(finalDelta) >= 0.01) {
          const targetMember = members.find((m) => m.username === existing.username);
          resolutionAdjustmentId = await addAdjustmentRecord(req.googleToken!, spreadsheetId, {
            month: existing.month,
            memberId: targetMember?.memberId || existing.memberId,
            username: existing.username,
            type: 'CORRECTION',
            amount: Number(finalDelta.toFixed(2)),
            reason: `Dispute ${disputeId} approved (${existing.targetRecordType} ${existing.targetRecordId}): ${reviewNote}`,
            sourceClosingId: disputeId,
            actor: req.messUser!.username,
          });
        }
      }

      const status = decisionRaw as 'APPROVED' | 'REJECTED';
      await updateDisputeReviewRecord(req.googleToken!, spreadsheetId, existing, {
        status,
        reviewer: req.messUser!.username,
        reviewNote,
        resolutionAdjustmentId,
      });

      await Promise.all([
        appendActivityLog(req.googleToken!, spreadsheetId, {
          actor: req.messUser!.username,
          module: 'DISPUTES',
          action: status === 'APPROVED' ? 'APPROVE_DISPUTE' : 'REJECT_DISPUTE',
          recordId: disputeId,
          details: `${status} dispute ${disputeId} (${existing.username} / ${existing.targetRecordId})${resolutionAdjustmentId ? ` -> Correction ${resolutionAdjustmentId}` : ''}. Note: ${reviewNote}`,
          outcome: 'SUCCESS',
          oldValue: JSON.stringify({ status: existing.status }),
          newValue: JSON.stringify({ status, reviewNote, resolutionAdjustmentId }),
        }),
        createNotification(req.googleToken!, spreadsheetId, {
          targetUsername: existing.username,
          category: 'FINANCIAL',
          title: `Dispute ${status === 'APPROVED' ? 'Approved' : 'Rejected'} (${disputeId})`,
          message: `Your dispute on ${existing.targetRecordType} ${existing.targetRecordId} was ${status} by Master Admin.${resolutionAdjustmentId ? ` Audited adjustment ${resolutionAdjustmentId} posted.` : ''} Note: ${reviewNote}`,
          actor: req.messUser!.username,
        }),
      ]);

      res.json({ ok: true, status, resolutionAdjustmentId });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// 27. Authorized Ledger Reports Export (PDF & New Google Sheet)
function filterDashboardRange(
  data: Awaited<ReturnType<typeof readAllMessData>>,
  fromDate: string,
  toDate: string
) {
  if (!fromDate && !toDate) return data;
  const inRange = (d: string) => (!fromDate || d >= fromDate) && (!toDate || d <= toDate);
  const deposits = data.deposits.filter((d) => inRange(d.date));
  const expenses = data.expenses.filter((e) => inRange(e.date));
  const meals = data.meals.filter((m) => inRange(m.date));
  const excludedSet = new Set(data.inspection.settings.excludedExpenseCategories.map((c) => c.toLowerCase()));
  const approvedDep = deposits.filter((d) => d.approvalStatus === 'APPROVED');
  const approvedExp = expenses.filter((e) => e.approvalStatus === 'APPROVED');
  const totalDeposits = approvedDep.reduce((s, d) => s + d.amount, 0);
  const totalExpenses = approvedExp.reduce((s, e) => s + e.amount, 0);
  const eligibleExpenses = approvedExp
    .filter((e) => !excludedSet.has(e.category.toLowerCase()))
    .reduce((s, e) => s + e.amount, 0);
  const excludedExpenses = Math.max(0, totalExpenses - eligibleExpenses);
  const totalLunch = meals.reduce((s, m) => s + m.lunch, 0);
  const totalDinner = meals.reduce((s, m) => s + m.dinner, 0);
  const totalMeals = totalLunch + totalDinner;
  const mealRate = totalMeals > 0 ? eligibleExpenses / totalMeals : 0;

  return {
    ...data,
    deposits,
    expenses,
    meals,
    kpis: {
      ...data.kpis,
      totalDeposits,
      totalExpenses,
      eligibleExpenses,
      excludedExpenses,
      remainingCash: totalDeposits - totalExpenses,
      totalLunch,
      totalDinner,
      totalMeals,
      mealRate,
    },
  };
}

app.get(
  '/api/mess/reports/export/pdf',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.query?.spreadsheetId);
      const month = String(req.query?.month || 'ALL').trim() || 'ALL';
      const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.fromDate || ''))
        ? String(req.query?.fromDate)
        : '';
      const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.toDate || ''))
        ? String(req.query?.toDate)
        : '';

      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
      const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
      assertPerm(ctx.permissions, 'export_reports', req.messUser!.role, req.messUser!.username);

      const raw = await readAllMessData(
        req.googleToken!,
        spreadsheetId,
        fromDate || toDate ? 'ALL' : month,
        req.messUser!.username
      );
      const scoped = filterDashboardRange(raw, fromDate, toDate);
      const includeAllMembers = isMaster || ctx.permissions.view_all_financials;
      const rangeLabel = fromDate || toDate ? `${fromDate || 'START'} to ${toDate || 'END'}` : month;

      const pdf = await generateLedgerReportPdfBuffer({
        brandName: raw.inspection.settings.brandName || 'MRINAL MESS',
        rangeLabel,
        exportedBy: req.messUser!.username,
        includeAllMembers,
        viewerUsername: req.messUser!.username,
        totals: {
          totalDeposits: scoped.kpis.totalDeposits,
          totalExpenses: scoped.kpis.totalExpenses,
          eligibleExpenses: scoped.kpis.eligibleExpenses,
          excludedExpenses: scoped.kpis.excludedExpenses,
          remainingCash: scoped.kpis.remainingCash,
          totalLunch: scoped.kpis.totalLunch,
          totalDinner: scoped.kpis.totalDinner,
          totalMeals: scoped.kpis.totalMeals,
          mealRate: scoped.kpis.mealRate,
        },
        memberSummaries: scoped.memberSummaries,
        deposits: scoped.deposits,
        expenses: scoped.expenses,
        meals: scoped.meals,
        monthlyComparison: scoped.monthlyComparison,
      });

      await appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'REPORTS',
        action: 'EXPORT_PDF_REPORT',
        recordId: rangeLabel,
        details: `Exported authorized PDF report (${rangeLabel}).`,
        outcome: 'SUCCESS',
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="MRINAL_MESS_REPORT_${rangeLabel.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf"`
      );
      res.send(pdf);
    } catch (err) {
      handleError(res, err);
    }
  }
);

app.post(
  '/api/mess/reports/export/google-sheet',
  requireWorkspaceGoogleToken,
  requireMessSession,
  async (req: AuthenticatedRequest, res) => {
    try {
      const spreadsheetId = resolveTargetSpreadsheetId(req, req.body?.spreadsheetId);
      const month = String(req.body?.month || 'ALL').trim() || 'ALL';
      const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fromDate || ''))
        ? String(req.body?.fromDate)
        : '';
      const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.toDate || ''))
        ? String(req.body?.toDate)
        : '';

      if (!spreadsheetId) {
        res.status(400).json({ error: 'Spreadsheet ID is required.' });
        return;
      }
      const ctx = await resolveSpreadsheetContext(req, spreadsheetId);
      const isMaster = req.messUser!.role === 'MASTER_ADMIN' && req.messUser!.username === 'MRINAL';
      assertPerm(ctx.permissions, 'export_reports', req.messUser!.role, req.messUser!.username);

      const raw = await readAllMessData(
        req.googleToken!,
        spreadsheetId,
        fromDate || toDate ? 'ALL' : month,
        req.messUser!.username
      );
      const scoped = filterDashboardRange(raw, fromDate, toDate);
      const includeAllMembers = isMaster || ctx.permissions.view_all_financials;
      const rangeLabel = fromDate || toDate ? `${fromDate || 'START'} to ${toDate || 'END'}` : month;

      const created = await exportReportToNewGoogleSheet(req.googleToken!, {
        brandName: raw.inspection.settings.brandName || 'MRINAL MESS',
        rangeLabel,
        exportedBy: req.messUser!.username,
        includeAllMembers,
        viewerUsername: req.messUser!.username,
        totals: {
          totalDeposits: scoped.kpis.totalDeposits,
          totalExpenses: scoped.kpis.totalExpenses,
          eligibleExpenses: scoped.kpis.eligibleExpenses,
          excludedExpenses: scoped.kpis.excludedExpenses,
          remainingCash: scoped.kpis.remainingCash,
          totalLunch: scoped.kpis.totalLunch,
          totalDinner: scoped.kpis.totalDinner,
          totalMeals: scoped.kpis.totalMeals,
          mealRate: scoped.kpis.mealRate,
        },
        memberSummaries: scoped.memberSummaries,
        deposits: scoped.deposits,
        expenses: scoped.expenses,
        meals: scoped.meals,
        monthlyComparison: scoped.monthlyComparison,
      });

      await appendActivityLog(req.googleToken!, spreadsheetId, {
        actor: req.messUser!.username,
        module: 'REPORTS',
        action: 'EXPORT_GOOGLE_SHEET',
        recordId: created.spreadsheetId,
        details: `Exported report (${rangeLabel}) to new Google Sheet: ${created.title}`,
        outcome: 'SUCCESS',
      });

      res.json({ ok: true, ...created });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Boot Vite in Dev / Serve Dist in Production
async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          return next();
        }
        const patchedCode = result.code.replace(
          /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?pingInterval:\s*hmrTimeout\s*\}\);/,
          'let wsTransport = { async connect() {}, disconnect() {}, send() {} };'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.send(patchedCode);
      } catch (err) {
        return next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`MRINAL MESS platform listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
