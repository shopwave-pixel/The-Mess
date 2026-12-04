/**
 * MRINAL MESS — Dashboard.gs
 * Computes KPIs strictly from APPROVED deposits/expenses and ACTIVE adjustments,
 * tracks pendingSummary/pendingApprovalsCount, carry-forward balances with closed-month CORRECTIONs,
 * member activity logs, Lunch/Dinner counts, and Today's Meal Overview.
 */

function readAllAdjustmentsGAS_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.ADJUSTMENTS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    var st = String(r[12] || 'ACTIVE').trim().toUpperCase();
    out.push({
      id: String(r[0]),
      rowNumber: i + 1,
      month: String(r[1] || '').trim(),
      memberId: String(r[2] || ''),
      username: String(r[3] || '').trim().toUpperCase(),
      type: String(r[4] || 'CORRECTION').toUpperCase(),
      amount: Number(r[5]) || 0,
      reason: String(r[6] || ''),
      sourceClosingId: String(r[7] || ''),
      createdBy: String(r[8] || ''),
      createdAt: String(r[9] || ''),
      updatedBy: String(r[10] || ''),
      updatedAt: String(r[11] || ''),
      status: st === 'VOID' ? 'VOID' : 'ACTIVE',
      voidReason: String(r[13] || ''),
      voidedBy: String(r[14] || ''),
      voidedAt: String(r[15] || ''),
    });
  }
  return out;
}

function readAllClosingsGAS_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.MONTHLY_CLOSINGS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    out.push({
      closingId: String(r[0]),
      rowNumber: i + 1,
      month: String(r[1] || '').trim(),
      status: String(r[2] || '').toUpperCase() === 'REOPENED' ? 'REOPENED' : 'CLOSED',
      mealRate: Number(r[3]) || 0,
      totalDeposits: Number(r[4]) || 0,
      totalEligibleExpenses: Number(r[5]) || 0,
      totalExcludedExpenses: Number(r[6]) || 0,
      totalMeals: Number(r[7]) || 0,
      totalLunch: Number(r[8]) || 0,
      totalDinner: Number(r[9]) || 0,
      remainingCash: Number(r[10]) || 0,
      snapshotJson: String(r[11] || '[]'),
      reopenedBy: String(r[14] || ''),
      reopenedAt: String(r[15] || ''),
      reopenReason: String(r[16] || ''),
    });
  }
  return out;
}

function readCashReconciliationsGAS_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.CASH_RECONCILIATION);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    var st = String(r[6] || 'MATCHED').trim().toUpperCase();
    out.push({
      reconciliationId: String(r[0]),
      rowNumber: i + 1,
      date: normalizeIsoDate_(r[1]) || String(r[1] || ''),
      month: String(r[2] || '').trim(),
      recordedCash: Number(r[3]) || 0,
      physicalCash: Number(r[4]) || 0,
      difference: Number(r[5]) || 0,
      status: st === 'OVERAGE' || st === 'SHORTAGE' ? st : 'MATCHED',
      explanation: String(r[7] || ''),
      countedBy: String(r[8] || ''),
      countedAt: String(r[9] || ''),
      updatedBy: String(r[10] || ''),
      updatedAt: String(r[11] || ''),
    });
  }
  return out.sort(function (a, b) { return b.date.localeCompare(a.date); });
}

function readDailyClosingsGAS_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.DAILY_CLOSINGS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    out.push({
      dailyClosingId: String(r[0]),
      rowNumber: i + 1,
      date: normalizeIsoDate_(r[1]) || String(r[1] || ''),
      month: String(r[2] || '').trim(),
      totalDeposits: Number(r[3]) || 0,
      totalExpenses: Number(r[4]) || 0,
      totalLunch: Number(r[5]) || 0,
      totalDinner: Number(r[6]) || 0,
      totalMeals: Number(r[7]) || 0,
      closingCashSnapshot: Number(r[8]) || 0,
      status: 'CLOSED',
      notes: String(r[10] || ''),
      closedBy: String(r[11] || ''),
      closedAt: String(r[12] || ''),
    });
  }
  return out.sort(function (a, b) { return b.date.localeCompare(a.date); });
}

