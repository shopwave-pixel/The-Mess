/**
 * THE MESS — MEAL 2027 · Reports.gs
 * Admin Control Center operations (Member CRUD, Status, Reset Codes, Logs, Login History,
 * Settings, Google Drive Automated/Manual Backups, and System Health & Quota Monitoring)
 * plus BDT CSV & Google Sheet report generation.
 */

function apiExportCsvReport(token, monthFilter) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'export_reports');
  var dash = apiGetDashboard(token, monthFilter);
  var lines = [
    'THE MESS — MEAL 2027 FINANCIAL & MEAL REPORT (' + dash.selectedMonth + ')',
    'Total Approved Deposits,' + formatBDT_(dash.kpis.totalDeposits),
    'Total Approved Expenses,' + formatBDT_(dash.kpis.totalExpenses),
    'Remaining Cash,' + formatBDT_(dash.kpis.remainingCash),
    'Total Meals,' + dash.kpis.totalMeals,
    'Current Meal Rate,' + formatBDT_(dash.kpis.mealRate),
    '',
  ];
  lines.push(
    'Member,Previous Balance,Deposit,Lunch,Dinner,Total Meals,Meal Cost,Adjustments,Closing Balance'
  );
  dash.memberSummaries.forEach(function (m) {
    lines.push([
      m.username,
      '"' + formatBDT_(m.previousBalance || 0) + '"',
      '"' + formatBDT_(m.totalDeposit) + '"',
      m.lunchCount,
      m.dinnerCount,
      m.totalMeals,
      '"' + formatBDT_(m.mealCost) + '"',
      '"' + formatBDT_(m.adjustments || 0) + '"',
      '"' + formatBDT_(m.balance) + '"',
    ].join(','));
  });
  return { ok: true, csv: lines.join('\n') };
}

function assertMasterAdminGAS_(sess) {
  if (!sess || sess.role !== 'MASTER_ADMIN') {
    throw new Error('Only the Administrator (Member (Admin)) is authorized to perform this administration operation.');
  }
}

function apiAdminGetConsole(token) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' && !sess.permissions.manage_members && !sess.permissions.access_admin_settings) {
    throw new Error('Admin privileges required.');
  }
  var ss = getSpreadsheet_();
  var members = readAllMembers_();
  var uRows = ss.getSheetByName(SHEET_NAMES.USERS).getDataRange().getValues();
  var users = [];
  for (var i = 1; i < uRows.length; i++) {
    users.push({
      userId: String(uRows[i][0]),
      memberId: String(uRows[i][1]),
      loginId: normalizeLoginIdGAS_(uRows[i][16]),
      username: String(uRows[i][2]).toUpperCase(),
      role: String(uRows[i][3]),
      status: String(uRows[i][4]),
      hasPassword: String(uRows[i][5]).indexOf('sha256k$') === 0,
      mustChangePassword: String(uRows[i][6]).toLowerCase() === 'true',
      failedAttempts: Number(uRows[i][7]) || 0,
      lastLoginAt: String(uRows[i][9] || ''),
    });
  }

  var perms = {};
  members.forEach(function (m) { perms[m.username] = getMemberPermissions_(m.username); });

  var actRows = ss.getSheetByName(SHEET_NAMES.ACTIVITY_LOG).getDataRange().getValues().slice(1).reverse().slice(0, 200);
  var loginRows = ss.getSheetByName(SHEET_NAMES.LOGIN_HISTORY).getDataRange().getValues().slice(1).reverse().slice(0, 200);

  return {
    ok: true,
    members: members,
    users: users,
    permissions: perms,
    activityLogs: actRows,
    loginHistory: loginRows,
    settings: getSettings_(),
  };
}

function apiAdminGenerateLoginId(token, baseName) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var ss = getSpreadsheet_();
  var uRows = ss.getSheetByName(SHEET_NAMES.USERS).getDataRange().getValues();
  var existing = {};
  for (var i = 1; i < uRows.length; i++) {
    var lid = normalizeLoginIdGAS_(uRows[i][16]);
    if (lid) existing[lid] = true;
  }
  return { ok: true, loginId: generateUniqueLoginIdGAS_(baseName || 'MEMBER', existing) };
}

