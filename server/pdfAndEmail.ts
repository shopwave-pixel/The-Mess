import PDFDocument from 'pdfkit';
import {
  handleLocalSheetsRequest,
  localDownloadDriveFile,
  localListDriveFiles,
  localUploadDriveFile,
  LOCAL_WORKSPACE_TOKEN,
} from './localWorkbook.ts';
import type {
  DepositEntry,
  DriveBackupFileInfo,
  ExpenseEntry,
  MealEntry,
  MemberStatementSnapshot,
  MemberSummary,
  MonthComparisonRow,
} from '../src/types/mess.ts';

function formatBDTPlain(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const neg = safe < -0.0001;
  const fixed = Math.abs(safe).toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  let grouped = intPart;
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const remaining = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${remaining},${lastThree}`;
  }
  return `${neg ? '-' : ''}BDT ${grouped}.${decPart}`;
}

function formatBDTUnicode(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const neg = safe < -0.0001;
  const fixed = Math.abs(safe).toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  let grouped = intPart;
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const remaining = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${remaining},${lastThree}`;
  }
  return `${neg ? '-' : ''}৳${grouped}.${decPart}`;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDhakaDateTimeServer(iso: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return iso;
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' BST'
  );
}

function docToBuffer(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

/**
 * Generates an official PDF Receipt for a Deposit or Expense transaction.
 */
export async function generateReceiptPdfBuffer(
  kind: 'DEPOSIT' | 'EXPENSE',
  entry: DepositEntry | ExpenseEntry,
  memberFullName: string
): Promise<Buffer> {
  return docToBuffer((doc) => {
    doc.rect(0, 0, doc.page.width, 96).fill('#0B1324');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text('THE MESS', 48, 28);
    doc
      .fillColor('#14B8A6')
      .font('Helvetica')
      .fontSize(10)
      .text(
        kind === 'DEPOSIT'
          ? 'MEAL 2027 · OFFICIAL TREASURY DEPOSIT RECEIPT'
          : 'MEAL 2027 · OFFICIAL MESS EXPENSE VOUCHER',
        48,
        56
      );

    doc
      .fillColor('#CBD5E1')
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(entry.id, 380, 38, { width: 167, align: 'right' });

    let y = 122;
    if (entry.approvalStatus === 'VOID') {
      doc.rect(48, y, 499, 28).fill('#FEE2E2');
      doc
        .fillColor('#991B1B')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text('VOIDED / CANCELLED RECORD — EXCLUDED FROM ACTIVE FINANCIAL CALCULATIONS', 58, y + 9);
      y += 38;
    } else if (entry.approvalStatus === 'PENDING') {
      doc.rect(48, y, 499, 28).fill('#FEF3C7');
      doc
        .fillColor('#92400E')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text('PENDING ADMINISTRATOR APPROVAL — NOT YET INCLUDED IN LEDGER TOTALS', 58, y + 9);
      y += 38;
    } else if (entry.approvalStatus === 'REJECTED') {
      doc.rect(48, y, 499, 28).fill('#FEE2E2');
      doc
        .fillColor('#991B1B')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text('REJECTED BY ADMIN — EXCLUDED FROM LEDGER TOTALS', 58, y + 9);
      y += 38;
    }

    doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(14).text('Transaction Summary', 48, y);
    y += 28;

    const baseRows: Array<[string, string]> =
      kind === 'DEPOSIT'
        ? [
            ['Transaction ID', entry.id],
            ['Record Type', 'Member Deposit'],
            ['Approval Status', entry.approvalStatus],
            ['Transaction Date', entry.date],
            ['Member', `${memberFullName} (${(entry as DepositEntry).username})`],
            ['Member ID', (entry as DepositEntry).memberId],
            ['Amount', formatBDTPlain(entry.amount)],
            ['Payment Method', entry.paymentMethod || 'CASH'],
            ['Transaction Ref', entry.transactionRef || '—'],
            ['Description', (entry as DepositEntry).description || 'Monthly mess deposit'],
            ['Recorded By', entry.createdBy || 'SYSTEM'],
            ['Recorded At (Dhaka)', formatDhakaDateTimeServer(entry.createdAt)],
          ]
        : [
            ['Transaction ID', entry.id],
            ['Record Type', 'Mess Expense'],
            ['Approval Status', entry.approvalStatus],
            ['Transaction Date', entry.date],
            ['Category', (entry as ExpenseEntry).category],
            ['Description', (entry as ExpenseEntry).description],
            ['Paid By', `${memberFullName} (${(entry as ExpenseEntry).paidByUsername})`],
            ['Amount', formatBDTPlain(entry.amount)],
            ['Payment Method', entry.paymentMethod || 'CASH'],
            ['Transaction Ref', entry.transactionRef || '—'],
            ['Note', (entry as ExpenseEntry).note || '—'],
            ['Recorded By', entry.createdBy || 'SYSTEM'],
            ['Recorded At (Dhaka)', formatDhakaDateTimeServer(entry.createdAt)],
          ];

    if (entry.reviewedBy || entry.reviewNote) {
      baseRows.push([
        entry.approvalStatus === 'VOID' ? 'Voided By / Reason' : 'Reviewed By / Note',
        `${entry.reviewedBy || '—'}${entry.reviewNote ? ` — ${entry.reviewNote}` : ''}`,
      ]);
    }

    baseRows.forEach(([label, val], idx) => {
      if (idx % 2 === 0) {
        doc.rect(48, y - 4, 499, 22).fill('#F8FAFC');
      }
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(9).text(label, 58, y + 3, {
        width: 150,
      });
      doc.fillColor('#0B1324').font('Helvetica').fontSize(9.5).text(val, 215, y + 2, {
        width: 320,
      });
      y += 23;
    });

    doc
      .moveTo(48, y + 18)
      .lineTo(547, y + 18)
      .strokeColor('#E2E8F0')
      .stroke();

    doc
      .fillColor('#64748B')
      .font('Helvetica')
      .fontSize(8.5)
      .text(
        'Generated automatically from THE MESS — MEAL 2027 (Asia/Dhaka). Audit-preserved ledger record.',
        48,
        y + 28
      );
  });
}

/**
 * Generates a strictly personalized Individual Monthly Statement PDF containing ONLY
 * the target member's personal details plus Shared Team Statistics.
 */
export async function generateStatementPdfBuffer(
  snap: MemberStatementSnapshot,
  brandName = 'MEAL 2027',
  tagline = 'Smart Mess Management',
  closingId = ''
): Promise<Buffer> {
  return docToBuffer((doc) => {
    // Midnight navy header
    doc.rect(0, 0, doc.page.width, 108).fill('#0B1324');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(22).text(brandName === 'MEAL 2027' ? 'THE MESS' : brandName, 48, 28);
    doc.fillColor('#14B8A6').font('Helvetica').fontSize(10).text(`MEAL 2027 · ${tagline}`, 48, 56);
    doc
      .fillColor('#CBD5E1')
      .font('Helvetica')
      .fontSize(9.5)
      .text(`PRIVATE MONTHLY FINANCIAL STATEMENT · ${snap.monthLabel.toUpperCase()}`, 48, 76);

    if (closingId) {
      doc
        .fillColor('#94A3B8')
        .font('Helvetica-Bold')
        .fontSize(9)
        .text(closingId, 380, 34, { width: 167, align: 'right' });
    }

    // Recipient Header Block
    doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(13).text('Personal Financial Summary', 48, 128);
    doc
      .fillColor('#475569')
      .font('Helvetica')
      .fontSize(9.5)
      .text(
        `Member: ${snap.fullName} (${snap.username})  |  Email: ${snap.email}  |  Closing Date: ${formatDhakaDateTimeServer(snap.closingDate)}`,
        48,
        148
      );

    const statusText =
      snap.settlementStatus === 'RECEIVABLE'
        ? `RECEIVABLE (${formatBDTPlain(snap.closingBalance)})`
        : snap.settlementStatus === 'PAYABLE'
        ? `PAYABLE (${formatBDTPlain(Math.abs(snap.closingBalance))})`
        : 'SETTLED (BDT 0.00)';

    const personalRows: Array<[string, string]> = [
      ['Member Name', `${snap.fullName} (${snap.username})`],
      ['Statement Month & Year', snap.monthLabel],
      ['Previous Month Carry-Forward Balance', formatBDTPlain(snap.previousBalance)],
      ['Individual Total Deposit', formatBDTPlain(snap.totalDeposit)],
      ['Lunch Count / Dinner Count', `${snap.lunchCount} Lunch  /  ${snap.dinnerCount} Dinner`],
      ['Individual Total Meals', String(snap.totalMeals)],
      ['Team Total Meals', String(snap.teamTotalMeals)],
      ['Final Team Meal Rate', `${formatBDTPlain(snap.teamMealRate)} / meal`],
      ['Individual Meal Cost', formatBDTPlain(snap.mealCost)],
      ['Approved Individual Adjustments', formatBDTPlain(snap.adjustments)],
      ['Current Month Net Activity', formatBDTPlain(snap.currentMonthNet)],
      ['Closing Balance (Payable / Receivable)', formatBDTPlain(snap.closingBalance)],
      ['Final Settlement Status', statusText],
      ['Monthly Closing Date (Dhaka)', formatDhakaDateTimeServer(snap.closingDate)],
    ];

    let y = 176;
    personalRows.forEach(([label, val], idx) => {
      if (idx % 2 === 0) doc.rect(48, y - 3, 499, 21).fill('#F8FAFC');
      doc.fillColor('#475569').font('Helvetica-Bold').fontSize(9).text(label, 56, y + 2, { width: 225 });
      doc
        .fillColor(idx === 12 ? '#0F766E' : '#0B1324')
        .font(idx >= 11 ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9.5)
        .text(val, 290, y + 2, { width: 248, align: 'right' });
      y += 21;
    });

    y += 18;
    doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(13).text('Shared Team Summary', 48, y);
    y += 22;

    const teamRows: Array<[string, string]> = [
      ['Team Total Deposits', formatBDTPlain(snap.teamTotalDeposits)],
      ['Total Shared Meal Expenses (Eligible)', formatBDTPlain(snap.teamEligibleExpenses)],
      ['Excluded Non-Meal Expenses', formatBDTPlain(snap.teamExcludedExpenses)],
      ['Total Lunch Count / Dinner Count', `${snap.teamTotalLunch} Lunch  /  ${snap.teamTotalDinner} Dinner`],
      ['Team Total Meals', String(snap.teamTotalMeals)],
      ['Final Team Meal Rate', `${formatBDTPlain(snap.teamMealRate)} / meal`],
      ['Remaining Team Cash', formatBDTPlain(snap.teamRemainingCash)],
    ];

    teamRows.forEach(([label, val], idx) => {
      if (idx % 2 === 0) doc.rect(48, y - 3, 499, 21).fill('#F8FAFC');
      doc.fillColor('#475569').font('Helvetica-Bold').fontSize(9).text(label, 56, y + 2, { width: 240 });
      doc.fillColor('#0B1324').font('Helvetica').fontSize(9.5).text(val, 300, y + 2, {
        width: 238,
        align: 'right',
      });
      y += 21;
    });

    doc
      .fillColor('#64748B')
      .font('Helvetica')
      .fontSize(8)
      .text(
        `Confidential individual statement for ${snap.fullName}. No other member's private deposits or balances are disclosed. ${brandName} — ${tagline}.`,
        48,
        772,
        { width: 499, align: 'center' }
      );
  });
}

export function buildStatementSubject(
  snap: MemberStatementSnapshot,
  brandName = 'MEAL 2027'
): string {
  return `${brandName} | ${snap.username} | ${snap.monthLabel}`;
}

export function buildStatementPdfFilename(snap: MemberStatementSnapshot): string {
  const safePeriod = snap.monthLabel.replace(/\s+/g, '_');
  return `THE_MESS_MEAL_2027_${snap.username}_${safePeriod}.pdf`;
}

export function buildStatementHtmlEmail(
  snap: MemberStatementSnapshot,
  brandName = 'MEAL 2027',
  tagline = 'Smart Mess Management'
): string {
  const statusColor =
    snap.settlementStatus === 'RECEIVABLE'
      ? '#0F766E'
      : snap.settlementStatus === 'PAYABLE'
      ? '#DC2626'
      : '#0B1324';

  const statusHeadline =
    snap.settlementStatus === 'RECEIVABLE'
      ? `Receivable: ${formatBDTUnicode(snap.closingBalance)} (Surplus carried forward)`
      : snap.settlementStatus === 'PAYABLE'
      ? `Payable: ${formatBDTUnicode(Math.abs(snap.closingBalance))} (Due to mess treasury)`
      : 'Settled (৳0.00 balance)';

  const row = (label: string, value: string, bold = false) => `
    <tr>
      <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:13px;">${escapeHtml(label)}</td>
      <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;color:#0b1324;font-size:13px;text-align:right;font-family:monospace;font-weight:${bold ? '700' : '500'};">${escapeHtml(value)}</td>
    </tr>`;

  return `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0b1324;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0b1324;padding:24px 28px;color:#ffffff;">
        <div style="font-size:20px;font-weight:800;letter-spacing:0.06em;">${escapeHtml(brandName)}</div>
        <div style="font-size:12px;color:#14b8a6;margin-top:4px;">${escapeHtml(tagline)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        <p style="margin:0 0 12px;font-size:15px;">Dear <strong>${escapeHtml(snap.fullName)}</strong>,</p>
        <p style="margin:0 0 20px;font-size:13.5px;line-height:1.6;color:#475569;">
          Your private monthly mess financial statement for <strong>${escapeHtml(snap.monthLabel)}</strong> has been finalized.
          For strict privacy, this statement includes only your individual financial figures alongside shared team totals.
        </p>

        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin-bottom:20px;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;font-weight:700;">Final Status</div>
          <div style="font-size:16px;font-weight:700;color:${statusColor};margin-top:4px;">${escapeHtml(statusHeadline)}</div>
        </div>

        <div style="font-size:13px;font-weight:700;color:#0b1324;margin-bottom:8px;">Personal Financial Summary</div>
        <table width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse;margin-bottom:22px;">
          ${row('Member Name', `${snap.fullName} (${snap.username})`)}
          ${row('Statement Month', snap.monthLabel)}
          ${row('Previous Month Balance', formatBDTUnicode(snap.previousBalance))}
          ${row('Individual Total Deposit', formatBDTUnicode(snap.totalDeposit))}
          ${row('Lunch Count', String(snap.lunchCount))}
          ${row('Dinner Count', String(snap.dinnerCount))}
          ${row('Individual Total Meals', String(snap.totalMeals))}
          ${row('Team Total Meals', String(snap.teamTotalMeals))}
          ${row('Team Meal Rate', formatBDTUnicode(snap.teamMealRate))}
          ${row('Individual Meal Cost', formatBDTUnicode(snap.mealCost))}
          ${row('Approved Adjustments', formatBDTUnicode(snap.adjustments))}
          ${row('Current Month Net', formatBDTUnicode(snap.currentMonthNet))}
          ${row('Final Closing Balance', formatBDTUnicode(snap.closingBalance), true)}
        </table>

        <div style="font-size:13px;font-weight:700;color:#0b1324;margin-bottom:8px;">Shared Team Summary</div>
        <table width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse;margin-bottom:20px;">
          ${row('Team Total Deposits', formatBDTUnicode(snap.teamTotalDeposits))}
          ${row('Total Shared Meal Expenses', formatBDTUnicode(snap.teamEligibleExpenses))}
          ${row('Total Lunch Count', String(snap.teamTotalLunch))}
          ${row('Total Dinner Count', String(snap.teamTotalDinner))}
          ${row('Team Total Meals', String(snap.teamTotalMeals))}
          ${row('Final Team Meal Rate', formatBDTUnicode(snap.teamMealRate))}
          ${row('Remaining Team Cash', formatBDTUnicode(snap.teamRemainingCash), true)}
        </table>

        <p style="margin:0 0 8px;font-size:12.5px;color:#475569;">
          <strong>Attachment Notice:</strong> Your personalized PDF copy (<code>${escapeHtml(buildStatementPdfFilename(snap))}</code>) is attached to this email.
        </p>
        <p style="margin:0;font-size:12px;color:#64748b;">
          Closing Timestamp: ${escapeHtml(formatDhakaDateTimeServer(snap.closingDate))}
        </p>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 28px;font-size:11.5px;color:#64748b;text-align:center;">
        ${escapeHtml(brandName)} — ${escapeHtml(tagline)} · Automated Private Financial Statement
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function driveFetch<T>(
  googleToken: string,
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${googleToken}`,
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
    throw new Error(json?.error?.message || `Google Drive API error (${res.status})`);
  }
  return json as T;
}

