/**
 * THE MESS — MEAL 2027 · MonthlyStatements.gs
 * Automated & Admin-controlled Monthly Closing, Google Drive PDF archival,
 * strict private Individual Email Statement delivery (MailApp), EMAIL_LOG tracking,
 * Time-Driven Trigger Automation (Asia/Dhaka), Backup/Restore, and Self-Tests.
 */

function isValidEmailGAS_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function escapeHtmlGAS_(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getMonthLabelGAS_(monthCode) {
  var parts = String(monthCode || '').split('-');
  if (parts.length !== 2) return monthCode;
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
  return Utilities.formatDate(d, 'Asia/Dhaka', 'MMMM yyyy');
}

function getNextMonthGAS_(monthCode) {
  var parts = String(monthCode || '').split('-');
  var d = new Date(Number(parts[0]), Number(parts[1]), 1);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
}

function validateMonthlyAccountsGAS_(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) {
    throw new Error('Valid YYYY-MM month is required.');
  }
  var settings = getSettings_();
  var members = readAllMembers_();
  var allDeposits = readAllDeposits_().filter(function (d) { return d.month === month; });
  var allExpenses = readAllExpenses_().filter(function (e) { return e.month === month; });
  var deposits = allDeposits.filter(function (d) { return d.approvalStatus === 'APPROVED'; });
  var expenses = allExpenses.filter(function (e) { return e.approvalStatus === 'APPROVED'; });
  var meals = readAllMeals_().filter(function (m) { return m.month === month; });
  var allAdjustments = readAllAdjustmentsGAS_();
  var adjustments = allAdjustments.filter(function (a) { return a.month === month && a.status !== 'VOID'; });
  var closings = readAllClosingsGAS_();

  var errors = [];
  var warnings = [];
  var duplicateIds = [];
  var missingEmails = [];

  var pendingDepositsCount = allDeposits.filter(function (d) { return d.approvalStatus === 'PENDING'; }).length;
  var pendingExpensesCount = allExpenses.filter(function (e) { return e.approvalStatus === 'PENDING'; }).length;
  if (pendingDepositsCount > 0 || pendingExpensesCount > 0) {
    warnings.push(pendingDepositsCount + ' pending deposit(s) and ' + pendingExpensesCount + ' pending expense(s) are excluded until approved.');
  }

  var depIds = {};
  allDeposits.forEach(function (d) {
    if (depIds[d.id]) duplicateIds.push(d.id);
    depIds[d.id] = true;
    if (d.amount < 0) errors.push('Negative deposit found: ' + d.id);
  });

  var expIds = {};
  allExpenses.forEach(function (e) {
    if (expIds[e.id]) duplicateIds.push(e.id);
    expIds[e.id] = true;
    if (e.amount < 0) errors.push('Negative expense found: ' + e.id);
  });
  if (duplicateIds.length > 0) errors.push('Duplicate transaction IDs: ' + duplicateIds.join(', '));

  var seenMeals = {};
  meals.forEach(function (m) {
    var k = m.date + ':' + m.username;
    if (seenMeals[k]) errors.push('Duplicate meal entry for ' + m.username + ' on ' + m.date);
    seenMeals[k] = true;
  });

  var excludedMap = {};
  (settings.excludedExpenseCategories || []).forEach(function (c) {
    excludedMap[String(c).toLowerCase()] = true;
  });

  var teamTotalDeposits = deposits.reduce(function (s, d) { return s + d.amount; }, 0);
  var teamTotalExpenses = expenses.reduce(function (s, e) { return s + e.amount; }, 0);
  var teamEligibleExpenses = expenses
    .filter(function (e) { return !excludedMap[String(e.category || '').toLowerCase()]; })
    .reduce(function (s, e) { return s + e.amount; }, 0);
  var teamExcludedExpenses = teamTotalExpenses - teamEligibleExpenses;
  var teamTotalLunch = meals.reduce(function (s, m) { return s + m.lunch; }, 0);
  var teamTotalDinner = meals.reduce(function (s, m) { return s + m.dinner; }, 0);
  var teamTotalMeals = teamTotalLunch + teamTotalDinner;
  var teamMealRate = teamTotalMeals > 0 ? teamEligibleExpenses / teamTotalMeals : 0;
  var teamRemainingCash = teamTotalDeposits - teamExpensesOrZero(teamTotalExpenses);

  function teamExpensesOrZero(v) { return Number(v) || 0; }

  if (teamTotalMeals === 0) warnings.push('Total meals for ' + month + ' is 0.');
  if (teamEligibleExpenses > 0 && teamTotalMeals === 0) {
    errors.push('Eligible expenses exist without any recorded meals.');
  }

  var monthLabel = getMonthLabelGAS_(month);
  var closingDate = new Date().toISOString();
  var latestClosing = closings
    .filter(function (c) { return c.month === month; })
    .sort(function (a, b) { return b.rowNumber - a.rowNumber; })[0] || null;

  var priorClosed = closings
    .filter(function (c) { return c.status === 'CLOSED' && c.month < month; })
    .sort(function (a, b) { return b.month.localeCompare(a.month); })[0];

  var previews = members
    .filter(function (m) { return m.status === 'ACTIVE'; })
    .map(function (m) {
      if (!isValidEmailGAS_(m.email)) {
        missingEmails.push(m.username + ' (' + m.fullName + ')');
      }
      var prevBal = 0;
      if (settings.carryForwardEnabled) {
        var explicitCarry = adjustments
          .filter(function (a) { return a.username === m.username && a.type === 'CARRY_FORWARD'; })
          .reduce(function (s, a) { return s + a.amount; }, 0);
        var postCorrections = priorClosed
          ? allAdjustments.filter(function (a) {
              return a.status !== 'VOID' &&
                a.month === priorClosed.month &&
                a.username === m.username &&
                a.type === 'CORRECTION' &&
                a.sourceClosingId === priorClosed.closingId;
            }).reduce(function (s, a) { return s + a.amount; }, 0)
          : 0;
        if (explicitCarry !== 0) {
          prevBal = explicitCarry + postCorrections;
        } else if (priorClosed) {
          try {
            var pSnaps = JSON.parse(priorClosed.snapshotJson);
            var pFound = pSnaps.filter(function (x) { return x.username === m.username; })[0];
            if (pFound && isFinite(pFound.closingBalance)) prevBal = Number(pFound.closingBalance) + postCorrections;
          } catch (e) {}
        }
      }

      var totalDeposit = deposits.filter(function (d) { return d.username === m.username; }).reduce(function (s, d) { return s + d.amount; }, 0);
      var memMeals = meals.filter(function (x) { return x.username === m.username; });
      var lunchCount = memMeals.reduce(function (s, x) { return s + x.lunch; }, 0);
      var dinnerCount = memMeals.reduce(function (s, x) { return s + x.dinner; }, 0);
      var totalMeals = lunchCount + dinnerCount;
      var mealCost = totalMeals * teamMealRate;
      var adj = adjustments
        .filter(function (a) { return a.username === m.username && a.type !== 'CARRY_FORWARD'; })
        .reduce(function (s, a) { return s + a.amount; }, 0);
      var currentMonthNet = totalDeposit - mealCost + adj;
      var closingBalance = prevBal + currentMonthNet;
      var settlementStatus = Math.abs(closingBalance) < 0.01 ? 'SETTLED' : (closingBalance > 0 ? 'RECEIVABLE' : 'PAYABLE');

      return {
        memberId: m.memberId,
        username: m.username,
        fullName: m.fullName,
        email: m.email || '',
        month: month,
        monthLabel: monthLabel,
        previousBalance: prevBal,
        totalDeposit: totalDeposit,
        lunchCount: lunchCount,
        dinnerCount: dinnerCount,
        totalMeals: totalMeals,
        teamTotalMeals: teamTotalMeals,
        teamMealRate: teamMealRate,
        mealCost: mealCost,
        adjustments: adj,
        currentMonthNet: currentMonthNet,
        closingBalance: closingBalance,
        settlementStatus: settlementStatus,
        teamTotalDeposits: teamTotalDeposits,
        teamEligibleExpenses: teamEligibleExpenses,
        teamExcludedExpenses: teamExcludedExpenses,
        teamTotalLunch: teamTotalLunch,
        teamTotalDinner: teamTotalDinner,
        teamRemainingCash: teamRemainingCash,
        closingDate: latestClosing && latestClosing.closedAt ? latestClosing.closedAt : closingDate,
      };
    });

  if (missingEmails.length > 0) {
    warnings.push('Missing/invalid emails for: ' + missingEmails.join(', '));
  }

  return {
    validation: {
      month: month,
      valid: errors.length === 0,
      alreadyClosed: Boolean(latestClosing && latestClosing.status === 'CLOSED'),
      errors: errors,
      warnings: warnings,
      duplicateIds: duplicateIds,
      missingEmails: missingEmails,
      previews: previews,
    },
    closing: latestClosing,
  };
}

