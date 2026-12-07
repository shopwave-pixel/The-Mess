/**
 * THE MESS — MEAL 2027 · Auth.gs
 * Salted stretched SHA-256 hashing, CacheService random sessions, login attempt protection,
 * Setup Wizard Step 2 Admin creation, mandatory first-login password rotation, and LOGIN_HISTORY auditing.
 */

function hashPasswordGAS_(password, saltHex) {
  var salt = saltHex || Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  var digest = salt + ':' + password;
  for (var i = 0; i < 1000; i++) {
    var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest, Utilities.Charset.UTF_8);
    digest = raw.map(function (b) {
      var v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
  }
  return 'sha256k$' + salt + '$' + digest;
}

function verifyPasswordGAS_(password, storedHash) {
  if (!storedHash || storedHash.indexOf('sha256k$') !== 0) return false;
  var parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  return hashPasswordGAS_(password, parts[1]) === storedHash;
}

function validatePasswordStrength_(pwd) {
  if (!pwd || pwd.length < 10) return 'Password must be at least 10 characters long.';
  if (!/[A-Z]/.test(pwd)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(pwd)) return 'Password must include at least one lowercase letter.';
  if (!/\d/.test(pwd)) return 'Password must include at least one number.';
  return null;
}

function normalizeLoginIdGAS_(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

function generateUniqueLoginIdGAS_(baseName, existingLoginIds) {
  var cleaned = String(baseName || 'MEMBER')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12) || 'MEMBER';
  var num = 1;
  while (num < 10000) {
    var suffix = ('000' + num).slice(-3);
    var candidate = cleaned + suffix;
    if (!existingLoginIds[candidate]) {
      return candidate;
    }
    num += 1;
  }
  return cleaned + Date.now().toString().slice(-4);
}

function generateStrongTempPasswordGAS_(length) {
  var len = Math.max(10, length || 12);
  var upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  var lower = 'abcdefghijkmnopqrstuvwxyz';
  var digits = '23456789';
  var symbols = '@#$%&*!?';
  var all = upper + lower + digits + symbols;
  var chars = [
    upper.charAt(Math.floor(Math.random() * upper.length)),
    lower.charAt(Math.floor(Math.random() * lower.length)),
    digits.charAt(Math.floor(Math.random() * digits.length)),
    symbols.charAt(Math.floor(Math.random() * symbols.length)),
  ];
  while (chars.length < len) {
    chars.push(all.charAt(Math.floor(Math.random() * all.length)));
  }
  for (var i = chars.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function revokeAllUserSessionsGAS_(username) {
  var uname = String(username || '').trim().toUpperCase();
  if (!uname) return;
  var cache = CacheService.getScriptCache();
  var latestIssued = Number(cache.get('MESS_LATEST_IAT_' + uname) || 0);
  var prevRevoked = Number(cache.get('MESS_REVOKED_' + uname) || 0);
  var cutoff = Math.max(Date.now(), latestIssued, prevRevoked);
  cache.put('MESS_REVOKED_' + uname, String(cutoff), 21600);
}

function createSession_(userObj, ttlMinutes) {
  var token = Utilities.getUuid() + '-' + Utilities.getUuid();
  var cache = CacheService.getScriptCache();
  var uname = String(userObj.username || '').trim().toUpperCase();
  var revokedCutoff = uname ? Number(cache.get('MESS_REVOKED_' + uname) || 0) : 0;
  var latestIssued = uname ? Number(cache.get('MESS_LATEST_IAT_' + uname) || 0) : 0;
  var now = Math.max(Date.now(), revokedCutoff + 1, latestIssued + 1);
  if (uname) {
    cache.put('MESS_LATEST_IAT_' + uname, String(now), 21600);
  }
  var expiresAt = Date.now() + Math.max(15, ttlMinutes) * 60 * 1000;
  var payload = JSON.stringify({
    userId: userObj.userId,
    memberId: userObj.memberId,
    loginId: userObj.loginId || userObj.username,
    username: userObj.username,
    role: userObj.role,
    issuedAt: now,
    expiresAt: expiresAt,
  });
  cache.put('MESS_SESS_' + token, payload, Math.min(21600, Math.max(300, ttlMinutes * 60)));
  return { token: token, expiresAt: expiresAt };
}

function requireSession_(token, allowDuringRotation) {
  if (!token) throw new Error('Session missing. Please sign in.');
  var raw = CacheService.getScriptCache().get('MESS_SESS_' + token);
  if (!raw) throw new Error('Session expired or invalid. Please sign in again.');
  var sess = JSON.parse(raw);
  if (Date.now() > sess.expiresAt) {
    CacheService.getScriptCache().remove('MESS_SESS_' + token);
    throw new Error('Session expired. Please sign in again.');
  }

  var revokedRaw = CacheService.getScriptCache().get('MESS_REVOKED_' + sess.username);
  if (revokedRaw && Number(sess.issuedAt || 0) <= Number(revokedRaw)) {
    CacheService.getScriptCache().remove('MESS_SESS_' + token);
    throw new Error('Session expired or revoked. Please sign in again.');
  }

  var ss = getSpreadsheet_();
  if (!ss) throw new Error('Database is not initialized.');
  var usersRows = ss.getSheetByName(SHEET_NAMES.USERS).getDataRange().getValues();
  for (var i = 1; i < usersRows.length; i++) {
    if (String(usersRows[i][2]).trim().toUpperCase() === sess.username) {
      var role = String(usersRows[i][3] || '').trim().toUpperCase() === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'MEMBER';
      var status = String(usersRows[i][4]).trim().toUpperCase();
      if (role !== 'MASTER_ADMIN' && (status === 'INACTIVE' || status === 'LOCKED')) {
        throw new Error('Account is inactive or locked.');
      }
      var sessMember = readAllMembers_().filter(function (m) { return m.username === sess.username; })[0];
      if (sessMember && role !== 'MASTER_ADMIN') {
        if (sessMember.lifecycleState === 'EXITED') {
          throw new Error('Member account is archived after mess exit. Historical records are preserved.');
        }
        if (sessMember.lifecycleState === 'SUSPENDED') {
          throw new Error('Member account is temporarily suspended. Contact the Administrator.');
        }
      }
      sess.role = role;
      sess.mustChangePassword = String(usersRows[i][6]).trim().toLowerCase() === 'true';
      if (sess.mustChangePassword && !allowDuringRotation) {
        throw new Error('Password change required on first login before accessing workspace data.');
      }
      sess.loginId = normalizeLoginIdGAS_(usersRows[i][16]) || sess.username;
      sess.permissions = getMemberPermissions_(sess.username);
      var curSettings = getSettings_();
      if (curSettings.maintenanceMode && role !== 'MASTER_ADMIN') {
        throw new Error(curSettings.maintenanceMessage || 'System is undergoing scheduled maintenance by the Administrator. Please try again shortly.');
      }
      return sess;
    }
  }
  throw new Error('User record not found.');
}

/**
 * Setup Wizard Step 2: Create the Administrator account (Member (Admin) · Administrator).
 * Forces MUST_CHANGE_PASSWORD = true for first login, locks once complete, and returns ready state for Step 3.
 */
function apiSetupAdminAccount(payload) {
  var ss = getSpreadsheet_();
  if (!ss) {
    throw new Error('Please complete Step 1 (Create Database) before creating the Admin account.');
  }
  var adminDisplayName = String((payload && (payload.adminDisplayName || payload.fullName)) || '').trim().slice(0, 80);
  var loginId = normalizeLoginIdGAS_((payload && payload.loginId) || '');
  var password = String((payload && (payload.password || payload.adminPassword)) || '');
  var confirmPassword = payload && payload.confirmPassword !== undefined ? String(payload.confirmPassword) : password;

  if (!adminDisplayName || adminDisplayName.length < 2) {
    throw new Error('Admin Display Name is required (at least 2 characters).');
  }
  if (!loginId || loginId.length < 4) {
    throw new Error('Admin Login ID must be at least 4 alphanumeric characters (e.g., ADMIN001).');
  }
  if (password !== confirmPassword) {
    throw new Error('Password and Confirm Password do not match.');
  }
  var pwdErr = validatePasswordStrength_(password);
  if (pwdErr) throw new Error(pwdErr);

  return withWriteLock_(function () {
    ensureAllTenSheets_(ss);
    var uSheet = ss.getSheetByName(SHEET_NAMES.USERS);
    var mSheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
    var pSheet = ss.getSheetByName(SHEET_NAMES.PERMISSIONS);
    var uRows = uSheet.getDataRange().getValues();
    for (var i = 1; i < uRows.length; i++) {
      if (String(uRows[i][3]).trim().toUpperCase() === 'MASTER_ADMIN' && String(uRows[i][5]).indexOf('sha256k$') === 0) {
        throw new Error('Administrator account is already configured. Setup Wizard is locked.');
      }
    }

    var now = new Date().toISOString();
    var adminUsername = loginId.replace(/[^A-Z0-9_]/g, '') || 'ADMIN';
    var adminHash = hashPasswordGAS_(password);

    mSheet.appendRow([
      'MEM-001', adminUsername, adminDisplayName, '', '', '',
      'MASTER_ADMIN', 'ACTIVE', now.slice(0, 10), 'SYSTEM', now, adminUsername, now,
      'ACTIVE', '', '', ''
    ]);
    uSheet.appendRow([
      'USR-001', 'MEM-001', adminUsername, 'MASTER_ADMIN', 'ACTIVE', adminHash,
      'true', '0', '', '', '', '', 'SYSTEM', now, adminUsername, now, loginId
    ]);
    pSheet.appendRow([adminUsername].concat(PERMISSION_KEYS.map(function () { return 'TRUE'; })));

    appendActivityLog_(
      adminUsername,
      'SYSTEM',
      'INITIALIZE_ADMIN',
      loginId,
      'Initialized Administrator account (' + adminDisplayName + ' · ' + loginId + ') with MUST_CHANGE_PASSWORD=TRUE',
      'SUCCESS'
    );

    return {
      ok: true,
      adminDisplayName: adminDisplayName,
      loginId: loginId,
      mustChangePassword: true,
    };
  });
}

function apiLogin(loginIdInput, password) {
  var rawInput = String(loginIdInput || '').trim();
  if (!rawInput || !password) throw new Error('Login ID and password are required.');
  if (rawInput.indexOf('@') !== -1) {
    throw new Error('Sign in using your assigned Login ID, not your email address.');
  }
  var loginId = normalizeLoginIdGAS_(rawInput);
  if (!loginId) throw new Error('Enter a valid Login ID.');

  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    if (!ss) throw new Error('Database not initialized yet.');
    var settings = getSettings_();
    var sheet = ss.getSheetByName(SHEET_NAMES.USERS);
    var rows = sheet.getDataRange().getValues();
    var rowIdx = -1;
    for (var i = 1; i < rows.length; i++) {
      var rowLoginId = normalizeLoginIdGAS_(rows[i][16]);
      var rowUsername = String(rows[i][2]).trim().toUpperCase();
      if ((rowLoginId && rowLoginId === loginId) || (!rowLoginId && rowUsername === loginId)) {
        rowIdx = i + 1;
        break;
      }
    }
    if (rowIdx === -1) {
      appendLoginHistory_(loginId, 'UNKNOWN', 'DENIED', 'Unknown Login ID');
      throw new Error('Invalid Login ID or password.');
    }

    var rec = rows[rowIdx - 1];
    var userId = String(rec[0]);
    var memberId = String(rec[1]);
    var uname = String(rec[2]).trim().toUpperCase();
    var resolvedLoginId = normalizeLoginIdGAS_(rec[16]) || uname;
    var role = String(rec[3]).trim().toUpperCase() === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'MEMBER';
    var status = String(rec[4]).trim().toUpperCase();
    var storedHash = String(rec[5]).trim();
    var mustChange = String(rec[6]).trim().toLowerCase() === 'true';
    var fails = Number(rec[7]) || 0;
    var lockedUntil = String(rec[8] || '').trim();

    if (settings.maintenanceMode && role !== 'MASTER_ADMIN') {
      appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'DENIED', 'Maintenance mode active');
      throw new Error(settings.maintenanceMessage || 'System is undergoing scheduled maintenance by the Administrator. Please try again shortly.');
    }

    var loginMembers = readAllMembers_();
    var loginMember = loginMembers.filter(function (m) { return m.username === uname; })[0];
    if (loginMember && role !== 'MASTER_ADMIN') {
      if (loginMember.lifecycleState === 'EXITED') {
        appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'DENIED', 'Member exited (' + (loginMember.exitDate || 'archived') + ')');
        throw new Error('This membership ended on ' + (loginMember.exitDate || 'exit') + '. Historical records remain preserved, and sign-in is disabled.');
      }
      if (loginMember.lifecycleState === 'SUSPENDED') {
        appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'DENIED', 'Membership suspended');
        throw new Error('This account is temporarily suspended. Contact the Administrator.');
      }
    }

    if (!storedHash) {
      appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'DENIED', 'Account credentials not provisioned yet');
      throw new Error('This account has not been activated yet. Contact the Administrator.');
    }
    if (role !== 'MASTER_ADMIN' && status === 'INACTIVE') {
      appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'DENIED', 'Account disabled');
      throw new Error('This account is disabled. Contact the Administrator.');
    }
    if (lockedUntil && new Date(lockedUntil).getTime() > Date.now()) {
      appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'LOCKED', 'Locked window active');
      throw new Error('Account temporarily locked due to failed login attempts.');
    }

    if (!verifyPasswordGAS_(password, storedHash)) {
      fails += 1;
      var locked = fails >= settings.maxLoginAttempts;
      var nextLock = locked ? new Date(Date.now() + settings.lockoutMinutes * 60 * 1000).toISOString() : '';
      sheet.getRange(rowIdx, 5).setValue(locked && role !== 'MASTER_ADMIN' ? 'LOCKED' : 'ACTIVE');
      sheet.getRange(rowIdx, 8).setValue(fails);
      sheet.getRange(rowIdx, 9).setValue(nextLock);
      appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, locked ? 'LOCKED' : 'DENIED', 'Failed password attempt #' + fails);
      throw new Error(locked ? 'Account locked due to multiple failed attempts.' : 'Invalid Login ID or password.');
    }

    var now = new Date().toISOString();
    sheet.getRange(rowIdx, 5).setValue('ACTIVE');
    sheet.getRange(rowIdx, 8).setValue(0);
    sheet.getRange(rowIdx, 9).setValue('');
    sheet.getRange(rowIdx, 10).setValue(now);
    sheet.getRange(rowIdx, 15).setValue(uname);
    sheet.getRange(rowIdx, 16).setValue(now);

    appendLoginHistory_(resolvedLoginId + ' (' + uname + ')', role, 'SUCCESS', mustChange ? 'Authenticated — password update required' : 'Signed in');
    appendActivityLog_(uname, 'AUTH', 'LOGIN', resolvedLoginId, 'Signed in via Login ID ' + resolvedLoginId, 'SUCCESS');

    var members = readAllMembers_();
    var mProf = members.filter(function (m) { return m.username === uname; })[0];
    var sess = createSession_({ userId: userId, memberId: memberId, loginId: resolvedLoginId, username: uname, role: role }, settings.sessionTtlMinutes);

    return {
      ok: true,
      token: sess.token,
      user: {
        userId: userId,
        memberId: memberId,
        loginId: resolvedLoginId,
        username: uname,
        fullName: mProf ? mProf.fullName : uname,
        role: role,
        mustChangePassword: mustChange,
        permissions: getMemberPermissions_(uname),
        expiresAt: sess.expiresAt,
      },
    };
  });
}

