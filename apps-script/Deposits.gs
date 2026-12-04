/**
 * MRINAL MESS — Deposits.gs
 * Normalized DEPOSITS sheet CRUD (19 columns) with payment verification,
 * Drive receipt upload, configurable approval workflow, duplicate prevention, and VOID-only cancellation.
 */

function readAllDeposits_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.DEPOSITS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var date = normalizeIsoDate_(r[1]);
    var uname = String(r[4] || '').trim().toUpperCase();
    var amt = Number(r[5]) || 0;
    if (!date || !uname) continue;
    var st = String(r[15] || 'APPROVED').trim().toUpperCase();
    var approvalStatus = (st === 'PENDING' || st === 'REJECTED' || st === 'VOID') ? st : 'APPROVED';
    out.push({
      id: String(r[0]),
      rowNumber: i + 1,
      date: date,
      month: String(r[2] || date.slice(0, 7)),
      memberId: String(r[3] || ''),
      username: uname,
      amount: amt,
      description: String(r[6] || ''),
      createdBy: String(r[7] || ''),
      createdAt: String(r[8] || ''),
      updatedBy: String(r[9] || ''),
      updatedAt: String(r[10] || ''),
      paymentMethod: normalizePaymentMethodGAS_(r[11]),
      transactionRef: normalizeTxRefGAS_(r[12]),
      receiptFileId: String(r[13] || '').trim(),
      receiptUrl: String(r[14] || '').trim(),
      approvalStatus: approvalStatus,
      reviewedBy: String(r[16] || '').trim(),
      reviewedAt: String(r[17] || '').trim(),
      reviewNote: String(r[18] || '').trim(),
    });
  }
  return out;
}

function apiUploadPaymentReceipt(token, payload) {
  var sess = requireSession_(token);
  var kind = payload && payload.kind === 'EXPENSE' ? 'EXPENSE' : 'DEPOSIT';
  if (sess.role !== 'MASTER_ADMIN') {
    if (kind === 'DEPOSIT' && !sess.permissions.add_own_deposits && !sess.permissions.edit_own_deposits) {
      throw new Error('Permission denied to upload deposit receipts.');
    }
    if (kind === 'EXPENSE' && !sess.permissions.add_expenses && !sess.permissions.edit_expenses) {
      throw new Error('Permission denied to upload expense receipts.');
    }
  }
  var base64Data = String((payload && payload.base64Data) || '').trim();
  var mimeType = String((payload && payload.mimeType) || 'image/jpeg').trim();
  var fileName = String((payload && payload.fileName) || 'receipt.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  if (!base64Data || !/^image\/(png|jpeg|jpg|webp)$/i.test(mimeType)) {
    throw new Error('Only PNG, JPEG, or WebP receipt images are allowed.');
  }
  var cleanB64 = base64Data.indexOf(',') !== -1 ? base64Data.split(',')[1] : base64Data;
  var bytes = Utilities.base64Decode(cleanB64);
  if (bytes.length > 2 * 1024 * 1024) {
    throw new Error('Receipt screenshot must be 2 MB or smaller.');
  }

  var root = getOrCreateDriveSubfolderGAS_(null, 'MEAL 2027');
  var receiptsFolder = getOrCreateDriveSubfolderGAS_(root, 'Payment Receipts');
  var finalName = kind + '_' + sess.username + '_' + Date.now() + '_' + fileName;
  var blob = Utilities.newBlob(bytes, mimeType, finalName);
  var created = receiptsFolder.createFile(blob);
  appendActivityLog_(sess.username, 'RECEIPTS', 'UPLOAD_RECEIPT', created.getId(), 'Uploaded ' + kind + ' payment receipt ' + finalName, 'SUCCESS');
  return {
    ok: true,
    receiptFileId: created.getId(),
    receiptUrl: created.getUrl(),
  };
}

