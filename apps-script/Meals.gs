/**
 * THE MESS — MEAL 2027 · Meals.gs
 * Strict LUNCH + DINNER ONLY (never breakfast).
 * MEALS stores actual consumption (0/1, duplicate-prevented per member+date).
 * MEAL_STATUS stores independent ON/OFF schedules with cut-off enforcement & Admin override.
 */

function readAllMeals_() {
  var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.MEALS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var date = normalizeIsoDate_(r[1]);
    var uname = String(r[4] || '').trim().toUpperCase();
    if (!date || !uname) continue;
    var lunch = Number(r[5]) === 1 ? 1 : 0;
    var dinner = Number(r[6]) === 1 ? 1 : 0;
    out.push({
      id: String(r[0]),
      rowNumber: i + 1,
      date: date,
      month: String(r[2] || date.slice(0, 7)),
      memberId: String(r[3] || ''),
      username: uname,
      lunch: lunch,
      dinner: dinner,
      totalMeals: lunch + dinner,
      note: String(r[8] || ''),
      createdBy: String(r[9] || ''),
      createdAt: String(r[10] || ''),
      updatedBy: String(r[11] || ''),
      updatedAt: String(r[12] || ''),
    });
  }
  return out;
}

function readAllSchedules_() {
  var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.MEAL_STATUS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var date = normalizeIsoDate_(r[1]);
    var uname = String(r[3] || '').trim().toUpperCase();
    if (!date || !uname) continue;
    out.push({
      id: String(r[0]),
      rowNumber: i + 1,
      date: date,
      memberId: String(r[2] || ''),
      username: uname,
      lunchOn: String(r[4]).trim().toUpperCase() === 'TRUE' || String(r[4]).trim().toUpperCase() === 'ON',
      dinnerOn: String(r[5]).trim().toUpperCase() === 'TRUE' || String(r[5]).trim().toUpperCase() === 'ON',
      overriddenByAdmin: String(r[6]).trim().toUpperCase() === 'TRUE',
      createdBy: String(r[7] || ''),
      createdAt: String(r[8] || ''),
      updatedBy: String(r[9] || ''),
      updatedAt: String(r[10] || ''),
    });
  }
  return out;
}

function apiSaveActualMeal(token, payload) {
  var sess = requireSession_(token);
  var idemKey = checkAndClaimIdempotencyGAS_(payload && payload.clientRequestId, 'MEAL');
  var date = String(payload.date || '').trim();
  var uname = String(payload.username || '').trim().toUpperCase();
  var lunch = Number(payload.lunch);
  var dinner = Number(payload.dinner);
  var note = String(payload.note || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !uname) throw new Error('Valid date and member required.');
  if ((lunch !== 0 && lunch !== 1) || (dinner !== 0 && dinner !== 1)) {
    throw new Error('Lunch and Dinner counts must strictly be 0 or 1.');
  }

  return withWriteLock_(function () {
    assertMonthEditableGAS_(date.slice(0, 7));
    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === uname; })[0];
    if (!target) throw new Error('Member not found.');

    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.MEALS);
    var rows = sheet.getDataRange().getValues();
    var existingRow = -1;
    for (var i = 1; i < rows.length; i++) {
      if (normalizeIsoDate_(rows[i][1]) === date && String(rows[i][4]).trim().toUpperCase() === uname) {
        existingRow = i + 1;
        break;
      }
    }

    var isEdit = existingRow > 0;
    if (sess.role !== 'MASTER_ADMIN') {
      if (uname === sess.username) {
        requirePermission_(sess, isEdit ? 'edit_own_meals' : 'add_own_meals');
      } else {
        requirePermission_(sess, 'edit_others_meals');
      }
    }

    var now = new Date().toISOString();
    var total = lunch + dinner;
    if (isEdit) {
      var mealId = String(rows[existingRow - 1][0]);
      sheet.getRange(existingRow, 6, 1, 8).setValues([[
        lunch, dinner, total, note, rows[existingRow - 1][9], rows[existingRow - 1][10], sess.username, now
      ]]);
      saveIdempotencyResultGAS_(idemKey, mealId);
      appendActivityLog_(sess.username, 'MEALS', 'EDIT_MEAL', mealId, uname + ' ' + date + ': Lunch=' + lunch + ', Dinner=' + dinner, 'SUCCESS');
      return { ok: true, id: mealId };
    } else {
      var id = generateId_('MEAL');
      sheet.appendRow([
        id, date, date.slice(0, 7), target.memberId, uname, lunch, dinner, total, note, sess.username, now, sess.username, now
      ]);
      saveIdempotencyResultGAS_(idemKey, id);
      appendActivityLog_(sess.username, 'MEALS', 'ADD_MEAL', id, uname + ' ' + date + ': Lunch=' + lunch + ', Dinner=' + dinner, 'SUCCESS');
      return { ok: true, id: id };
    }
  });
}