function readDisputeRequestsGAS_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.DISPUTE_REQUESTS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    var st = String(r[10] || 'PENDING').trim().toUpperCase();
    var rt = String(r[2] || 'DEPOSIT').trim().toUpperCase();
    out.push({
      disputeId: String(r[0]),
      rowNumber: i + 1,
      month: String(r[1] || '').trim(),
      targetRecordType: (rt === 'EXPENSE' || rt === 'MEAL' || rt === 'ADJUSTMENT') ? rt : 'DEPOSIT',
      targetRecordId: String(r[3] || ''),
      memberId: String(r[4] || ''),
      username: String(r[5] || '').trim().toUpperCase(),
      requestedAmountDelta: Number(r[6]) || 0,
      description: String(r[7] || ''),
      attachmentFileId: String(r[8] || ''),
      attachmentUrl: String(r[9] || ''),
      status: (st === 'APPROVED' || st === 'REJECTED') ? st : 'PENDING',
      reviewedBy: String(r[11] || ''),
      reviewedAt: String(r[12] || ''),
      reviewNote: String(r[13] || ''),
      resolutionAdjustmentId: String(r[14] || ''),
      createdAt: String(r[15] || ''),
      updatedAt: String(r[16] || ''),
    });
  }
  return out.sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
}

function apiGetDashboard(token, monthFilter) {
  var sess = requireSession_(token);
  requirePermission_(sess, 'view_dashboard');
  var settings = getSettings_();
  var selectedMonth = monthFilter || settings.activeMonth || 'ALL';

  var members = readAllMembers_();
  var deposits = readAllDeposits_();
  var expenses = readAllExpenses_();
  var meals = readAllMeals_();
  var schedules = readAllSchedules_();
  var adjustments = readAllAdjustmentsGAS_();
  var closings = readAllClosingsGAS_();

  var cashReconciliations = readCashReconciliationsGAS_();
  var dailyClosings = readDailyClosingsGAS_();
  var disputes = readDisputeRequestsGAS_();
  var activeAllAdj = adjustments.filter(function (a) { return a.status !== 'VOID'; });

  var excludedMap = {};
  (settings.excludedExpenseCategories || []).forEach(function (c) {
    excludedMap[String(c).toLowerCase()] = true;
  });

  var matchesMonth = function (m) { return selectedMonth === 'ALL' || m === selectedMonth; };
  var fDep = deposits.filter(function (d) { return matchesMonth(d.month); });
  var fExp = expenses.filter(function (e) { return matchesMonth(e.month); });
  var fMeal = meals.filter(function (m) { return matchesMonth(m.month); });
  var fAdj = adjustments.filter(function (a) { return matchesMonth(a.month); });

  var approvedDep = fDep.filter(function (d) { return d.approvalStatus === 'APPROVED'; });
  var approvedExp = fExp.filter(function (e) { return e.approvalStatus === 'APPROVED'; });
  var activeAdj = fAdj.filter(function (a) { return a.status !== 'VOID'; });

  var totalDeposits = approvedDep.reduce(function (s, d) { return s + d.amount; }, 0);
  var totalExpenses = approvedExp.reduce(function (s, e) { return s + e.amount; }, 0);
  var eligibleExpenses = approvedExp
    .filter(function (e) { return !excludedMap[String(e.category || '').toLowerCase()]; })
    .reduce(function (s, e) { return s + e.amount; }, 0);
  var totalLunch = fMeal.reduce(function (s, m) { return s + m.lunch; }, 0);
  var totalDinner = fMeal.reduce(function (s, m) { return s + m.dinner; }, 0);
  var totalMeals = totalLunch + totalDinner;
  var mealRate = totalMeals > 0 ? eligibleExpenses / totalMeals : 0;
  var remainingCash = totalDeposits - totalExpenses;

  var pendingDeposits = fDep.filter(function (d) { return d.approvalStatus === 'PENDING'; });
  var pendingExpenses = fExp.filter(function (e) { return e.approvalStatus === 'PENDING'; });
  var pendingSummary = {
    depositAmount: pendingDeposits.reduce(function (s, d) { return s + d.amount; }, 0),
    depositCount: pendingDeposits.length,
    expenseAmount: pendingExpenses.reduce(function (s, e) { return s + e.amount; }, 0),
    expenseCount: pendingExpenses.length,
    rejectedDepositCount: fDep.filter(function (d) { return d.approvalStatus === 'REJECTED'; }).length,
    rejectedExpenseCount: fExp.filter(function (e) { return e.approvalStatus === 'REJECTED'; }).length,
    voidDepositCount: fDep.filter(function (d) { return d.approvalStatus === 'VOID'; }).length,
    voidExpenseCount: fExp.filter(function (e) { return e.approvalStatus === 'VOID'; }).length,
  };
  var pendingApprovalsCount =
    deposits.filter(function (d) { return d.approvalStatus === 'PENDING'; }).length +
    expenses.filter(function (e) { return e.approvalStatus === 'PENDING'; }).length;

  var computePrev = function (uname) {
    if (selectedMonth === 'ALL') {
      return activeAllAdj
        .filter(function (a) { return a.username === uname && a.type === 'OPENING_BALANCE'; })
        .reduce(function (s, a) { return s + a.amount; }, 0);
    }
    var priorOpening = activeAllAdj
      .filter(function (a) { return a.username === uname && a.type === 'OPENING_BALANCE' && a.month <= selectedMonth; })
      .reduce(function (s, a) { return s + a.amount; }, 0);
    if (!settings.carryForwardEnabled) return priorOpening;

    var explicitCarry = activeAdj
      .filter(function (a) { return a.username === uname && a.type === 'CARRY_FORWARD'; })
      .reduce(function (s, a) { return s + a.amount; }, 0);
    var priorClosed = closings
      .filter(function (c) { return c.status === 'CLOSED' && c.month < selectedMonth; })
      .sort(function (a, b) { return b.month.localeCompare(a.month); })[0];
    var postCorrections = priorClosed
      ? adjustments.filter(function (a) {
          return a.status !== 'VOID' &&
            a.month === priorClosed.month &&
            a.username === uname &&
            a.type === 'CORRECTION' &&
            a.sourceClosingId === priorClosed.closingId;
        }).reduce(function (s, a) { return s + a.amount; }, 0)
      : 0;
    if (explicitCarry !== 0) return explicitCarry + postCorrections;
    if (priorClosed) {
      try {
        var parsed = JSON.parse(priorClosed.snapshotJson);
        var match = parsed.filter(function (s) { return s.username === uname; })[0];
        if (match && isFinite(match.closingBalance)) {
          var postCloseOpenings = activeAllAdj
            .filter(function (a) {
              return a.username === uname && a.type === 'OPENING_BALANCE' && a.month > priorClosed.month && a.month <= selectedMonth;
            })
            .reduce(function (s, a) { return s + a.amount; }, 0);
          return Number(match.closingBalance) + postCorrections + postCloseOpenings;
        }
      } catch (e) {}
    }
    return priorOpening;
  };

  var summaries = members.map(function (m) {
    var dep = approvedDep.filter(function (d) { return d.username === m.username; }).reduce(function (s, d) { return s + d.amount; }, 0);
    var mList = fMeal.filter(function (x) { return x.username === m.username; });
    var lunchCount = mList.reduce(function (s, x) { return s + x.lunch; }, 0);
    var dinnerCount = mList.reduce(function (s, x) { return s + x.dinner; }, 0);
    var mTotal = lunchCount + dinnerCount;
    var mealCost = mTotal * mealRate;
    var openingBal = activeAllAdj
      .filter(function (a) { return a.username === m.username && a.type === 'OPENING_BALANCE'; })
      .reduce(function (s, a) { return s + a.amount; }, 0);
    var prevBal = computePrev(m.username);
    var memAdj = activeAdj
      .filter(function (a) { return a.username === m.username && a.type !== 'CARRY_FORWARD' && a.type !== 'OPENING_BALANCE'; })
      .reduce(function (s, a) { return s + a.amount; }, 0);
    var net = dep - mealCost + memAdj;
    var balance = prevBal + net;
    var settlementStatus = Math.abs(balance) < 0.01 ? 'SETTLED' : (balance > 0 ? 'RECEIVABLE' : 'PAYABLE');
    return {
      memberId: m.memberId,
      username: m.username,
      fullName: m.fullName,
      email: m.email || '',
      role: m.role,
      accountStatus: m.status,
      lifecycleState: m.lifecycleState || 'ACTIVE',
      exitDate: m.exitDate || '',
      openingBalance: openingBal,
      previousBalance: prevBal,
      totalDeposit: dep,
      lunchCount: lunchCount,
      dinnerCount: dinnerCount,
      totalMeals: mTotal,
      mealCost: mealCost,
      adjustments: memAdj,
      currentMonthNet: net,
      balance: balance,
      settlementStatus: settlementStatus,
    };
  });

  var monthSet = {};
  deposits.forEach(function (d) { if (d.month) monthSet[d.month] = true; });
  expenses.forEach(function (e) { if (e.month) monthSet[e.month] = true; });
  meals.forEach(function (ml) { if (ml.month) monthSet[ml.month] = true; });
  closings.forEach(function (c) { if (c.month) monthSet[c.month] = true; });
  if (settings.activeMonth) monthSet[settings.activeMonth] = true;
  var monthlyComparison = Object.keys(monthSet).sort().reverse().map(function (mo) {
    var mDep = deposits.filter(function (d) { return d.month === mo && d.approvalStatus === 'APPROVED'; }).reduce(function (s, d) { return s + d.amount; }, 0);
    var mExpList = expenses.filter(function (e) { return e.month === mo && e.approvalStatus === 'APPROVED'; });
    var mExp = mExpList.reduce(function (s, e) { return s + e.amount; }, 0);
    var mElig = mExpList.filter(function (e) { return !excludedMap[String(e.category || '').toLowerCase()]; }).reduce(function (s, e) { return s + e.amount; }, 0);
    var mMl = meals.filter(function (ml) { return ml.month === mo; });
    var mL = mMl.reduce(function (s, x) { return s + x.lunch; }, 0);
    var mD = mMl.reduce(function (s, x) { return s + x.dinner; }, 0);
    var mT = mL + mD;
    var cl = closings.filter(function (c) { return c.month === mo; }).sort(function (a, b) { return b.rowNumber - a.rowNumber; })[0];
    return {
      month: mo,
      monthLabel: mo,
      status: cl ? cl.status : 'OPEN',
      totalDeposits: mDep,
      totalExpenses: mExp,
      eligibleExpenses: mElig,
      excludedExpenses: Math.max(0, mExp - mElig),
      totalLunch: mL,
      totalDinner: mD,
      totalMeals: mT,
      mealRate: mT > 0 ? mElig / mT : 0,
      remainingCash: mDep - mExp,
      activeMembersCount: members.filter(function (m) { return (m.lifecycleState || 'ACTIVE') === 'ACTIVE'; }).length,
    };
  });

  var today = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy-MM-dd');
  var todayMeals = meals.filter(function (m) { return m.date === today; });
  var todaySchedules = schedules.filter(function (s) { return s.date === today; });
  var scopedDisputes = sess.username === 'MRINAL'
    ? disputes
    : disputes.filter(function (d) { return d.username === sess.username; });

  return {
    ok: true,
    selectedMonth: selectedMonth,
    selectedMonthClosed: isMonthClosedGAS_(selectedMonth),
    todayDate: today,
    kpis: {
      totalDeposits: totalDeposits,
      totalExpenses: totalExpenses,
      eligibleExpenses: eligibleExpenses,
      excludedExpenses: totalExpenses - eligibleExpenses,
      remainingCash: remainingCash,
      totalMeals: totalMeals,
      totalLunch: totalLunch,
      totalDinner: totalDinner,
      mealRate: mealRate,
      activeMembers: members.filter(function (m) { return m.status === 'ACTIVE' && (m.lifecycleState || 'ACTIVE') === 'ACTIVE'; }).length,
      todayScheduledLunch: todaySchedules.filter(function (s) { return s.lunchOn; }).length,
      todayScheduledDinner: todaySchedules.filter(function (s) { return s.dinnerOn; }).length,
      todayActualLunch: todayMeals.reduce(function (s, m) { return s + m.lunch; }, 0),
      todayActualDinner: todayMeals.reduce(function (s, m) { return s + m.dinner; }, 0),
    },
    pendingSummary: pendingSummary,
    pendingApprovalsCount: sess.role === 'MASTER_ADMIN' ? pendingApprovalsCount : 0,
    members: members,
    memberSummaries: (sess.role === 'MASTER_ADMIN' || sess.permissions.view_all_financials)
      ? summaries
      : summaries.filter(function (s) { return s.username === sess.username; }),
    deposits: sess.permissions.view_deposits
      ? ((sess.role === 'MASTER_ADMIN' || sess.permissions.view_all_financials) ? fDep : fDep.filter(function (d) { return d.username === sess.username; }))
      : [],
    expenses: sess.permissions.view_expenses ? fExp : [],
    meals: sess.permissions.view_meals ? fMeal : [],
    mealSchedules: schedules,
    adjustments: fAdj,
    monthlyComparison: monthlyComparison,
    dailyClosings: dailyClosings,
    cashReconciliations: cashReconciliations,
    disputes: scopedDisputes,
    settings: settings,
  };
}