function apiAdminCreateMemberAccount(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var mode = payload && payload.mode === 'new' ? 'new' : 'existing';
  var pwdMode = payload && payload.passwordMode === 'custom' ? 'custom' : 'auto';
  var customPwd = String((payload && payload.customPassword) || '');

  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    var mSheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
    var uSheet = ss.getSheetByName(SHEET_NAMES.USERS);
    var members = readAllMembers_();
    var uRows = uSheet.getDataRange().getValues();
    var now = new Date().toISOString();

    var existingLoginIds = {};
    var existingUserRowIdx = -1;
    var targetUsername = '';
    var targetMemberId = '';
    var targetFullName = '';

    for (var i = 1; i < uRows.length; i++) {
      var lid = normalizeLoginIdGAS_(uRows[i][16]);
      if (lid) existingLoginIds[lid] = String(uRows[i][2]).toUpperCase();
    }

    if (mode === 'existing') {
      targetUsername = String((payload && (payload.memberUsername || payload.username)) || '').trim().toUpperCase();
      var mMatch = members.filter(function (m) { return m.username === targetUsername; })[0];
      if (!mMatch) throw new Error('Selected member profile was not found.');
      targetMemberId = mMatch.memberId;
      targetFullName = mMatch.fullName;
      for (var j = 1; j < uRows.length; j++) {
        if (String(uRows[j][2]).trim().toUpperCase() === targetUsername) {
          if (String(uRows[j][5]).indexOf('sha256k$') === 0) {
            throw new Error('Credentials already exist for ' + targetUsername + '. Use Reset Password instead.');
          }
          existingUserRowIdx = j + 1;
          break;
        }
      }
    } else {
      targetUsername = String((payload && payload.username) || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
      targetFullName = String((payload && payload.fullName) || targetUsername).trim();
      if (!targetUsername || targetUsername.length < 3 || !targetFullName) {
        throw new Error('Valid Member Key (3+ chars) and Full Name are required.');
      }
      if (members.some(function (m) { return m.username === targetUsername; })) {
        throw new Error('Member ' + targetUsername + ' already exists.');
      }
      var joinDate = /^\d{4}-\d{2}-\d{2}$/.test(String((payload && payload.joinDate) || '').trim())
        ? String(payload.joinDate).trim()
        : now.slice(0, 10);
      var accountStatus = String((payload && payload.accountStatus) || 'ACTIVE').trim().toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
      var lifecycleState = accountStatus === 'INACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      targetMemberId = generateId_('MEM');
      mSheet.appendRow([
        targetMemberId, targetUsername, targetFullName,
        String((payload && payload.phone) || ''), String((payload && payload.email) || ''),
        String((payload && payload.roomOrUnit) || ''), 'MEMBER', accountStatus, joinDate, sess.username, now, sess.username, now,
        lifecycleState, '', '', ''
      ]);
      ss.getSheetByName(SHEET_NAMES.PERMISSIONS).appendRow(
        [targetUsername].concat(PERMISSION_KEYS.map(function (k) { return DEFAULT_MEMBER_PERMS[k] ? 'TRUE' : 'FALSE'; }))
      );
    }

    var assignedLoginId = payload && payload.loginId
      ? normalizeLoginIdGAS_(payload.loginId)
      : generateUniqueLoginIdGAS_(targetUsername, existingLoginIds);
    if (!assignedLoginId || assignedLoginId.length < 4) {
      throw new Error('Login ID must be at least 4 alphanumeric characters.');
    }
    if (existingLoginIds[assignedLoginId] && existingLoginIds[assignedLoginId] !== targetUsername) {
      throw new Error('Login ID ' + assignedLoginId + ' is already assigned to another member.');
    }

    var tempPassword = '';
    if (pwdMode === 'custom') {
      var pErr = validatePasswordStrength_(customPwd);
      if (pErr) throw new Error(pErr);
      tempPassword = customPwd;
    } else {
      tempPassword = generateStrongTempPasswordGAS_(12);
    }

    var desiredUserStatus = String((payload && payload.accountStatus) || 'ACTIVE').trim().toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    var hash = hashPasswordGAS_(tempPassword);
    if (existingUserRowIdx !== -1) {
      uSheet.getRange(existingUserRowIdx, 5).setValue(desiredUserStatus);
      uSheet.getRange(existingUserRowIdx, 6).setValue(hash);
      uSheet.getRange(existingUserRowIdx, 7).setValue('true');
      uSheet.getRange(existingUserRowIdx, 8).setValue(0);
      uSheet.getRange(existingUserRowIdx, 9).setValue('');
      uSheet.getRange(existingUserRowIdx, 15).setValue(sess.username);
      uSheet.getRange(existingUserRowIdx, 16).setValue(now);
      uSheet.getRange(existingUserRowIdx, 17).setValue(assignedLoginId);
    } else {
      uSheet.appendRow([
        generateId_('USR'), targetMemberId, targetUsername,
        'MEMBER',
        desiredUserStatus, hash, 'true', '0', '', '', '', '', sess.username, now, sess.username, now, assignedLoginId
      ]);
    }

    appendActivityLog_(sess.username, 'ACCOUNTS', 'CREATE_MEMBER_ACCOUNT', assignedLoginId, 'Created login ' + assignedLoginId + ' for ' + targetUsername + ' (' + desiredUserStatus + ')', 'SUCCESS');
    return {
      ok: true,
      credentials: {
        memberId: targetMemberId,
        memberName: targetFullName,
        username: targetUsername,
        loginId: assignedLoginId,
        temporaryPassword: tempPassword,
        actionType: 'CREATED',
      },
    };
  });
}