async function ensureDriveFolder(
  googleToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const escaped = folderName.replace(/'/g, "\\'");
  const qParts = [
    `mimeType = 'application/vnd.google-apps.folder'`,
    `name = '${escaped}'`,
    `trashed = false`,
  ];
  if (parentId) {
    qParts.push(`'${parentId}' in parents`);
  }
  const search = await driveFetch<{ files?: Array<{ id: string }> }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(qParts.join(' and '))}&fields=files(id,name)`
  );
  if (search.files && search.files.length > 0) {
    return search.files[0].id;
  }
  const created = await driveFetch<{ id: string }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files?fields=id`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    }
  );
  return created.id;
}

/**
 * Stores PDF under Google Drive folder structure:
 * MEAL 2027 / Monthly Statements / <Year> / <MonthName> / <MEMBER>.pdf
 */
export async function uploadStatementPdfToDrive(
  googleToken: string,
  snap: MemberStatementSnapshot,
  pdfBuffer: Buffer
): Promise<string> {
  const [year, monthNum] = snap.month.split('-');
  const monthName = new Date(Number(year), Number(monthNum) - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
  });

  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    const uploaded = localUploadDriveFile({
      name: `${snap.username}.pdf`,
      mimeType: 'application/pdf',
      folderPath: `THE MESS/Monthly Statements/${year}/${monthName}`,
      buffer: pdfBuffer,
      overwriteInFolder: true,
    });
    return uploaded.id;
  }

  const rootId = await ensureDriveFolder(googleToken, 'THE MESS');
  const statementsId = await ensureDriveFolder(googleToken, 'Monthly Statements', rootId);
  const yearId = await ensureDriveFolder(googleToken, year, statementsId);
  const monthId = await ensureDriveFolder(googleToken, monthName, yearId);

  const fileName = `${snap.username}.pdf`;
  const existing = await driveFetch<{ files?: Array<{ id: string }> }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `name = '${fileName}' and '${monthId}' in parents and trashed = false`
    )}&fields=files(id)`
  );

  const boundary = `the_mess_${Date.now().toString(16)}`;
  const metadata = JSON.stringify({
    name: fileName,
    mimeType: 'application/pdf',
    ...(existing.files?.length ? {} : { parents: [monthId] }),
  });

  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`
    ),
    pdfBuffer,
    Buffer.from(`\r\n--${boundary}--`),
  ]);

  if (existing.files && existing.files.length > 0) {
    const fileId = existing.files[0].id;
    const updated = await driveFetch<{ id: string }>(
      googleToken,
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      }
    );
    return updated.id;
  }

  const created = await driveFetch<{ id: string }>(
    googleToken,
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  return created.id;
}