function apiAddAdjustment(token, payload) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' || sess.username !== 'MRINAL') {
    throw new Error('Only Master Admin (MRINAL) can post adjustments.');
  }
  var idemKey = checkAndClaimIdempotencyGAS_(payload && payload.clientRequestId, 'ADJ');
  var month = String((payload && payload.month) || '').trim();
  var uname = String((payload && payload.username) || '').trim().toUpperCase();
  var adjType = String((payload && payload.type) || 'BONUS').trim().toUpperCase();
  var amount = Number(payload && payload.amount);
  var reason = String((payload && payload.reason) || '').trim();

  if (!/^\d{4}-\d{2}$/.test(month) || !uname || !isFinite(amount) || Math.abs(amount) < 0.01 || reason.length < 3) {
    throw new Error('Valid month (YYYY-MM), member, non-zero amount, and reason (3+ chars) are required.');
  }

  return withWriteLock_(function () {
    var closed = isMonthClosedGAS_(month);
    if (closed && adjType !== 'CORRECTION') {
      throw new Error('Month ' + month + ' is CLOSED. Only audited CORRECTION adjustments are allowed on locked months.');
    }
    var members = readAllMembers_();
    var target = members.filter(function (m) { return m.username === uname; })[0];
    if (!target) throw new Error('Member not found.');

    var closings = readAllClosingsGAS_();
    var latestClosed = closings.filter(function (c) { return c.month === month && c.status === 'CLOSED'; }).sort(function (a, b) { return b.rowNumber - a.rowNumber; })[0];
    var sourceClosingId = closed && latestClosed ? latestClosed.closingId : '';

    var now = new Date().toISOString();
    var id = generateId_('ADJ');
    getSpreadsheet_().getSheetByName(SHEET_NAMES.ADJUSTMENTS).appendRow([
      id, month, target.memberId, uname, adjType, amount, reason, sourceClosingId,
      sess.username, now, sess.username, now, 'ACTIVE', '', '', ''
    ]);
    saveIdempotencyResultGAS_(idemKey, id);

    appendActivityLog_(
      sess.username,
      'ADJUSTMENTS',
      closed ? 'CLOSED_MONTH_CORRECTION' : 'ADD_ADJUSTMENT',
      id,
      uname + ' ' + adjType + ' ' + formatBDT_(amount) + ' (' + month + '): ' + reason,
      'SUCCESS',
      '',
      JSON.stringify({ id: id, month: month, type: adjType, amount: amount, sourceClosingId: sourceClosingId })
    );
    createNotificationGAS_(
      uname,
      'FINANCIAL',
      closed ? 'Closed-Month Correction Recorded' : 'Balance Adjustment Recorded',
      adjType + ' of ' + formatBDT_(amount) + ' posted for ' + month + ': ' + reason,
      sess.username
    );
    return { ok: true, id: id };
  });
}

