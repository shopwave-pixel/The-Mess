/**
 * MRINAL MESS (MEAL 2027) — Database.gs
 * Complete 18-sheet schema, LockService concurrency control, Period Lock guard,
 * unique IDs, idempotency cache, SYSTEM_HEALTH logging, Bangladesh Asia/Dhaka formatters, and audit diff logging.
 */

var SHEET_NAMES = {
  USERS: 'USERS',
  MEMBERS: 'MEMBERS',
  DEPOSITS: 'DEPOSITS',
  EXPENSES: 'EXPENSES',
  MEALS: 'MEALS',
  MEAL_STATUS: 'MEAL_STATUS',
  PERMISSIONS: 'PERMISSIONS',
  SETTINGS: 'SETTINGS',
  ACTIVITY_LOG: 'ACTIVITY_LOG',
  LOGIN_HISTORY: 'LOGIN_HISTORY',
  ADJUSTMENTS: 'ADJUSTMENTS',
  MONTHLY_CLOSINGS: 'MONTHLY_CLOSINGS',
  EMAIL_LOG: 'EMAIL_LOG',
  NOTIFICATIONS: 'NOTIFICATIONS',
  SYSTEM_HEALTH: 'SYSTEM_HEALTH',
  CASH_RECONCILIATION: 'CASH_RECONCILIATION',
  DAILY_CLOSINGS: 'DAILY_CLOSINGS',
  DISPUTE_REQUESTS: 'DISPUTE_REQUESTS',
};

var INITIAL_MEMBERS_SEED = [
  { memberId: 'MEM-001', username: 'MRINAL', fullName: 'Mrinal', role: 'MASTER_ADMIN' },
  { memberId: 'MEM-002', username: 'SALMAN', fullName: 'Salman', role: 'MEMBER' },
  { memberId: 'MEM-003', username: 'SAJIB', fullName: 'Sajib', role: 'MEMBER' },
];

var VALID_PAYMENT_METHODS_GAS = {
  CASH: 'CASH',
  BKASH: 'BKASH',
  NAGAD: 'NAGAD',
  ROCKET: 'ROCKET',
  BANK_TRANSFER: 'BANK_TRANSFER',
  OTHER: 'OTHER',
};

function withWriteLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function generateId_(prefix) {
  return prefix + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
}

function normalizePaymentMethodGAS_(raw) {
  var upper = String(raw || 'CASH').trim().toUpperCase().replace(/\s+/g, '_');
  return VALID_PAYMENT_METHODS_GAS[upper] || 'CASH';
}

function normalizeTxRefGAS_(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._:/-]/g, '')
    .slice(0, 64);
}

function checkAndClaimIdempotencyGAS_(clientRequestId, scope) {
  var reqId = String(clientRequestId || '').trim().slice(0, 80);
  if (!reqId) return null;
  var key = 'IDEMP_' + String(scope || 'TX') + '_' + reqId;
  var cache = CacheService.getScriptCache();
  var existing = cache.get(key);
  if (existing) {
    throw new Error('Duplicate request ignored (already processed: ' + existing + ').');
  }
  return key;
}

function saveIdempotencyResultGAS_(cacheKey, recordId) {
  if (!cacheKey) return;
  try {
    CacheService.getScriptCache().put(cacheKey, String(recordId || 'OK'), 3600);
  } catch (e) {}
}

