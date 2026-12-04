/**
 * MRINAL MESS — Expenses.gs
 * Normalized EXPENSES sheet CRUD (21 columns) with payment verification,
 * configurable approval workflow, duplicate prevention, and VOID-only cancellation.
 */

function readAllExpenses_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.EXPENSES);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var date = normalizeIsoDate_(r[1]);
    var paidBy = String(r[6] || '').trim().toUpperCase();
    var amt = Number(r[7]) || 0;
    if (!date || !paidBy) continue;
    var st = String(r[17] || 'APPROVED').trim().toUpperCase();
    var approvalStatus = (st === 'PENDING' || st === 'REJECTED' || st === 'VOID') ? st : 'APPROVED';
    out.push({
      id: String(r[0]),
      rowNumber: i + 1,
      date: date,
      month: String(r[2] || date.slice(0, 7)),
      category: String(r[3] || 'Bazar'),
      description: String(r[4] || ''),
      paidByMemberId: String(r[5] || ''),
      paidByUsername: paidBy,
      amount: amt,
      note: String(r[8] || ''),
      createdBy: String(r[9] || ''),
      createdAt: String(r[10] || ''),
      updatedBy: String(r[11] || ''),
      updatedAt: String(r[12] || ''),
      paymentMethod: normalizePaymentMethodGAS_(r[13]),
      transactionRef: normalizeTxRefGAS_(r[14]),
      receiptFileId: String(r[15] || '').trim(),
      receiptUrl: String(r[16] || '').trim(),
      approvalStatus: approvalStatus,
      reviewedBy: String(r[18] || '').trim(),
      reviewedAt: String(r[19] || '').trim(),
      reviewNote: String(r[20] || '').trim(),
    });
  }
  return out;
}

function apiAddExpense(token, payload) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'add_expenses');
  var idemKey = checkAndClaimIdempotencyGAS_(payload && payload.clientRequestId, 'EXP');

  var paidBy = String((payload && payload.paidByUsername) || '').trim().toUpperCase();
  var amount = Number(payload && payload.amount);
  var date = String((payload && payload.date) || '').trim();
  var category = String((payload && payload.category) || 'Bazar').trim();
  var desc = String((payload && payload.description) || '').trim();
  var note = String((payload && payload.note) || '').trim();
  var paymentMethod = normalizePaymentMethodGAS_(payload && payload.paymentMethod);
  var transactionRef = normalizeTxRefGAS_(payload && payload.transactionRef);
  var receiptFileId = String((payload && payload.receiptFileId) || '').trim();
  var receiptUrl = String((payload && payload.receiptUrl) || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !desc || !paidBy || !(amount > 0)) {
    throw new Error('Valid date, description, paidBy, and positive BDT amount are required.');
  }

  return withWriteLock_(function () {
    assertMonthEditableGAS_(date.slice(0, 7));
    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === paidBy; })[0];
    if (!target) throw new Error('Paying member not found.');

    var existing = readAllExpenses_();
    if (transactionRef) {
      var refDup = existing.filter(function (e) {
        return e.approvalStatus !== 'VOID' && e.transactionRef && e.transactionRef === transactionRef;
      })[0];
      if (refDup) {
        throw new Error('Duplicate transaction reference ' + transactionRef + ' already exists on ' + refDup.id + '.');
      }
    }
    var sameDayDup = existing.filter(function (e) {
      return e.approvalStatus !== 'VOID' &&
        e.date === date &&
        e.paidByUsername === paidBy &&
        Math.abs(e.amount - amount) < 0.01 &&
        e.category.toLowerCase() === category.toLowerCase() &&
        e.description.trim().toLowerCase() === desc.toLowerCase();
    })[0];
    if (sameDayDup) {
      throw new Error('Possible duplicate expense detected (' + sameDayDup.id + '). Modify description or add a unique Ref.');
    }

    var settings = getSettings_();
    var autoApprove = !settings.requireTransactionApproval || (sess.role === 'MASTER_ADMIN' && settings.autoApproveAdminEntries);
    var approvalStatus = autoApprove ? 'APPROVED' : 'PENDING';
    var now = new Date().toISOString();
    var id = generateId_('EXP');

    getSpreadsheet_().getSheetByName(SHEET_NAMES.EXPENSES).appendRow([
      id, date, date.slice(0, 7), category, desc, target.memberId, paidBy, amount, note,
      sess.username, now, sess.username, now,
      paymentMethod, transactionRef, receiptFileId, receiptUrl,
      approvalStatus, autoApprove ? sess.username : '', autoApprove ? now : '',
      autoApprove ? (settings.requireTransactionApproval ? 'Auto-approved Admin entry' : 'Workflow approval not required') : ''
    ]);
    saveIdempotencyResultGAS_(idemKey, id);

    appendActivityLog_(
      sess.username,
      'EXPENSES',
      'ADD_EXPENSE',
      id,
      category + ': ' + desc + ' ' + formatBDT_(amount) + ' (' + paidBy + ', ' + paymentMethod + ') [' + approvalStatus + ']',
      'SUCCESS',
      '',
      JSON.stringify({ id: id, date: date, category: category, amount: amount, approvalStatus: approvalStatus })
    );

    if (approvalStatus === 'PENDING') {
      createNotificationGAS_('MRINAL', 'FINANCIAL', 'Expense Pending Approval', paidBy + ' submitted ' + category + ' (' + formatBDT_(amount) + ') on ' + date + ' for verification.', sess.username);
    } else {
      createNotificationGAS_('ALL', 'FINANCIAL', 'New Expense Approved', category + ': ' + desc + ' — ' + formatBDT_(amount) + ' (' + date + ').', sess.username);
    }
    return { ok: true, id: id, approvalStatus: approvalStatus };
  });
}