function apiAdminResetMemberPassword(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var targetUsername = String((payload && payload.username) || '').trim().toUpperCase();
  if (!targetUsername) throw new Error('Target member username is required.');
  if (isMasterUsernameGAS_(targetUsername)) throw new Error('Use Change Personal Password for the Administrator account.');

  var pwdMode = payload && payload.passwordMode === 'custom' ? 'custom' : 'auto';
  var customPwd = String((payload && payload.customPassword) || '');

  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    var uSheet = ss.getSheetByName(SHEET_NAMES.USERS);
    var uRows = uSheet.getDataRange().getValues();
    var members = readAllMembers_();
    var mProf = members.filter(function (m) { return m.username === targetUsername; })[0];

    var existingLoginIds = {};
    var rowIdx = -1;
    for (var i = 1; i < uRows.length; i++) {
      var lid = normalizeLoginIdGAS_(uRows[i][16]);
      if (lid) existingLoginIds[lid] = true;
      if (String(uRows[i][2]).trim().toUpperCase() === targetUsername) {
        rowIdx = i + 1;
      }
    }
    if (rowIdx === -1 && !mProf) throw new Error('Member account not found.');

    var tempPassword = '';
    if (pwdMode === 'custom') {
      var pErr = validatePasswordStrength_(customPwd);
      if (pErr) throw new Error(pErr);
      tempPassword = customPwd;
    } else {
      tempPassword = generateStrongTempPasswordGAS_(12);
    }

    var resolvedLoginId = (rowIdx !== -1 ? normalizeLoginIdGAS_(uRows[rowIdx - 1][16]) : '') ||
      generateUniqueLoginIdGAS_(targetUsername, existingLoginIds);
    var hash = hashPasswordGAS_(tempPassword);
    var now = new Date().toISOString();

    if (rowIdx !== -1) {
      var curStatus = String(uRows[rowIdx - 1][4]).trim().toUpperCase();
      uSheet.getRange(rowIdx, 5).setValue(curStatus === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
      uSheet.getRange(rowIdx, 6).setValue(hash);
      uSheet.getRange(rowIdx, 7).setValue('true');
      uSheet.getRange(rowIdx, 8).setValue(0);
      uSheet.getRange(rowIdx, 9).setValue('');
      uSheet.getRange(rowIdx, 15).setValue(sess.username);
      uSheet.getRange(rowIdx, 16).setValue(now);
      uSheet.getRange(rowIdx, 17).setValue(resolvedLoginId);
    } else {
      uSheet.appendRow([
        generateId_('USR'), mProf.memberId, targetUsername, 'MEMBER', 'ACTIVE',
        hash, 'true', '0', '', '', '', '', sess.username, now, sess.username, now, resolvedLoginId
      ]);
    }

    revokeAllUserSessionsGAS_(targetUsername);
    appendActivityLog_(sess.username, 'ACCOUNTS', 'ADMIN_RESET_PASSWORD', resolvedLoginId, 'Reset temporary password for ' + resolvedLoginId, 'SUCCESS');
    appendLoginHistory_(resolvedLoginId + ' (' + targetUsername + ')', 'MEMBER', 'RESET', 'Temporary password issued by Administrator');

    return {
      ok: true,
      credentials: {
        memberId: (rowIdx !== -1 ? String(uRows[rowIdx - 1][1]) : '') || (mProf ? mProf.memberId : ''),
        memberName: mProf ? mProf.fullName : targetUsername,
        username: targetUsername,
        loginId: resolvedLoginId,
        temporaryPassword: tempPassword,
        actionType: 'PASSWORD_RESET',
      },
    };
  });
}

function apiAdminCreateMember(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var uname = String(payload.username || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  var fullName = String(payload.fullName || uname).trim();
  if (!uname || uname.length < 3) throw new Error('Username must be at least 3 alphanumeric characters.');

  return withWriteLock_(function () {
    var members = readAllMembers_();
    if (members.some(function (m) { return m.username === uname; })) {
      throw new Error('Member ' + uname + ' already exists.');
    }
    var now = new Date().toISOString();
    var memId = generateId_('MEM');
    var usrId = generateId_('USR');
    var ss = getSpreadsheet_();
    ss.getSheetByName(SHEET_NAMES.MEMBERS).appendRow([
      memId, uname, fullName, String(payload.phone || ''), String(payload.email || ''),
      String(payload.roomOrUnit || ''), 'MEMBER', 'ACTIVE', now.slice(0, 10), sess.username, now, sess.username, now,
      'ACTIVE', '', '', ''
    ]);
    ss.getSheetByName(SHEET_NAMES.USERS).appendRow([
      usrId, memId, uname, 'MEMBER', 'UNCLAIMED', '', 'true', '0', '', '', '', '', sess.username, now, sess.username, now, ''
    ]);
    ss.getSheetByName(SHEET_NAMES.PERMISSIONS).appendRow(
      [uname].concat(PERMISSION_KEYS.map(function (k) { return DEFAULT_MEMBER_PERMS[k] ? 'TRUE' : 'FALSE'; }))
    );
    appendActivityLog_(sess.username, 'MEMBERS', 'CREATE_MEMBER', memId, 'Created member ' + uname, 'SUCCESS');
    return { ok: true, memberId: memId, username: uname };
  });
}

function apiAdminIssueResetCode(token, username) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var target = String(username || '').trim().toUpperCase();
  var code = Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
  var codeHash = hashPasswordGAS_(code, 'RESET');
  var expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  return withWriteLock_(function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.USERS);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][2]).trim().toUpperCase() === target) {
        sheet.getRange(i + 1, 7).setValue('true');
        sheet.getRange(i + 1, 11).setValue(codeHash);
        sheet.getRange(i + 1, 12).setValue(expiresAt);
        appendActivityLog_(sess.username, 'USERS', 'ISSUE_RESET_CODE', target, 'Issued 15-min one-time reset code', 'SUCCESS');
        return { ok: true, resetCode: code, expiresAt: expiresAt };
      }
    }
    throw new Error('User not found.');
  });
}

function apiAdminToggleStatus(token, username, active) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var target = String(username || '').trim().toUpperCase();
  if (isMasterUsernameGAS_(target)) throw new Error('Administrator account cannot be deactivated.');

  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    var uSheet = ss.getSheetByName(SHEET_NAMES.USERS);
    var uRows = uSheet.getDataRange().getValues();
    var now = new Date().toISOString();
    var nextStatus = 'INACTIVE';
    for (var i = 1; i < uRows.length; i++) {
      if (String(uRows[i][2]).trim().toUpperCase() === target) {
        var hasHash = String(uRows[i][5]).indexOf('sha256k$') === 0;
        nextStatus = active ? (hasHash ? 'ACTIVE' : 'UNCLAIMED') : 'INACTIVE';
        uSheet.getRange(i + 1, 5).setValue(nextStatus);
        uSheet.getRange(i + 1, 15).setValue(sess.username);
        uSheet.getRange(i + 1, 16).setValue(now);
        break;
      }
    }
    var mSheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
    var mRows = mSheet.getDataRange().getValues();
    for (var j = 1; j < mRows.length; j++) {
      if (String(mRows[j][1]).trim().toUpperCase() === target) {
        mSheet.getRange(j + 1, 8).setValue(active ? 'ACTIVE' : 'INACTIVE');
        break;
      }
    }
    if (!active) revokeAllUserSessionsGAS_(target);
    appendActivityLog_(sess.username, 'MEMBERS', 'TOGGLE_STATUS', target, 'Status -> ' + nextStatus, 'SUCCESS');
    return { ok: true, status: nextStatus };
  });
}