function ensureAllTenSheets_(ss) {
  var now = new Date().toISOString();
  var activeMonth = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM');

  var specs = [
    {
      name: SHEET_NAMES.USERS,
      rows: [[
        'userId', 'memberId', 'username', 'role', 'status', 'passwordHash',
        'mustChangePassword', 'failedAttempts', 'lockedUntil', 'lastLoginAt',
        'resetTokenHash', 'resetExpiresAt', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt',
        'loginId'
      ]],
    },
    {
      name: SHEET_NAMES.MEMBERS,
      rows: [
        [
          'memberId', 'username', 'fullName', 'phone', 'email', 'roomOrUnit',
          'role', 'status', 'joinedAt', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt',
          'lifecycleState', 'exitDate', 'finalBalance', 'settlementStatus'
        ],
      ].concat(
        INITIAL_MEMBERS_SEED.map(function (m) {
          return [
            m.memberId, m.username, m.fullName, '', '', '',
            m.role, 'ACTIVE', now.slice(0, 10), 'SYSTEM', now, 'SYSTEM', now,
            'ACTIVE', '', '', ''
          ];
        })
      ),
    },
    {
      name: SHEET_NAMES.DEPOSITS,
      rows: [[
        'depositId', 'date', 'month', 'memberId', 'username', 'amount',
        'description', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt',
        'paymentMethod', 'transactionRef', 'receiptFileId', 'receiptUrl',
        'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote'
      ]],
    },
    {
      name: SHEET_NAMES.EXPENSES,
      rows: [[
        'expenseId', 'date', 'month', 'category', 'description', 'paidByMemberId',
        'paidByUsername', 'amount', 'note', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt',
        'paymentMethod', 'transactionRef', 'receiptFileId', 'receiptUrl',
        'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote'
      ]],
    },
    {
      name: SHEET_NAMES.MEALS,
      rows: [[
        'mealId', 'date', 'month', 'memberId', 'username', 'lunch', 'dinner',
        'totalMeals', 'note', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'
      ]],
    },
    {
      name: SHEET_NAMES.MEAL_STATUS,
      rows: [[
        'scheduleId', 'date', 'memberId', 'username', 'lunchOn', 'dinnerOn',
        'overriddenByAdmin', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'
      ]],
    },
    {
      name: SHEET_NAMES.PERMISSIONS,
      rows: [
        ['username'].concat(PERMISSION_KEYS),
        ['MRINAL'].concat(PERMISSION_KEYS.map(function () { return 'TRUE'; })),
        ['SALMAN'].concat(PERMISSION_KEYS.map(function (k) { return DEFAULT_MEMBER_PERMS[k] ? 'TRUE' : 'FALSE'; })),
        ['SAJIB'].concat(PERMISSION_KEYS.map(function (k) { return DEFAULT_MEMBER_PERMS[k] ? 'TRUE' : 'FALSE'; })),
      ],
    },
    {
      name: SHEET_NAMES.SETTINGS,
      rows: [
        ['key', 'value', 'updatedBy', 'updatedAt'],
        ['brandName', 'MRINAL MESS', 'SYSTEM', now],
        ['currency', 'BDT', 'SYSTEM', now],
        ['activeMonth', activeMonth, 'SYSTEM', now],
        ['lunchCutoffTime', '10:00', 'SYSTEM', now],
        ['dinnerCutoffTime', '16:30', 'SYSTEM', now],
        ['lockTodayAfterCutoff', 'true', 'SYSTEM', now],
        ['allowPastDateSchedule', 'false', 'SYSTEM', now],
        ['allowFutureDateSchedule', 'true', 'SYSTEM', now],
        ['maxFutureDays', '30', 'SYSTEM', now],
        ['sessionTtlMinutes', '480', 'SYSTEM', now],
        ['maxLoginAttempts', '5', 'SYSTEM', now],
        ['lockoutMinutes', '15', 'SYSTEM', now],
        ['excludedExpenseCategories', '', 'SYSTEM', now],
        ['carryForwardEnabled', 'true', 'SYSTEM', now],
        ['autoCloseEnabled', 'true', 'SYSTEM', now],
        ['autoCloseDay', '1', 'SYSTEM', now],
        ['autoCloseTime', '09:00', 'SYSTEM', now],
        ['statementBrandName', 'MEAL 2027', 'SYSTEM', now],
        ['statementTagline', 'Smart Mess Management', 'SYSTEM', now],
        ['requireTransactionApproval', 'false', 'SYSTEM', now],
        ['autoApproveAdminEntries', 'true', 'SYSTEM', now],
        ['autoBackupEnabled', 'true', 'SYSTEM', now],
        ['autoBackupTime', '23:00', 'SYSTEM', now],
        ['lastAutoBackupDate', '', 'SYSTEM', now],
        ['lastBackupAt', '', 'SYSTEM', now],
        ['lastBackupStatus', 'NEVER', 'SYSTEM', now],
        ['lastBackupFileId', '', 'SYSTEM', now],
        ['dailyEmailQuota', '100', 'SYSTEM', now],
        ['maintenanceMode', 'false', 'SYSTEM', now],
        ['maintenanceMessage', 'System is undergoing scheduled maintenance by Master Admin. Please try again shortly.', 'SYSTEM', now],
      ],
    },
    {
      name: SHEET_NAMES.ACTIVITY_LOG,
      rows: [['logId', 'timestamp', 'actor', 'module', 'action', 'recordId', 'details', 'outcome', 'oldValue', 'newValue']],
    },
    {
      name: SHEET_NAMES.LOGIN_HISTORY,
      rows: [['loginId', 'timestamp', 'username', 'role', 'outcome', 'reason', 'source']],
    },
    {
      name: SHEET_NAMES.ADJUSTMENTS,
      rows: [[
        'adjustmentId', 'month', 'memberId', 'username', 'type', 'amount', 'reason',
        'sourceClosingId', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt',
        'status', 'voidReason', 'voidedBy', 'voidedAt'
      ]],
    },
    {
      name: SHEET_NAMES.MONTHLY_CLOSINGS,
      rows: [['closingId', 'month', 'status', 'mealRate', 'totalDeposits', 'totalEligibleExpenses', 'totalExcludedExpenses', 'totalMeals', 'totalLunch', 'totalDinner', 'remainingCash', 'snapshotJson', 'closedBy', 'closedAt', 'reopenedBy', 'reopenedAt', 'reopenReason']],
    },
    {
      name: SHEET_NAMES.EMAIL_LOG,
      rows: [['CLOSING_ID', 'MEMBER_ID', 'MEMBER_NAME', 'EMAIL', 'SUBJECT', 'SENT_AT', 'STATUS', 'ERROR_MESSAGE', 'PDF_FILE_ID']],
    },
    {
      name: SHEET_NAMES.NOTIFICATIONS,
      rows: [['notificationId', 'targetUsername', 'category', 'title', 'message', 'readByJson', 'createdBy', 'createdAt']],
    },
    {
      name: SHEET_NAMES.SYSTEM_HEALTH,
      rows: [['eventId', 'timestamp', 'source', 'component', 'status', 'message', 'detailsJson', 'resolved']],
    },
    {
      name: SHEET_NAMES.CASH_RECONCILIATION,
      rows: [[
        'reconciliationId', 'date', 'month', 'recordedCash', 'physicalCash',
        'difference', 'status', 'explanation', 'countedBy', 'countedAt', 'updatedBy', 'updatedAt'
      ]],
    },
    {
      name: SHEET_NAMES.DAILY_CLOSINGS,
      rows: [[
        'dailyClosingId', 'date', 'month', 'totalDeposits', 'totalExpenses',
        'totalLunch', 'totalDinner', 'totalMeals', 'closingCashSnapshot',
        'status', 'notes', 'closedBy', 'closedAt'
      ]],
    },
    {
      name: SHEET_NAMES.DISPUTE_REQUESTS,
      rows: [[
        'disputeId', 'month', 'targetRecordType', 'targetRecordId', 'memberId',
        'username', 'requestedAmountDelta', 'description', 'attachmentFileId', 'attachmentUrl',
        'status', 'reviewedBy', 'reviewedAt', 'reviewNote', 'resolutionAdjustmentId',
        'createdAt', 'updatedAt'
      ]],
    },
  ];

  specs.forEach(function (spec) {
    var sheet = ss.getSheetByName(spec.name);
    if (!sheet) {
      sheet = ss.insertSheet(spec.name);
      sheet.getRange(1, 1, spec.rows.length, spec.rows[0].length).setValues(spec.rows);
      sheet.setFrozenRows(1);
    } else if (spec.name === SHEET_NAMES.USERS) {
      var q1 = String(sheet.getRange(1, 17).getValue() || '').trim();
      if (!q1) sheet.getRange(1, 17).setValue('loginId');
    } else if (spec.name === SHEET_NAMES.MEMBERS) {
      var n1 = String(sheet.getRange(1, 14).getValue() || '').trim();
      if (!n1) {
        sheet.getRange(1, 14, 1, 4).setValues([['lifecycleState', 'exitDate', 'finalBalance', 'settlementStatus']]);
      }
    } else if (spec.name === SHEET_NAMES.DEPOSITS) {
      if (!String(sheet.getRange(1, 12).getValue() || '').trim()) {
        sheet.getRange(1, 12, 1, 8).setValues([[
          'paymentMethod', 'transactionRef', 'receiptFileId', 'receiptUrl',
          'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote'
        ]]);
      }
    } else if (spec.name === SHEET_NAMES.EXPENSES) {
      if (!String(sheet.getRange(1, 14).getValue() || '').trim()) {
        sheet.getRange(1, 14, 1, 8).setValues([[
          'paymentMethod', 'transactionRef', 'receiptFileId', 'receiptUrl',
          'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote'
        ]]);
      }
    } else if (spec.name === SHEET_NAMES.ADJUSTMENTS) {
      if (!String(sheet.getRange(1, 13).getValue() || '').trim()) {
        sheet.getRange(1, 13, 1, 4).setValues([['status', 'voidReason', 'voidedBy', 'voidedAt']]);
      }
    } else if (spec.name === SHEET_NAMES.SETTINGS) {
      var existingRows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues() : [];
      var existingMap = {};
      existingRows.forEach(function (r) { existingMap[String(r[0] || '').trim()] = true; });
      spec.rows.slice(1).forEach(function (row) {
        if (!existingMap[row[0]]) sheet.appendRow(row);
      });
    }
  });
}