/**
 * Sends a strictly private individual email (To single member only, zero CC/BCC)
 * with personalized HTML body and personalized PDF attachment via Gmail API.
 */
export async function sendStatementViaGmail(
  googleToken: string,
  snap: MemberStatementSnapshot,
  pdfBuffer: Buffer,
  brandName = 'MEAL 2027',
  tagline = 'Smart Mess Management'
): Promise<{ messageId: string; subject: string }> {
  const email = (snap.email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(`Invalid or missing email address for ${snap.username}.`);
  }
  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    throw new Error(
      'Live email dispatch runs through Google Apps Script MailApp when deployed as a Web App. Your statement PDF has been archived locally.'
    );
  }

  const subject = buildStatementSubject(snap, brandName);
  const htmlBody = buildStatementHtmlEmail(snap, brandName, tagline);
  const pdfFileName = buildStatementPdfFilename(snap);
  const boundary = `meal2027_${Date.now().toString(36)}`;

  const mime = [
    `To: ${email}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(htmlBody, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
    ``,
    `--${boundary}`,
    `Content-Type: application/pdf; name="${pdfFileName}"`,
    `Content-Disposition: attachment; filename="${pdfFileName}"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    pdfBuffer.toString('base64').replace(/(.{76})/g, '$1\r\n'),
    ``,
    `--${boundary}--`,
  ].join('\r\n');

  const raw = Buffer.from(mime, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${googleToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: { message: text } };
  }
  if (!res.ok || !json?.id) {
    throw new Error(json?.error?.message || `Gmail send failed (${res.status})`);
  }
  return { messageId: json.id, subject };
}