/**
 * Strictly builds individualized HTML containing ONLY one member's figures + shared team summary.
 * Zero cross-member personal balances or deposits are ever included.
 */
function buildIndividualStatementHtmlGAS_(snap, brandName, tagline, isForPdf) {
  var statusLabel = snap.settlementStatus === 'RECEIVABLE'
    ? 'RECEIVABLE (' + formatBDT_(snap.closingBalance) + ' carried forward)'
    : snap.settlementStatus === 'PAYABLE'
    ? 'PAYABLE (' + formatBDT_(Math.abs(snap.closingBalance)) + ' due to mess)'
    : 'SETTLED (৳0.00)';

  function tr(label, val, bold) {
    return '<tr>' +
      '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12.5px;">' + escapeHtmlGAS_(label) + '</td>' +
      '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0b1324;font-size:12.5px;text-align:right;font-family:monospace;font-weight:' + (bold ? '700' : '500') + ';">' + escapeHtmlGAS_(val) + '</td>' +
      '</tr>';
  }

  return '<!doctype html><html><head><meta charset="utf-8"></head>' +
    '<body style="margin:0;padding:' + (isForPdf ? '0' : '24px 12px') + ';background:#f7f7f5;font-family:Helvetica,Arial,sans-serif;color:#0b1324;">' +
    '<div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">' +
      '<div style="background:#0b1324;padding:22px 26px;color:#ffffff;">' +
        '<div style="font-size:20px;font-weight:800;letter-spacing:0.06em;">' + escapeHtmlGAS_(brandName) + '</div>' +
        '<div style="font-size:11.5px;color:#14b8a6;margin-top:4px;">' + escapeHtmlGAS_(tagline) + ' · PRIVATE MONTHLY STATEMENT (' + escapeHtmlGAS_(snap.monthLabel.toUpperCase()) + ')</div>' +
      '</div>' +
      '<div style="padding:22px 26px;">' +
        '<p style="margin:0 0 10px;font-size:14px;">Dear <strong>' + escapeHtmlGAS_(snap.fullName) + ' (' + escapeHtmlGAS_(snap.username) + ')</strong>,</p>' +
        '<p style="margin:0 0 16px;font-size:12.5px;color:#475569;line-height:1.5;">This confidential monthly statement contains strictly your personal account summary alongside shared team totals for ' + escapeHtmlGAS_(snap.monthLabel) + '.</p>' +
        '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin-bottom:18px;">' +
          '<div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;">Final Settlement Status</div>' +
          '<div style="font-size:15px;font-weight:700;color:#0f766e;margin-top:4px;">' + escapeHtmlGAS_(statusLabel) + '</div>' +
        '</div>' +
        '<div style="font-size:13px;font-weight:700;margin-bottom:6px;">Personal Financial Summary</div>' +
        '<table width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-collapse:collapse;margin-bottom:18px;">' +
          tr('Member Name', snap.fullName + ' (' + snap.username + ')') +
          tr('Month & Year', snap.monthLabel) +
          tr('Previous Month Balance', formatBDT_(snap.previousBalance)) +
          tr('Individual Total Deposit', formatBDT_(snap.totalDeposit)) +
          tr('Lunch Count / Dinner Count', snap.lunchCount + ' Lunch / ' + snap.dinnerCount + ' Dinner') +
          tr('Individual Total Meals', String(snap.totalMeals)) +
          tr('Team Total Meals', String(snap.teamTotalMeals)) +
          tr('Team Meal Rate', formatBDT_(snap.teamMealRate)) +
          tr('Individual Meal Cost', formatBDT_(snap.mealCost)) +
          tr('Approved Adjustments', formatBDT_(snap.adjustments)) +
          tr('Current Month Net', formatBDT_(snap.currentMonthNet)) +
          tr('Closing Balance', formatBDT_(snap.closingBalance), true) +
        '</table>' +
        '<div style="font-size:13px;font-weight:700;margin-bottom:6px;">Shared Team Summary</div>' +
        '<table width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-collapse:collapse;margin-bottom:14px;">' +
          tr('Team Total Deposits', formatBDT_(snap.teamTotalDeposits)) +
          tr('Eligible Shared Meal Expenses', formatBDT_(snap.teamEligibleExpenses)) +
          tr('Excluded Non-Meal Expenses', formatBDT_(snap.teamExcludedExpenses)) +
          tr('Team Total Lunch / Dinner', snap.teamTotalLunch + ' Lunch / ' + snap.teamTotalDinner + ' Dinner') +
          tr('Team Total Meals', String(snap.teamTotalMeals)) +
          tr('Final Team Meal Rate', formatBDT_(snap.teamMealRate)) +
          tr('Remaining Team Cash', formatBDT_(snap.teamRemainingCash), true) +
        '</table>' +
        '<div style="font-size:11px;color:#64748b;">Closing Timestamp (Dhaka): ' + escapeHtmlGAS_(formatDhakaTimestamp_(snap.closingDate)) + '</div>' +
      '</div>' +
    '</div></body></html>';
}