function getSettings_() {
  var activeMonth = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM');
  var defaults = {
    brandName: 'MRINAL MESS',
    currency: 'BDT',
    activeMonth: activeMonth,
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
    maintenanceMessage: 'System is undergoing scheduled maintenance by Master Admin. Please try again shortly.',
  };
  var ss = getSpreadsheet_();
  if (!ss) return defaults;
  var sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!sheet || sheet.getLastRow() < 2) return defaults;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  rows.forEach(function (r) {
    var k = String(r[0] || '').trim();
    var v = String(r[1] || '').trim();
    if (!k) return;
    if (k === 'brandName' && v) defaults.brandName = v;
    if (k === 'activeMonth' && v) defaults.activeMonth = v;
    if (k === 'lunchCutoffTime' && v) defaults.lunchCutoffTime = v;
    if (k === 'dinnerCutoffTime' && v) defaults.dinnerCutoffTime = v;
    if (k === 'lockTodayAfterCutoff' && v) defaults.lockTodayAfterCutoff = v.toLowerCase() === 'true';
    if (k === 'allowPastDateSchedule' && v) defaults.allowPastDateSchedule = v.toLowerCase() === 'true';
    if (k === 'allowFutureDateSchedule' && v) defaults.allowFutureDateSchedule = v.toLowerCase() === 'true';
    if (k === 'maxFutureDays' && v) defaults.maxFutureDays = Number(v) || 30;
    if (k === 'sessionTtlMinutes' && v) defaults.sessionTtlMinutes = Number(v) || 480;
    if (k === 'maxLoginAttempts' && v) defaults.maxLoginAttempts = Number(v) || 5;
    if (k === 'lockoutMinutes' && v) defaults.lockoutMinutes = Number(v) || 15;
    if (k === 'excludedExpenseCategories') {
      defaults.excludedExpenseCategories = v ? v.split(',').map(function (c) { return c.trim(); }).filter(Boolean) : [];
    }
    if (k === 'carryForwardEnabled' && v) defaults.carryForwardEnabled = v.toLowerCase() === 'true';
    if (k === 'autoCloseEnabled' && v) defaults.autoCloseEnabled = v.toLowerCase() === 'true';
    if (k === 'autoCloseDay' && v) defaults.autoCloseDay = Math.min(28, Math.max(1, Number(v) || 1));
    if (k === 'autoCloseTime' && v) defaults.autoCloseTime = v;
    if (k === 'statementBrandName' && v) defaults.statementBrandName = v;
    if (k === 'statementTagline' && v) defaults.statementTagline = v;
    if (k === 'requireTransactionApproval' && v) defaults.requireTransactionApproval = v.toLowerCase() === 'true';
    if (k === 'autoApproveAdminEntries' && v) defaults.autoApproveAdminEntries = v.toLowerCase() === 'true';
    if (k === 'autoBackupEnabled' && v) defaults.autoBackupEnabled = v.toLowerCase() === 'true';
    if (k === 'autoBackupTime' && v) defaults.autoBackupTime = v;
    if (k === 'lastAutoBackupDate') defaults.lastAutoBackupDate = v;
    if (k === 'lastBackupAt') defaults.lastBackupAt = v;
    if (k === 'lastBackupStatus' && v) defaults.lastBackupStatus = v;
    if (k === 'lastBackupFileId') defaults.lastBackupFileId = v;
    if (k === 'dailyEmailQuota' && v) defaults.dailyEmailQuota = Math.max(10, Number(v) || 100);
    if (k === 'maintenanceMode' && v) defaults.maintenanceMode = v.toLowerCase() === 'true';
    if (k === 'maintenanceMessage' && v) defaults.maintenanceMessage = v;
  });
  return defaults;
}