function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export async function uploadReceiptImageToDrive(
  googleToken: string,
  input: { fileName: string; base64Data: string; kind: 'DEPOSIT' | 'EXPENSE' | 'DISPUTE' }
): Promise<{ fileId: string; webViewLink: string }> {
  const cleaned = String(input.base64Data || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleaned) {
    throw new Error('Receipt image data is required.');
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0 || buf.length > 2 * 1024 * 1024) {
    throw new Error('Receipt image must be between 1 byte and 2 MB.');
  }
  const detectedMime = detectImageMimeFromMagicBytes(buf);
  if (!detectedMime) {
    throw new Error('Only valid PNG, JPEG, or WebP images are supported for payment receipts.');
  }

  const ext = detectedMime === 'image/png' ? 'png' : detectedMime === 'image/webp' ? 'webp' : 'jpg';
  const safeBase = (input.fileName || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const finalName = `${input.kind}_${Date.now()}_${safeBase}.${ext}`;

  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    const uploaded = localUploadDriveFile({
      name: finalName,
      mimeType: detectedMime,
      folderPath: 'THE MESS/Payment Receipts',
      buffer: buf,
    });
    return { fileId: uploaded.id, webViewLink: uploaded.webViewLink };
  }

  const rootId = await ensureDriveFolder(googleToken, 'THE MESS');
  const receiptsId = await ensureDriveFolder(googleToken, 'Payment Receipts', rootId);

  const boundary = `the_mess_receipt_${Date.now().toString(16)}`;
  const metadata = JSON.stringify({
    name: finalName,
    mimeType: detectedMime,
    parents: [receiptsId],
  });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${detectedMime}\r\n\r\n`
    ),
    buf,
    Buffer.from(`\r\n--${boundary}--`),
  ]);

  const created = await driveFetch<{ id: string; webViewLink?: string }>(
    googleToken,
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  return {
    fileId: created.id,
    webViewLink: created.webViewLink || `https://drive.google.com/file/d/${created.id}/view`,
  };
}

