import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import {
  downloadIndividualStatementPdfApi,
  downloadLedgerReportPdfApi,
  exportLedgerReportGoogleSheetApi,
} from '../lib/api';
import { formatBDT, formatMonthLabel } from '../lib/formatters';
import { EXPENSE_CATEGORIES, type AuthSessionUser, type MessDashboardData } from '../types/mess';

type ReportTab =
  | 'monthly'
  | 'comparison'
  | 'deposits'
  | 'expenses'
  | 'lunch'
  | 'dinner'
  | 'member_meals'
  | 'meal_rate'
  | 'member_balance';

const REPORT_TABS: Array<{ id: ReportTab; label: string }> = [
  { id: 'monthly', label: 'Monthly Financial' },
  { id: 'comparison', label: 'Month Comparison' },
  { id: 'deposits', label: 'Deposit Report' },
  { id: 'expenses', label: 'Expense Report' },
  { id: 'lunch', label: 'Lunch Report' },
  { id: 'dinner', label: 'Dinner Report' },
  { id: 'member_meals', label: 'Member Meal Report' },
  { id: 'meal_rate', label: 'Meal Rate Report' },
  { id: 'member_balance', label: 'Member Balance Report' },
];

interface ReportsPanelProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
}

export function ReportsPanel({ dashboard, currentUser }: ReportsPanelProps) {
  const [activeReport, setActiveReport] = useState<ReportTab>('monthly');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [ledgerPdfBusy, setLedgerPdfBusy] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [exportedSheet, setExportedSheet] = useState<{ title: string; url: string } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const comparisonRows = useMemo(
    () => dashboard.monthlyComparison || [],
    [dashboard.monthlyComparison]
  );
  const [compareMonthA, setCompareMonthA] = useState(comparisonRows[0]?.month || '');
  const [compareMonthB, setCompareMonthB] = useState(
    comparisonRows[1]?.month || comparisonRows[0]?.month || ''
  );

  useEffect(() => {
    if (comparisonRows.length > 0) {
      if (!comparisonRows.some((r) => r.month === compareMonthA)) {
        setCompareMonthA(comparisonRows[0].month);
      }
      if (!comparisonRows.some((r) => r.month === compareMonthB)) {
        setCompareMonthB((comparisonRows[1] || comparisonRows[0]).month);
      }
    }
  }, [comparisonRows, compareMonthA, compareMonthB]);

  const isMaster = currentUser.role === 'MASTER_ADMIN';
  const canExport = isMaster || currentUser.permissions.export_reports;

  const excludedSet = new Set(dashboard.inspection.settings.excludedExpenseCategories || []);
  const includedCategories = EXPENSE_CATEGORIES.filter((c) => !excludedSet.has(c));
  const excludedCategories = EXPENSE_CATEGORIES.filter((c) => excludedSet.has(c));

  const matchesDateRange = (d: string) => {
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  const approvedDeposits = dashboard.deposits.filter(
    (d) => d.approvalStatus === 'APPROVED' && matchesDateRange(d.date)
  );
  const approvedExpenses = dashboard.expenses.filter(
    (e) => e.approvalStatus === 'APPROVED' && matchesDateRange(e.date)
  );
  const rangedMeals = dashboard.meals.filter((m) => matchesDateRange(m.date));
  const excludedDepositCount =
    dashboard.deposits.filter((d) => matchesDateRange(d.date)).length - approvedDeposits.length;
  const excludedExpenseCount =
    dashboard.expenses.filter((e) => matchesDateRange(e.date)).length - approvedExpenses.length;

  const downloadDelimited = (
    filename: string,
    delimiter: ',' | '\t',
    mime: string,
    headers: string[],
    rows: Array<Array<string | number>>
  ) => {
    const formatCell = (v: string | number) =>
      delimiter === ','
        ? `"${String(v).replace(/"/g, '""')}"`
        : String(v).replace(/\t|\r|\n/g, ' ');
    const lines = [headers.map(formatCell).join(delimiter), ...rows.map((r) => r.map(formatCell).join(delimiter))];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const buildActiveDataset = (): {
    baseName: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  } => {
    const period =
      fromDate || toDate
        ? `${fromDate || 'start'}_to_${toDate || 'end'}`
        : dashboard.selectedMonth;
    if (activeReport === 'comparison') {
      return {
        baseName: `the-mess-month-comparison-${period}`,
        headers: [
          'Month',
          'Label',
          'Status',
          'Deposits (BDT)',
          'Total Expenses (BDT)',
          'Eligible Expenses (BDT)',
          'Excluded Expenses (BDT)',
          'Lunch',
          'Dinner',
          'Total Meals',
          'Meal Rate (BDT)',
          'Remaining Cash (BDT)',
          'Active Members',
        ],
        rows: comparisonRows.map((c) => [
          c.month,
          c.monthLabel,
          c.status,
          (Number(c.totalDeposits) || 0).toFixed(2),
          (Number(c.totalExpenses) || 0).toFixed(2),
          (Number(c.eligibleExpenses) || 0).toFixed(2),
          (Number(c.excludedExpenses) || 0).toFixed(2),
          c.totalLunch,
          c.totalDinner,
          c.totalMeals,
          (Number(c.mealRate) || 0).toFixed(2),
          (Number(c.remainingCash) || 0).toFixed(2),
          c.activeMembersCount,
        ]),
      };
    }
    if (activeReport === 'deposits') {
      return {
        baseName: `the-mess-deposits-${period}`,
        headers: ['ID', 'Date', 'Member', 'Method', 'Reference', 'Description', 'Amount (BDT)'],
        rows: approvedDeposits.map((d) => [
          d.id,
          d.date,
          d.username,
          d.paymentMethod || 'CASH',
          d.transactionRef || '',
          d.description,
          (Number(d.amount) || 0).toFixed(2),
        ]),
      };
    }
    if (activeReport === 'expenses') {
      return {
        baseName: `the-mess-expenses-${period}`,
        headers: [
          'ID',
          'Date',
          'Category',
          'Meal Rate Eligible',
          'Description',
          'Paid By',
          'Method',
          'Reference',
          'Amount (BDT)',
          'Note',
        ],
        rows: approvedExpenses.map((e) => [
          e.id,
          e.date,
          e.category,
          excludedSet.has(e.category) ? 'Excluded' : 'Included',
          e.description,
          e.paidByUsername,
          e.paymentMethod || 'CASH',
          e.transactionRef || '',
          (Number(e.amount) || 0).toFixed(2),
          e.note,
        ]),
      };
    }
    if (activeReport === 'lunch') {
      return {
        baseName: `the-mess-lunch-report-${period}`,
        headers: ['Date', 'Member', 'Lunch Count', 'Estimated Cost (BDT)'],
        rows: rangedMeals.map((m) => [
          m.date,
          m.username,
          m.lunch,
          ((Number(m.lunch) || 0) * (Number(dashboard.kpis.mealRate) || 0)).toFixed(2),
        ]),
      };
    }
    if (activeReport === 'dinner') {
      return {
        baseName: `the-mess-dinner-report-${period}`,
        headers: ['Date', 'Member', 'Dinner Count', 'Estimated Cost (BDT)'],
        rows: rangedMeals.map((m) => [
          m.date,
          m.username,
          m.dinner,
          ((Number(m.dinner) || 0) * (Number(dashboard.kpis.mealRate) || 0)).toFixed(2),
        ]),
      };
    }
    return {
      baseName: `the-mess-financial-summary-${period}`,
      headers: [
        'Member',
        'Role',
        'Opening Balance (BDT)',
        'Previous Balance (BDT)',
        'Deposit (BDT)',
        'Lunch',
        'Dinner',
        'Total Meals',
        'Meal Cost (BDT)',
        'Adjustments (BDT)',
        'Closing Balance (BDT)',
        'Settlement Status',
      ],
      rows: dashboard.memberSummaries.map((m) => [
        m.username,
        m.role,
        (Number(m.openingBalance) || 0).toFixed(2),
        (Number(m.previousBalance) || 0).toFixed(2),
        (Number(m.totalDeposit) || 0).toFixed(2),
        m.lunchCount,
        m.dinnerCount,
        m.totalMeals,
        (Number(m.mealCost) || 0).toFixed(2),
        (Number(m.adjustments) || 0).toFixed(2),
        (Number(m.balance) || 0).toFixed(2),
        m.settlementStatus,
      ]),
    };
  };

  const handleExportFormat = (format: 'csv' | 'tsv') => {
    const ds = buildActiveDataset();
    if (format === 'csv') {
      downloadDelimited(`${ds.baseName}.csv`, ',', 'text/csv;charset=utf-8;', ds.headers, ds.rows);
    } else {
      downloadDelimited(
        `${ds.baseName}.tsv`,
        '\t',
        'text/tab-separated-values;charset=utf-8;',
        ds.headers,
        ds.rows
      );
    }
  };

  const handleDownloadOwnStatementPdf = async () => {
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
      setPdfError(err instanceof Error ? err.message : 'Unable to download statement PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownloadLedgerPdf = async () => {
    setLedgerPdfBusy(true);
    setPdfError(null);
    try {
      await downloadLedgerReportPdfApi(
        dashboard.inspection.spreadsheetId,
        dashboard.selectedMonth,
        fromDate || undefined,
        toDate || undefined
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to generate authorized ledger PDF.');
    } finally {
      setLedgerPdfBusy(false);
    }
  };

  const handleExportGoogleSheet = async () => {
    setSheetBusy(true);
    setPdfError(null);
    setExportedSheet(null);
    try {
      const res = await exportLedgerReportGoogleSheetApi({
        spreadsheetId: dashboard.inspection.spreadsheetId,
        month: dashboard.selectedMonth,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      setExportedSheet({ title: res.title, url: res.spreadsheetUrl });
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : 'Unable to export report to a new Google Sheet.'
      );
    } finally {
      setSheetBusy(false);
    }
  };

  const totalLunch = rangedMeals.reduce((s, m) => s + m.lunch, 0);
  const totalDinner = rangedMeals.reduce((s, m) => s + m.dinner, 0);

  const monthAData = comparisonRows.find((r) => r.month === compareMonthA) || null;
  const monthBData = comparisonRows.find((r) => r.month === compareMonthB) || null;

  return (
    <div className="space-y-6">
      {/* Header & Export Toolbar */}
      <section className="space-y-4 rounded-xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
              Financial &amp; Meal Reports · {formatMonthLabel(dashboard.selectedMonth)}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Audited statements formatted in Bangladeshi Taka (৳) with multi-month comparison and
              authorized CSV, TSV, PDF, and Google Sheets export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {dashboard.selectedMonth !== 'ALL' && (
              <button
                type="button"
                disabled={pdfBusy}
                onClick={handleDownloadOwnStatementPdf}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <FileText className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                {pdfBusy ? 'Generating PDF...' : 'My Statement PDF'}
              </button>
            )}
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() => handleExportFormat('csv')}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExportFormat('tsv')}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                  TSV
                </button>
                <button
                  type="button"
                  disabled={ledgerPdfBusy}
                  onClick={handleDownloadLedgerPdf}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <FileText className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
                  {ledgerPdfBusy ? 'Building PDF...' : 'Authorized PDF'}
                </button>
                <button
                  type="button"
                  disabled={sheetBusy}
                  onClick={handleExportGoogleSheet}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F766E] px-3 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  {sheetBusy ? 'Creating Sheet...' : 'Google Sheet'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-slate-800 dark:hover:bg-slate-700"
                >
                  <Printer className="h-3.5 w-3.5 text-[#14B8A6]" />
                  Print
                </button>
              </>
            )}
          </div>
        </div>

        {/* Date-Range Filter Bar for Ledger Exports & Tables */}
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3.5 text-xs print:hidden dark:border-slate-800">
          <span className="font-semibold text-slate-600 dark:text-slate-300">
            Optional Date Range Filter:
          </span>
          <div className="flex items-center gap-2">
            <label className="text-slate-500 dark:text-slate-400">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-white px-2.5 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-slate-500 dark:text-slate-400">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-white px-2.5 font-mono text-xs text-[#0B1324] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="h-8 rounded-md border border-slate-200 px-2.5 font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              Clear Range
            </button>
          )}
        </div>
      </section>

      {pdfError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {pdfError}
        </div>
      )}

      {exportedSheet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/50 dark:text-[#14B8A6]">
          <span>Exported spreadsheet created: {exportedSheet.title}</span>
          <a
            href={exportedSheet.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F766E] px-3 py-1.5 font-semibold text-white hover:bg-[#0D625B]"
          >
            Open Google Sheet <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      )}

      {/* 9 Report Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 print:hidden">
        {REPORT_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveReport(tab.id)}
            className={`h-9 whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold transition-colors ${
              activeReport === tab.id
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'border border-slate-200 bg-white text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Report Content */}
      <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#0F172A]">
        {(activeReport === 'monthly' ||
          activeReport === 'member_balance' ||
          activeReport === 'member_meals') && (
          <div>
            <div className="border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                {activeReport === 'member_meals'
                  ? 'Member Lunch & Dinner Consumption Report'
                  : activeReport === 'member_balance'
                  ? 'Member Net Settlement & Carry-Forward Report (BDT)'
                  : 'Monthly Financial Statement'}
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-6 py-3">Member</th>
                    <th className="px-3 py-3 text-right">Opening (৳)</th>
                    <th className="px-3 py-3 text-right">Prev. Bal (৳)</th>
                    <th className="px-3 py-3 text-right">Deposit (৳)</th>
                    <th className="px-3 py-3 text-right">Lunch</th>
                    <th className="px-3 py-3 text-right">Dinner</th>
                    <th className="px-3 py-3 text-right">Total Meals</th>
                    <th className="px-3 py-3 text-right">Meal Cost (৳)</th>
                    <th className="px-3 py-3 text-right">Adj. (৳)</th>
                    <th className="px-6 py-3 text-right">Closing Bal (৳)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dashboard.memberSummaries.map((m) => (
                    <tr key={m.username}>
                      <td className="px-6 py-3.5 font-semibold text-[#0B1324] dark:text-slate-100">
                        {m.fullName} <span className="font-mono text-slate-400">({m.username})</span>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-300">
                        {formatBDT(m.openingBalance)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-300">
                        {formatBDT(m.previousBalance)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-100">
                        {formatBDT(m.totalDeposit)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-300">
                        {m.lunchCount}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-300">
                        {m.dinnerCount}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono font-semibold tabular-nums dark:text-slate-100">
                        {m.totalMeals}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-300">
                        {formatBDT(m.mealCost)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums dark:text-slate-300">
                        {formatBDT(m.adjustments)}
                      </td>
                      <td
                        className={`px-6 py-3.5 text-right font-mono font-bold tabular-nums ${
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
        )}

        {activeReport === 'comparison' && (
          <div className="space-y-6 p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                  Multi-Month Financial &amp; Consumption Comparison
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Computed directly from approved historical transactions and actual Lunch/Dinner logs.
                </p>
              </div>
              {comparisonRows.length >= 2 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={compareMonthA}
                    onChange={(e) => setCompareMonthA(e.target.value)}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 font-mono text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {comparisonRows.map((r) => (
                      <option key={r.month} value={r.month}>
                        {r.monthLabel}
                      </option>
                    ))}
                  </select>
                  <span className="font-mono text-slate-400">vs</span>
                  <select
                    value={compareMonthB}
                    onChange={(e) => setCompareMonthB(e.target.value)}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 font-mono text-xs font-semibold text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {comparisonRows.map((r) => (
                      <option key={r.month} value={r.month}>
                        {r.monthLabel}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {monthAData && monthBData && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: 'Deposits Delta',
                    a: monthAData.totalDeposits,
                    b: monthBData.totalDeposits,
                    money: true,
                  },
                  {
                    label: 'Expenses Delta',
                    a: monthAData.totalExpenses,
                    b: monthBData.totalExpenses,
                    money: true,
                  },
                  {
                    label: 'Total Meals Delta',
                    a: monthAData.totalMeals,
                    b: monthBData.totalMeals,
                    money: false,
                  },
                  {
                    label: 'Meal Rate Delta',
                    a: monthAData.mealRate,
                    b: monthBData.mealRate,
                    money: true,
                  },
                ].map((metric) => {
                  const diff = metric.a - metric.b;
                  return (
                    <div
                      key={metric.label}
                      className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {metric.label}
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                        {diff > 0 ? '+' : ''}
                        {metric.money ? formatBDT(diff) : diff}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {monthAData.month}: {metric.money ? formatBDT(metric.a) : metric.a} ·{' '}
                        {monthBData.month}: {metric.money ? formatBDT(metric.b) : metric.b}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-4 py-3">Month &amp; Status</th>
                    <th className="px-3 py-3 text-right">Deposits (৳)</th>
                    <th className="px-3 py-3 text-right">Expenses (৳)</th>
                    <th className="px-3 py-3 text-right">Eligible (৳)</th>
                    <th className="px-3 py-3 text-right">Lunch</th>
                    <th className="px-3 py-3 text-right">Dinner</th>
                    <th className="px-3 py-3 text-right">Meals</th>
                    <th className="px-3 py-3 text-right">Meal Rate</th>
                    <th className="px-4 py-3 text-right">Team Cash (৳)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {comparisonRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-400 dark:text-slate-500">
                        No historical months available for comparison yet.
                      </td>
                    </tr>
                  ) : (
                    comparisonRows.map((row) => (
                      <tr key={row.month} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                            {row.monthLabel}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {row.month} · {row.status} · {row.activeMembersCount} members
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-[#0F766E] dark:text-[#14B8A6]">
                          {formatBDT(row.totalDeposits)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                          {formatBDT(row.totalExpenses)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {formatBDT(row.eligibleExpenses)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-300">
                          {row.totalLunch}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-300">
                          {row.totalDinner}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums dark:text-slate-100">
                          {row.totalMeals}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-[#0B1324] dark:text-slate-100">
                          {formatBDT(row.mealRate)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-bold tabular-nums ${
                            row.remainingCash >= 0
                              ? 'text-[#0F766E] dark:text-[#14B8A6]'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatBDT(row.remainingCash)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeReport === 'deposits' && (
          <div className="overflow-x-auto">
            {excludedDepositCount > 0 && (
              <div className="border-b border-amber-200 bg-amber-50/70 px-6 py-2.5 text-[11px] font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Showing {approvedDeposits.length} approved deposit(s). Excluded{' '}
                {excludedDepositCount} pending, rejected, or voided entry(s) so totals match verified statements.
              </div>
            )}
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-6 py-3">ID</th>
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Member</th>
                  <th className="px-3 py-3">Description &amp; Ref</th>
                  <th className="px-6 py-3 text-right">Amount (৳)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {approvedDeposits.map((d) => (
                  <tr key={d.id}>
                    <td className="px-6 py-3 font-mono text-slate-500 dark:text-slate-400">
                      {d.id}
                    </td>
                    <td className="px-3 py-3 font-mono dark:text-slate-200">{d.date}</td>
                    <td className="px-3 py-3 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                      {d.username}
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                      {d.description}
                      {d.transactionRef ? (
                        <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                          [{d.paymentMethod}: {d.transactionRef}]
                        </span>
                      ) : null}
                    </td>
                    <td className="px-6 py-3 text-right font-mono font-semibold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                      {formatBDT(d.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeReport === 'expenses' && (
          <div className="overflow-x-auto">
            {excludedExpenseCount > 0 && (
              <div className="border-b border-amber-200 bg-amber-50/70 px-6 py-2.5 text-[11px] font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Showing {approvedExpenses.length} approved expense(s). Excluded{' '}
                {excludedExpenseCount} pending, rejected, or voided entry(s) so totals match verified statements.
              </div>
            )}
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-6 py-3">ID</th>
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Description</th>
                  <th className="px-3 py-3">Paid By</th>
                  <th className="px-6 py-3 text-right">Amount (৳)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {approvedExpenses.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-6 py-3 font-mono text-slate-500 dark:text-slate-400">
                      {ex.id}
                    </td>
                    <td className="px-3 py-3 font-mono dark:text-slate-200">{ex.date}</td>
                    <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                      {ex.category}{' '}
                      <span className="font-mono text-[10px] text-slate-400">
                        ({excludedSet.has(ex.category) ? 'Excluded' : 'Included'})
                      </span>
                    </td>
                    <td className="px-3 py-3 font-medium text-[#0B1324] dark:text-slate-100">
                      {ex.description}
                    </td>
                    <td className="px-3 py-3 font-mono dark:text-slate-200">
                      {ex.paidByUsername}
                    </td>
                    <td className="px-6 py-3 text-right font-mono font-semibold tabular-nums dark:text-slate-100">
                      {formatBDT(ex.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(activeReport === 'lunch' || activeReport === 'dinner') && (
          <div className="overflow-x-auto">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                {activeReport === 'lunch' ? 'Lunch Consumption Report' : 'Dinner Consumption Report'}
              </h2>
              <span className="font-mono text-xs font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                Total {activeReport === 'lunch' ? `Lunch: ${totalLunch}` : `Dinner: ${totalDinner}`}
              </span>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <th className="px-6 py-3">Date</th>
                  <th className="px-3 py-3">Member</th>
                  <th className="px-3 py-3 text-right">Count</th>
                  <th className="px-6 py-3 text-right">Estimated Value (৳)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rangedMeals.map((m) => {
                  const val = activeReport === 'lunch' ? m.lunch : m.dinner;
                  return (
                    <tr key={m.id}>
                      <td className="px-6 py-3 font-mono dark:text-slate-200">{m.date}</td>
                      <td className="px-3 py-3 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                        {m.username}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                        {val}
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                        {formatBDT(val * dashboard.kpis.mealRate)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeReport === 'meal_rate' && (
          <div className="space-y-6 p-6">
            <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
              Meal Rate Computation Breakdown (BDT)
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
              <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500 dark:text-slate-400">Eligible Expenses</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {formatBDT(dashboard.kpis.eligibleExpenses)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500 dark:text-slate-400">Excluded Expenses</div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-600 tabular-nums dark:text-slate-300">
                  {formatBDT(dashboard.kpis.excludedExpenses)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Lunch</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {dashboard.kpis.totalLunch}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Dinner</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0B1324] tabular-nums dark:text-slate-100">
                  {dashboard.kpis.totalDinner}
                </div>
              </div>
              <div className="rounded-lg border border-[#0F766E]/30 bg-teal-50/70 p-4 dark:border-teal-800 dark:bg-teal-950/50">
                <div className="text-xs text-[#0F766E] dark:text-[#14B8A6]">Meal Rate</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                  {formatBDT(dashboard.kpis.mealRate)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                  Included Expense Categories
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-300">
                  {includedCategories.join(', ')}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="font-semibold text-slate-700 dark:text-slate-300">
                  Excluded Expense Categories
                </div>
                <p className="mt-1 text-slate-500 dark:text-slate-400">
                  {excludedCategories.length > 0 ? excludedCategories.join(', ') : 'None'}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Formula: Eligible Shared Expenses ({formatBDT(dashboard.kpis.eligibleExpenses)}) ÷ Total
              Meals ({dashboard.kpis.totalMeals} = {dashboard.kpis.totalLunch} Lunch +{' '}
              {dashboard.kpis.totalDinner} Dinner) ={' '}
              <span className="font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                {formatBDT(dashboard.kpis.mealRate)}
              </span>{' '}
              per meal.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