function upsertSettingKeyGAS_(key, value, actor) {
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(SHEET_NAMES.SETTINGS) : null;
  if (!sheet) return;
  var now = new Date().toISOString();
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === key) {
      sheet.getRange(i + 1, 2, 1, 3).setValues([[String(value || ''), actor || 'SYSTEM', now]]);
      return;
    }
  }
  sheet.appendRow([key, String(value || ''), actor || 'SYSTEM', now]);
}

function isMonthClosedGAS_(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) return false;
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(SHEET_NAMES.MONTHLY_CLOSINGS) : null;
  if (!sheet || sheet.getLastRow() < 2) return false;
  var rows = sheet.getDataRange().getValues();
  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][1] || '').trim() === month) {
      return String(rows[i][2] || '').trim().toUpperCase() === 'CLOSED';
    }
  }
  return false;
}

function assertMonthEditableGAS_(month) {
  if (isMonthClosedGAS_(month)) {
    throw new Error('Month ' + month + ' is closed and locked. Only MRINAL can reopen it or post an audited CORRECTION adjustment.');
  }
}

function readAllMembers_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var uname = String(r[1] || '').trim().toUpperCase();
    if (!uname) continue;
    var status = String(r[7]).trim().toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    var rawLifecycle = String(r[13] || '').trim().toUpperCase();
    var lifecycleState = uname === 'MRINAL'
      ? 'ACTIVE'
      : (rawLifecycle === 'EXITED' || rawLifecycle === 'SUSPENDED' || rawLifecycle === 'ACTIVE'
          ? rawLifecycle
          : (status === 'INACTIVE' ? 'SUSPENDED' : 'ACTIVE'));
    var fbRaw = String(r[15] || '').trim();
    var finalBalance = fbRaw !== '' && isFinite(Number(fbRaw)) ? Number(fbRaw) : null;
    var rawSettle = String(r[16] || '').trim().toUpperCase();
    var settlementStatus = (rawSettle === 'PAYABLE' || rawSettle === 'RECEIVABLE' || rawSettle === 'SETTLED') ? rawSettle : '';
    list.push({
      rowNumber: i + 1,
      memberId: String(r[0]),
      username: uname,
      fullName: String(r[2] || uname),
      phone: String(r[3] || ''),
      email: String(r[4] || ''),
      roomOrUnit: String(r[5] || ''),
      role: String(r[6]).trim().toUpperCase() === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'MEMBER',
      status: status,
      joinedAt: String(r[8] || ''),
      lifecycleState: lifecycleState,
      exitDate: String(r[14] || ''),
      finalBalance: finalBalance,
      settlementStatus: settlementStatus,
    });
  }
  return list;
}