function apiLogout(token) {
  if (token) {
    try {
      var sess = requireSession_(token, true);
      appendLoginHistory_(sess.loginId + ' (' + sess.username + ')', sess.role, 'LOGOUT', 'User signed out');
    } catch (e) {}
    CacheService.getScriptCache().remove('MESS_SESS_' + token);
  }
  return { ok: true };
}

function apiChangeOwnPassword(token, currentPassword, newPassword, confirmPassword) {
  var sess = requireSession_(token, true);
  if (confirmPassword !== undefined && String(newPassword || '') !== String(confirmPassword || '')) {
    throw new Error('New password and Confirm Password do not match.');
  }
  var err = validatePasswordStrength_(newPassword);
  if (err) throw new Error(err);

  return withWriteLock_(function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.USERS);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][2]).trim().toUpperCase() === sess.username) {
        var rowRole = String(rows[i][3] || '').trim().toUpperCase();
        var rowStatus = String(rows[i][4] || '').trim().toUpperCase();
        var rowLockedUntil = String(rows[i][8] || '').trim();
        if (rowRole !== 'MASTER_ADMIN' && rowStatus === 'INACTIVE') {
          throw new Error('This account is disabled. Contact the Administrator.');
        }
        if (rowLockedUntil && new Date(rowLockedUntil).getTime() > Date.now()) {
          throw new Error('Account is temporarily locked.');
        }
        if (!verifyPasswordGAS_(currentPassword, String(rows[i][5]))) {
          throw new Error('Current password is incorrect.');
        }
        if (newPassword === currentPassword) {
          throw new Error('New password must be different from your current password.');
        }
        var wasMustChange = String(rows[i][6]).trim().toLowerCase() === 'true';
        var now = new Date().toISOString();
        sheet.getRange(i + 1, 6).setValue(hashPasswordGAS_(newPassword));
        sheet.getRange(i + 1, 7).setValue('false');
        sheet.getRange(i + 1, 15).setValue(sess.username);
        sheet.getRange(i + 1, 16).setValue(now);

        revokeAllUserSessionsGAS_(sess.username);
        var settings = getSettings_();
        var fresh = createSession_(sess, settings.sessionTtlMinutes);

        appendActivityLog_(
          sess.username,
          'AUTH',
          wasMustChange ? 'FIRST_LOGIN_PASSWORD_CHANGE' : 'CHANGE_PASSWORD',
          sess.loginId,
          wasMustChange ? 'Completed mandatory first-login password setup' : 'Updated personal password',
          'SUCCESS'
        );
        return { ok: true, token: fresh.token, expiresAt: fresh.expiresAt };
      }
    }
    throw new Error('Account not found.');
  });
}

