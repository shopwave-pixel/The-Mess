/**
 * MRINAL MESS — Permissions.gs
 * 21 configurable per-member permissions with immutable MRINAL Master Admin protection.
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

function getMemberPermissions_(username) {
  var uname = String(username || '').trim().toUpperCase();
  if (uname === 'MRINAL') {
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
  if (session.role === 'MASTER_ADMIN' && session.username === 'MRINAL') return;
  if (!session.permissions || !session.permissions[key]) {
    throw new Error('Permission denied (' + key + '). Contact MRINAL.');
  }
}

function apiAdminUpdatePermissions(token, username, permMap) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' && !sess.permissions.access_admin_settings) {
    throw new Error('Admin authorization required.');
  }
  var target = String(username || '').trim().toUpperCase();
  if (target === 'MRINAL') throw new Error('MRINAL Master Admin privileges cannot be modified.');

  return withWriteLock_(function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.PERMISSIONS);
    var rows = sheet.getDataRange().getValues();
    var headers = rows[0];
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