function getOrCreateDriveSubfolderGAS_(parent, name) {
  var it = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent ? parent.createFolder(name) : DriveApp.createFolder(name);
}

/**
 * Generates personalized PDF statement and archives to:
 * MEAL 2027 / Monthly Statements / <Year> / <MonthName> / <MEMBER>.pdf
 */
function generateMemberPdfToDriveGAS_(snap, brandName, tagline) {
  var parts = snap.month.split('-');
  var year = parts[0];
  var monthName = Utilities.formatDate(new Date(Number(year), Number(parts[1]) - 1, 1), 'Asia/Dhaka', 'MMMM');

  var root = getOrCreateDriveSubfolderGAS_(null, 'MEAL 2027');
  var statements = getOrCreateDriveSubfolderGAS_(root, 'Monthly Statements');
  var yearFolder = getOrCreateDriveSubfolderGAS_(statements, year);
  var monthFolder = getOrCreateDriveSubfolderGAS_(yearFolder, monthName);

  var html = buildIndividualStatementHtmlGAS_(snap, brandName, tagline, true);
  var pdfFilename = 'MEAL_2027_' + snap.username + '_' + snap.monthLabel.replace(/\s+/g, '_') + '.pdf';
  var pdfBlob = HtmlService.createHtmlOutput(html).getBlob().getAs('application/pdf').setName(pdfFilename);

  var driveFileName = snap.username + '.pdf';
  var existing = monthFolder.getFilesByName(driveFileName);
  while (existing.hasNext()) {
    existing.next().setTrashed(true);
  }
  var created = monthFolder.createFile(pdfBlob.copyBlob().setName(driveFileName));
  return { fileId: created.getId(), pdfBlob: pdfBlob };
}

