import {
  appendSystemHealthEvent,
  buildSeedSheetRows,
  generateId,
  normalizeUsername,
  parseNumber,
  quoteTab,
  readAllMessData,
  readValuesBatch,
  sheetsFetch,
  SheetsApiError,
} from './sheetsClient.ts';
import {
  buildStatementSubject,
  generateStatementPdfBuffer,
  sendStatementViaGmail,
  uploadStatementPdfToDrive,
} from './pdfAndEmail.ts';
import {
  DATABASE_SHEETS,
  type AdjustmentEntry,
  type AdjustmentType,
  type DatabaseBackupPayload,
  type DatabaseSheetName,
  type EmailDeliveryStatus,
  type EmailLogEntry,
  type MemberStatementSnapshot,
  type MonthlyClosingRecord,
  type MonthlyValidationResult,
  type NotificationEntry,
} from '../src/types/mess.ts';

function formatMonthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function getNextMonthCode(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw || '').trim());
}

export async function isMonthClosed(
  googleToken: string,
  spreadsheetId: string,
  month: string
): Promise<boolean> {
  if (!/^\d{4}-\d{2}$/.test(month)) return false;
  try {
    const res = await sheetsFetch<{ values?: string[][] }>(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MONTHLY_CLOSINGS'!A1:Q`)}`
    );
    const rows = (res.values || []).slice(1);
    const matching = rows.filter((r) => String(r[1] || '').trim() === month);
    if (matching.length === 0) return false;
    const latest = matching[matching.length - 1];
    return String(latest[2] || '').trim().toUpperCase() === 'CLOSED';
  } catch {
    return false;
  }
}

export async function assertMonthEditable(
  googleToken: string,
  spreadsheetId: string,
  month: string
): Promise<void> {
  if (await isMonthClosed(googleToken, spreadsheetId, month)) {
    throw new SheetsApiError(
      `Month ${month} is closed and locked. Only the Administrator can reopen it before making changes.`,
      403
    );
  }
}

export async function addAdjustmentRecord(
  googleToken: string,
  spreadsheetId: string,
  input: {
    month: string;
    memberId: string;
    username: string;
    type: AdjustmentType;
    amount: number;
    reason: string;
    sourceClosingId?: string;
    actor: string;
  }
): Promise<string> {
  const id = generateId('ADJ');
  const now = new Date().toISOString();
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'ADJUSTMENTS'!A:P`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({
        values: [
          [
            id,
            input.month,
            input.memberId,
            input.username,
            input.type,
            String(input.amount),
            input.reason,
            input.sourceClosingId || '',
            input.actor,
            now,
            input.actor,
            now,
            'ACTIVE',
            '',
            '',
            '',
          ],
        ],
      }),
    }
  );
  return id;
}

export async function voidAdjustmentRecord(
  googleToken: string,
  spreadsheetId: string,
  existing: Pick<AdjustmentEntry, 'rowNumber'>,
  input: { actor: string; reason: string }
): Promise<void> {
  const now = new Date().toISOString();
  const range = `'ADJUSTMENTS'!K${existing.rowNumber}:P${existing.rowNumber}`;
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [[input.actor, now, 'VOID', input.reason, input.actor, now]],
      }),
    }
  );
}

export async function createNotification(
  googleToken: string,
  spreadsheetId: string,
  input: {
    targetUsername: string;
    category: NotificationEntry['category'];
    title: string;
    message: string;
    actor: string;
  }
): Promise<string> {
  const id = generateId('NTF');
  const now = new Date().toISOString();
  try {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'NOTIFICATIONS'!A:H`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({
          values: [
            [
              id,
              input.targetUsername.toUpperCase() || 'ALL',
              input.category,
              input.title,
              input.message,
              '[]',
              input.actor,
              now,
            ],
          ],
        }),
      }
    );
  } catch {}
  return id;
}