function apiResetPasswordWithCode(loginIdInput, resetCode, newPassword) {
  var identifier = normalizeLoginIdGAS_(loginIdInput);
  var err = validatePasswordStrength_(newPassword);
  if (err) throw new Error(err);

  return withWriteLock_(function () {
    var ss = getSpreadsheet_();
    if (!ss) throw new Error('Database not initialized.');
    var sheet = ss.getSheetByName(SHEET_NAMES.USERS);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      var rowLoginId = normalizeLoginIdGAS_(rows[i][16]);
      var rowUsername = String(rows[i][2]).trim().toUpperCase();
      if (rowLoginId === identifier || rowUsername === identifier) {
        var tokenHash = String(rows[i][10] || '').trim();
        var expiresAt = String(rows[i][11] || '').trim();
        if (!tokenHash || !expiresAt || new Date(expiresAt).getTime() < Date.now()) {
          throw new Error('Reset code missing or expired. Contact the Administrator.');
        }
        var candidate = hashPasswordGAS_(String(resetCode || '').trim().toUpperCase(), 'RESET');
        if (candidate !== tokenHash) {
          appendLoginHistory_(rowUsername, String(rows[i][3]), 'DENIED', 'Invalid reset code');
          throw new Error('Invalid one-time code.');
        }
        var now = new Date().toISOString();
        sheet.getRange(i + 1, 5).setValue('ACTIVE');
        sheet.getRange(i + 1, 6).setValue(hashPasswordGAS_(newPassword));
        sheet.getRange(i + 1, 7).setValue('false');
        sheet.getRange(i + 1, 8).setValue(0);
        sheet.getRange(i + 1, 9).setValue('');
        sheet.getRange(i + 1, 11).setValue('');
        sheet.getRange(i + 1, 12).setValue('');
        sheet.getRange(i + 1, 15).setValue(rowUsername);
        sheet.getRange(i + 1, 16).setValue(now);
        revokeAllUserSessionsGAS_(rowUsername);
        appendLoginHistory_(rowUsername, String(rows[i][3]), 'RESET', 'Password set via one-time code');
        appendActivityLog_(rowUsername, 'AUTH', 'PASSWORD_RESET', String(rows[i][0]), 'Account activated/reset', 'SUCCESS');
        return { ok: true, message: 'Password configured. You may now sign in.' };
      }
    }
    throw new Error('Account not found.');
  });
}