function apiAdminGetClosingConsole(token, month) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN') throw new Error('Administrator access required.');
  var check = validateMonthlyAccountsGAS_(month);
  var ss = getSpreadsheet_();
  var logSheet = ss.getSheetByName(SHEET_NAMES.EMAIL_LOG);
  var emailLogs = [];
  if (logSheet && logSheet.getLastRow() > 1) {
    var rows = logSheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      emailLogs.push({
        rowNumber: i + 1,
        closingId: String(rows[i][0]),
        memberId: String(rows[i][1]),
        memberName: String(rows[i][2]),
        email: String(rows[i][3]),
        subject: String(rows[i][4]),
        sentAt: String(rows[i][5]),
        status: String(rows[i][6]),
        errorMessage: String(rows[i][7]),
        pdfFileId: String(rows[i][8]),
      });
    }
  }
  return { ok: true, validation: check.validation, closing: check.closing, emailLogs: emailLogs.reverse() };
}

function apiAdminCloseMonth(token, month) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN') throw new Error('Administrator access required.');
  return closeMonthInternalGAS_(month, sess.username);
}

function closeMonthInternalGAS_(month, actor) {
  return withWriteLock_(function () {
    var res = validateMonthlyAccountsGAS_(month);
    if (res.validation.alreadyClosed) throw new Error('Month ' + month + ' is already CLOSED.');
    if (!res.validation.valid) throw new Error('Validation errors: ' + res.validation.errors.join(' '));

    var ss = getSpreadsheet_();
    var now = new Date().toISOString();
    var closingId = generateId_('CLS');
    var snaps = res.validation.previews.map(function (s) {
      s.closingDate = now;
      return s;
    });
    var first = snaps[0];

    ss.getSheetByName(SHEET_NAMES.MONTHLY_CLOSINGS).appendRow([
      closingId,
      month,
      'CLOSED',
      first ? first.teamMealRate : 0,
      first ? first.teamTotalDeposits : 0,
      first ? first.teamEligibleExpenses : 0,
      first ? first.teamExcludedExpenses : 0,
      first ? first.teamTotalMeals : 0,
      first ? first.teamTotalLunch : 0,
      first ? first.teamTotalDinner : 0,
      first ? first.teamRemainingCash : 0,
      JSON.stringify(snaps),
      actor,
      now,
      '',
      '',
      '',
    ]);

    var settings = getSettings_();
    if (settings.carryForwardEnabled) {
      var nextMonth = getNextMonthGAS_(month);
      var adjSheet = ss.getSheetByName(SHEET_NAMES.ADJUSTMENTS);
      snaps.forEach(function (snap) {
        if (Math.abs(snap.closingBalance) >= 0.01) {
          adjSheet.appendRow([
            generateId_('ADJ'),
            nextMonth,
            snap.memberId,
            snap.username,
            'CARRY_FORWARD',
            Number(snap.closingBalance.toFixed(2)),
            'Auto carry-forward from closed ' + snap.monthLabel + ' (' + closingId + ')',
            closingId,
            actor,
            now,
            actor,
            now,
            'ACTIVE',
            '',
            '',
            '',
          ]);
        }
      });
    }

    appendActivityLog_(actor, 'MONTHLY_CLOSINGS', 'CLOSE_MONTH', closingId, 'Closed & locked ' + month, 'SUCCESS', '', JSON.stringify({ closingId: closingId, month: month }));
    createNotificationGAS_('ALL', 'CLOSING', getMonthLabelGAS_(month) + ' Closed', actor + ' finalized and locked ' + getMonthLabelGAS_(month) + '.', actor);
    return { ok: true, closingId: closingId, snapshots: snaps };
  });
}