function apiEditExpense(token, id, payload) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'edit_expenses');
  var paidBy = String((payload && payload.paidByUsername) || '').trim().toUpperCase();
  var amount = Number(payload && payload.amount);
  var date = String((payload && payload.date) || '').trim();
  var category = String((payload && payload.category) || 'Bazar').trim();
  var desc = String((payload && payload.description) || '').trim();
  var note = String((payload && payload.note) || '').trim();
  var paymentMethod = normalizePaymentMethodGAS_(payload && payload.paymentMethod);
  var transactionRef = normalizeTxRefGAS_(payload && payload.transactionRef);
  var receiptFileId = payload && payload.receiptFileId !== undefined ? String(payload.receiptFileId || '').trim() : null;
  var receiptUrl = payload && payload.receiptUrl !== undefined ? String(payload.receiptUrl || '').trim() : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !desc || !paidBy || !(amount > 0)) {
    throw new Error('Valid date, description, paidBy, and positive amount are required.');
  }

  return withWriteLock_(function () {
    var all = readAllExpenses_();
    var cur = all.filter(function (e) { return e.id === String(id); })[0];
    if (!cur) throw new Error('Expense record not found.');
    if (cur.approvalStatus === 'VOID') throw new Error('Voided expenses cannot be edited.');
    assertMonthEditableGAS_(cur.month);
    assertMonthEditableGAS_(date.slice(0, 7));

    if (transactionRef) {
      var refDup = all.filter(function (e) {
        return e.id !== cur.id && e.approvalStatus !== 'VOID' && e.transactionRef === transactionRef;
      })[0];
      if (refDup) throw new Error('Duplicate transaction reference ' + transactionRef + ' on ' + refDup.id + '.');
    }

    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === paidBy; })[0];
    if (!target) throw new Error('Paying member not found.');

    var settings = getSettings_();
    var nextStatus = cur.approvalStatus;
    var nextRevBy = cur.reviewedBy;
    var nextRevAt = cur.reviewedAt;
    var nextRevNote = cur.reviewNote;
    if (sess.role !== 'MASTER_ADMIN' && settings.requireTransactionApproval) {
      nextStatus = 'PENDING';
      nextRevBy = '';
      nextRevAt = '';
      nextRevNote = 'Edited by member — re-verification pending';
    }

    var now = new Date().toISOString();
    var finalFileId = receiptFileId !== null ? receiptFileId : cur.receiptFileId;
    var finalFileUrl = receiptUrl !== null ? receiptUrl : cur.receiptUrl;
    var oldSnap = JSON.stringify({ category: cur.category, description: cur.description, amount: cur.amount, paymentMethod: cur.paymentMethod, approvalStatus: cur.approvalStatus });
    var newSnap = JSON.stringify({ category: category, description: desc, amount: amount, paymentMethod: paymentMethod, approvalStatus: nextStatus });

    getSpreadsheet_().getSheetByName(SHEET_NAMES.EXPENSES).getRange(cur.rowNumber, 2, 1, 20).setValues([[
      date, date.slice(0, 7), category, desc, target.memberId, paidBy, amount, note,
      cur.createdBy, cur.createdAt, sess.username, now,
      paymentMethod, transactionRef, finalFileId, finalFileUrl,
      nextStatus, nextRevBy, nextRevAt, nextRevNote
    ]]);

    appendActivityLog_(sess.username, 'EXPENSES', 'EDIT_EXPENSE', id, desc + ' ' + formatBDT_(amount), 'SUCCESS', oldSnap, newSnap);
    return { ok: true, approvalStatus: nextStatus };
  });
}