function normalizeIsoDate_(raw) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, 'Asia/Dhaka', 'yyyy-MM-dd');
  }
  var s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function formatDhakaTimestamp_(isoOrDate) {
  var d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (isNaN(d.getTime())) return String(isoOrDate || '');
  return Utilities.formatDate(d, 'Asia/Dhaka', 'dd MMM yyyy, hh:mm a') + ' BST';
}

function appendActivityLog_(actor, moduleName, action, recordId, details, outcome, oldVal, newVal) {
  try {
    var ss = getSpreadsheet_();
    var sheet = ss ? ss.getSheetByName(SHEET_NAMES.ACTIVITY_LOG) : null;
    if (sheet) {
      sheet.appendRow([
        generateId_('LOG'),
        new Date().toISOString(),
        actor,
        moduleName,
        action,
        recordId || '',
        details,
        outcome,
        oldVal || '',
        newVal || '',
      ]);
    }
  } catch (e) {}
}

function createNotificationGAS_(targetUsername, category, title, message, actor) {
  try {
    var ss = getSpreadsheet_();
    var sheet = ss ? ss.getSheetByName(SHEET_NAMES.NOTIFICATIONS) : null;
    if (sheet) {
      sheet.appendRow([
        generateId_('NTF'),
        String(targetUsername || 'ALL').toUpperCase(),
        String(category || 'SYSTEM').toUpperCase(),
        title,
        message,
        '[]',
        actor || 'SYSTEM',
        new Date().toISOString(),
      ]);
    }
  } catch (e) {}
}