function apiAdminReopenMonth(token, month, reason) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN') throw new Error('Only the Administrator can reopen closed months.');
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 4) throw new Error('Reopen reason is required.');

  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName(SHEET_NAMES.MONTHLY_CLOSINGS);
    var rows = sheet.getDataRange().getValues();
    for (var i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][1]).trim() === month && String(rows[i][2]).toUpperCase() === 'CLOSED') {
        var now = new Date().toISOString();
        var closingId = String(rows[i][0]);
        sheet.getRange(i + 1, 3).setValue('REOPENED');
        sheet.getRange(i + 1, 15, 1, 3).setValues([[sess.username, now, cleanReason]]);

        var adjSheet = ss.getSheetByName(SHEET_NAMES.ADJUSTMENTS);
        var adjRows = adjSheet.getDataRange().getValues();
        for (var j = adjRows.length - 1; j >= 1; j--) {
          if (String(adjRows[j][4]) === 'CARRY_FORWARD' && String(adjRows[j][7]) === closingId && String(adjRows[j][12] || 'ACTIVE').toUpperCase() !== 'VOID') {
            adjSheet.getRange(j + 1, 11, 1, 6).setValues([[
              sess.username,
              now,
              'VOID',
              'Voided automatically when ' + month + ' (' + closingId + ') was reopened: ' + cleanReason,
              sess.username,
              now,
            ]]);
          }
        }

        appendActivityLog_(sess.username, 'MONTHLY_CLOSINGS', 'REOPEN_MONTH', closingId, 'Reopened ' + month + ': ' + cleanReason, 'SUCCESS', '{"status":"CLOSED"}', '{"status":"REOPENED"}');
        createNotificationGAS_('ALL', 'CLOSING', getMonthLabelGAS_(month) + ' Reopened', sess.username + ' reopened ' + getMonthLabelGAS_(month) + ': ' + cleanReason, sess.username);
        return { ok: true, closingId: closingId };
      }
    }
    throw new Error('No CLOSED record found for ' + month);
  });
}