function apiVoidAdjustment(token, id, reason) {
  var sess = requireSession_(token);
  if (sess.role !== 'MASTER_ADMIN' || sess.username !== 'MRINAL') {
    throw new Error('Only Master Admin (MRINAL) can void adjustments.');
  }
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 4) throw new Error('Void reason (4+ chars) is required.');

  return withWriteLock_(function () {
    var cur = readAllAdjustmentsGAS_().filter(function (a) { return a.id === String(id); })[0];
    if (!cur) throw new Error('Adjustment record not found.');
    if (cur.status === 'VOID') throw new Error('Adjustment is already VOID.');
    assertMonthEditableGAS_(cur.month);

    var now = new Date().toISOString();
    getSpreadsheet_().getSheetByName(SHEET_NAMES.ADJUSTMENTS).getRange(cur.rowNumber, 11, 1, 6).setValues([[
      sess.username, now, 'VOID', cleanReason, sess.username, now
    ]]);
    appendActivityLog_(sess.username, 'ADJUSTMENTS', 'VOID_ADJUSTMENT', id, 'Voided adjustment ' + id + ': ' + cleanReason, 'SUCCESS', JSON.stringify({ status: 'ACTIVE', amount: cur.amount }), JSON.stringify({ status: 'VOID', voidReason: cleanReason }));
    return { ok: true };
  });
}

function apiGetMyActivity(token) {
  var sess = requireSession_(token);
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAMES.ACTIVITY_LOG);
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, logs: [] };
  var rows = sheet.getDataRange().getValues();
  var selfModules = { DEPOSITS: true, MEAL_STATUS: true, MEALS: true, ACCOUNTS: true, AUTH: true, ADJUSTMENTS: true, DISPUTES: true, MEMBERS: true };
  var re = new RegExp('\\b' + sess.username + '\\b', 'i');
  var out = [];
  for (var i = rows.length - 1; i >= 1; i--) {
    var r = rows[i];
    if (!r[0]) continue;
    var actor = String(r[2] || '').toUpperCase();
    var mod = String(r[3] || '').toUpperCase();
    var details = String(r[6] || '');
    if (actor === sess.username || (selfModules[mod] && re.test(details))) {
      out.push({
        id: String(r[0]),
        timestamp: String(r[1] || ''),
        actor: actor,
        module: mod,
        action: String(r[4] || ''),
        recordId: String(r[5] || ''),
        details: details,
        outcome: String(r[7] || ''),
        oldValue: String(r[8] || ''),
        newValue: String(r[9] || ''),
      });
      if (out.length >= 150) break;
    }
  }
  return { ok: true, logs: out };
}