export async function markNotificationRead(
  googleToken: string,
  spreadsheetId: string,
  notificationId: string,
  username: string
): Promise<void> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'NOTIFICATIONS'!A1:H250`)}`
  );
  const rows = res.values || [];
  const targetIdx = rows.findIndex((r, idx) => idx >= 1 && String(r[0]) === notificationId);
  if (targetIdx < 1) return;

  const row = rows[targetIdx];
  let readBy: string[] = [];
  try {
    const parsed = JSON.parse(String(row[5] || '[]'));
    if (Array.isArray(parsed)) readBy = parsed.map((x) => String(x));
  } catch {}

  if (!readBy.includes(username)) {
    readBy.push(username);
    const range = `'NOTIFICATIONS'!F${targetIdx + 1}:F${targetIdx + 1}`;
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      { method: 'PUT', body: JSON.stringify({ values: [[JSON.stringify(readBy)]] }) }
    );
  }
}

export async function markAllNotificationsRead(
  googleToken: string,
  spreadsheetId: string,
  username: string
): Promise<void> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'NOTIFICATIONS'!A1:H250`)}`
  );
  const rows = res.values || [];
  const updates: Array<{ range: string; values: string[][] }> = [];
  for (let i = 1; i < rows.length; i++) {
    const target = String(rows[i]?.[1] || 'ALL').toUpperCase();
    if (target !== 'ALL' && target !== username) continue;
    let readBy: string[] = [];
    try {
      const parsed = JSON.parse(String(rows[i]?.[5] || '[]'));
      if (Array.isArray(parsed)) readBy = parsed.map((x) => String(x));
    } catch {}
    if (!readBy.includes(username)) {
      readBy.push(username);
      updates.push({
        range: `'NOTIFICATIONS'!F${i + 1}:F${i + 1}`,
        values: [[JSON.stringify(readBy)]],
      });
    }
  }
  if (updates.length > 0) {
    await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'RAW', data: updates }),
    });
  }
}