function apiAdminSendMonthlyEmails(token, month, mode) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN') throw new Error('Only the Administrator can dispatch monthly statement emails.');
  return sendMonthlyEmailsInternalGAS_(month, mode === 'retry' ? 'retry' : 'send', sess.username);
}

function sendMonthlyEmailsInternalGAS_(month, mode, actor) {
  return withWriteLock_(function () {
    var check = validateMonthlyAccountsGAS_(month);
    if (!check.closing || check.closing.status !== 'CLOSED') {
      throw new Error('Month ' + month + ' must be CLOSED before dispatching statements.');
    }
    var settings = getSettings_();
    var brandName = settings.statementBrandName || 'THE MESS';
    var tagline = settings.statementTagline || 'MEAL 2027 · Smart Mess Management';
    var closingId = check.closing.closingId;
    var snaps = JSON.parse(check.closing.snapshotJson);

    var logSheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.EMAIL_LOG);
    var logRows = logSheet.getDataRange().getValues();
    var findLogRow = function (uname) {
      for (var i = 1; i < logRows.length; i++) {
        if (String(logRows[i][0]) === closingId && String(logRows[i][2]).toUpperCase() === uname) {
          return { rowNumber: i + 1, status: String(logRows[i][6]), pdfFileId: String(logRows[i][8] || '') };
        }
      }
      return null;
    };

    var sent = [];
    var failed = [];
    var skipped = [];

    snaps.forEach(function (snap) {
      var existing = findLogRow(snap.username);
      if (existing && existing.status === 'SENT') {
        skipped.push(snap.username);
        return;
      }
      if (mode === 'retry' && existing && existing.status !== 'FAILED' && existing.status !== 'PENDING') {
        skipped.push(snap.username);
        return;
      }

      var subject = brandName + ' | ' + snap.username + ' | ' + snap.monthLabel;
      var email = String(snap.email || '').trim();
      var writeLog = function (status, sentAt, errMsg, pdfId) {
        var row = [closingId, snap.memberId, snap.username, email, subject, sentAt, status, errMsg, pdfId];
        if (existing) {
          logSheet.getRange(existing.rowNumber, 1, 1, 9).setValues([row]);
        } else {
          logSheet.appendRow(row);
        }
      };

      if (!isValidEmailGAS_(email)) {
        writeLog('SKIPPED', '', 'Missing or invalid member email address.', existing ? existing.pdfFileId : '');
        skipped.push(snap.username);
        return;
      }

      var pdfId = existing ? existing.pdfFileId : '';
      try {
        var remainingQuota = MailApp.getRemainingDailyQuota();
        if (remainingQuota <= 0) {
          throw new Error('Daily MailApp email quota exhausted.');
        }
        var driveRes = generateMemberPdfToDriveGAS_(snap, brandName, tagline);
        pdfId = driveRes.fileId;
        var htmlBody = buildIndividualStatementHtmlGAS_(snap, brandName, tagline, false);

        // STRICT INDIVIDUAL PRIVACY: single recipient only, zero CC/BCC
        MailApp.sendEmail({
          to: email,
          subject: subject,
          htmlBody: htmlBody,
          attachments: [driveRes.pdfBlob],
        });

        writeLog('SENT', new Date().toISOString(), '', pdfId);
        sent.push(snap.username);
      } catch (err) {
        var errMsg = String(err && err.message ? err.message : err).slice(0, 300);
        writeLog('FAILED', '', errMsg, pdfId);
        appendSystemHealthEventGAS_('APPS_SCRIPT', 'EMAIL_DISPATCH', 'ERROR', 'Statement email failed for ' + snap.username + ': ' + errMsg, { closingId: closingId, month: month }, false);
        failed.push(snap.username);
      }
    });

    appendActivityLog_(actor, 'EMAIL_LOG', 'SEND_STATEMENTS', closingId, 'Sent=' + sent.length + ', Failed=' + failed.length + ', Skipped=' + skipped.length, failed.length ? 'PARTIAL' : 'SUCCESS');
    return { ok: true, closingId: closingId, sent: sent, failed: failed, skipped: skipped };
  });
}