function apiReviewExpense(token, id, decision, note) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' || sess.username !== 'MRINAL') {
    throw new Error('Only Master Admin (MRINAL) can approve or reject expenses.');
  }
  var status = String(decision || '').trim().toUpperCase();
  if (status !== 'APPROVED' && status !== 'REJECTED') {
    throw new Error('Decision must be APPROVED or REJECTED.');
  }
  var cleanNote = String(note || '').trim();
  if (status === 'REJECTED' && cleanNote.length < 3) {
    throw new Error('Rejection reason (3+ chars) is required.');
  }

  return withWriteLock_(function () {
    var cur = readAllExpenses_().filter(function (e) { return e.id === String(id); })[0];
    if (!cur) throw new Error('Expense record not found.');
    if (cur.approvalStatus === 'VOID') throw new Error('Voided expenses cannot be reviewed.');
    assertMonthEditableGAS_(cur.month);

    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.EXPENSES).getRange(cur.rowNumber, 12, 1, 10).setValues([[
      sess.username, now, cur.paymentMethod, cur.transactionRef, cur.receiptFileId, cur.receiptUrl,
      status, sess.username, now, cleanNote || (status === 'APPROVED' ? 'Verified by Master Admin' : 'Rejected by Master Admin')
    ]]);

    appendActivityLog_(
      sess.username,
      'EXPENSES',
      status === 'APPROVED' ? 'APPROVE_EXPENSE' : 'REJECT_EXPENSE',
      id,
      cur.category + ': ' + cur.description + ' (' + formatBDT_(cur.amount) + ') marked ' + status,
      'SUCCESS',
      JSON.stringify({ approvalStatus: cur.approvalStatus }),
      JSON.stringify({ approvalStatus: status, reviewNote: cleanNote })
    );
    createNotificationGAS_(
      cur.paidByUsername,
      'FINANCIAL',
      status === 'APPROVED' ? 'Expense Approved' : 'Expense Rejected',
      cur.category + ' expense "' + cur.description + '" (' + formatBDT_(cur.amount) + ') was ' + status + (cleanNote ? ': ' + cleanNote : '.'),
      sess.username
    );
    return { ok: true, approvalStatus: status };
  });
}

function apiVoidExpense(token, id, reason) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'delete_expenses');
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 4) {
    throw new Error('A clear void reason (at least 4 characters) is required for financial audit preservation.');
  }

  return withWriteLock_(function () {
    var cur = readAllExpenses_().filter(function (e) { return e.id === String(id); })[0];
    if (!cur) throw new Error('Expense record not found.');
    if (cur.approvalStatus === 'VOID') throw new Error('Expense ' + id + ' is already VOID.');
    assertMonthEditableGAS_(cur.month);

    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.EXPENSES).getRange(cur.rowNumber, 12, 1, 10).setValues([[
      sess.username, now, cur.paymentMethod, cur.transactionRef, cur.receiptFileId, cur.receiptUrl,
      'VOID', sess.username, now, 'VOIDED: ' + cleanReason
    ]]);

    appendActivityLog_(
      sess.username,
      'EXPENSES',
      'VOID_EXPENSE',
      id,
      'Voided "' + cur.description + '" (' + formatBDT_(cur.amount) + '): ' + cleanReason,
      'SUCCESS',
      JSON.stringify({ approvalStatus: cur.approvalStatus, amount: cur.amount }),
      JSON.stringify({ approvalStatus: 'VOID', voidReason: cleanReason })
    );
    createNotificationGAS_(
      cur.paidByUsername,
      'FINANCIAL',
      'Expense Voided',
      'Expense ' + id + ' (' + formatBDT_(cur.amount) + ') was voided by ' + sess.username + ': ' + cleanReason,
      sess.username
    );
    return { ok: true };
  });
}

function apiDeleteExpense(token, id, reason) {
  return apiVoidExpense(token, id, reason || 'Cancelled via legacy void call');
}