function apiAdminSaveSettings(token, payload) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' && !sess.permissions.access_admin_settings) throw new Error('Permission denied.');
  var cur = getSettings_();
  var now = new Date().toISOString();
  var excluded = Array.isArray(payload.excludedExpenseCategories)
    ? payload.excludedExpenseCategories.join(',')
    : (cur.excludedExpenseCategories || []).join(',');
  var nextMaintenanceMode = payload.maintenanceMode !== undefined ? Boolean(payload.maintenanceMode) : cur.maintenanceMode;
  var nextMaintenanceMsg = String(payload.maintenanceMessage || cur.maintenanceMessage || '').trim() ||
    'System is undergoing scheduled maintenance by the Administrator. Please try again shortly.';

  var rows = [
    ['key', 'value', 'updatedBy', 'updatedAt'],
    ['brandName', String(payload.brandName || cur.brandName), sess.username, now],
    ['currency', 'BDT', sess.username, now],
    ['activeMonth', String(payload.activeMonth || cur.activeMonth), sess.username, now],
    ['lunchCutoffTime', String(payload.lunchCutoffTime || cur.lunchCutoffTime), sess.username, now],
    ['dinnerCutoffTime', String(payload.dinnerCutoffTime || cur.dinnerCutoffTime), sess.username, now],
    ['lockTodayAfterCutoff', String(payload.lockTodayAfterCutoff !== undefined ? Boolean(payload.lockTodayAfterCutoff) : cur.lockTodayAfterCutoff), sess.username, now],
    ['allowPastDateSchedule', String(payload.allowPastDateSchedule !== undefined ? Boolean(payload.allowPastDateSchedule) : cur.allowPastDateSchedule), sess.username, now],
    ['allowFutureDateSchedule', String(payload.allowFutureDateSchedule !== undefined ? Boolean(payload.allowFutureDateSchedule) : cur.allowFutureDateSchedule), sess.username, now],
    ['maxFutureDays', String(Number(payload.maxFutureDays) || cur.maxFutureDays), sess.username, now],
    ['sessionTtlMinutes', String(Math.max(15, Number(payload.sessionTtlMinutes) || cur.sessionTtlMinutes)), sess.username, now],
    ['maxLoginAttempts', String(Math.max(3, Number(payload.maxLoginAttempts) || cur.maxLoginAttempts)), sess.username, now],
    ['lockoutMinutes', String(Math.max(5, Number(payload.lockoutMinutes) || cur.lockoutMinutes)), sess.username, now],
    ['excludedExpenseCategories', excluded, sess.username, now],
    ['carryForwardEnabled', String(payload.carryForwardEnabled !== undefined ? Boolean(payload.carryForwardEnabled) : cur.carryForwardEnabled), sess.username, now],
    ['autoCloseEnabled', String(payload.autoCloseEnabled !== undefined ? Boolean(payload.autoCloseEnabled) : cur.autoCloseEnabled), sess.username, now],
    ['autoCloseDay', String(Math.min(28, Math.max(1, Number(payload.autoCloseDay) || cur.autoCloseDay || 1))), sess.username, now],
    ['autoCloseTime', String(payload.autoCloseTime || cur.autoCloseTime || '09:00'), sess.username, now],
    ['statementBrandName', String(payload.statementBrandName || cur.statementBrandName || 'THE MESS'), sess.username, now],
    ['statementTagline', String(payload.statementTagline || cur.statementTagline || 'MEAL 2027 · Smart Mess Management'), sess.username, now],
    ['requireTransactionApproval', String(payload.requireTransactionApproval !== undefined ? Boolean(payload.requireTransactionApproval) : cur.requireTransactionApproval), sess.username, now],
    ['autoApproveAdminEntries', String(payload.autoApproveAdminEntries !== undefined ? Boolean(payload.autoApproveAdminEntries) : cur.autoApproveAdminEntries), sess.username, now],
    ['autoBackupEnabled', String(payload.autoBackupEnabled !== undefined ? Boolean(payload.autoBackupEnabled) : cur.autoBackupEnabled), sess.username, now],
    ['autoBackupTime', String(payload.autoBackupTime || cur.autoBackupTime || '23:00'), sess.username, now],
    ['lastAutoBackupDate', cur.lastAutoBackupDate || '', sess.username, now],
    ['lastBackupAt', cur.lastBackupAt || '', sess.username, now],
    ['lastBackupStatus', cur.lastBackupStatus || 'NEVER', sess.username, now],
    ['lastBackupFileId', cur.lastBackupFileId || '', sess.username, now],
    ['dailyEmailQuota', String(Math.max(10, Number(payload.dailyEmailQuota) || cur.dailyEmailQuota || 100)), sess.username, now],
    ['maintenanceMode', String(nextMaintenanceMode), sess.username, now],
    ['maintenanceMessage', nextMaintenanceMsg, sess.username, now],
  ];

  return withWriteLock_(function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.SETTINGS);
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, 4).setValues(rows);
    appendActivityLog_(sess.username, 'SETTINGS', 'UPDATE_SETTINGS', 'SYSTEM', 'Updated system settings (Maintenance=' + nextMaintenanceMode + ', Approval=' + Boolean(payload.requireTransactionApproval) + ')', 'SUCCESS', JSON.stringify(cur), JSON.stringify(getSettings_()));
    if (nextMaintenanceMode !== cur.maintenanceMode) {
      createNotificationGAS_('ALL', 'SECURITY', nextMaintenanceMode ? 'Maintenance Mode Enabled' : 'Maintenance Mode Lifted', nextMaintenanceMode ? nextMaintenanceMsg : 'System access has been restored by the Administrator.', sess.username);
    }
    return { ok: true, settings: getSettings_() };
  });
}