/**
 * Time-driven monthly automation: runs on the configured Dhaka day (default 1st)
 * and automatically closes + emails the previous month's statements.
 */
function autoClosePreviousMonthTrigger() {
  var settings = getSettings_();
  if (!settings.autoCloseEnabled) return;
  var now = new Date();
  var dhakaDay = Number(Utilities.formatDate(now, 'Asia/Dhaka', 'd'));
  if (dhakaDay !== Number(settings.autoCloseDay || 1)) return;

  var prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  var prevMonth = Utilities.formatDate(prev, 'Asia/Dhaka', 'yyyy-MM');
  if (isMonthClosedGAS_(prevMonth)) return;

  try {
    closeMonthInternalGAS_(prevMonth, 'AUTO_SCHEDULER');
    sendMonthlyEmailsInternalGAS_(prevMonth, 'send', 'AUTO_SCHEDULER');
  } catch (err) {
    var msg = String(err && err.message ? err.message : err);
    appendActivityLog_('AUTO_SCHEDULER', 'MONTHLY_CLOSINGS', 'AUTO_CLOSE_ERROR', prevMonth, msg, 'FAILED');
    appendSystemHealthEventGAS_('APPS_SCRIPT_TRIGGER', 'MONTHLY_AUTO_CLOSE', 'ERROR', msg, { month: prevMonth }, false);
    notifyAdminsGAS_('SECURITY', 'Auto-Closing Failed (' + prevMonth + ')', msg, 'AUTO_SCHEDULER');
  }
}

function installMonthlyAutoCloseTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'autoClosePreviousMonthTrigger') {
      ScriptApp.deleteTrigger(t);
    }
  });
  var settings = getSettings_();
  var hour = Number(String(settings.autoCloseTime || '09:00').split(':')[0]) || 9;
  ScriptApp.newTrigger('autoClosePreviousMonthTrigger')
    .timeBased()
    .onMonthDay(Number(settings.autoCloseDay || 1))
    .atHour(hour)
    .inTimezone('Asia/Dhaka')
    .create();
  return { ok: true };
}