export async function validateAndPreviewMonth(
  googleToken: string,
  spreadsheetId: string,
  month: string
): Promise<{
  validation: MonthlyValidationResult;
  closing: MonthlyClosingRecord | null;
  emailLogs: EmailLogEntry[];
}> {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new SheetsApiError('Valid YYYY-MM month is required.', 400);
  }

  const [dash, emailLogRes] = await Promise.all([
    readAllMessData(googleToken, spreadsheetId, month, '__SYSTEM_ADMIN__'),
    sheetsFetch<{ values?: string[][] }>(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'EMAIL_LOG'!A1:I`)}`
    ).catch(() => ({ values: [] })),
  ]);

  const errors: string[] = [];
  const warnings: string[] = [];
  const duplicateIds: string[] = [];
  const missingEmails: string[] = [];

  // Duplicate transaction ID checks (unique IDs required even across voided history)
  const seenDep = new Set<string>();
  const seenDepRef = new Set<string>();
  dash.deposits.forEach((d) => {
    if (seenDep.has(d.id)) duplicateIds.push(d.id);
    seenDep.add(d.id);
    if (d.approvalStatus !== 'VOID' && d.amount < 0) {
      errors.push(`Negative deposit found (${d.id}): ${d.amount}`);
    }
    if (
      d.transactionRef &&
      d.approvalStatus !== 'VOID' &&
      d.approvalStatus !== 'REJECTED'
    ) {
      const refKey = d.transactionRef.trim().toUpperCase();
      if (seenDepRef.has(refKey)) {
        errors.push(`Duplicate deposit transaction reference detected: ${refKey}`);
      }
      seenDepRef.add(refKey);
    }
  });
  const seenExp = new Set<string>();
  const seenExpRef = new Set<string>();
  dash.expenses.forEach((e) => {
    if (seenExp.has(e.id)) duplicateIds.push(e.id);
    seenExp.add(e.id);
    if (e.approvalStatus !== 'VOID' && e.amount < 0) {
      errors.push(`Negative expense found (${e.id}): ${e.amount}`);
    }
    if (
      e.transactionRef &&
      e.approvalStatus !== 'VOID' &&
      e.approvalStatus !== 'REJECTED'
    ) {
      const refKey = e.transactionRef.trim().toUpperCase();
      if (seenExpRef.has(refKey)) {
        errors.push(`Duplicate expense transaction reference detected: ${refKey}`);
      }
      seenExpRef.add(refKey);
    }
  });
  if (duplicateIds.length > 0) {
    errors.push(`Duplicate transaction IDs detected: ${duplicateIds.join(', ')}`);
  }

  const pendingTotal = dash.pendingSummary.depositCount + dash.pendingSummary.expenseCount;
  if (pendingTotal > 0) {
    warnings.push(
      `${pendingTotal} transaction(s) in ${month} (${dash.pendingSummary.depositCount} deposits, ${dash.pendingSummary.expenseCount} expenses) are still PENDING approval and excluded from totals.`
    );
  }

  // Duplicate date + member meal check
  const seenMealKey = new Set<string>();
  dash.meals.forEach((m) => {
    const key = `${m.date}:${m.username}`;
    if (seenMealKey.has(key)) {
      errors.push(`Duplicate meal record detected for ${m.username} on ${m.date}`);
    }
    seenMealKey.add(key);
  });

  if (dash.kpis.totalMeals === 0) {
    warnings.push(`Total meals for ${month} is 0; team meal rate defaults to ৳0.00.`);
  }
  if (dash.kpis.eligibleExpenses > 0 && dash.kpis.totalMeals === 0) {
    errors.push(
      `Eligible shared expenses exist (৳${dash.kpis.eligibleExpenses.toFixed(
        2
      )}) but total meals is 0. Record meals or exclude expenses before closing.`
    );
  }

  const closingTimestamp = dash.selectedMonthClosing?.closedAt || new Date().toISOString();
  const monthLabel = formatMonthTitle(month);

  const previews: MemberStatementSnapshot[] = dash.members
    .filter((m) => m.status === 'ACTIVE' || dash.memberSummaries.some((s) => s.username === m.username && (s.totalMeals > 0 || s.totalDeposit > 0 || Math.abs(s.previousBalance) > 0)))
    .map((m) => {
      const summary = dash.memberSummaries.find((s) => s.username === m.username);
      if (m.status === 'ACTIVE' && !isValidEmail(m.email)) {
        missingEmails.push(`${m.username} (${m.fullName})`);
      }
      const previousBalance = summary?.previousBalance ?? 0;
      const totalDeposit = summary?.totalDeposit ?? 0;
      const lunchCount = summary?.lunchCount ?? 0;
      const dinnerCount = summary?.dinnerCount ?? 0;
      const totalMeals = summary?.totalMeals ?? 0;
      const mealCost = summary?.mealCost ?? 0;
      const adjustments = summary?.adjustments ?? 0;
      const currentMonthNet = summary?.currentMonthNet ?? 0;
      const closingBalance = summary?.balance ?? 0;
      const settlementStatus = summary?.settlementStatus ?? 'SETTLED';

      return {
        memberId: m.memberId,
        username: m.username,
        fullName: m.fullName,
        email: m.email || '',
        month,
        monthLabel,
        openingBalance: summary?.openingBalance ?? 0,
        previousBalance,
        totalDeposit,
        lunchCount,
        dinnerCount,
        totalMeals,
        teamTotalMeals: dash.kpis.totalMeals,
        teamMealRate: dash.kpis.mealRate,
        mealCost,
        adjustments,
        currentMonthNet,
        closingBalance,
        settlementStatus,
        teamTotalDeposits: dash.kpis.totalDeposits,
        teamEligibleExpenses: dash.kpis.eligibleExpenses,
        teamExcludedExpenses: dash.kpis.excludedExpenses,
        teamTotalLunch: dash.kpis.totalLunch,
        teamTotalDinner: dash.kpis.totalDinner,
        teamRemainingCash: dash.kpis.remainingCash,
        closingDate: closingTimestamp,
      };
    });

  if (missingEmails.length > 0) {
    warnings.push(`Missing or invalid email for: ${missingEmails.join(', ')}. Email delivery will be blocked/skipped for those members until updated.`);
  }

  const emailLogs: EmailLogEntry[] = (emailLogRes.values || [])
    .slice(1)
    .map((r, idx): EmailLogEntry | null => {
      if (!r || !r[0]) return null;
      return {
        rowNumber: idx + 2,
        closingId: String(r[0] || ''),
        memberId: String(r[1] || ''),
        memberName: String(r[2] || ''),
        email: String(r[3] || ''),
        subject: String(r[4] || ''),
        sentAt: String(r[5] || ''),
        status: (String(r[6] || 'PENDING').toUpperCase() as EmailDeliveryStatus) || 'PENDING',
        errorMessage: String(r[7] || ''),
        pdfFileId: String(r[8] || ''),
      };
    })
    .filter((x): x is EmailLogEntry => x !== null)
    .reverse();

  return {
    validation: {
      month,
      valid: errors.length === 0,
      alreadyClosed: dash.selectedMonthClosed,
      errors,
      warnings,
      duplicateIds,
      missingEmails,
      previews,
    },
    closing: dash.selectedMonthClosing,
    emailLogs,
  };
}