function createDriveBackupInternalGAS_(actor, sourceLabel) {
  var ss = getSpreadsheet_();
  if (!ss) throw new Error('Database is not initialized.');
  var sheets = {};
  Object.keys(SHEET_NAMES).forEach(function (k) {
    var name = SHEET_NAMES[k];
    var sh = ss.getSheetByName(name);
    sheets[name] = sh ? sh.getDataRange().getValues() : [];
  });
  var now = new Date().toISOString();
  var payload = {
    format: 'THE_MESS_BACKUP_V1',
    exportedAt: now,
    exportedBy: actor || 'SYSTEM',
    spreadsheetTitle: ss.getName(),
    sheets: sheets,
  };
  var jsonStr = JSON.stringify(payload, null, 2);
  var stamp = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM-dd_HH-mm-ss');
  var fileName = 'THE_MESS_BACKUP_' + stamp + '.json';
  var root = getOrCreateDriveSubfolderGAS_(null, 'MEAL 2027');
  var backupFolder = getOrCreateDriveSubfolderGAS_(root, 'Database Backups');
  var created = backupFolder.createFile(fileName, jsonStr, MimeType.PLAIN_TEXT);

  upsertSettingKeyGAS_('lastBackupAt', now, actor);
  upsertSettingKeyGAS_('lastBackupStatus', 'OK', actor);
  upsertSettingKeyGAS_('lastBackupFileId', created.getId(), actor);
  if (sourceLabel === 'DAILY_TRIGGER') {
    upsertSettingKeyGAS_('lastAutoBackupDate', Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM-dd'), actor);
  }
  appendActivityLog_(actor || 'SYSTEM', 'BACKUP', sourceLabel === 'DAILY_TRIGGER' ? 'AUTO_DRIVE_BACKUP' : 'MANUAL_DRIVE_BACKUP', created.getId(), 'Saved JSON backup ' + fileName + ' to Drive', 'SUCCESS');

  return {
    fileId: created.getId(),
    name: created.getName(),
    createdTime: now,
    size: String(jsonStr.length),
    webViewLink: created.getUrl(),
  };
}

function apiAdminRunDriveBackup(token) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  try {
    var fileInfo = createDriveBackupInternalGAS_(sess.username, 'MANUAL');
    return { ok: true, file: fileInfo };
  } catch (err) {
    upsertSettingKeyGAS_('lastBackupStatus', 'FAILED', sess.username);
    appendSystemHealthEventGAS_('APPS_SCRIPT', 'DRIVE_BACKUP', 'ERROR', String(err && err.message ? err.message : err), null, false);
    throw err;
  }
}

function apiAdminListDriveBackups(token) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var root = getOrCreateDriveSubfolderGAS_(null, 'MEAL 2027');
  var backupFolder = getOrCreateDriveSubfolderGAS_(root, 'Database Backups');
  var it = backupFolder.getFiles();
  var out = [];
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) {
      out.push({
        fileId: f.getId(),
        name: f.getName(),
        createdTime: f.getDateCreated().toISOString(),
        size: String(f.getSize()),
        webViewLink: f.getUrl(),
      });
    }
  }
  out.sort(function (a, b) { return b.createdTime.localeCompare(a.createdTime); });
  return { ok: true, backups: out.slice(0, 30) };
}

function apiAdminRestoreDriveBackup(token, fileId) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  if (!fileId) throw new Error('Drive backup File ID is required.');
  var file = DriveApp.getFileById(String(fileId).trim());
  var raw = file.getBlob().getDataAsString();
  var parsed = JSON.parse(raw);
  if (!parsed || (parsed.format !== 'THE_MESS_BACKUP_V1' && parsed.format !== 'MRINAL_MESS_BACKUP_V1') || !parsed.sheets || !Array.isArray(parsed.sheets.USERS) || parsed.sheets.USERS.length < 2) {
    throw new Error('Backup validation failed: invalid THE_MESS_BACKUP_V1 payload or missing USERS.');
  }
  return apiAdminRestoreBackup(token, parsed);
}

function runDailyBackupTrigger() {
  var settings = getSettings_();
  if (!settings.autoBackupEnabled) return;
  var today = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM-dd');
  if (settings.lastAutoBackupDate === today) return;
  try {
    createDriveBackupInternalGAS_('AUTO_BACKUP', 'DAILY_TRIGGER');
  } catch (err) {
    upsertSettingKeyGAS_('lastBackupStatus', 'FAILED', 'AUTO_BACKUP');
    appendSystemHealthEventGAS_('APPS_SCRIPT_TRIGGER', 'DAILY_BACKUP', 'ERROR', String(err && err.message ? err.message : err), { date: today }, false);
    notifyAdminsGAS_('SECURITY', 'Daily Drive Backup Failed', String(err), 'AUTO_BACKUP');
  }
}

function installDailyBackupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runDailyBackupTrigger') {
      ScriptApp.deleteTrigger(t);
    }
  });
  var settings = getSettings_();
  var hour = Number(String(settings.autoBackupTime || '23:00').split(':')[0]);
  if (!isFinite(hour)) hour = 23;
  ScriptApp.newTrigger('runDailyBackupTrigger')
    .timeBased()
    .everyDays(1)
    .atHour(hour)
    .inTimezone('Asia/Dhaka')
    .create();
  return { ok: true };
}