function appendLoginHistory_(username, role, outcome, reason) {
  try {
    var ss = getSpreadsheet_();
    var sheet = ss ? ss.getSheetByName(SHEET_NAMES.LOGIN_HISTORY) : null;
    if (sheet) {
      sheet.appendRow([
        generateId_('LGN'),
        new Date().toISOString(),
        username,
        role || 'MEMBER',
        outcome,
        reason || '',
        'APPS_SCRIPT',
      ]);
    }
  } catch (e) {}
}

function appendSystemHealthEventGAS_(source, component, status, message, detailsObj, resolved) {
  try {
    var ss = getSpreadsheet_();
    var sheet = ss ? ss.getSheetByName(SHEET_NAMES.SYSTEM_HEALTH) : null;
    if (!sheet && ss) {
      sheet = ss.insertSheet(SHEET_NAMES.SYSTEM_HEALTH);
      sheet.getRange(1, 1, 1, 8).setValues([['eventId', 'timestamp', 'source', 'component', 'status', 'message', 'detailsJson', 'resolved']]);
      sheet.setFrozenRows(1);
    }
    if (sheet) {
      sheet.appendRow([
        generateId_('HLT'),
        new Date().toISOString(),
        String(source || 'APPS_SCRIPT'),
        String(component || 'SYSTEM'),
        String(status || 'ERROR').toUpperCase(),
        String(message || '').slice(0, 350),
        detailsObj ? JSON.stringify(detailsObj).slice(0, 1200) : '',
        resolved ? 'TRUE' : 'FALSE',
      ]);
    }
  } catch (e) {}
}

function readSystemHealthEventsGAS_() {
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(SHEET_NAMES.SYSTEM_HEALTH) : null;
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = rows.length - 1; i >= 1; i--) {
    var r = rows[i];
    if (!r[0]) continue;
    out.push({
      rowNumber: i + 1,
      eventId: String(r[0]),
      timestamp: String(r[1] || ''),
      source: String(r[2] || 'APPS_SCRIPT'),
      component: String(r[3] || 'SYSTEM'),
      status: String(r[4] || 'ERROR').toUpperCase(),
      message: String(r[5] || ''),
      detailsJson: String(r[6] || ''),
      resolved: String(r[7] || '').toUpperCase() === 'TRUE',
    });
  }
  return out;
}

function formatBDT_(amount) {
  var safe = Number(amount) || 0;
  var neg = safe < -0.0001;
  var fixed = Math.abs(safe).toFixed(2).split('.');
  var intPart = fixed[0];
  if (intPart.length > 3) {
    var last3 = intPart.slice(-3);
    var rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    intPart = rest + ',' + last3;
  }
  return (neg ? '-' : '') + '৳' + intPart + '.' + fixed[1];
}