export async function closeMonthLedger(
  googleToken: string,
  spreadsheetId: string,
  month: string,
  actor: string
): Promise<{ closing: MonthlyClosingRecord; snapshots: MemberStatementSnapshot[] }> {
  const { validation } = await validateAndPreviewMonth(googleToken, spreadsheetId, month);
  if (validation.alreadyClosed) {
    throw new SheetsApiError(`Month ${month} is already closed.`, 409);
  }
  if (!validation.valid) {
    throw new SheetsApiError(`Validation failed: ${validation.errors.join(' ')}`, 400);
  }

  const now = new Date().toISOString();
  const closingId = generateId('CLS');
  const snapshots = validation.previews.map((p) => ({ ...p, closingDate: now }));
  const first = snapshots[0];
  const rowValues = [
    closingId,
    month,
    'CLOSED',
    String(first?.teamMealRate ?? 0),
    String(first?.teamTotalDeposits ?? 0),
    String(first?.teamEligibleExpenses ?? 0),
    String(first?.teamExcludedExpenses ?? 0),
    String(first?.teamTotalMeals ?? 0),
    String(first?.teamTotalLunch ?? 0),
    String(first?.teamTotalDinner ?? 0),
    String(first?.teamRemainingCash ?? 0),
    JSON.stringify(snapshots),
    actor,
    now,
    '',
    '',
    '',
  ];

  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MONTHLY_CLOSINGS'!A:Q`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [rowValues] }),
    }
  );

  // Record transparent CARRY_FORWARD adjustment entries for next month when enabled
  const dash = await readAllMessData(googleToken, spreadsheetId, month, actor);
  if (dash.inspection.settings.carryForwardEnabled) {
    const nextMonth = getNextMonthCode(month);
    const existingNextCarry = dash.adjustments.some(
      (a) => a.month === nextMonth && a.sourceClosingId === closingId
    );
    if (!existingNextCarry) {
      for (const snap of snapshots) {
        if (Math.abs(snap.closingBalance) >= 0.01) {
          await addAdjustmentRecord(googleToken, spreadsheetId, {
            month: nextMonth,
            memberId: snap.memberId,
            username: snap.username,
            type: 'CARRY_FORWARD',
            amount: Number(snap.closingBalance.toFixed(2)),
            reason: `Auto carry-forward from closed ${snap.monthLabel} (${closingId})`,
            sourceClosingId: closingId,
            actor,
          });
        }
      }
    }
  }

  await createNotification(googleToken, spreadsheetId, {
    targetUsername: 'ALL',
    category: 'CLOSING',
    title: `${formatMonthTitle(month)} Closed & Locked`,
    message: `Administrator (${actor}) finalized monthly accounting for ${formatMonthTitle(month)} (Meal Rate ৳${(first?.teamMealRate ?? 0).toFixed(2)}).`,
    actor,
  });

  const closing: MonthlyClosingRecord = {
    closingId,
    rowNumber: 0,
    month,
    status: 'CLOSED',
    mealRate: first?.teamMealRate ?? 0,
    totalDeposits: first?.teamTotalDeposits ?? 0,
    totalEligibleExpenses: first?.teamEligibleExpenses ?? 0,
    totalExcludedExpenses: first?.teamExcludedExpenses ?? 0,
    totalMeals: first?.teamTotalMeals ?? 0,
    totalLunch: first?.teamTotalLunch ?? 0,
    totalDinner: first?.teamTotalDinner ?? 0,
    remainingCash: first?.teamRemainingCash ?? 0,
    snapshotJson: JSON.stringify(snapshots),
    closedBy: actor,
    closedAt: now,
    reopenedBy: '',
    reopenedAt: '',
    reopenReason: '',
  };

  return { closing, snapshots };
}