function apiAddDeposit(token, payload) {
  var sess = requireSession_(token);
  var idemKey = checkAndClaimIdempotencyGAS_(payload && payload.clientRequestId, 'DEP');
  var uname = String((payload && payload.username) || '').trim().toUpperCase();
  var amount = Number(payload && payload.amount);
  var date = String((payload && payload.date) || '').trim();
  var desc = String((payload && payload.description) || '').trim();
  var paymentMethod = normalizePaymentMethodGAS_(payload && payload.paymentMethod);
  var transactionRef = normalizeTxRefGAS_(payload && payload.transactionRef);
  var receiptFileId = String((payload && payload.receiptFileId) || '').trim();
  var receiptUrl = String((payload && payload.receiptUrl) || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !uname || !(amount > 0)) {
    throw new Error('Valid date, member username, and positive BDT amount are required.');
  }
  if (sess.role !== 'MASTER_ADMIN') {
    requirePermission_(sess, 'add_own_deposits');
    if (uname !== sess.username) throw new Error('Members can only add deposits for their own account.');
  }

  return withWriteLock_(function () {
    assertMonthEditableGAS_(date.slice(0, 7));
    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === uname; })[0];
    if (!target) throw new Error('Member not found: ' + uname);

    var existing = readAllDeposits_();
    if (transactionRef) {
      var refDup = existing.filter(function (d) {
        return d.approvalStatus !== 'VOID' && d.transactionRef && d.transactionRef === transactionRef;
      })[0];
      if (refDup) {
        throw new Error('Duplicate transaction reference ' + transactionRef + ' already exists on ' + refDup.id + '.');
      }
    }
    var sameDayDup = existing.filter(function (d) {
      return d.approvalStatus !== 'VOID' &&
        d.date === date &&
        d.username === uname &&
        Math.abs(d.amount - amount) < 0.01 &&
        d.paymentMethod === paymentMethod &&
        (d.transactionRef || '') === (transactionRef || '');
    })[0];
    if (sameDayDup) {
      throw new Error('Possible duplicate deposit detected (' + sameDayDup.id + '). Use a unique Transaction Ref if intentional.');
    }

    var settings = getSettings_();
    var autoApprove = !settings.requireTransactionApproval || (sess.role === 'MASTER_ADMIN' && settings.autoApproveAdminEntries);
    var approvalStatus = autoApprove ? 'APPROVED' : 'PENDING';
    var now = new Date().toISOString();
    var id = generateId_('DEP');

    getSpreadsheet_().getSheetByName(SHEET_NAMES.DEPOSITS).appendRow([
      id, date, date.slice(0, 7), target.memberId, uname, amount, desc,
      sess.username, now, sess.username, now,
      paymentMethod, transactionRef, receiptFileId, receiptUrl,
      approvalStatus, autoApprove ? sess.username : '', autoApprove ? now : '',
      autoApprove ? (settings.requireTransactionApproval ? 'Auto-approved Admin entry' : 'Workflow approval not required') : ''
    ]);
    saveIdempotencyResultGAS_(idemKey, id);

    appendActivityLog_(
      sess.username,
      'DEPOSITS',
      'ADD_DEPOSIT',
      id,
      uname + ' deposited ' + formatBDT_(amount) + ' (' + paymentMethod + (transactionRef ? ' Ref:' + transactionRef : '') + ') [' + approvalStatus + ']',
      'SUCCESS',
      '',
      JSON.stringify({ id: id, date: date, username: uname, amount: amount, paymentMethod: paymentMethod, approvalStatus: approvalStatus })
    );

    if (approvalStatus === 'PENDING') {
      createNotificationGAS_('MRINAL', 'FINANCIAL', 'Deposit Pending Approval', uname + ' submitted ' + formatBDT_(amount) + ' (' + paymentMethod + ') on ' + date + ' for verification.', sess.username);
    } else {
      createNotificationGAS_(uname, 'FINANCIAL', 'Deposit Approved & Recorded', formatBDT_(amount) + ' deposit recorded for ' + uname + ' (' + date + ').', sess.username);
    }
    return { ok: true, id: id, approvalStatus: approvalStatus };
  });
}

function apiEditDeposit(token, id, payload) {
  var sess = requireSession_(token);
  var uname = String((payload && payload.username) || '').trim().toUpperCase();
  var amount = Number(payload && payload.amount);
  var date = String((payload && payload.date) || '').trim();
  var desc = String((payload && payload.description) || '').trim();
  var paymentMethod = normalizePaymentMethodGAS_(payload && payload.paymentMethod);
  var transactionRef = normalizeTxRefGAS_(payload && payload.transactionRef);
  var receiptFileId = payload && payload.receiptFileId !== undefined ? String(payload.receiptFileId || '').trim() : null;
  var receiptUrl = payload && payload.receiptUrl !== undefined ? String(payload.receiptUrl || '').trim() : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !uname || !(amount > 0)) {
    throw new Error('Valid date, member username, and positive BDT amount are required.');
  }

  return withWriteLock_(function () {
    var all = readAllDeposits_();
    var cur = all.filter(function (d) { return d.id === String(id); })[0];
    if (!cur) throw new Error('Deposit record not found.');
    if (cur.approvalStatus === 'VOID') throw new Error('Voided deposits cannot be edited.');
    assertMonthEditableGAS_(cur.month);
    assertMonthEditableGAS_(date.slice(0, 7));

    if (sess.role !== 'MASTER_ADMIN') {
      if (cur.username === sess.username && uname === sess.username) {
        requirePermission_(sess, 'edit_own_deposits');
      } else {
        requirePermission_(sess, 'edit_others_deposits');
      }
    }
    if (transactionRef) {
      var refDup = all.filter(function (d) {
        return d.id !== cur.id && d.approvalStatus !== 'VOID' && d.transactionRef === transactionRef;
      })[0];
      if (refDup) throw new Error('Duplicate transaction reference ' + transactionRef + ' on ' + refDup.id + '.');
    }

    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === uname; })[0];
    if (!target) throw new Error('Member not found.');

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
    var oldSnap = JSON.stringify({ date: cur.date, username: cur.username, amount: cur.amount, paymentMethod: cur.paymentMethod, transactionRef: cur.transactionRef, approvalStatus: cur.approvalStatus });
    var newSnap = JSON.stringify({ date: date, username: uname, amount: amount, paymentMethod: paymentMethod, transactionRef: transactionRef, approvalStatus: nextStatus });

    getSpreadsheet_().getSheetByName(SHEET_NAMES.DEPOSITS).getRange(cur.rowNumber, 2, 1, 18).setValues([[
      date, date.slice(0, 7), target.memberId, uname, amount, desc,
      cur.createdBy, cur.createdAt, sess.username, now,
      paymentMethod, transactionRef, finalFileId, finalFileUrl,
      nextStatus, nextRevBy, nextRevAt, nextRevNote
    ]]);

    appendActivityLog_(sess.username, 'DEPOSITS', 'EDIT_DEPOSIT', id, uname + ' updated to ' + formatBDT_(amount) + ' on ' + date, 'SUCCESS', oldSnap, newSnap);
    return { ok: true, approvalStatus: nextStatus };
  });
}

