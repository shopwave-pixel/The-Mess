/**
 * THE MESS — MEAL 2027 · Permissions.gs
 * 21 configurable per-member permissions with immutable Administrator (MASTER_ADMIN) protection.
 */

var PERMISSION_KEYS = [
  'view_dashboard',
  'view_all_financials',
  'view_deposits',
  'add_own_deposits',
  'edit_own_deposits',
  'edit_others_deposits',
  'delete_deposits',
  'view_expenses',
  'add_expenses',
  'edit_expenses',
  'delete_expenses',
  'view_meals',
  'add_own_meals',
  'edit_own_meals',
  'edit_others_meals',
  'delete_meals',
  'change_own_schedule',
  'view_reports',
  'export_reports',
  'manage_members',
  'access_admin_settings',
];

var DEFAULT_MEMBER_PERMS = {
  view_dashboard: true,
  view_all_financials: true,
  view_deposits: true,
  add_own_deposits: false,
  edit_own_deposits: false,
  edit_others_deposits: false,
  delete_deposits: false,
  view_expenses: true,
  add_expenses: false,
  edit_expenses: false,
  delete_expenses: false,
  view_meals: true,
  add_own_meals: false,
  edit_own_meals: false,
  edit_others_meals: false,
  delete_meals: false,
  change_own_schedule: true,
  view_reports: true,
  export_reports: false,
  manage_members: false,
  access_admin_settings: false,
};

function isMasterUsernameGAS_(username) {
  var uname = String(username || '').trim().toUpperCase();
  if (!uname) return false;
  var members = readAllMembers_();
  for (var i = 0; i < members.length; i++) {
    if (members[i].username === uname && members[i].role === 'MASTER_ADMIN') return true;
  }
  var ss = getSpreadsheet_();
  var uSheet = ss ? ss.getSheetByName(SHEET_NAMES.USERS) : null;
  if (uSheet && uSheet.getLastRow() > 1) {
    var uRows = uSheet.getRange(2, 1, uSheet.getLastRow() - 1, 4).getValues();
    for (var j = 0; j < uRows.length; j++) {
      if (String(uRows[j][2] || '').trim().toUpperCase() === uname && String(uRows[j][3] || '').trim().toUpperCase() === 'MASTER_ADMIN') {
        return true;
      }
    }
  }
  return false;
}

function getMemberPermissions_(username) {
  var uname = String(username || '').trim().toUpperCase();
  if (isMasterUsernameGAS_(uname)) {
    var adminPerms = {};
    PERMISSION_KEYS.forEach(function (k) { adminPerms[k] = true; });
    return adminPerms;
  }
  var result = {};
  PERMISSION_KEYS.forEach(function (k) { result[k] = !!DEFAULT_MEMBER_PERMS[k]; });

  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(SHEET_NAMES.PERMISSIONS) : null;
  if (!sheet || sheet.getLastRow() < 2) return result;
  var rows = sheet.getDataRange().getValues();
  var headers = rows[0];
  for (var r = 1; r < rows.length; r++) {
    if (String(rows[r][0]).trim().toUpperCase() === uname) {
      for (var c = 1; c < headers.length; c++) {
        var key = String(headers[c]).trim();
        if (key in result) {
          result[key] = String(rows[r][c]).trim().toLowerCase() === 'true';
        }
      }
      break;
    }
  }
  return result;
}

function requirePermission_(session, key) {
  if (session.role === 'MASTER_ADMIN') return;
  if (!session.permissions || !session.permissions[key]) {
    throw new Error('Permission denied (' + key + '). Contact the Administrator.');
  }
}

function apiAdminUpdatePermissions(token, username, permMap) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' && !sess.permissions.access_admin_settings) {
    throw new Error('Admin authorization required.');
  }
  var target = String(username || '').trim().toUpperCase();
  if (isMasterUsernameGAS_(target)) throw new Error('Administrator privileges cannot be modified.');

  return withWriteLock_(function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.PERMISSIONS);
    var rows = sheet.getDataRange().getValues();
    var foundRow = -1;
    for (var r = 1; r < rows.length; r++) {
      if (String(rows[r][0]).trim().toUpperCase() === target) {
        foundRow = r + 1;
        break;
      }
    }
    var rowValues = [target].concat(PERMISSION_KEYS.map(function (k) {
      return permMap[k] ? 'TRUE' : 'FALSE';
    }));
    if (foundRow > 0) {
      sheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
    } else {
      sheet.appendRow(rowValues);
    }
    appendActivityLog_(sess.username, 'PERMISSIONS', 'UPDATE_PERMISSIONS', target, 'Updated permissions for ' + target, 'SUCCESS');
    return { ok: true };
  });
}