export async function reopenMonthLedger(
  googleToken: string,
  spreadsheetId: string,
  month: string,
  reason: string,
  actor: string
): Promise<MonthlyClosingRecord> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MONTHLY_CLOSINGS'!A1:Q`)}`
  );
  const rows = res.values || [];
  let targetRowIdx = -1;
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i]?.[1] || '').trim() === month && String(rows[i]?.[2] || '').toUpperCase() === 'CLOSED') {
      targetRowIdx = i;
      break;
    }
  }
  if (targetRowIdx < 1) {
    throw new SheetsApiError(`No active CLOSED record found for ${month}.`, 404);
  }

  const r = rows[targetRowIdx];
  const now = new Date().toISOString();
  const closingId = String(r[0]);

  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MONTHLY_CLOSINGS'!C${targetRowIdx + 1}`)}?valueInputOption=RAW`,
    { method: 'PUT', body: JSON.stringify({ values: [['REOPENED']] }) }
  );
  await sheetsFetch(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'MONTHLY_CLOSINGS'!O${targetRowIdx + 1}:Q${targetRowIdx + 1}`)}?valueInputOption=RAW`,
    { method: 'PUT', body: JSON.stringify({ values: [[actor, now, reason]] }) }
  );

  // VOID (never delete) any active auto CARRY_FORWARD rows generated by that closingId so reopening preserves audit history
  const adjRes = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'ADJUSTMENTS'!A1:P`)}`
  ).catch(() => ({ values: [] }));
  const adjRows = adjRes.values || [];
  for (let i = 1; i < adjRows.length; i++) {
    const r = adjRows[i] || [];
    if (
      String(r[4] || '') === 'CARRY_FORWARD' &&
      String(r[7] || '') === closingId &&
      String(r[12] || '').toUpperCase() !== 'VOID'
    ) {
      await voidAdjustmentRecord(
        googleToken,
        spreadsheetId,
        { rowNumber: i + 1 },
        {
          actor,
          reason: `Reverted automatically upon reopening ${month} (${closingId})`,
        }
      );
    }
  }

  await createNotification(googleToken, spreadsheetId, {
    targetUsername: 'ALL',
    category: 'CLOSING',
    title: `${formatMonthTitle(month)} Reopened by Admin`,
    message: `${actor} reopened ${formatMonthTitle(month)} for editing. Reason: ${reason}`,
    actor,
  });

  return {
    closingId,
    rowNumber: targetRowIdx + 1,
    month,
    status: 'REOPENED',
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
    reopenedBy: actor,
    reopenedAt: now,
    reopenReason: reason,
  };
}

export async function readAllEmailLogsRaw(
  googleToken: string,
  spreadsheetId: string
): Promise<EmailLogEntry[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    googleToken,
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'EMAIL_LOG'!A1:I`)}`
  );
  return (res.values || [])
    .slice(1)
    .map((r, idx): EmailLogEntry | null => {
      if (!r || !r[0]) return null;
      return {
        rowNumber: idx + 2,
        closingId: String(r[0] || ''),
        memberId: String(r[1] || ''),
        memberName: String(r[2] || ''),
        email: String(r[3] || ''),
        subject: String(r[4] || ''),
        sentAt: String(r[5] || ''),
        status: (String(r[6] || 'PENDING').toUpperCase() as EmailDeliveryStatus) || 'PENDING',
        errorMessage: String(r[7] || ''),
        pdfFileId: String(r[8] || ''),
      };
    })
    .filter((x): x is EmailLogEntry => x !== null);
}