function apiDeleteActualMeal(token, mealId) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'delete_meals');

  return withWriteLock_(function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.MEALS);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === String(mealId)) {
        assertMonthEditableGAS_(String(rows[i][2] || ''));
        var info = rows[i][4] + ' ' + normalizeIsoDate_(rows[i][1]);
        sheet.deleteRow(i + 1);
        appendActivityLog_(sess.username, 'MEALS', 'DELETE_MEAL', mealId, 'Deleted meal record for ' + info, 'SUCCESS');
        return { ok: true };
      }
    }
    throw new Error('Meal record not found.');
  });
}

function apiUpdateMealSchedule(token, payload) {
  var sess = requireSession_(token);
  var date = String(payload.date || '').trim();
  var uname = String(payload.username || '').trim().toUpperCase();
  var lunchOn = Boolean(payload.lunchOn);
  var dinnerOn = Boolean(payload.dinnerOn);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !uname) throw new Error('Valid date and member required.');

  return withWriteLock_(function () {
    assertMonthEditableGAS_(date.slice(0, 7));
    var settings = getSettings_();
    var isAdmin = sess.role === 'MASTER_ADMIN';
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.MEAL_STATUS);
    var rows = sheet.getDataRange().getValues();
    var existingRow = -1;
    for (var i = 1; i < rows.length; i++) {
      if (normalizeIsoDate_(rows[i][1]) === date && String(rows[i][3]).trim().toUpperCase() === uname) {
        existingRow = i + 1;
        break;
      }
    }

    if (!isAdmin) {
      requirePermission_(sess, 'change_own_schedule');
      if (uname !== sess.username) throw new Error('Members cannot modify another member’s schedule.');
      var today = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM-dd');
      var nowHHMM = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'HH:mm');
      if (date < today && !settings.allowPastDateSchedule) {
        throw new Error('Past-date schedule changes require Administrator override.');
      }
      if (date > today && !settings.allowFutureDateSchedule) {
        throw new Error('Future-date meal scheduling is currently disabled by Admin.');
      }
      if (date === today && settings.lockTodayAfterCutoff) {
        var prevLunch = existingRow > 0 ? String(rows[existingRow - 1][4]).toUpperCase() === 'TRUE' : false;
        var prevDinner = existingRow > 0 ? String(rows[existingRow - 1][5]).toUpperCase() === 'TRUE' : false;
        if (nowHHMM >= settings.lunchCutoffTime && lunchOn !== prevLunch) {
          throw new Error('Today’s Lunch schedule locked after ' + settings.lunchCutoffTime + '.');
        }
        if (nowHHMM >= settings.dinnerCutoffTime && dinnerOn !== prevDinner) {
          throw new Error('Today’s Dinner schedule locked after ' + settings.dinnerCutoffTime + '.');
        }
      }
    }

    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === uname; })[0];
    if (!target) throw new Error('Member not found.');

    var now = new Date().toISOString();
    var overridden = isAdmin && uname !== sess.username ? 'TRUE' : 'FALSE';
    var resultId = '';
    if (existingRow > 0) {
      resultId = String(rows[existingRow - 1][0]);
      sheet.getRange(existingRow, 5, 1, 7).setValues([[
        lunchOn ? 'TRUE' : 'FALSE',
        dinnerOn ? 'TRUE' : 'FALSE',
        overridden,
        rows[existingRow - 1][7],
        rows[existingRow - 1][8],
        sess.username,
        now,
      ]]);
      appendActivityLog_(sess.username, 'MEAL_STATUS', overridden === 'TRUE' ? 'ADMIN_OVERRIDE_SCHEDULE' : 'UPDATE_SCHEDULE', resultId, uname + ' ' + date + ': Lunch=' + (lunchOn ? 'ON' : 'OFF') + ', Dinner=' + (dinnerOn ? 'ON' : 'OFF'), 'SUCCESS');
    } else {
      resultId = generateId_('SCH');
      sheet.appendRow([
        resultId, date, target.memberId, uname,
        lunchOn ? 'TRUE' : 'FALSE', dinnerOn ? 'TRUE' : 'FALSE',
        overridden, sess.username, now, sess.username, now
      ]);
      appendActivityLog_(sess.username, 'MEAL_STATUS', overridden === 'TRUE' ? 'ADMIN_OVERRIDE_SCHEDULE' : 'CREATE_SCHEDULE', resultId, uname + ' ' + date + ': Lunch=' + (lunchOn ? 'ON' : 'OFF') + ', Dinner=' + (dinnerOn ? 'ON' : 'OFF'), 'SUCCESS');
    }

    if (overridden === 'TRUE') {
      createNotificationGAS_(uname, 'MEAL_REMINDER', 'Meal Schedule Overridden by Admin', sess.username + ' updated your ' + date + ' schedule: Lunch ' + (lunchOn ? 'ON' : 'OFF') + ', Dinner ' + (dinnerOn ? 'ON' : 'OFF') + '.', sess.username);
    }
    return { ok: true, id: resultId };
  });
}
