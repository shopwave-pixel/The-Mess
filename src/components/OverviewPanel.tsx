import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Download,
  Lock,
  Plus,
  Receipt,
  Utensils,
  Wallet,
} from 'lucide-react';
import { downloadIndividualStatementPdfApi } from '../lib/api';
import {
  formatBDT,
  formatBDTCompact,
  formatDhakaDateTime,
  formatMonthLabel,
  formatShortDate,
} from '../lib/formatters';
import {
  EXPENSE_CATEGORIES,
  type AuthSessionUser,
  type MessDashboardData,
  type NavSection,
} from '../types/mess';

export type { NavSection };

interface OverviewPanelProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
  onNavigate: (tab: NavSection) => void;
}

export function OverviewPanel({ dashboard, currentUser, onNavigate }: OverviewPanelProps) {
  const {
    kpis,
    memberSummaries,
    todayMealOverview,
    dailySeries,
    categoryBreakdown,
    recentActivity,
    monthlyComparison,
  } = dashboard;

  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [hoveredCashIdx, setHoveredCashIdx] = useState<number | null>(null);
  const [hoveredTrendIdx, setHoveredTrendIdx] = useState<number | null>(null);
  const [hoveredMealIdx, setHoveredMealIdx] = useState<number | null>(null);

  const isMaster = currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL';
  const myProfile = dashboard.members.find((m) => m.username === currentUser.username);
  const isMemberActive = !myProfile || myProfile.lifecycleState === 'ACTIVE';

  const canAddDeposit = isMemberActive && (isMaster || currentUser.permissions.add_own_deposits);
  const canAddExpense = isMemberActive && (isMaster || currentUser.permissions.add_expenses);
  const canManageSchedule = isMemberActive && (isMaster || currentUser.permissions.change_own_schedule);
  const canRecordMeals =
    isMemberActive &&
    (isMaster || currentUser.permissions.add_own_meals || currentUser.permissions.edit_others_meals);

  const excludedSet = new Set(dashboard.inspection.settings.excludedExpenseCategories || []);
  const includedCategories = EXPENSE_CATEGORIES.filter((c) => !excludedSet.has(c));
  const excludedCategories = EXPENSE_CATEGORIES.filter((c) => excludedSet.has(c));

  const mySummary = memberSummaries.find((m) => m.username === currentUser.username);
  const myPendingDeposits = dashboard.deposits.filter(
    (d) => d.username === currentUser.username && d.approvalStatus === 'PENDING'
  );
  const myPendingExpenses = dashboard.expenses.filter(
    (e) => e.paidByUsername === currentUser.username && e.approvalStatus === 'PENDING'
  );
  const myPendingCount = myPendingDeposits.length + myPendingExpenses.length;

  const totalCategorySpend = categoryBreakdown.reduce((s, c) => s + c.amount, 0);
  const recentDays = dailySeries.slice(-10);

  // Chart 1 & 3 data
  const cashBars =
    recentDays.length > 0
      ? recentDays.map((d) => ({
          label: formatShortDate(d.date),
          fullLabel: d.date,
          deposit: d.deposit,
          expense: d.expense,
        }))
      : (monthlyComparison || []).slice(-6).map((m) => ({
          label: m.month.slice(2),
          fullLabel: m.monthLabel,
          deposit: m.totalDeposits,
          expense: m.totalExpenses,
        }));

  const maxCashVal = Math.max(1, ...cashBars.map((b) => Math.max(b.deposit, b.expense)));

  // Chart 2 Trend Series (prefer multi-month comparison if >= 2 months, else daily expense series)
  const useMultiMonthTrend = (monthlyComparison || []).length >= 2;
  const trendPoints = useMultiMonthTrend
    ? monthlyComparison.slice(-8).map((m) => ({
        label: m.month.slice(2),
        fullLabel: m.monthLabel,
        value: m.totalExpenses,
        mealRate: m.mealRate,
      }))
    : recentDays.map((d) => ({
        label: formatShortDate(d.date),
        fullLabel: d.date,
        value: d.expense,
        mealRate: kpis.mealRate,
      }));
  const maxTrendVal = Math.max(1, ...trendPoints.map((p) => p.value));

  // Chart 3 Meals
  const maxDailyMeals = Math.max(
    1,
    ...recentDays.map((d) => Math.max(d.lunchCount + d.dinnerCount, 1))
  );

  // Chart 4 Member balance & cost comparison
  const maxMemberFinancial = Math.max(
    1,
    ...memberSummaries.map((m) => Math.max(m.totalDeposit, m.mealCost, Math.abs(m.balance)))
  );

  const handleDownloadMyStatement = async () => {
    if (dashboard.selectedMonth === 'ALL') return;
    setPdfBusy(true);
    setPdfError(null);
    try {
      await downloadIndividualStatementPdfApi(
        dashboard.inspection.spreadsheetId,
        dashboard.selectedMonth,
        currentUser.username
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to download monthly statement PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Closed Period Lock Banner */}
      {dashboard.selectedMonthClosed && dashboard.selectedMonthClosing && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <div>
              <span className="font-semibold">
                {formatMonthLabel(dashboard.selectedMonth)} is CLOSED &amp; LOCKED
              </span>{' '}
              <span className="font-mono text-[11px] opacity-80">
                ({dashboard.selectedMonthClosing.closingId} · Closed by{' '}
                {dashboard.selectedMonthClosing.closedBy} on{' '}
                {formatDhakaDateTime(dashboard.selectedMonthClosing.closedAt)})
              </span>
            </div>
          </div>
          {isMaster && (
            <button
              type="button"
              onClick={() => onNavigate('admin_closing')}
              className="self-start font-mono text-[11px] font-bold underline hover:opacity-80 sm:self-auto"
            >
              Manage in Monthly Closing
            </button>
          )}
        </div>
      )}

      {pdfError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {pdfError}
        </div>
      )}

      {/* Editorial Greeting + Quick Actions */}
      <section className="flex flex-col gap-4 rounded-xl border border-slate-200/90 bg-white p-6 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-[#0F172A]">
        <div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>{formatMonthLabel(dashboard.selectedMonth)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              Dhaka {dashboard.todayDate} · {dashboard.dhakaTimeHHMM}
            </span>
          </div>
          <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#0B1324] dark:text-slate-100">
            Welcome back, {currentUser.fullName}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Live financial treasury, BDT meal rate, and today&apos;s Lunch &amp; Dinner operations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {dashboard.selectedMonth !== 'ALL' && (
            <button
              type="button"
              disabled={pdfBusy}
              onClick={handleDownloadMyStatement}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#0B1324] transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
              {pdfBusy ? 'Generating PDF...' : 'My Statement PDF'}
            </button>
          )}
          {canAddDeposit && !dashboard.selectedMonthClosed && (
            <button
              type="button"
              onClick={() => onNavigate('deposits')}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#0B1324] transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
              Add Deposit
            </button>
          )}
          {canAddExpense && !dashboard.selectedMonthClosed && (
            <button
              type="button"
              onClick={() => onNavigate('expenses')}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#0B1324] transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Receipt className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
              Add Expense
            </button>
          )}
          {(canManageSchedule || canRecordMeals) && (
            <button
              type="button"
              onClick={() => onNavigate(canManageSchedule ? 'schedule' : 'meals')}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#0B1324] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#16223C] dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
            >
              <Utensils className="h-3.5 w-3.5 text-[#14B8A6] dark:text-white" />
              Lunch &amp; Dinner Desk
            </button>
          )}
        </div>
      </section>

      {/* Personalized Member Financial Card */}
      {mySummary && (
        <section className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#14B8A6]">
                My Personal Account · {mySummary.memberId} ({mySummary.username})
              </div>
              <h2 className="mt-0.5 font-display text-base font-bold text-[#0B1324] dark:text-slate-100">
                {mySummary.fullName} — {formatMonthLabel(dashboard.selectedMonth)} Position
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {myPendingCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {myPendingCount} Pending Approval
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 font-mono text-xs font-bold ${
                  mySummary.settlementStatus === 'RECEIVABLE'
                    ? 'border-[#0F766E]/30 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/60 dark:text-[#14B8A6]'
                    : mySummary.settlementStatus === 'PAYABLE'
                    ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300'
                    : 'border-slate-200 bg-[#F7F7F5] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                {mySummary.settlementStatus === 'SETTLED' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : null}
                {mySummary.settlementStatus}: {mySummary.balance > 0 ? '+' : ''}
                {formatBDT(mySummary.balance)}
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-slate-200/80 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Prev. / Opening Bal
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {formatBDT(mySummary.previousBalance)}
              </div>
              {mySummary.openingBalance !== 0 && (
                <div className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  Opening: {mySummary.openingBalance > 0 ? '+' : ''}
                  {formatBDT(mySummary.openingBalance)}
                </div>
              )}
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Approved Deposits
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                {formatBDT(mySummary.totalDeposit)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                My Lunch / Dinner
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {mySummary.lunchCount}L / {mySummary.dinnerCount}D ({mySummary.totalMeals})
              </div>
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                My Meal Cost
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {formatBDT(mySummary.mealCost)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Adjustments
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                {mySummary.adjustments > 0 ? '+' : ''}
                {formatBDT(mySummary.adjustments)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {mySummary.balance < 0 ? 'Payable Due' : 'Current Receivable'}
              </div>
              <div
                className={`mt-1 font-mono text-sm font-bold tabular-nums ${
                  mySummary.balance >= 0
                    ? 'text-[#0F766E] dark:text-[#14B8A6]'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {mySummary.balance > 0 ? '+' : ''}
                {formatBDT(mySummary.balance)}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Master Admin Pending Approvals Alert Bar */}
      {isMaster && dashboard.pendingApprovalsCount > 0 && (
        <section className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span>
              <span className="font-bold">
                {dashboard.pendingApprovalsCount} pending transaction(s)
              </span>{' '}
              awaiting Master Admin verification —{' '}
              <span className="font-mono">
                {dashboard.pendingSummary.depositCount} deposit(s) (
                {formatBDT(dashboard.pendingSummary.depositAmount)}) ·{' '}
                {dashboard.pendingSummary.expenseCount} expense(s) (
                {formatBDT(dashboard.pendingSummary.expenseAmount)})
              </span>
              . Pending entries do not count toward balances until approved.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('admin_verification')}
              className="h-8 rounded-md bg-amber-800 px-3 font-mono text-[11px] font-semibold text-white hover:bg-amber-900"
            >
              Open Verification Queue
            </button>
          </div>
        </section>
      )}

      {/* 6 Primary Financial & Meal KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Total Deposits</span>
            <Wallet className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight text-[#0B1324] tabular-nums dark:text-slate-100">
            {formatBDT(kpis.totalDeposits)}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Approved ledger deposits (
            {dashboard.deposits.filter((d) => d.approvalStatus === 'APPROVED').length} approved
            {dashboard.pendingSummary.depositCount > 0
              ? ` · ${dashboard.pendingSummary.depositCount} pending`
              : ''}
            )
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Total Expenses</span>
            <Receipt className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight text-[#0B1324] tabular-nums dark:text-slate-100">
            {formatBDT(kpis.totalExpenses)}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Eligible {formatBDT(kpis.eligibleExpenses)} · Excluded {formatBDT(kpis.excludedExpenses)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Remaining Cash</span>
            {kpis.remainingCash >= 0 ? (
              <ArrowUpRight className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
            ) : (
              <ArrowDownRight className="h-4 w-4 text-red-600 dark:text-red-400" />
            )}
          </div>
          <div
            className={`mt-3 font-mono text-2xl font-bold tracking-tight tabular-nums ${
              kpis.remainingCash >= 0
                ? 'text-[#0F766E] dark:text-[#14B8A6]'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatBDT(kpis.remainingCash)}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Total Deposits minus Total Expenses in period
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Total Meals (Lunch + Dinner)</span>
            <Utensils className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight text-[#0B1324] tabular-nums dark:text-slate-100">
            {kpis.totalMeals}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {kpis.totalLunch} Lunch · {kpis.totalDinner} Dinner (Today Sch: {kpis.todayScheduledLunch}
            L / {kpis.todayScheduledDinner}D)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Current Meal Rate</span>
            <span className="font-mono text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
              BDT / MEAL
            </span>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight text-[#0B1324] tabular-nums dark:text-slate-100">
            {formatBDT(kpis.mealRate)}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Eligible Shared Expenses ÷ Total Meals ({kpis.totalMeals})
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Active Members</span>
            <CalendarClock className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight text-[#0B1324] tabular-nums dark:text-slate-100">
            {kpis.activeMembers}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Lunch cut-off {dashboard.cutoffState.lunchCutoffTime} · Dinner cut-off{' '}
            {dashboard.cutoffState.dinnerCutoffTime}
          </p>
        </div>
      </section>

      {/* 4 Responsive Custom SVG Financial & Meal Charts */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 1. Deposit vs Expense Grouped SVG Bar Chart */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                Deposit vs Expense Comparison
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {recentDays.length > 0
                  ? 'Daily inflows versus approved mess spending (BDT)'
                  : 'Monthly inflows versus approved mess spending (BDT)'}
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#0F766E] dark:bg-[#14B8A6]" /> Deposit
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#0B1324] dark:bg-slate-400" /> Expense
              </span>
            </div>
          </div>

          {cashBars.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
              No deposit or expense transactions recorded for this period yet.
            </div>
          ) : (
            <div className="mt-4">
              <div className="mb-2 h-4 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                {hoveredCashIdx !== null && cashBars[hoveredCashIdx]
                  ? `${cashBars[hoveredCashIdx].fullLabel}: Deposit ${formatBDT(
                      cashBars[hoveredCashIdx].deposit
                    )} · Expense ${formatBDT(cashBars[hoveredCashIdx].expense)}`
                  : 'Hover or tap bars to inspect exact BDT totals'}
              </div>
              <svg
                viewBox="0 0 600 190"
                className="h-44 w-full overflow-visible"
                role="img"
                aria-label="Deposit vs Expense grouped bar chart"
              >
                {[0, 0.5, 1].map((ratio) => {
                  const y = 152 - ratio * 130;
                  const val = Math.round(maxCashVal * ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1="44"
                        x2="590"
                        y1={y}
                        y2={y}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      />
                      <text
                        x="38"
                        y={y + 3}
                        textAnchor="end"
                        className="fill-slate-400 font-mono text-[9px] tabular-nums"
                      >
                        {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
                      </text>
                    </g>
                  );
                })}
                {cashBars.map((pt, idx) => {
                  const plotW = 540;
                  const slot = plotW / Math.max(1, cashBars.length);
                  const cx = 48 + idx * slot + slot / 2;
                  const barW = Math.min(18, Math.max(8, slot * 0.28));
                  const depH = pt.deposit > 0 ? Math.max(4, (pt.deposit / maxCashVal) * 130) : 0;
                  const expH = pt.expense > 0 ? Math.max(4, (pt.expense / maxCashVal) * 130) : 0;
                  return (
                    <g
                      key={`${pt.fullLabel}-${idx}`}
                      onMouseEnter={() => setHoveredCashIdx(idx)}
                      onMouseLeave={() => setHoveredCashIdx(null)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={cx - barW - 1.5}
                        y={152 - depH}
                        width={barW}
                        height={depH}
                        rx="2"
                        className="fill-[#0F766E] transition-opacity hover:opacity-80 dark:fill-[#14B8A6]"
                      >
                        <title>{`${pt.fullLabel} Deposit: ${formatBDT(pt.deposit)}`}</title>
                      </rect>
                      <rect
                        x={cx + 1.5}
                        y={152 - expH}
                        width={barW}
                        height={expH}
                        rx="2"
                        className="fill-[#0B1324] transition-opacity hover:opacity-80 dark:fill-slate-400"
                      >
                        <title>{`${pt.fullLabel} Expense: ${formatBDT(pt.expense)}`}</title>
                      </rect>
                      <text
                        x={cx}
                        y="172"
                        textAnchor="middle"
                        className="fill-slate-500 font-mono text-[9px] dark:fill-slate-400"
                      >
                        {pt.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        {/* 2. Monthly Expense Trend Line / Area SVG Chart */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                {useMultiMonthTrend ? 'Monthly Expense Trend' : 'Period Expense Trend'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {useMultiMonthTrend
                  ? 'Historical monthly mess expense progression (BDT)'
                  : 'Daily mess spend trajectory across loaded dates (BDT)'}
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
              Peak {formatBDTCompact(maxTrendVal)}
            </span>
          </div>

          {trendPoints.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
              No expense trend points available yet.
            </div>
          ) : (
            <div className="mt-4">
              <div className="mb-2 h-4 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                {hoveredTrendIdx !== null && trendPoints[hoveredTrendIdx]
                  ? `${trendPoints[hoveredTrendIdx].fullLabel}: Expense ${formatBDT(
                      trendPoints[hoveredTrendIdx].value
                    )} · Meal Rate ${formatBDT(trendPoints[hoveredTrendIdx].mealRate)}`
                  : 'Hover data markers to inspect expense & meal rate'}
              </div>
              <svg
                viewBox="0 0 600 190"
                className="h-44 w-full overflow-visible"
                role="img"
                aria-label="Expense trend line chart"
              >
                <defs>
                  <linearGradient id="expenseTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0F766E" stopOpacity="0.24" />
                    <stop offset="100%" stopColor="#0F766E" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                {[0, 0.5, 1].map((ratio) => {
                  const y = 152 - ratio * 130;
                  const val = Math.round(maxTrendVal * ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1="44"
                        x2="590"
                        y1={y}
                        y2={y}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      />
                      <text
                        x="38"
                        y={y + 3}
                        textAnchor="end"
                        className="fill-slate-400 font-mono text-[9px] tabular-nums"
                      >
                        {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
                      </text>
                    </g>
                  );
                })}
                {(() => {
                  const coords = trendPoints.map((pt, idx) => {
                    const x =
                      trendPoints.length === 1
                        ? 315
                        : 60 + (idx / (trendPoints.length - 1)) * 515;
                    const y = 152 - (pt.value / maxTrendVal) * 126;
                    return { x, y, pt };
                  });
                  const polyPts = coords.map((c) => `${c.x},${c.y}`).join(' ');
                  const areaPts =
                    coords.length > 1
                      ? `${coords[0].x},152 ${polyPts} ${coords[coords.length - 1].x},152`
                      : '';
                  return (
                    <>
                      {areaPts && <polygon points={areaPts} fill="url(#expenseTrendFill)" />}
                      {coords.length > 1 && (
                        <polyline
                          fill="none"
                          stroke="#0F766E"
                          strokeWidth="2.5"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          points={polyPts}
                        />
                      )}
                      {coords.map((c, idx) => (
                        <g
                          key={`${c.pt.fullLabel}-${idx}`}
                          onMouseEnter={() => setHoveredTrendIdx(idx)}
                          onMouseLeave={() => setHoveredTrendIdx(null)}
                          className="cursor-pointer"
                        >
                          <circle
                            cx={c.x}
                            cy={c.y}
                            r={hoveredTrendIdx === idx ? 5.5 : 3.8}
                            className="fill-white stroke-[#0F766E] dark:fill-[#0F172A] dark:stroke-[#14B8A6]"
                            strokeWidth="2.2"
                          >
                            <title>{`${c.pt.fullLabel}: ${formatBDT(c.pt.value)}`}</title>
                          </circle>
                          <text
                            x={c.x}
                            y="172"
                            textAnchor="middle"
                            className="fill-slate-500 font-mono text-[9px] dark:fill-slate-400"
                          >
                            {c.pt.label}
                          </text>
                        </g>
                      ))}
                    </>
                  );
                })()}
              </svg>
            </div>
          )}
        </div>

        {/* 3. Meal Consumption Chart (Lunch vs Dinner Stacked SVG Bars) */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                Meal Consumption (Lunch vs Dinner)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Actual recorded Lunch &amp; Dinner counts per day
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#14B8A6]" /> Lunch ({kpis.totalLunch})
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#334155] dark:bg-slate-400" /> Dinner (
                {kpis.totalDinner})
              </span>
            </div>
          </div>

          {recentDays.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
              No meal records saved for this period yet.
            </div>
          ) : (
            <div className="mt-4">
              <div className="mb-2 h-4 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                {hoveredMealIdx !== null && recentDays[hoveredMealIdx]
                  ? `${recentDays[hoveredMealIdx].date}: Lunch ${recentDays[hoveredMealIdx].lunchCount} · Dinner ${recentDays[hoveredMealIdx].dinnerCount} (Total ${recentDays[hoveredMealIdx].totalMeals})`
                  : 'Hover daily stacks to inspect Lunch and Dinner counts'}
              </div>
              <svg
                viewBox="0 0 600 190"
                className="h-44 w-full overflow-visible"
                role="img"
                aria-label="Daily Lunch and Dinner consumption chart"
              >
                {[0, 0.5, 1].map((ratio) => {
                  const y = 152 - ratio * 130;
                  const val = Math.round(maxDailyMeals * ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1="36"
                        x2="590"
                        y1={y}
                        y2={y}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      />
                      <text
                        x="30"
                        y={y + 3}
                        textAnchor="end"
                        className="fill-slate-400 font-mono text-[9px] tabular-nums"
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}
                {recentDays.map((pt, idx) => {
                  const plotW = 550;
                  const slot = plotW / Math.max(1, recentDays.length);
                  const cx = 42 + idx * slot + slot / 2;
                  const barW = Math.min(26, Math.max(12, slot * 0.45));
                  const lunchH = pt.lunchCount > 0 ? Math.max(4, (pt.lunchCount / maxDailyMeals) * 130) : 0;
                  const dinnerH =
                    pt.dinnerCount > 0 ? Math.max(4, (pt.dinnerCount / maxDailyMeals) * 130) : 0;
                  return (
                    <g
                      key={pt.date}
                      onMouseEnter={() => setHoveredMealIdx(idx)}
                      onMouseLeave={() => setHoveredMealIdx(null)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={cx - barW / 2}
                        y={152 - lunchH}
                        width={barW}
                        height={lunchH}
                        className="fill-[#14B8A6]"
                      >
                        <title>{`${pt.date} Lunch: ${pt.lunchCount}`}</title>
                      </rect>
                      <rect
                        x={cx - barW / 2}
                        y={152 - lunchH - dinnerH}
                        width={barW}
                        height={dinnerH}
                        rx="2"
                        className="fill-[#334155] dark:fill-slate-400"
                      >
                        <title>{`${pt.date} Dinner: ${pt.dinnerCount}`}</title>
                      </rect>
                      <text
                        x={cx}
                        y="172"
                        textAnchor="middle"
                        className="fill-slate-500 font-mono text-[9px] dark:fill-slate-400"
                      >
                        {formatShortDate(pt.date)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        {/* 4. Member Balance & Cost Horizontal Comparison */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                Member Deposit, Meal Cost &amp; Net Balance
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Approved deposit versus meal charge and receivable/payable position
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-[#0F766E] dark:bg-[#14B8A6]" /> Deposit
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-slate-500" /> Cost
              </span>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            {memberSummaries.map((m) => {
              const depW = Math.round((m.totalDeposit / maxMemberFinancial) * 100);
              const costW = Math.round((m.mealCost / maxMemberFinancial) * 100);
              return (
                <div key={m.username} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#0B1324] dark:text-slate-100">
                        {m.fullName}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">{m.username}</span>
                    </div>
                    <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
                        Dep {formatBDTCompact(m.totalDeposit)} · Cost {formatBDTCompact(m.mealCost)}
                      </span>
                      <span
                        className={`font-bold ${
                          m.balance >= 0
                            ? 'text-[#0F766E] dark:text-[#14B8A6]'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {m.balance > 0 ? '+' : ''}
                        {formatBDT(m.balance)}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="h-2 w-full overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-sm bg-[#0F766E] dark:bg-[#14B8A6]"
                        style={{ width: `${depW}%` }}
                      />
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-sm bg-slate-400 dark:bg-slate-500"
                        style={{ width: `${costW}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Meal Rate Transparency Card */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
              Meal Rate Transparency &amp; Calculation Breakdown
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Formula: Eligible Approved Expenses ({formatBDT(kpis.eligibleExpenses)}) ÷ Team Total
              Meals ({kpis.totalLunch}L + {kpis.totalDinner}D = {kpis.totalMeals}) ={' '}
              <span className="font-mono font-bold text-[#0F766E] dark:text-[#14B8A6]">
                {formatBDT(kpis.mealRate)}
              </span>
            </p>
          </div>
          <div className="font-mono text-xs text-slate-600 dark:text-slate-300">
            Excluded from Meal Rate:{' '}
            <span className="font-bold text-[#0B1324] dark:text-slate-100">
              {formatBDT(kpis.excludedExpenses)}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Eligible Approved</div>
            <div className="mt-0.5 font-mono font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
              {formatBDT(kpis.eligibleExpenses)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Excluded Approved</div>
            <div className="mt-0.5 font-mono font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
              {formatBDT(kpis.excludedExpenses)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Team Meals (L / D)</div>
            <div className="mt-0.5 font-mono font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
              {kpis.totalLunch} + {kpis.totalDinner} = {kpis.totalMeals}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Unbilled (Pending / Void)
            </div>
            <div className="mt-0.5 font-mono text-[11px] font-semibold text-slate-600 tabular-nums dark:text-slate-300">
              {dashboard.pendingSummary.expenseCount} pend (
              {formatBDT(dashboard.pendingSummary.expenseAmount)}) ·{' '}
              {dashboard.pendingSummary.voidExpenseCount} void
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="font-semibold text-[#0F766E] dark:text-[#14B8A6]">
              Included in Meal Rate ({includedCategories.length})
            </div>
            <div className="mt-1.5 text-slate-600 dark:text-slate-300">
              {includedCategories.join(' · ')}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="font-semibold text-slate-700 dark:text-slate-300">
              Excluded from Meal Rate ({excludedCategories.length})
            </div>
            <div className="mt-1.5 text-slate-500 dark:text-slate-400">
              {excludedCategories.length > 0
                ? excludedCategories.join(' · ')
                : 'None — all expense categories are currently shared in meal rate.'}
            </div>
          </div>
        </div>
      </section>

      {/* Member Financial Settlement Table & Today's Meal Overview */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="rounded-xl border border-slate-200/90 bg-white xl:col-span-8 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Member Financial Summary
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Opening balance, monthly deposit, Lunch/Dinner counts, meal cost, adjustments &amp;
                closing BDT balance
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
            >
              Full Reports
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-5 py-3">Member</th>
                  <th className="px-3 py-3 text-right">Prev. / Open</th>
                  <th className="px-3 py-3 text-right">Deposit</th>
                  <th className="px-3 py-3 text-right">L / D (Total)</th>
                  <th className="px-3 py-3 text-right">Meal Cost</th>
                  <th className="px-3 py-3 text-right">Adj.</th>
                  <th className="px-5 py-3 text-right">Closing Bal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {memberSummaries.map((m) => (
                  <tr key={m.username} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#0B1324] dark:text-slate-100">
                          {m.fullName}
                        </span>
                        {m.lifecycleState !== 'ACTIVE' && (
                          <span className="rounded-md border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {m.lifecycleState}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {m.username} · {m.role === 'MASTER_ADMIN' ? 'Admin' : 'Member'}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      <div>{formatBDT(m.previousBalance)}</div>
                      {m.openingBalance !== 0 && (
                        <div className="text-[10px] text-slate-400">
                          Open {formatBDTCompact(m.openingBalance)}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-[#0B1324] tabular-nums dark:text-slate-100">
                      {formatBDT(m.totalDeposit)}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-slate-700 tabular-nums dark:text-slate-300">
                      {m.lunchCount}/{m.dinnerCount} ({m.totalMeals})
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-slate-700 tabular-nums dark:text-slate-300">
                      {formatBDT(m.mealCost)}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {formatBDT(m.adjustments)}
                    </td>
                    <td
                      className={`px-5 py-3.5 text-right font-mono font-semibold tabular-nums ${
                        m.balance >= 0
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      <div>
                        {m.balance > 0 ? '+' : ''}
                        {formatBDT(m.balance)}
                      </div>
                      <div className="text-[10px] font-medium uppercase opacity-75">
                        {m.settlementStatus}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white xl:col-span-4 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Today&apos;s Meal Overview
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Lunch &amp; Dinner schedule status for {dashboard.todayDate}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#14B8A6]"
            >
              Manage
            </button>
          </div>

          <div className="divide-y divide-slate-100 px-6 dark:divide-slate-800">
            {todayMealOverview.map((row) => (
              <div key={row.username} className="flex items-center justify-between py-3.5">
                <div>
                  <div className="text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                    {row.fullName}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Tomorrow: L {row.tomorrowLunchOn ? 'ON' : 'OFF'} · D{' '}
                    {row.tomorrowDinnerOn ? 'ON' : 'OFF'}
                  </div>
                </div>
                <div className="flex items-center gap-4 font-mono text-xs">
                  <div className="text-right">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Lunch</div>
                    <div
                      className={`font-semibold ${
                        row.todayLunchOn
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {row.todayLunchOn ? 'ON' : 'OFF'}
                      {row.todayActualLunch !== null ? ` (${row.todayActualLunch})` : ''}
                    </div>
                  </div>
                  <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />
                  <div className="text-right">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Dinner
                    </div>
                    <div
                      className={`font-semibold ${
                        row.todayDinnerOn
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {row.todayDinnerOn ? 'ON' : 'OFF'}
                      {row.todayActualDinner !== null ? ` (${row.todayActualDinner})` : ''}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 bg-[#F7F7F5] px-6 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <span>Today&apos;s Scheduled Headcount</span>
            <span className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
              {kpis.todayScheduledLunch} Lunch · {kpis.todayScheduledDinner} Dinner
            </span>
          </div>
        </div>
      </section>

      {/* Category Breakdown & Latest Audit Trail */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-6 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#0B1324] dark:text-slate-100">
                  Expense Category Breakdown
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Share of approved expenses across mess categories
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-[#0B1324] tabular-nums dark:text-slate-100">
                {formatBDT(totalCategorySpend)}
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {categoryBreakdown.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  No expenses categorized in this period.
                </p>
              ) : (
                categoryBreakdown.slice(0, 5).map((cat) => (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {cat.category}{' '}
                        <span className="font-mono text-[10px] text-slate-400">
                          ({cat.includedInMealRate ? 'Included' : 'Excluded'})
                        </span>
                      </span>
                      <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                        {formatBDT(cat.amount)} ({cat.percentage}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-sm ${
                          cat.includedInMealRate
                            ? 'bg-[#0F766E] dark:bg-[#14B8A6]'
                            : 'bg-slate-400 dark:bg-slate-600'
                        }`}
                        style={{ width: `${cat.percentage}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5 lg:border-t-0 lg:border-l lg:pl-6 lg:pt-0 dark:border-slate-800">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Latest Audit Trail (Dhaka BST)
            </div>
            <div className="mt-3 space-y-2.5">
              {recentActivity.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">No audit entries yet.</p>
              ) : (
                recentActivity.slice(0, 5).map((log) => (
                  <div key={log.id} className="flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                        {log.actor}
                      </span>{' '}
                      <span className="text-slate-600 dark:text-slate-300">{log.details}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                      {formatDhakaDateTime(log.timestamp)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