export async function downloadDriveFileBinary(
  googleToken: string,
  fileId: string
): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    return localDownloadDriveFile(fileId);
  }
  const meta = await driveFetch<{ id: string; name?: string; mimeType?: string }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType`
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${googleToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Unable to fetch Drive attachment (${res.status}).`);
  }
  const arrBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrBuf),
    mimeType: meta.mimeType || 'application/octet-stream',
    name: meta.name || `${fileId}`,
  };
}

export async function uploadBackupJsonToDrive(
  googleToken: string,
  payload: unknown,
  fileName: string
): Promise<DriveBackupFileInfo> {
  const jsonBuffer = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    const uploaded = localUploadDriveFile({
      name: fileName,
      mimeType: 'application/json',
      folderPath: 'THE MESS/Database Backups',
      buffer: jsonBuffer,
    });
    return {
      fileId: uploaded.id,
      name: uploaded.name,
      createdTime: uploaded.createdTime,
      sizeBytes: uploaded.sizeBytes,
      webViewLink: uploaded.webViewLink,
    };
  }

  const rootId = await ensureDriveFolder(googleToken, 'THE MESS');
  const backupsId = await ensureDriveFolder(googleToken, 'Database Backups', rootId);

  const boundary = `the_mess_bkp_${Date.now().toString(16)}`;
  const metadata = JSON.stringify({
    name: fileName,
    mimeType: 'application/json',
    parents: [backupsId],
  });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`
    ),
    jsonBuffer,
    Buffer.from(`\r\n--${boundary}--`),
  ]);

  const created = await driveFetch<{
    id: string;
    name?: string;
    createdTime?: string;
    size?: string;
    webViewLink?: string;
  }>(
    googleToken,
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,size,webViewLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );

  return {
    fileId: created.id,
    name: created.name || fileName,
    createdTime: created.createdTime || new Date().toISOString(),
    sizeBytes: Number(created.size || jsonBuffer.length),
    webViewLink: created.webViewLink || `https://drive.google.com/file/d/${created.id}/view`,
  };
}