function apiReviewDeposit(token, id, decision, note) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' || sess.username !== 'MRINAL') {
    throw new Error('Only Master Admin (MRINAL) can approve or reject deposits.');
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
    var cur = readAllDeposits_().filter(function (d) { return d.id === String(id); })[0];
    if (!cur) throw new Error('Deposit record not found.');
    if (cur.approvalStatus === 'VOID') throw new Error('Voided deposits cannot be reviewed.');
    assertMonthEditableGAS_(cur.month);

    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.DEPOSITS).getRange(cur.rowNumber, 10, 1, 10).setValues([[
      sess.username, now, cur.paymentMethod, cur.transactionRef, cur.receiptFileId, cur.receiptUrl,
      status, sess.username, now, cleanNote || (status === 'APPROVED' ? 'Verified by Master Admin' : 'Rejected by Master Admin')
    ]]);

    appendActivityLog_(
      sess.username,
      'DEPOSITS',
      status === 'APPROVED' ? 'APPROVE_DEPOSIT' : 'REJECT_DEPOSIT',
      id,
      cur.username + ' deposit ' + formatBDT_(cur.amount) + ' marked ' + status + (cleanNote ? ' (' + cleanNote + ')' : ''),
      'SUCCESS',
      JSON.stringify({ approvalStatus: cur.approvalStatus }),
      JSON.stringify({ approvalStatus: status, reviewNote: cleanNote })
    );
    createNotificationGAS_(
      cur.username,
      'FINANCIAL',
      status === 'APPROVED' ? 'Deposit Approved' : 'Deposit Rejected',
      'Your ' + formatBDT_(cur.amount) + ' deposit (' + cur.id + ') was ' + status + (cleanNote ? ': ' + cleanNote : '.'),
      sess.username
    );
    return { ok: true, approvalStatus: status };
  });
}

function apiVoidDeposit(token, id, reason) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'delete_deposits');
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 4) {
    throw new Error('A clear void reason (at least 4 characters) is required for financial audit preservation.');
  }

  return withWriteLock_(function () {
    var cur = readAllDeposits_().filter(function (d) { return d.id === String(id); })[0];
    if (!cur) throw new Error('Deposit record not found.');
    if (cur.approvalStatus === 'VOID') throw new Error('Deposit ' + id + ' is already VOID.');
    assertMonthEditableGAS_(cur.month);

    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.DEPOSITS).getRange(cur.rowNumber, 10, 1, 10).setValues([[
      sess.username, now, cur.paymentMethod, cur.transactionRef, cur.receiptFileId, cur.receiptUrl,
      'VOID', sess.username, now, 'VOIDED: ' + cleanReason
    ]]);

    appendActivityLog_(
      sess.username,
      'DEPOSITS',
      'VOID_DEPOSIT',
      id,
      'Voided ' + cur.username + ' deposit ' + formatBDT_(cur.amount) + ': ' + cleanReason,
      'SUCCESS',
      JSON.stringify({ approvalStatus: cur.approvalStatus, amount: cur.amount }),
      JSON.stringify({ approvalStatus: 'VOID', voidReason: cleanReason })
    );
    createNotificationGAS_(
      cur.username,
      'FINANCIAL',
      'Deposit Voided',
      'Deposit ' + id + ' (' + formatBDT_(cur.amount) + ') was voided by ' + sess.username + ': ' + cleanReason,
      sess.username
    );
    return { ok: true };
  });
}

function apiDeleteDeposit(token, id, reason) {
  return apiVoidDeposit(token, id, reason || 'Cancelled via legacy void call');
}
