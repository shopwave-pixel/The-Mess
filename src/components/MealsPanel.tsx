import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Calendar, CalendarClock, Check, Clock, Lock, Shield, Trash2 } from 'lucide-react';
import { deleteActualMealApi, saveActualMealsApi, updateMealScheduleApi } from '../lib/api';
import type { AuthSessionUser, MealEntry, MessDashboardData } from '../types/mess';
import { ConfirmDialog } from './ConfirmDialog';
import { MonthlyCalendarView } from './MonthlyCalendarView';

interface MealsPanelProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
  onRefresh: () => Promise<void>;
  initialTab?: 'schedule' | 'actual' | 'calendar';
}

export function MealsPanel({
  dashboard,
  currentUser,
  onRefresh,
  initialTab = 'schedule',
}: MealsPanelProps) {
  const isClosed = dashboard.selectedMonthClosed;
  const isMaster = currentUser.role === 'MASTER_ADMIN' && currentUser.username === 'MRINAL';
  const myProfile = dashboard.members.find((m) => m.username === currentUser.username);
  const isMemberActive = !myProfile || myProfile.lifecycleState === 'ACTIVE';

  const canSchedule =
    !isClosed && isMemberActive && (isMaster || currentUser.permissions.change_own_schedule);
  const canEditOthersMeals = isMaster || currentUser.permissions.edit_others_meals;
  const canRecordOwnMeals =
    !isClosed &&
    isMemberActive &&
    (isMaster || currentUser.permissions.add_own_meals || currentUser.permissions.edit_own_meals);
  const canDeleteMeals =
    !isClosed && isMemberActive && (isMaster || currentUser.permissions.delete_meals);

  const [subTab, setSubTab] = useState<'schedule' | 'actual' | 'calendar'>(initialTab);

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);

  // Schedule state (MEAL_STATUS — strictly Lunch & Dinner ON/OFF)
  const [schedDate, setSchedDate] = useState(dashboard.todayDate);
  const [schedMember, setSchedMember] = useState(currentUser.username);
  const [lunchOn, setLunchOn] = useState(true);
  const [dinnerOn, setDinnerOn] = useState(true);

  // Actual Meals state (MEALS — strictly Lunch & Dinner 0/1)
  const [mealDate, setMealDate] = useState(dashboard.todayDate);
  const [mealGrid, setMealGrid] = useState<
    Record<string, { lunch: 0 | 1; dinner: 0 | 1; note: string }>
  >({});

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    targetTab: string;
    description: string;
    details: string[];
    confirmLabel: string;
    destructive?: boolean;
    action: () => Promise<void>;
  } | null>(null);

  // Sync schedule toggles with existing row when member/date changes
  useEffect(() => {
    const existing = dashboard.mealSchedules.find(
      (s) => s.date === schedDate && s.username === schedMember
    );
    if (existing) {
      setLunchOn(existing.lunchOn);
      setDinnerOn(existing.dinnerOn);
    } else {
      setLunchOn(true);
      setDinnerOn(true);
    }
  }, [dashboard.mealSchedules, schedDate, schedMember]);

  // Sync actual meal grid with existing records when mealDate changes (prevents duplicates!)
  useEffect(() => {
    const next: Record<string, { lunch: 0 | 1; dinner: 0 | 1; note: string }> = {};
    for (const m of dashboard.members) {
      if (!canEditOthersMeals && m.username !== currentUser.username) continue;
      const existing = dashboard.meals.find(
        (rec) => rec.date === mealDate && rec.username === m.username
      );
      const sched = dashboard.mealSchedules.find(
        (s) => s.date === mealDate && s.username === m.username
      );
      next[m.username] = {
        lunch: existing ? existing.lunch : sched ? (sched.lunchOn ? 1 : 0) : 0,
        dinner: existing ? existing.dinner : sched ? (sched.dinnerOn ? 1 : 0) : 0,
        note: existing?.note || '',
      };
    }
    setMealGrid(next);
  }, [
    dashboard.members,
    dashboard.meals,
    dashboard.mealSchedules,
    mealDate,
    canEditOthersMeals,
    currentUser.username,
  ]);

  const schedMembersList = useMemo(() => {
    if (isMaster) return dashboard.members;
    return dashboard.members.filter((m) => m.username === currentUser.username);
  }, [dashboard.members, isMaster, currentUser.username]);

  const isTodaySelected = schedDate === dashboard.todayDate;
  const lunchCutLocked =
    !isMaster && isTodaySelected && dashboard.cutoffState.lunchLockedForMembers;
  const dinnerCutLocked =
    !isMaster && isTodaySelected && dashboard.cutoffState.dinnerLockedForMembers;

  const handleSaveSchedule = (e: FormEvent) => {
    e.preventDefault();
    if (isClosed) return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: 'Save Lunch & Dinner Schedule',
      targetTab: 'MEAL_STATUS',
      description:
        'Updates the scheduled ON/OFF status in MEAL_STATUS. Actual billed consumption in MEALS remains separate.',
      details: [
        `Member: ${schedMember}`,
        `Date: ${schedDate}`,
        `Lunch: ${lunchOn ? 'ON' : 'OFF'} · Dinner: ${dinnerOn ? 'ON' : 'OFF'}`,
      ],
      confirmLabel: 'Save Meal Schedule',
      action: async () => {
        setBusy(true);
        try {
          await updateMealScheduleApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            date: schedDate,
            username: schedMember,
            lunchOn,
            dinnerOn,
          });
          setNotice(
            `Schedule saved for ${schedMember} (${schedDate}): Lunch ${
              lunchOn ? 'ON' : 'OFF'
            }, Dinner ${dinnerOn ? 'ON' : 'OFF'}.`
          );
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleSaveActualMeals = (e: FormEvent) => {
    e.preventDefault();
    if (isClosed) return;
    setError(null);
    setNotice(null);
    const entries = Object.entries(mealGrid).map(([uname, val]) => ({
      username: uname,
      lunch: val.lunch,
      dinner: val.dinner,
      note: val.note,
    }));

    if (entries.length === 0) return;

    setConfirmState({
      open: true,
      title: 'Save Actual Meal Counts (0/1)',
      targetTab: 'MEALS',
      description:
        'Records actual Lunch & Dinner consumption (0 or 1) into MEALS. Existing records for the same member and date are updated cleanly without creating duplicates.',
      details: entries.map(
        (en) => `${en.username} (${mealDate}): Lunch=${en.lunch}, Dinner=${en.dinner}`
      ),
      confirmLabel: 'Save Actual Meals',
      action: async () => {
        setBusy(true);
        try {
          await saveActualMealsApi({
            spreadsheetId: dashboard.inspection.spreadsheetId,
            date: mealDate,
            entries,
          });
          setNotice(`Actual Lunch & Dinner entries saved for ${mealDate}.`);
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const requestDeleteMeal = (rec: MealEntry) => {
    if (isClosed) return;
    setError(null);
    setNotice(null);
    setConfirmState({
      open: true,
      title: 'Delete Meal Record',
      targetTab: 'MEALS',
      description: 'Deletes this actual meal consumption entry and updates the monthly meal rate.',
      details: [
        `ID: ${rec.id}`,
        `${rec.username} · ${rec.date}`,
        `Lunch=${rec.lunch}, Dinner=${rec.dinner}`,
      ],
      confirmLabel: 'Delete Meal Entry',
      destructive: true,
      action: async () => {
        setBusy(true);
        try {
          await deleteActualMealApi(rec.id, dashboard.inspection.spreadsheetId);
          setNotice(`Deleted meal entry ${rec.id}.`);
          await onRefresh();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  return (
    <div className="space-y-6">
      {isClosed && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            This accounting month is CLOSED &amp; LOCKED. Meal schedule changes and actual meal
            logging for this period are disabled unless reopened by Master Admin MRINAL.
          </span>
        </div>
      )}

      {/* Sub-navigation between Schedule, Actual Consumption & Monthly Calendar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200/90 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubTab('schedule');
              setError(null);
              setNotice(null);
            }}
            className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
              subTab === 'schedule'
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'border border-slate-200 bg-white text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Meal ON / OFF Scheduling
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('actual');
              setError(null);
              setNotice(null);
            }}
            className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
              subTab === 'actual'
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'border border-slate-200 bg-white text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Actual Meal Consumption (0 / 1)
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('calendar');
              setError(null);
              setNotice(null);
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-colors ${
              subTab === 'calendar'
                ? 'bg-[#0B1324] text-white dark:bg-[#0F766E]'
                : 'border border-slate-200 bg-white text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            Monthly Calendar
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
          <Clock className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
          <span>
            Cut-offs · Lunch {dashboard.cutoffState.lunchCutoffTime}
            {dashboard.cutoffState.lunchLockedForMembers ? ' (LOCKED)' : ' (OPEN)'} · Dinner{' '}
            {dashboard.cutoffState.dinnerCutoffTime}
            {dashboard.cutoffState.dinnerLockedForMembers ? ' (LOCKED)' : ' (OPEN)'}
          </span>
        </div>
      </div>

      {!isClosed &&
        isTodaySelected &&
        subTab === 'schedule' &&
        (dashboard.cutoffState.lunchLockedForMembers ||
          dashboard.cutoffState.dinnerLockedForMembers) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <div>
              <span className="font-semibold">Cut-off Notice ({dashboard.dhakaTimeHHMM} BST): </span>
              {dashboard.cutoffState.lunchLockedForMembers &&
                `Today's Lunch closed at ${dashboard.cutoffState.lunchCutoffTime}. `}
              {dashboard.cutoffState.dinnerLockedForMembers &&
                `Today's Dinner closed at ${dashboard.cutoffState.dinnerCutoffTime}. `}
              {isMaster
                ? 'Master Admin override is active — member will receive an in-app notification.'
                : 'Only Master Admin MRINAL can override today’s locked cut-off.'}
            </div>
            {isMaster && (
              <span className="rounded-md border border-[#0F766E]/40 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#0F766E] dark:border-teal-700 dark:bg-slate-900 dark:text-[#14B8A6]">
                ADMIN OVERRIDE ENABLED
              </span>
            )}
          </div>
        )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
          {notice}
        </div>
      )}

      {subTab === 'calendar' ? (
        <MonthlyCalendarView
          dashboard={dashboard}
          onSelectDate={(isoDate, target) => {
            if (target === 'schedule') {
              setSchedDate(isoDate);
              setSubTab('schedule');
            } else {
              setMealDate(isoDate);
              setSubTab('actual');
            }
          }}
        />
      ) : subTab === 'schedule' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Mobile-friendly Lunch & Dinner ON/OFF Toggle Desk */}
          <section className="rounded-xl border border-slate-200/90 bg-white p-6 xl:col-span-5 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                  Lunch &amp; Dinner Toggle
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Separate from actual billing · Strictly Lunch &amp; Dinner
                </p>
              </div>
              {isMaster && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                  <Shield className="h-3.5 w-3.5" /> Admin Override
                </span>
              )}
            </div>

            {!canSchedule ? (
              <div className="mt-5 rounded-lg border border-slate-200 bg-[#F7F7F5] p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                {isClosed
                  ? 'Meal scheduling is locked for this closed accounting month.'
                  : 'Your account currently does not have permission to edit meal schedules.'}
              </div>
            ) : (
              <form onSubmit={handleSaveSchedule} className="mt-5 space-y-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Member
                    </label>
                    <select
                      value={schedMember}
                      onChange={(e) => setSchedMember(e.target.value)}
                      disabled={!isMaster}
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-semibold text-[#0B1324] focus:border-[#0F766E] focus:outline-none disabled:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800"
                    >
                      {schedMembersList.map((m) => (
                        <option key={m.username} value={m.username}>
                          {m.username}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Date
                    </label>
                    <input
                      type="date"
                      value={schedDate}
                      onChange={(e) => setSchedDate(e.target.value)}
                      required
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Quick Today / Tomorrow Preset */}
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setSchedDate(dashboard.todayDate)}
                    className={`h-8 rounded-md border px-3 font-medium ${
                      schedDate === dashboard.todayDate
                        ? 'border-[#0B1324] bg-[#0B1324] text-white dark:border-[#0F766E] dark:bg-[#0F766E]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    Today ({dashboard.todayDate})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedDate(dashboard.tomorrowDate)}
                    className={`h-8 rounded-md border px-3 font-medium ${
                      schedDate === dashboard.tomorrowDate
                        ? 'border-[#0B1324] bg-[#0B1324] text-white dark:border-[#0F766E] dark:bg-[#0F766E]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    Tomorrow ({dashboard.tomorrowDate})
                  </button>
                </div>

                {/* Dedicated Lunch & Dinner Switch Cards */}
                <div className="grid grid-cols-2 gap-4">
                  <button
                    type="button"
                    disabled={lunchCutLocked}
                    onClick={() => setLunchOn((v) => !v)}
                    className={`flex flex-col items-start justify-between rounded-xl border p-4 text-left transition-colors disabled:opacity-50 ${
                      lunchOn
                        ? 'border-[#0F766E] bg-teal-50/70 dark:border-[#14B8A6] dark:bg-teal-950/40'
                        : 'border-slate-200 bg-[#F7F7F5] dark:border-slate-700 dark:bg-slate-900'
                    }`}
                  >
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Lunch
                    </span>
                    <span
                      className={`mt-2 font-display text-2xl font-bold ${
                        lunchOn
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {lunchOn ? 'ON' : 'OFF'}
                    </span>
                    <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {lunchCutLocked
                        ? `Locked (${dashboard.cutoffState.lunchCutoffTime})`
                        : 'Tap to toggle'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={dinnerCutLocked}
                    onClick={() => setDinnerOn((v) => !v)}
                    className={`flex flex-col items-start justify-between rounded-xl border p-4 text-left transition-colors disabled:opacity-50 ${
                      dinnerOn
                        ? 'border-[#0F766E] bg-teal-50/70 dark:border-[#14B8A6] dark:bg-teal-950/40'
                        : 'border-slate-200 bg-[#F7F7F5] dark:border-slate-700 dark:bg-slate-900'
                    }`}
                  >
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Dinner
                    </span>
                    <span
                      className={`mt-2 font-display text-2xl font-bold ${
                        dinnerOn
                          ? 'text-[#0F766E] dark:text-[#14B8A6]'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {dinnerOn ? 'ON' : 'OFF'}
                    </span>
                    <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {dinnerCutLocked
                        ? `Locked (${dashboard.cutoffState.dinnerCutoffTime})`
                        : 'Tap to toggle'}
                    </span>
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] text-sm font-semibold text-white transition-colors hover:bg-[#0D625B] disabled:opacity-60"
                >
                  <CalendarClock className="h-4 w-4" />
                  Save Schedule Status
                </button>
              </form>
            )}
          </section>

          {/* Schedule Matrix Board */}
          <section className="rounded-xl border border-slate-200/90 bg-white xl:col-span-7 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Scheduled Meal Board
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upcoming &amp; active ON/OFF preferences recorded in MEAL_STATUS
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-5 py-3">Date</th>
                    <th className="px-3 py-3">Member</th>
                    <th className="px-3 py-3">Lunch</th>
                    <th className="px-3 py-3">Dinner</th>
                    <th className="px-5 py-3">Updated By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dashboard.mealSchedules.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-10 text-center text-slate-400 dark:text-slate-500"
                      >
                        No explicit ON/OFF schedule entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    dashboard.mealSchedules.slice(0, 25).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                          {s.date}
                        </td>
                        <td className="px-3 py-3 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                          {s.username}
                        </td>
                        <td
                          className={`px-3 py-3 font-mono font-semibold ${
                            s.lunchOn
                              ? 'text-[#0F766E] dark:text-[#14B8A6]'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {s.lunchOn ? 'ON' : 'OFF'}
                        </td>
                        <td
                          className={`px-3 py-3 font-mono font-semibold ${
                            s.dinnerOn
                              ? 'text-[#0F766E] dark:text-[#14B8A6]'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {s.dinnerOn ? 'ON' : 'OFF'}
                        </td>
                        <td className="px-5 py-3 font-mono text-slate-500 dark:text-slate-400">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{s.updatedBy}</span>
                            {s.overriddenByAdmin && (
                              <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                                ADMIN OVERRIDE
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        /* ACTUAL MEAL CONSUMPTION (MEALS) */
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {canRecordOwnMeals && (
            <section className="rounded-xl border border-slate-200/90 bg-white p-6 xl:col-span-5 dark:border-slate-800 dark:bg-[#0F172A]">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Record Daily Meals (0 / 1)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Duplicate-safe per date &amp; member. Pre-fills from ON/OFF schedule when unlogged.
              </p>

              <form onSubmit={handleSaveActualMeals} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Meal Date
                  </label>
                  <input
                    type="date"
                    value={mealDate}
                    onChange={(e) => setMealDate(e.target.value)}
                    required
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {Object.entries(mealGrid).map(([uname, val]) => (
                    <div key={uname} className="space-y-2.5 p-4">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-sm font-bold text-[#0B1324] dark:text-slate-100">
                          {uname}
                        </span>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          Total: {val.lunch + val.dinner}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setMealGrid((prev) => ({
                              ...prev,
                              [uname]: { ...prev[uname], lunch: prev[uname].lunch === 1 ? 0 : 1 },
                            }))
                          }
                          className={`h-10 rounded-lg border font-mono text-xs font-semibold transition-colors ${
                            val.lunch === 1
                              ? 'border-[#0F766E] bg-teal-50 text-[#0F766E] dark:border-[#14B8A6] dark:bg-teal-950/50 dark:text-[#14B8A6]'
                              : 'border-slate-200 bg-[#F7F7F5] text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                          }`}
                        >
                          Lunch: {val.lunch}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setMealGrid((prev) => ({
                              ...prev,
                              [uname]: { ...prev[uname], dinner: prev[uname].dinner === 1 ? 0 : 1 },
                            }))
                          }
                          className={`h-10 rounded-lg border font-mono text-xs font-semibold transition-colors ${
                            val.dinner === 1
                              ? 'border-[#0F766E] bg-teal-50 text-[#0F766E] dark:border-[#14B8A6] dark:bg-teal-950/50 dark:text-[#14B8A6]'
                              : 'border-slate-200 bg-[#F7F7F5] text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                          }`}
                        >
                          Dinner: {val.dinner}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1324] text-sm font-semibold text-white transition-colors hover:bg-[#16223C] disabled:opacity-60 dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
                >
                  <Check className="h-4 w-4 text-[#14B8A6] dark:text-white" />
                  Save Actual Meal Counts
                </button>
              </form>
            </section>
          )}

          <section
            className={`rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#0F172A] ${
              canRecordOwnMeals ? 'xl:col-span-7' : 'xl:col-span-12'
            }`}
          >
            <div className="border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
                Actual Meal Consumption Ledger
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {dashboard.meals.length} saved Lunch &amp; Dinner records in selected period
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F7F7F5] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <th className="px-5 py-3">Date / ID</th>
                    <th className="px-3 py-3">Member</th>
                    <th className="px-3 py-3 text-right">Lunch</th>
                    <th className="px-3 py-3 text-right">Dinner</th>
                    <th className="px-3 py-3 text-right">Total</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dashboard.meals.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-5 py-10 text-center text-slate-400 dark:text-slate-500"
                      >
                        No actual meal counts recorded for this financial period yet.
                      </td>
                    </tr>
                  ) : (
                    dashboard.meals.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3 font-mono">
                          <div className="font-semibold text-[#0B1324] dark:text-slate-100">
                            {rec.date}
                          </div>
                          <div className="text-[11px] text-slate-400">{rec.id}</div>
                        </td>
                        <td className="px-3 py-3 font-mono font-semibold text-[#0B1324] dark:text-slate-100">
                          {rec.username}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                          {rec.lunch}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums dark:text-slate-200">
                          {rec.dinner}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-[#0F766E] tabular-nums dark:text-[#14B8A6]">
                          {rec.totalMeals}
                        </td>
                        <td className="px-5 py-3 text-right">
                          {canDeleteMeals && (
                            <button
                              type="button"
                              onClick={() => requestDeleteMeal(rec)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                              title="Delete meal entry"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        targetTab={confirmState?.targetTab || 'MEALS'}
        description={confirmState?.description || ''}
        details={confirmState?.details || []}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        destructive={confirmState?.destructive}
        busy={busy}
        onConfirm={async () => {
          if (!confirmState) return;
          try {
            await confirmState.action();
            setConfirmState(null);
          } catch (err) {
            setConfirmState(null);
            setError(err instanceof Error ? err.message : 'Unable to save meal update.');
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