export async function listDriveBackups(googleToken: string): Promise<DriveBackupFileInfo[]> {
  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    return localListDriveFiles('THE MESS/Database Backups', 'application/json');
  }
  const rootSearch = await driveFetch<{ files?: Array<{ id: string }> }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and name = 'THE MESS' and trashed = false`
    )}&fields=files(id)`
  );
  const rootId = rootSearch.files?.[0]?.id;
  if (!rootId) return [];

  const bkpSearch = await driveFetch<{ files?: Array<{ id: string }> }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and name = 'Database Backups' and '${rootId}' in parents and trashed = false`
    )}&fields=files(id)`
  );
  const bkpId = bkpSearch.files?.[0]?.id;
  if (!bkpId) return [];

  const list = await driveFetch<{
    files?: Array<{
      id: string;
      name?: string;
      createdTime?: string;
      size?: string;
      webViewLink?: string;
    }>;
  }>(
    googleToken,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `'${bkpId}' in parents and mimeType = 'application/json' and trashed = false`
    )}&orderBy=createdTime%20desc&pageSize=30&fields=files(id,name,createdTime,size,webViewLink)`
  );

  return (list.files || []).map((f) => ({
    fileId: f.id,
    name: f.name || 'backup.json',
    createdTime: f.createdTime || '',
    sizeBytes: Number(f.size || 0),
    webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
  }));
}

export async function downloadDriveBackupJson(googleToken: string, fileId: string): Promise<unknown> {
  const { buffer } = await downloadDriveFileBinary(googleToken, fileId);
  return JSON.parse(buffer.toString('utf8'));
}

export interface LedgerReportExportInput {
  brandName: string;
  rangeLabel: string;
  exportedBy: string;
  includeAllMembers: boolean;
  viewerUsername: string;
  totals: {
    totalDeposits: number;
    totalExpenses: number;
    eligibleExpenses: number;
    excludedExpenses: number;
    remainingCash: number;
    totalLunch: number;
    totalDinner: number;
    totalMeals: number;
    mealRate: number;
  };
  memberSummaries: MemberSummary[];
  deposits: DepositEntry[];
  expenses: ExpenseEntry[];
  meals: MealEntry[];
  monthlyComparison: MonthComparisonRow[];
}

export async function generateLedgerReportPdfBuffer(
  input: LedgerReportExportInput
): Promise<Buffer> {
  return docToBuffer((doc) => {
    const drawHeader = (title: string, subtitle: string) => {
      doc.rect(0, 0, doc.page.width, 84).fill('#0B1324');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text(input.brandName, 48, 22);
      doc.fillColor('#14B8A6').font('Helvetica-Bold').fontSize(9.5).text(title, 48, 46);
      doc
        .fillColor('#94A3B8')
        .font('Helvetica')
        .fontSize(8.5)
        .text(subtitle, 300, 34, { width: 247, align: 'right' });
    };

    drawHeader(
      `FINANCIAL & OPERATIONAL REPORT · ${input.rangeLabel}`,
      `Prepared by ${input.exportedBy} · ${formatDhakaDateTimeServer(new Date().toISOString())}`
    );

    let y = 104;
    doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(12).text('Executive Summary', 48, y);
    y += 18;

    const kpis: Array<[string, string]> = [
      ['Total Approved Deposits', formatBDTPlain(input.totals.totalDeposits)],
      ['Total Approved Expenses', formatBDTPlain(input.totals.totalExpenses)],
      ['Eligible Shared Expenses', formatBDTPlain(input.totals.eligibleExpenses)],
      ['Excluded Expenses', formatBDTPlain(input.totals.excludedExpenses)],
      ['Remaining Team Cash', formatBDTPlain(input.totals.remainingCash)],
      [
        'Meals Served (Lunch / Dinner / Total)',
        `${input.totals.totalLunch} / ${input.totals.totalDinner} / ${input.totals.totalMeals}`,
      ],
      ['Effective Meal Rate', `${formatBDTPlain(input.totals.mealRate)} / meal`],
    ];
    kpis.forEach(([label, val], idx) => {
      if (idx % 2 === 0) doc.rect(48, y - 2, 499, 19).fill('#F8FAFC');
      doc.fillColor('#475569').font('Helvetica-Bold').fontSize(8.5).text(label, 54, y + 3, { width: 240 });
      doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(9).text(val, 300, y + 3, { width: 240, align: 'right' });
      y += 19;
    });

    y += 16;
    doc
      .fillColor('#0B1324')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(
        input.includeAllMembers ? 'Member Financial Summary' : `Personal Summary (${input.viewerUsername})`,
        48,
        y
      );
    y += 18;

    const scopedMembers = input.includeAllMembers
      ? input.memberSummaries
      : input.memberSummaries.filter((m) => m.username === input.viewerUsername);

    // Table header
    doc.rect(48, y, 499, 20).fill('#0B1324');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
    doc.text('Member', 54, y + 6, { width: 105 });
    doc.text('Prev/Open', 162, y + 6, { width: 72, align: 'right' });
    doc.text('Deposits', 238, y + 6, { width: 72, align: 'right' });
    doc.text('Meals', 314, y + 6, { width: 45, align: 'right' });
    doc.text('Meal Cost', 362, y + 6, { width: 78, align: 'right' });
    doc.text('Balance', 444, y + 6, { width: 96, align: 'right' });
    y += 22;

    scopedMembers.forEach((m, idx) => {
      if (y > 740) {
        doc.addPage();
        y = 48;
      }
      if (idx % 2 === 0) doc.rect(48, y - 2, 499, 18).fill('#F8FAFC');
      doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(8).text(`${m.fullName} (${m.username})`, 54, y + 3, { width: 105 });
      doc.font('Helvetica').text(formatBDTPlain(m.previousBalance), 162, y + 3, { width: 72, align: 'right' });
      doc.text(formatBDTPlain(m.totalDeposit), 238, y + 3, { width: 72, align: 'right' });
      doc.text(`${m.totalMeals} (${m.lunchCount}L/${m.dinnerCount}D)`, 314, y + 3, { width: 45, align: 'right' });
      doc.text(formatBDTPlain(m.mealCost), 362, y + 3, { width: 78, align: 'right' });
      doc
        .fillColor(m.balance >= 0 ? '#0F766E' : '#B91C1C')
        .font('Helvetica-Bold')
        .text(`${formatBDTPlain(m.balance)} (${m.settlementStatus})`, 444, y + 3, { width: 96, align: 'right' });
      y += 18;
    });

    if (input.monthlyComparison.length > 0) {
      y += 16;
      if (y > 680) {
        doc.addPage();
        y = 48;
      }
      doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(12).text('Month Comparison Matrix', 48, y);
      y += 18;
      doc.rect(48, y, 499, 20).fill('#0B1324');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
      doc.text('Month', 54, y + 6, { width: 85 });
      doc.text('Deposits', 142, y + 6, { width: 80, align: 'right' });
      doc.text('Expenses', 225, y + 6, { width: 80, align: 'right' });
      doc.text('Meals (L/D)', 310, y + 6, { width: 75, align: 'right' });
      doc.text('Meal Rate', 388, y + 6, { width: 75, align: 'right' });
      doc.text('Team Cash', 466, y + 6, { width: 76, align: 'right' });
      y += 22;
      input.monthlyComparison.slice(0, 12).forEach((mc, idx) => {
        if (y > 740) {
          doc.addPage();
          y = 48;
        }
        if (idx % 2 === 0) doc.rect(48, y - 2, 499, 18).fill('#F8FAFC');
        doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(8).text(`${mc.monthLabel} (${mc.status})`, 54, y + 3, { width: 85 });
        doc.font('Helvetica').text(formatBDTPlain(mc.totalDeposits), 142, y + 3, { width: 80, align: 'right' });
        doc.text(formatBDTPlain(mc.totalExpenses), 225, y + 3, { width: 80, align: 'right' });
        doc.text(`${mc.totalMeals} (${mc.totalLunch}/${mc.totalDinner})`, 310, y + 3, { width: 75, align: 'right' });
        doc.text(formatBDTPlain(mc.mealRate), 388, y + 3, { width: 75, align: 'right' });
        doc.text(formatBDTPlain(mc.remainingCash), 466, y + 3, { width: 76, align: 'right' });
        y += 18;
      });
    }

    // Expenses & Deposits Ledger Excerpt
    doc.addPage();
    drawHeader(`ITEMIZED LEDGER · ${input.rangeLabel}`, `Deposits (${input.deposits.length}) · Expenses (${input.expenses.length})`);
    y = 104;
    doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(11).text('Deposits Ledger', 48, y);
    y += 16;
    const scopedDeposits = input.includeAllMembers
      ? input.deposits
      : input.deposits.filter((d) => d.username === input.viewerUsername);
    scopedDeposits.slice(0, 40).forEach((d, idx) => {
      if (y > 740) {
        doc.addPage();
        y = 48;
      }
      if (idx % 2 === 0) doc.rect(48, y - 2, 499, 16).fill('#F8FAFC');
      doc.fillColor('#0B1324').font('Helvetica').fontSize(7.8);
      doc.text(`${d.date} · ${d.id} · ${d.username} (${d.paymentMethod})`, 54, y + 2, { width: 320 });
      doc.text(`${formatBDTPlain(d.amount)} [${d.approvalStatus}]`, 380, y + 2, { width: 160, align: 'right' });
      y += 16;
    });

    y += 14;
    if (y > 700) {
      doc.addPage();
      y = 48;
    }
    doc.fillColor('#0B1324').font('Helvetica-Bold').fontSize(11).text('Expenses Ledger', 48, y);
    y += 16;
    input.expenses.slice(0, 50).forEach((e, idx) => {
      if (y > 740) {
        doc.addPage();
        y = 48;
      }
      if (idx % 2 === 0) doc.rect(48, y - 2, 499, 16).fill('#F8FAFC');
      doc.fillColor('#0B1324').font('Helvetica').fontSize(7.8);
      doc.text(`${e.date} · ${e.id} · ${e.category}: ${e.description.slice(0, 42)}`, 54, y + 2, { width: 325 });
      doc.text(`${formatBDTPlain(e.amount)} [${e.approvalStatus}]`, 380, y + 2, { width: 160, align: 'right' });
      y += 16;
    });
  });
}

export async function exportReportToNewGoogleSheet(
  googleToken: string,
  input: LedgerReportExportInput
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  const title = `${input.brandName} — Report Export (${input.rangeLabel})`;
  const tabNames = ['Overview', 'Member_Summary', 'Deposits', 'Expenses', 'Meals', 'Month_Comparison'];

  let spreadsheetId = '';
  let spreadsheetUrl = '';
  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    const created = await handleLocalSheetsRequest<{ spreadsheetId: string; spreadsheetUrl?: string }>('', {
      method: 'POST',
      body: JSON.stringify({
        properties: { title, locale: 'en_US', timeZone: 'Asia/Dhaka' },
        sheets: tabNames.map((t) => ({
          properties: { title: t, gridProperties: { frozenRowCount: 1 } },
        })),
      }),
    });
    spreadsheetId = created.spreadsheetId;
    spreadsheetUrl = created.spreadsheetUrl || `/api/mess/reports/export/pdf?month=${encodeURIComponent(input.rangeLabel)}`;
  } else {
    const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title, locale: 'en_US', timeZone: 'Asia/Dhaka' },
        sheets: tabNames.map((t) => ({
          properties: { title: t, gridProperties: { frozenRowCount: 1 } },
        })),
      }),
    });
    const createText = await createRes.text();
    const created = createText ? JSON.parse(createText) : {};
    if (!createRes.ok || !created.spreadsheetId) {
      throw new Error(created?.error?.message || `Failed to create Google Sheet (${createRes.status})`);
    }
    spreadsheetId = String(created.spreadsheetId);
    spreadsheetUrl =
      String(created.spreadsheetUrl || '') || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
  }

  const scopedMembers = input.includeAllMembers
    ? input.memberSummaries
    : input.memberSummaries.filter((m) => m.username === input.viewerUsername);
  const scopedDeposits = input.includeAllMembers
    ? input.deposits
    : input.deposits.filter((d) => d.username === input.viewerUsername);

  const data = [
    {
      range: `'Overview'!A1`,
      values: [
        ['Metric', 'Value'],
        ['Brand', input.brandName],
        ['Report Range', input.rangeLabel],
        ['Exported By', input.exportedBy],
        ['Exported At (Dhaka)', formatDhakaDateTimeServer(new Date().toISOString())],
        ['Total Approved Deposits (BDT)', String(input.totals.totalDeposits.toFixed(2))],
        ['Total Approved Expenses (BDT)', String(input.totals.totalExpenses.toFixed(2))],
        ['Eligible Shared Expenses (BDT)', String(input.totals.eligibleExpenses.toFixed(2))],
        ['Excluded Expenses (BDT)', String(input.totals.excludedExpenses.toFixed(2))],
        ['Remaining Team Cash (BDT)', String(input.totals.remainingCash.toFixed(2))],
        ['Total Lunch', String(input.totals.totalLunch)],
        ['Total Dinner', String(input.totals.totalDinner)],
        ['Total Meals', String(input.totals.totalMeals)],
        ['Meal Rate (BDT)', String(input.totals.mealRate.toFixed(2))],
      ],
    },
    {
      range: `'Member_Summary'!A1`,
      values: [
        [
          'Member ID',
          'Username',
          'Full Name',
          'Lifecycle',
          'Opening Balance',
          'Prev/Carry Balance',
          'Total Deposit',
          'Lunch',
          'Dinner',
          'Total Meals',
          'Meal Cost',
          'Adjustments',
          'Net Balance',
          'Status',
        ],
        ...scopedMembers.map((m) => [
          m.memberId,
          m.username,
          m.fullName,
          m.lifecycleState,
          m.openingBalance.toFixed(2),
          m.previousBalance.toFixed(2),
          m.totalDeposit.toFixed(2),
          String(m.lunchCount),
          String(m.dinnerCount),
          String(m.totalMeals),
          m.mealCost.toFixed(2),
          m.adjustments.toFixed(2),
          m.balance.toFixed(2),
          m.settlementStatus,
        ]),
      ],
    },
    {
      range: `'Deposits'!A1`,
      values: [
        ['Deposit ID', 'Date', 'Member', 'Amount (BDT)', 'Method', 'Transaction Ref', 'Status', 'Description'],
        ...scopedDeposits.map((d) => [
          d.id,
          d.date,
          d.username,
          d.amount.toFixed(2),
          d.paymentMethod,
          d.transactionRef,
          d.approvalStatus,
          d.description,
        ]),
      ],
    },
    {
      range: `'Expenses'!A1`,
      values: [
        ['Expense ID', 'Date', 'Category', 'Description', 'Paid By', 'Amount (BDT)', 'Method', 'Status'],
        ...input.expenses.map((e) => [
          e.id,
          e.date,
          e.category,
          e.description,
          e.paidByUsername,
          e.amount.toFixed(2),
          e.paymentMethod,
          e.approvalStatus,
        ]),
      ],
    },
    {
      range: `'Meals'!A1`,
      values: [
        ['Meal ID', 'Date', 'Member', 'Lunch', 'Dinner', 'Total', 'Note'],
        ...input.meals.map((ml) => [
          ml.id,
          ml.date,
          ml.username,
          String(ml.lunch),
          String(ml.dinner),
          String(ml.totalMeals),
          ml.note,
        ]),
      ],
    },
    {
      range: `'Month_Comparison'!A1`,
      values: [
        ['Month', 'Status', 'Deposits', 'Total Expenses', 'Eligible Expenses', 'Lunch', 'Dinner', 'Total Meals', 'Meal Rate', 'Team Cash'],
        ...input.monthlyComparison.map((mc) => [
          mc.month,
          mc.status,
          mc.totalDeposits.toFixed(2),
          mc.totalExpenses.toFixed(2),
          mc.eligibleExpenses.toFixed(2),
          String(mc.totalLunch),
          String(mc.totalDinner),
          String(mc.totalMeals),
          mc.mealRate.toFixed(2),
          mc.remainingCash.toFixed(2),
        ]),
      ],
    },
  ];

  if (googleToken === LOCAL_WORKSPACE_TOKEN) {
    await handleLocalSheetsRequest(`/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'RAW', data }),
    });
  } else {
    await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ valueInputOption: 'RAW', data }),
    });
  }

  return { spreadsheetId, spreadsheetUrl, title };
}