async function upsertEmailLogRow(
  googleToken: string,
  spreadsheetId: string,
  entry: Omit<EmailLogEntry, 'rowNumber'>,
  existingRowNumber?: number
): Promise<void> {
  const row = [
    entry.closingId,
    entry.memberId,
    entry.memberName,
    entry.email,
    entry.subject,
    entry.sentAt,
    entry.status,
    entry.errorMessage,
    entry.pdfFileId,
  ];
  if (existingRowNumber && existingRowNumber >= 2) {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'EMAIL_LOG'!A${existingRowNumber}:I${existingRowNumber}`)}?valueInputOption=RAW`,
      { method: 'PUT', body: JSON.stringify({ values: [row] }) }
    );
  } else {
    await sheetsFetch(
      googleToken,
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'EMAIL_LOG'!A:I`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: 'POST', body: JSON.stringify({ values: [row] }) }
    );
  }
}

export async function generateAndArchiveClosingPdfs(
  googleToken: string,
  spreadsheetId: string,
  month: string
): Promise<Array<{ username: string; pdfFileId: string }>> {
  const { validation, closing } = await validateAndPreviewMonth(googleToken, spreadsheetId, month);
  const dash = await readAllMessData(googleToken, spreadsheetId, month, '__SYSTEM_ADMIN__');
  const brandName = dash.inspection.settings.statementBrandName || 'MEAL 2027';
  const tagline = dash.inspection.settings.statementTagline || 'Smart Mess Management';
  const closingId = closing?.closingId || `PREVIEW-${month}`;

  let snapshots = validation.previews;
  if (closing && closing.status === 'CLOSED') {
    try {
      const parsed = JSON.parse(closing.snapshotJson) as MemberStatementSnapshot[];
      if (Array.isArray(parsed) && parsed.length > 0) snapshots = parsed;
    } catch {}
  }

  const archived: Array<{ username: string; pdfFileId: string }> = [];
  for (const snap of snapshots) {
    const pdfBuf = await generateStatementPdfBuffer(snap, brandName, tagline, closingId);
    const pdfFileId = await uploadStatementPdfToDrive(googleToken, snap, pdfBuf);
    archived.push({ username: snap.username, pdfFileId });
    await createNotification(googleToken, spreadsheetId, {
      targetUsername: snap.username,
      category: 'CLOSING',
      title: `Statement PDF Archived (${snap.monthLabel})`,
      message: `Your private financial statement PDF for ${snap.monthLabel} has been generated and archived in Drive.`,
      actor: 'SYSTEM',
    });
  }
  return archived;
}

export async function sendMonthlyStatementsBatch(
  googleToken: string,
  spreadsheetId: string,
  month: string,
  mode: 'send' | 'retry',
  actor: string
): Promise<{
  closingId: string;
  sent: string[];
  failed: Array<{ username: string; error: string }>;
  skipped: Array<{ username: string; reason: string }>;
}> {
  const { validation, closing } = await validateAndPreviewMonth(googleToken, spreadsheetId, month);
  if (!closing || closing.status !== 'CLOSED') {
    throw new SheetsApiError(`Month ${month} must be CLOSED before sending official statements.`, 400);
  }

  const dash = await readAllMessData(googleToken, spreadsheetId, month, actor);
  const brandName = dash.inspection.settings.statementBrandName || 'MEAL 2027';
  const tagline = dash.inspection.settings.statementTagline || 'Smart Mess Management';

  let snapshots = validation.previews;
  try {
    const parsed = JSON.parse(closing.snapshotJson) as MemberStatementSnapshot[];
    if (Array.isArray(parsed) && parsed.length > 0) snapshots = parsed;
  } catch {}

  const existingLogs = await readAllEmailLogsRaw(googleToken, spreadsheetId);
  const sent: string[] = [];
  const failed: Array<{ username: string; error: string }> = [];
  const skipped: Array<{ username: string; reason: string }> = [];

  for (const snap of snapshots) {
    const existingRow = existingLogs.find(
      (l) => l.closingId === closing.closingId && normalizeUsername(l.memberName) === snap.username
    );

    // Duplicate prevention: never re-send a row already marked SENT for this closing
    if (existingRow && existingRow.status === 'SENT') {
      skipped.push({ username: snap.username, reason: 'Already marked SENT for this closing.' });
      continue;
    }

    if (mode === 'retry' && existingRow && existingRow.status !== 'FAILED' && existingRow.status !== 'PENDING') {
      skipped.push({ username: snap.username, reason: `Status is ${existingRow.status}; retry targets FAILED/PENDING only.` });
      continue;
    }

    const subject = buildStatementSubject(snap, brandName);
    const email = (snap.email || '').trim();

    if (!isValidEmail(email)) {
      await upsertEmailLogRow(
        googleToken,
        spreadsheetId,
        {
          closingId: closing.closingId,
          memberId: snap.memberId,
          memberName: snap.username,
          email: email || '',
          subject,
          sentAt: '',
          status: 'SKIPPED',
          errorMessage: 'Missing or invalid member email address.',
          pdfFileId: existingRow?.pdfFileId || '',
        },
        existingRow?.rowNumber
      );
      skipped.push({ username: snap.username, reason: 'Missing or invalid member email address.' });
      continue;
    }

    let pdfFileId = existingRow?.pdfFileId || '';
    try {
      const pdfBuf = await generateStatementPdfBuffer(snap, brandName, tagline, closing.closingId);
      pdfFileId = await uploadStatementPdfToDrive(googleToken, snap, pdfBuf);
      await sendStatementViaGmail(googleToken, snap, pdfBuf, brandName, tagline);
      const sentAt = new Date().toISOString();

      await upsertEmailLogRow(
        googleToken,
        spreadsheetId,
        {
          closingId: closing.closingId,
          memberId: snap.memberId,
          memberName: snap.username,
          email,
          subject,
          sentAt,
          status: 'SENT',
          errorMessage: '',
          pdfFileId,
        },
        existingRow?.rowNumber
      );
      await createNotification(googleToken, spreadsheetId, {
        targetUsername: snap.username,
        category: 'CLOSING',
        title: `Monthly Statement Ready (${snap.monthLabel})`,
        message: `Your private financial statement for ${snap.monthLabel} was emailed to ${email}. Closing balance: ৳${snap.closingBalance.toFixed(2)} (${snap.settlementStatus}).`,
        actor,
      });
      sent.push(snap.username);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Email delivery error';
      await Promise.all([
        upsertEmailLogRow(
          googleToken,
          spreadsheetId,
          {
            closingId: closing.closingId,
            memberId: snap.memberId,
            memberName: snap.username,
            email,
            subject,
            sentAt: '',
            status: 'FAILED',
            errorMessage: errMsg.slice(0, 300),
            pdfFileId,
          },
          existingRow?.rowNumber
        ),
        appendSystemHealthEvent(googleToken, spreadsheetId, {
          source: 'NODE_API',
          component: 'GMAIL_DISPATCH',
          status: 'ERROR',
          message: `Statement email failed for ${snap.username} (${month}): ${errMsg}`,
          detailsJson: JSON.stringify({ closingId: closing.closingId, username: snap.username, email }),
        }),
      ]);
      failed.push({ username: snap.username, error: errMsg });
    }
  }

  const masterAdminTarget =
    dash.members.find((m) => m.role === 'MASTER_ADMIN')?.username || actor || 'ADMIN';
  await createNotification(googleToken, spreadsheetId, {
    targetUsername: masterAdminTarget,
    category: 'CLOSING',
    title: `Statement Email Dispatch (${formatMonthTitle(month)})`,
    message: `Sent: ${sent.length}, Failed: ${failed.length}, Skipped: ${skipped.length}.`,
    actor,
  });

  return { closingId: closing.closingId, sent, failed, skipped };
}

export async function exportFullBackup(
  googleToken: string,
  spreadsheetId: string,
  actor: string,
  spreadsheetTitle: string
): Promise<DatabaseBackupPayload> {
  const ranges = DATABASE_SHEETS.map((name) => `${quoteTab(name)}!A1:Z`);
  const batch = await readValuesBatch(googleToken, spreadsheetId, ranges);
  const sheets = {} as Record<DatabaseSheetName, string[][]>;
  DATABASE_SHEETS.forEach((name, idx) => {
    sheets[name] = batch[ranges[idx]] || [];
  });
  return {
    format: 'THE_MESS_BACKUP_V1',
    exportedAt: new Date().toISOString(),
    exportedBy: actor,
    spreadsheetTitle,
    sheets,
  };
}

export function validateBackupPayload(payload: unknown): {
  valid: boolean;
  errors: string[];
  summary: Record<string, number>;
} {
  const errors: string[] = [];
  const summary: Record<string, number> = {};
  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['Backup payload must be a JSON object.'], summary };
  }
  const p = payload as Partial<DatabaseBackupPayload>;
  if (p.format !== 'THE_MESS_BACKUP_V1' && p.format !== 'MRINAL_MESS_BACKUP_V1') {
    errors.push('Unsupported backup format identifier. Expected THE_MESS_BACKUP_V1.');
  }
  if (!p.sheets || typeof p.sheets !== 'object') {
    errors.push('Missing sheets map in backup file.');
    return { valid: false, errors, summary };
  }

  const seed = buildSeedSheetRows();
  const requiredCoreSheets: DatabaseSheetName[] = [
    'USERS',
    'MEMBERS',
    'DEPOSITS',
    'EXPENSES',
    'MEALS',
    'MEAL_STATUS',
    'PERMISSIONS',
    'SETTINGS',
  ];

  for (const name of requiredCoreSheets) {
    const rows = p.sheets[name];
    if (!Array.isArray(rows) || rows.length === 0) {
      errors.push(`Required sheet ${name} is missing or has no header row.`);
      continue;
    }
    const expectedHeader = seed[name][0][0];
    if (String(rows[0]?.[0] || '') !== expectedHeader) {
      errors.push(`Header mismatch in ${name}: expected column A1="${expectedHeader}".`);
    }
    summary[name] = Math.max(0, rows.length - 1);
  }

  for (const name of DATABASE_SHEETS) {
    if (Array.isArray(p.sheets[name])) {
      summary[name] = Math.max(0, p.sheets[name].length - 1);
    }
  }

  const userRows = p.sheets.USERS || [];
  const hasMasterAdmin = userRows.slice(1).some(
    (r) =>
      (String(r[3] || '').trim().toUpperCase() === 'MASTER_ADMIN' ||
        String(r[2] || '').trim().toUpperCase() === 'MRINAL') &&
      String(r[5] || '').startsWith('scrypt:')
  );
  if (!hasMasterAdmin) {
    errors.push('Backup USERS sheet does not contain an active Administrator (MASTER_ADMIN) credential record.');
  }

  return { valid: errors.length === 0, errors, summary };
}

export async function restoreFullBackup(
  googleToken: string,
  spreadsheetId: string,
  payload: DatabaseBackupPayload
): Promise<Record<string, number>> {
  const check = validateBackupPayload(payload);
  if (!check.valid) {
    throw new SheetsApiError(`Backup validation failed: ${check.errors.join(' ')}`, 400);
  }

  const seed = buildSeedSheetRows();
  await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}/values:batchClear`, {
    method: 'POST',
    body: JSON.stringify({
      ranges: DATABASE_SHEETS.map((s) => `${quoteTab(s)}!A1:Z`),
    }),
  });

  const data = DATABASE_SHEETS.map((name) => {
    const rows = Array.isArray(payload.sheets[name]) && payload.sheets[name].length > 0
      ? payload.sheets[name]
      : seed[name];
    return {
      range: `${quoteTab(name)}!A1`,
      values: rows.map((r) => r.map((cell) => String(cell ?? ''))),
    };
  });

  await sheetsFetch(googleToken, `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data,
    }),
  });

  return check.summary;
}