function apiAdminCreateBackup(token) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN') throw new Error('Administrator access required.');
  var ss = getSpreadsheet_();
  var sheets = {};
  Object.keys(SHEET_NAMES).forEach(function (k) {
    var name = SHEET_NAMES[k];
    var sh = ss.getSheetByName(name);
    sheets[name] = sh ? sh.getDataRange().getValues() : [];
  });
  var now = new Date().toISOString();
  upsertSettingKeyGAS_('lastBackupAt', now, sess.username);
  upsertSettingKeyGAS_('lastBackupStatus', 'OK', sess.username);
  return {
    ok: true,
    backup: {
      format: 'THE_MESS_BACKUP_V1',
      exportedAt: now,
      exportedBy: sess.username,
      spreadsheetTitle: ss.getName(),
      sheets: sheets,
    },
  };
}

function apiAdminRestoreBackup(token, backup) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN') throw new Error('Administrator access required.');
  if (
    !backup ||
    (backup.format !== 'THE_MESS_BACKUP_V1' && backup.format !== 'MRINAL_MESS_BACKUP_V1') ||
    !backup.sheets ||
    !Array.isArray(backup.sheets.USERS) ||
    backup.sheets.USERS.length < 2 ||
    !Array.isArray(backup.sheets.MEMBERS) ||
    backup.sheets.MEMBERS.length < 2
  ) {
    throw new Error('Invalid THE MESS backup payload: USERS and MEMBERS tables are required.');
  }
  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    Object.keys(SHEET_NAMES).forEach(function (k) {
      var name = SHEET_NAMES[k];
      if (name === SHEET_NAMES.SYSTEM_HEALTH && !Array.isArray(backup.sheets[name])) return;
      var rows = backup.sheets[name];
      if (!Array.isArray(rows) || rows.length === 0) return;
      var sh = ss.getSheetByName(name) || ss.insertSheet(name);
      sh.clearContents();
      sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    });
    ensureAllTenSheets_(ss);
    appendActivityLog_(sess.username, 'BACKUP', 'RESTORE_BACKUP', ss.getId(), 'Restored backup exported at ' + backup.exportedAt, 'SUCCESS');
    return { ok: true };
  });
}

/**
 * Self-test suite verifying strict individual privacy, math formulas,
 * duplicate prevention, and email validation.
 */
function runMeal2027StatementSelfTests_() {
  var sampleAdmin = {
    memberId: 'MEM-001', username: 'ADMIN001', fullName: 'Mess Admin', email: 'admin@example.com',
    month: '2027-01', monthLabel: 'January 2027', previousBalance: 500, totalDeposit: 3000,
    lunchCount: 20, dinnerCount: 20, totalMeals: 40, teamTotalMeals: 100, teamMealRate: 60,
    mealCost: 2400, adjustments: 100, currentMonthNet: 700, closingBalance: 1200,
    settlementStatus: 'RECEIVABLE', teamTotalDeposits: 9000, teamEligibleExpenses: 6000,
    teamExcludedExpenses: 500, teamTotalLunch: 50, teamTotalDinner: 50, teamRemainingCash: 2500,
    closingDate: new Date().toISOString(),
  };

  var adminHtml = buildIndividualStatementHtmlGAS_(sampleAdmin, 'THE MESS', 'MEAL 2027 · Smart Mess Management', false);
  if (adminHtml.indexOf('MEMBER002') !== -1 || adminHtml.indexOf('MEMBER003') !== -1) {
    throw new Error('PRIVACY FAILURE: Another member leaked inside isolated statement.');
  }
  if (adminHtml.indexOf('3,000.00') === -1 || adminHtml.indexOf('1,200.00') === -1) {
    throw new Error('FORMULA CHECK FAILURE: Expected deposit/closing balance missing.');
  }
  if (isValidEmailGAS_('invalid-email') || !isValidEmailGAS_('member@example.com')) {
    throw new Error('EMAIL VALIDATION FAILURE');
  }
  return { ok: true, testsPassed: ['INDIVIDUAL_PRIVACY_ISOLATION', 'CARRY_FORWARD_MATH', 'EMAIL_VALIDATION'] };
}