function apiAdminGetSystemHealth(token) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var ss = getSpreadsheet_();
  var settings = getSettings_();
  var healthEvents = readSystemHealthEventsGAS_();
  var unresolvedErrorCount = healthEvents.filter(function (e) { return !e.resolved && e.status === 'ERROR'; }).length;

  var logSheet = ss.getSheetByName(SHEET_NAMES.EMAIL_LOG);
  var sentLast24h = 0;
  var recentFailures = [];
  var cutoff = Date.now() - 24 * 60 * 60 * 1000;
  if (logSheet && logSheet.getLastRow() > 1) {
    var lRows = logSheet.getDataRange().getValues();
    for (var i = lRows.length - 1; i >= 1; i--) {
      var st = String(lRows[i][6] || '').toUpperCase();
      var sentAt = String(lRows[i][5] || '');
      if (st === 'SENT' && sentAt && new Date(sentAt).getTime() >= cutoff) {
        sentLast24h += 1;
      } else if (st === 'FAILED' && recentFailures.length < 20) {
        recentFailures.push({
          memberName: String(lRows[i][2] || ''),
          email: String(lRows[i][3] || ''),
          errorMessage: String(lRows[i][7] || ''),
          sentAt: sentAt,
        });
      }
    }
  }

  var gasQuota = null;
  try { gasQuota = MailApp.getRemainingDailyQuota(); } catch (e) {}

  var backups = [];
  try { backups = apiAdminListDriveBackups(token).backups; } catch (e) {}

  var totalCells = 0;
  var sheetInfo = [];
  Object.keys(SHEET_NAMES).forEach(function (k) {
    var name = SHEET_NAMES[k];
    var sh = ss.getSheetByName(name);
    var exists = Boolean(sh);
    var rCount = exists ? Math.max(0, sh.getLastRow() - 1) : 0;
    var cCount = exists ? Math.max(sh.getLastColumn(), 1) : 0;
    var cells = exists ? (rCount + 1) * cCount : 0;
    totalCells += cells;
    sheetInfo.push({ name: name, exists: exists, rowCount: rCount, columnCount: cCount, cellCount: cells });
  });

  var maxCells = 10000000;
  var dailyLimit = settings.dailyEmailQuota || 100;
  return {
    ok: true,
    health: {
      maintenanceMode: Boolean(settings.maintenanceMode),
      maintenanceMessage: settings.maintenanceMessage || '',
      emailQuota: {
        dailyLimit: dailyLimit,
        sentLast24h: sentLast24h,
        remainingEstimate: gasQuota !== null ? gasQuota : Math.max(0, dailyLimit - sentLast24h),
        recentFailures: recentFailures,
      },
      backupHealth: {
        autoBackupEnabled: Boolean(settings.autoBackupEnabled),
        autoBackupTime: settings.autoBackupTime || '23:00',
        lastAutoBackupDate: settings.lastAutoBackupDate || '',
        lastBackupAt: settings.lastBackupAt || '',
        lastBackupStatus: settings.lastBackupStatus || 'NEVER',
        lastBackupFileId: settings.lastBackupFileId || '',
        driveBackupCount: backups.length,
      },
      sheetCapacity: {
        totalCells: totalCells,
        maxSpreadsheetCells: maxCells,
        utilizationPct: Number(((totalCells / maxCells) * 100).toFixed(4)),
        sheets: sheetInfo,
      },
      unresolvedErrorCount: unresolvedErrorCount,
      recentErrors: healthEvents.slice(0, 60),
    },
    driveBackups: backups,
  };
}

function apiAdminResolveHealthEvent(token, eventId) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.SYSTEM_HEALTH);
  if (!sheet || sheet.getLastRow() < 2) throw new Error('Health log not found.');
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(eventId)) {
      sheet.getRange(i + 1, 8).setValue('TRUE');
      appendActivityLog_(sess.username, 'SYSTEM_HEALTH', 'RESOLVE_EVENT', eventId, 'Resolved health incident ' + eventId, 'SUCCESS');
      return { ok: true };
    }
  }
  throw new Error('Health event ID not found.');
}

function apiAdminConfigureOpeningBalance(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var uname = String((payload && payload.username) || '').trim().toUpperCase();
  var openingDate = String((payload && payload.openingDate) || '').trim();
  var direction = String((payload && payload.direction) || 'RECEIVABLE').trim().toUpperCase();
  var amount = Number(payload && payload.amount);
  var description = String((payload && payload.description) || '').trim();
  if (!uname || !/^\d{4}-\d{2}-\d{2}$/.test(openingDate) || !isFinite(amount) || amount <= 0 || description.length < 3) {
    throw new Error('Valid username, openingDate, positive amount, and description are required.');
  }
  return withWriteLock_(function () {
    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === uname; })[0];
    if (!target) throw new Error('Member not found.');
    var existing = readAllAdjustmentsGAS_().filter(function (a) {
      return a.username === uname && a.type === 'OPENING_BALANCE' && a.status !== 'VOID';
    })[0];
    if (existing) throw new Error('Opening balance is already locked for ' + uname + '.');
    var signed = direction === 'PAYABLE' ? -Math.abs(amount) : Math.abs(amount);
    var now = new Date().toISOString();
    var id = generateId_('ADJ');
    getSpreadsheet_().getSheetByName(SHEET_NAMES.ADJUSTMENTS).appendRow([
      id, openingDate.slice(0, 7), target.memberId, uname, 'OPENING_BALANCE', signed,
      openingDate + ': ' + description, '', sess.username, now, sess.username, now, 'ACTIVE', '', '', ''
    ]);
    appendActivityLog_(sess.username, 'ADJUSTMENTS', 'CONFIGURE_OPENING_BALANCE', id, 'Opening ' + direction + ' ' + formatBDT_(Math.abs(signed)) + ' for ' + uname, 'SUCCESS');
    return { ok: true, id: id, amount: signed };
  });
}

