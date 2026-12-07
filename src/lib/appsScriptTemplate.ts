import CodeGs from '../../apps-script/Code.gs?raw';
import DatabaseGs from '../../apps-script/Database.gs?raw';
import AuthGs from '../../apps-script/Auth.gs?raw';
import PermissionsGs from '../../apps-script/Permissions.gs?raw';
import DashboardGs from '../../apps-script/Dashboard.gs?raw';
import DepositsGs from '../../apps-script/Deposits.gs?raw';
import ExpensesGs from '../../apps-script/Expenses.gs?raw';
import MealsGs from '../../apps-script/Meals.gs?raw';
import ReportsGs from '../../apps-script/Reports.gs?raw';
import MonthlyStatementsGs from '../../apps-script/MonthlyStatements.gs?raw';
import IndexHtml from '../../apps-script/Index.html?raw';
import StylesHtml from '../../apps-script/Styles.html?raw';
import JavaScriptHtml from '../../apps-script/JavaScript.html?raw';

export interface AppsScriptFileEntry {
  filename: string;
  kind: 'Server Script (.gs)' | 'HTML Template (.html)';
  description: string;
  content: string;
}

export const APPS_SCRIPT_BUNDLE: AppsScriptFileEntry[] = [
  {
    filename: 'Code.gs',
    kind: 'Server Script (.gs)',
    description:
      'Web App entry point (doGet) and automatic THE MESS — MEAL 2027 DATABASE creation stored in Script Properties.',
    content: CodeGs,
  },
  {
    filename: 'Database.gs',
    kind: 'Server Script (.gs)',
    description:
      '18-sheet normalized schema initializer (with CASH_RECONCILIATION, DAILY_CLOSINGS, DISPUTE_REQUESTS, SYSTEM_HEALTH), lifecycle columns, Period Lock guard, LockService write safety, and Bangladesh BDT formatter.',
    content: DatabaseGs,
  },
  {
    filename: 'Auth.gs',
    kind: 'Server Script (.gs)',
    description:
      'Salted key-stretched SHA-256 hashing, CacheService random sessions, lockout/SUSPENDED/EXITED & Maintenance Mode guard, and LOGIN_HISTORY auditing.',
    content: AuthGs,
  },
  {
    filename: 'Permissions.gs',
    kind: 'Server Script (.gs)',
    description: '21 configurable per-member permissions with immutable Administrator (MASTER_ADMIN) guard.',
    content: PermissionsGs,
  },
  {
    filename: 'Dashboard.gs',
    kind: 'Server Script (.gs)',
    description: 'APPROVED-only KPI totals, OPENING_BALANCE & carry-forward balances, monthlyComparison matrix, cash reconciliations, daily closings, disputes, and member activity history.',
    content: DashboardGs,
  },
  {
    filename: 'Deposits.gs',
    kind: 'Server Script (.gs)',
    description: 'Normalized 19-column DEPOSITS CRUD with payment verification, Drive receipts, approval workflow, duplicate prevention, and VOID-only cancellation.',
    content: DepositsGs,
  },
  {
    filename: 'Expenses.gs',
    kind: 'Server Script (.gs)',
    description: 'Normalized 21-column EXPENSES CRUD with payment verification, category tracking, approval workflow, duplicate prevention, and VOID-only cancellation.',
    content: ExpensesGs,
  },
  {
    filename: 'Meals.gs',
    kind: 'Server Script (.gs)',
    description:
      'Strict Lunch & Dinner ONLY (0/1 duplicate-free MEALS) separated from MEAL_STATUS ON/OFF scheduling with Admin override notifications.',
    content: MealsGs,
  },
  {
    filename: 'Reports.gs',
    kind: 'Server Script (.gs)',
    description:
      'Opening balances, member lifecycle/exit, cash reconciliation, daily closings, financial disputes, Google Sheet export, CSV export, Drive backups, and System Health monitor.',
    content: ReportsGs,
  },
  {
    filename: 'MonthlyStatements.gs',
    kind: 'Server Script (.gs)',
    description:
      'MEAL 2027 monthly closing, Google Drive PDF archival, strictly private MailApp email delivery, EMAIL_LOG & SYSTEM_HEALTH tracking, auto-close triggers, backup/restore, and self-tests.',
    content: MonthlyStatementsGs,
  },
  {
    filename: 'Index.html',
    kind: 'HTML Template (.html)',
    description: 'THE MESS standalone Apps Script Web App shell.',
    content: IndexHtml,
  },
  {
    filename: 'Styles.html',
    kind: 'HTML Template (.html)',
    description: 'Deep midnight navy, warm off-white, and restrained teal stylesheet.',
    content: StylesHtml,
  },
  {
    filename: 'JavaScript.html',
    kind: 'HTML Template (.html)',
    description: 'Client controller invoking google.script.run endpoints.',
    content: JavaScriptHtml,
  },
];