function apiAdminUpdateMemberLifecycle(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var uname = String((payload && payload.username) || '').trim().toUpperCase();
  var action = String((payload && payload.action) || '').trim().toUpperCase();
  if (!uname || isMasterUsernameGAS_(uname) || (action !== 'SUSPEND' && action !== 'REACTIVATE')) {
    throw new Error('Valid non-admin username and action (SUSPEND or REACTIVATE) required.');
  }
  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    var members = readAllMembers_();
    var member = members.filter(function (m) { return m.username === uname; })[0];
    if (!member) throw new Error('Member not found.');
    if (member.lifecycleState === 'EXITED') throw new Error('Exited members cannot be suspended or reactivated.');
    var nextState = action === 'SUSPEND' ? 'SUSPENDED' : 'ACTIVE';
    var nextStatus = action === 'SUSPEND' ? 'INACTIVE' : 'ACTIVE';
    var now = new Date().toISOString();
    var mSheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
    mSheet.getRange(member.rowNumber, 8).setValue(nextStatus);
    mSheet.getRange(member.rowNumber, 12, 1, 3).setValues([[sess.username, now, nextState]]);
    apiAdminToggleStatus(token, uname, action === 'REACTIVATE');
    appendActivityLog_(sess.username, 'MEMBERS', action === 'SUSPEND' ? 'SUSPEND_MEMBER' : 'REACTIVATE_MEMBER', member.memberId, action + ' member ' + uname, 'SUCCESS');
    return { ok: true, lifecycleState: nextState };
  });
}

function apiAdminFinalizeMemberExit(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var uname = String((payload && payload.username) || '').trim().toUpperCase();
  var exitDate = String((payload && payload.exitDate) || '').trim();
  if (!uname || isMasterUsernameGAS_(uname) || !/^\d{4}-\d{2}-\d{2}$/.test(exitDate)) {
    throw new Error('Valid non-admin username and exitDate (YYYY-MM-DD) required.');
  }
  var dash = apiGetDashboard(token, 'ALL');
  var summary = dash.memberSummaries.filter(function (s) { return s.username === uname; })[0];
  var finalBalance = Number(((summary && summary.balance) || 0).toFixed(2));
  var settlementStatus = finalBalance > 0.01 ? 'RECEIVABLE' : (finalBalance < -0.01 ? 'PAYABLE' : 'SETTLED');
  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    var member = readAllMembers_().filter(function (m) { return m.username === uname; })[0];
    if (!member) throw new Error('Member not found.');
    var now = new Date().toISOString();
    var mSheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
    mSheet.getRange(member.rowNumber, 8).setValue('INACTIVE');
    mSheet.getRange(member.rowNumber, 12, 1, 6).setValues([[sess.username, now, 'EXITED', exitDate, String(finalBalance), settlementStatus]]);
    revokeAllUserSessionsGAS_(uname);
    appendActivityLog_(sess.username, 'MEMBERS', 'FINALIZE_MEMBER_EXIT', member.memberId, 'Finalized exit for ' + uname + ' (' + settlementStatus + ' ' + formatBDT_(finalBalance) + ')', 'SUCCESS');
    return { ok: true, lifecycleState: 'EXITED', exitDate: exitDate, finalBalance: finalBalance, settlementStatus: settlementStatus };
  });
}

function apiAdminSaveCashReconciliation(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var date = String((payload && payload.date) || '').trim();
  var physicalCash = Number(payload && payload.physicalCash);
  var explanation = String((payload && payload.explanation) || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isFinite(physicalCash) || physicalCash < 0) {
    throw new Error('Valid date (YYYY-MM-DD) and non-negative physical cash amount required.');
  }
  var deposits = readAllDeposits_().filter(function (d) { return d.approvalStatus === 'APPROVED' && d.date <= date; });
  var expenses = readAllExpenses_().filter(function (e) { return e.approvalStatus === 'APPROVED' && e.date <= date; });
  var recordedCash = Number((deposits.reduce(function (s, d) { return s + d.amount; }, 0) - expenses.reduce(function (s, e) { return s + e.amount; }, 0)).toFixed(2));
  var diff = Number((physicalCash - recordedCash).toFixed(2));
  var status = Math.abs(diff) < 0.01 ? 'MATCHED' : (diff > 0 ? 'OVERAGE' : 'SHORTAGE');
  if (Math.abs(diff) >= 0.01 && explanation.length < 5) {
    throw new Error('Provide an explanation (5+ chars) for any cash discrepancy.');
  }
  return withWriteLock_(function () {
    var id = generateId_('REC');
    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.CASH_RECONCILIATION).appendRow([
      id, date, date.slice(0, 7), recordedCash.toFixed(2), physicalCash.toFixed(2),
      diff.toFixed(2), status, explanation || 'Matched', sess.username, now, sess.username, now
    ]);
    appendActivityLog_(sess.username, 'CASH_RECONCILIATION', 'RECORD_CASH_COUNT', id, date + ' Recorded ' + formatBDT_(recordedCash) + ' Physical ' + formatBDT_(physicalCash), 'SUCCESS');
    return { ok: true, reconciliationId: id, difference: diff, status: status };
  });
}

function apiAdminCloseDailyOperations(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var date = String((payload && payload.date) || '').trim();
  var notes = String((payload && payload.notes) || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Valid YYYY-MM-DD date required.');
  return withWriteLock_(function () {
    var existing = readDailyClosingsGAS_().filter(function (c) { return c.date === date; })[0];
    if (existing) throw new Error('Daily operations for ' + date + ' are already closed.');
    var allDep = readAllDeposits_().filter(function (d) { return d.approvalStatus === 'APPROVED'; });
    var allExp = readAllExpenses_().filter(function (e) { return e.approvalStatus === 'APPROVED'; });
    var dayDep = allDep.filter(function (d) { return d.date === date; }).reduce(function (s, d) { return s + d.amount; }, 0);
    var dayExp = allExp.filter(function (e) { return e.date === date; }).reduce(function (s, e) { return s + e.amount; }, 0);
    var dayMeals = readAllMeals_().filter(function (m) { return m.date === date; });
    var lCount = dayMeals.reduce(function (s, m) { return s + m.lunch; }, 0);
    var dCount = dayMeals.reduce(function (s, m) { return s + m.dinner; }, 0);
    var cumCash = allDep.filter(function (d) { return d.date <= date; }).reduce(function (s, d) { return s + d.amount; }, 0) -
      allExp.filter(function (e) { return e.date <= date; }).reduce(function (s, e) { return s + e.amount; }, 0);
    var id = generateId_('DCL');
    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.DAILY_CLOSINGS).appendRow([
      id, date, date.slice(0, 7), dayDep.toFixed(2), dayExp.toFixed(2),
      lCount, dCount, lCount + dCount, cumCash.toFixed(2), 'CLOSED',
      notes || ('Daily close for ' + date), sess.username, now
    ]);
    appendActivityLog_(sess.username, 'DAILY_CLOSINGS', 'CLOSE_DAILY_OPERATIONS', id, 'Closed daily ops for ' + date, 'SUCCESS');
    return { ok: true, dailyClosingId: id };
  });
}

function apiSubmitDisputeGAS(token, payload) {
  var sess = requireSession_(token);
  var rType = String((payload && payload.targetRecordType) || '').trim().toUpperCase();
  var rId = String((payload && payload.targetRecordId) || '').trim();
  var delta = Number((payload && payload.requestedAmountDelta) || 0);
  var desc = String((payload && payload.description) || '').trim();
  if (!rId || desc.length < 5) throw new Error('Record ID and clear description (5+ chars) required.');
  return withWriteLock_(function () {
    var id = generateId_('DSP');
    var now = new Date().toISOString();
    var month = String((payload && payload.month) || now.slice(0, 7));
    getSpreadsheet_().getSheetByName(SHEET_NAMES.DISPUTE_REQUESTS).appendRow([
      id, month, rType || 'DEPOSIT', rId, sess.memberId, sess.username, delta.toFixed(2), desc,
      String((payload && payload.attachmentFileId) || ''), String((payload && payload.attachmentUrl) || ''),
      'PENDING', '', '', '', '', now, now
    ]);
    appendActivityLog_(sess.username, 'DISPUTES', 'SUBMIT_DISPUTE', id, sess.username + ' disputed ' + rId, 'SUCCESS');
    notifyAdminsGAS_('FINANCIAL', 'New Financial Dispute (' + sess.username + ')', desc, sess.username);
    return { ok: true, disputeId: id };
  });
}

function apiReviewDisputeGAS(token, payload) {
  var sess = requireSession_(token);
  assertMasterAdminGAS_(sess);
  var disputeId = String((payload && payload.disputeId) || '').trim();
  var decision = String((payload && payload.decision) || '').trim().toUpperCase();
  var reviewNote = String((payload && payload.reviewNote) || '').trim();
  if (!disputeId || (decision !== 'APPROVED' && decision !== 'REJECTED') || reviewNote.length < 3) {
    throw new Error('Dispute ID, decision, and reviewNote (3+ chars) required.');
  }
  return withWriteLock_(function () {
    var cur = readDisputeRequestsGAS_().filter(function (d) { return d.disputeId === disputeId; })[0];
    if (!cur) throw new Error('Dispute not found.');
    if (cur.status !== 'PENDING') throw new Error('Dispute already reviewed.');
    var adjId = '';
    if (decision === 'APPROVED') {
      var delta = payload && isFinite(Number(payload.approvedDelta)) ? Number(payload.approvedDelta) : cur.requestedAmountDelta;
      if (Math.abs(delta) >= 0.01) {
        var res = apiAddAdjustment(token, {
          month: cur.month,
          username: cur.username,
          type: 'CORRECTION',
          amount: delta,
          reason: 'Dispute ' + disputeId + ' approved: ' + reviewNote,
        });
        adjId = res.id;
      }
    }
    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.DISPUTE_REQUESTS).getRange(cur.rowNumber, 11, 1, 7).setValues([[
      decision, sess.username, now, reviewNote, adjId, cur.createdAt, now
    ]]);
    appendActivityLog_(sess.username, 'DISPUTES', decision === 'APPROVED' ? 'APPROVE_DISPUTE' : 'REJECT_DISPUTE', disputeId, decision + ' dispute ' + disputeId, 'SUCCESS');
    createNotificationGAS_(cur.username, 'FINANCIAL', 'Dispute ' + decision + ' (' + disputeId + ')', reviewNote, sess.username);
    return { ok: true, status: decision, resolutionAdjustmentId: adjId };
  });
}

function apiExportToNewGoogleSheet(token, monthFilter) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'export_reports');
  var dash = apiGetDashboard(token, monthFilter);
  var ss = SpreadsheetApp.create('THE MESS — MEAL 2027 Report Export (' + dash.selectedMonth + ')');
  var sum = ss.getSheets()[0];
  sum.setName('Member_Summary');
  var rows = [['Member', 'Opening', 'Prev Balance', 'Deposits', 'Lunch', 'Dinner', 'Meals', 'Meal Cost', 'Net Balance', 'Status']];
  dash.memberSummaries.forEach(function (m) {
    rows.push([m.username, m.openingBalance, m.previousBalance, m.totalDeposit, m.lunchCount, m.dinnerCount, m.totalMeals, m.mealCost, m.balance, m.settlementStatus]);
  });
  sum.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  return { ok: true, spreadsheetId: ss.getId(), spreadsheetUrl: ss.getUrl(), title: ss.getName() };
}

