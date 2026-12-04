import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Utensils } from 'lucide-react';
import { formatMonthLabel } from '../lib/formatters';
import type { MessDashboardData } from '../types/mess';

interface MonthlyCalendarViewProps {
  dashboard: MessDashboardData;
  onSelectDate: (isoDate: string, targetTab: 'schedule' | 'actual') => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function shiftMonth(monthCode: string, delta: number): string {
  const [y, m] = monthCode.split('-').map(Number);
  if (!y || !m) return monthCode;
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function MonthlyCalendarView({ dashboard, onSelectDate }: MonthlyCalendarViewProps) {
  const initialMonth =
    dashboard.selectedMonth === 'ALL' ? dashboard.todayDate.slice(0, 7) : dashboard.selectedMonth;
  const [viewMonth, setViewMonth] = useState(initialMonth);
  const [memberFilter, setMemberFilter] = useState('ALL');
  const [selectedDay, setSelectedDay] = useState(dashboard.todayDate);

  const calendarCells = useMemo(() => {
    const [year, month] = viewMonth.split('-').map(Number);
    if (!year || !month) return [];
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ iso: null, day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${viewMonth}-${String(d).padStart(2, '0')}`;
      cells.push({ iso, day: d });
    }
    return cells;
  }, [viewMonth]);

  const dayStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        schedLunch: number;
        schedDinner: number;
        actualLunch: number;
        actualDinner: number;
        hasActual: boolean;
      }
    >();

    for (const s of dashboard.mealSchedules) {
      if (!s.date.startsWith(viewMonth)) continue;
      if (memberFilter !== 'ALL' && s.username !== memberFilter) continue;
      const cur = map.get(s.date) || {
        schedLunch: 0,
        schedDinner: 0,
        actualLunch: 0,
        actualDinner: 0,
        hasActual: false,
      };
      if (s.lunchOn) cur.schedLunch += 1;
      if (s.dinnerOn) cur.schedDinner += 1;
      map.set(s.date, cur);
    }

    for (const m of dashboard.meals) {
      if (!m.date.startsWith(viewMonth)) continue;
      if (memberFilter !== 'ALL' && m.username !== memberFilter) continue;
      const cur = map.get(m.date) || {
        schedLunch: 0,
        schedDinner: 0,
        actualLunch: 0,
        actualDinner: 0,
        hasActual: false,
      };
      cur.actualLunch += m.lunch;
      cur.actualDinner += m.dinner;
      cur.hasActual = true;
      map.set(m.date, cur);
    }

    return map;
  }, [dashboard.mealSchedules, dashboard.meals, memberFilter, viewMonth]);

  const selectedDayMembers = useMemo(() => {
    return dashboard.members
      .filter((m) => memberFilter === 'ALL' || m.username === memberFilter)
      .map((m) => {
        const sched = dashboard.mealSchedules.find(
          (s) => s.date === selectedDay && s.username === m.username
        );
        const actual = dashboard.meals.find(
          (rec) => rec.date === selectedDay && rec.username === m.username
        );
        return {
          username: m.username,
          fullName: m.fullName,
          schedLunch: sched ? sched.lunchOn : null,
          schedDinner: sched ? sched.dinnerOn : null,
          actualLunch: actual ? actual.lunch : null,
          actualDinner: actual ? actual.dinner : null,
        };
      });
  }, [dashboard.members, dashboard.mealSchedules, dashboard.meals, memberFilter, selectedDay]);

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Monthly Lunch & Dinner Calendar Grid */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-5 xl:col-span-8 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100">
              Monthly Lunch &amp; Dinner Calendar
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Daily scheduled ON/OFF counts and actual 0/1 meal logs for {formatMonthLabel(viewMonth)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0B1324] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Members</option>
              {dashboard.members.map((m) => (
                <option key={m.username} value={m.username}>
                  {m.username}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setViewMonth((m) => shiftMonth(m, -1))}
                className="flex h-9 w-8 items-center justify-center text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-2.5 font-mono text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                {viewMonth}
              </span>
              <button
                type="button"
                onClick={() => setViewMonth((m) => shiftMonth(m, 1))}
                className="flex h-9 w-8 items-center justify-center text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="py-1.5">
              {wd}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {calendarCells.map((cell, idx) => {
            if (!cell.iso || cell.day === null) {
              return (
                <div
                  key={`empty-${idx}`}
                  className="min-h-[82px] rounded-lg border border-transparent bg-slate-50/40 dark:bg-slate-900/30"
                />
              );
            }
            const stats = dayStatsMap.get(cell.iso);
            const isToday = cell.iso === dashboard.todayDate;
            const isSelected = cell.iso === selectedDay;

            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => setSelectedDay(cell.iso!)}
                className={`flex min-h-[82px] flex-col justify-between rounded-lg border p-2 text-left transition-colors ${
                  isSelected
                    ? 'border-[#0F766E] bg-teal-50/70 dark:border-[#14B8A6] dark:bg-teal-950/40'
                    : isToday
                    ? 'border-[#0B1324] bg-white dark:border-slate-500 dark:bg-slate-900'
                    : 'border-slate-200/90 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/80 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className={`font-mono text-xs font-bold tabular-nums ${
                      isToday
                        ? 'text-[#0F766E] dark:text-[#14B8A6]'
                        : 'text-[#0B1324] dark:text-slate-100'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {isToday && (
                    <span className="font-mono text-[9px] font-bold uppercase text-[#0F766E] dark:text-[#14B8A6]">
                      Today
                    </span>
                  )}
                </div>

                {stats ? (
                  <div className="mt-1 space-y-0.5 font-mono text-[10px] leading-tight">
                    <div className="text-slate-600 dark:text-slate-300">
                      Sch: L{stats.schedLunch}·D{stats.schedDinner}
                    </div>
                    {stats.hasActual && (
                      <div className="font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                        Act: L{stats.actualLunch}·D{stats.actualDinner}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="font-mono text-[10px] text-slate-300 dark:text-slate-600">—</div>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Selected Date Breakdown */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-5 xl:col-span-4 dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Selected Date Detail
            </div>
            <div className="mt-0.5 font-mono text-base font-bold text-[#0B1324] dark:text-slate-100">
              {selectedDay}
            </div>
          </div>
          <Calendar className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />
        </div>

        <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
          {selectedDayMembers.map((m) => (
            <div key={m.username} className="py-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
                  {m.username}
                </span>
                <span className="text-slate-500 dark:text-slate-400">{m.fullName}</span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="rounded-md bg-[#F7F7F5] px-2.5 py-1.5 dark:bg-slate-900">
                  <div className="text-[10px] text-slate-400">Scheduled</div>
                  <div className="font-semibold text-[#0B1324] dark:text-slate-200">
                    L:{m.schedLunch === null ? '—' : m.schedLunch ? 'ON' : 'OFF'} · D:
                    {m.schedDinner === null ? '—' : m.schedDinner ? 'ON' : 'OFF'}
                  </div>
                </div>
                <div className="rounded-md bg-[#F7F7F5] px-2.5 py-1.5 dark:bg-slate-900">
                  <div className="text-[10px] text-slate-400">Actual (0/1)</div>
                  <div className="font-semibold text-[#0F766E] dark:text-[#14B8A6]">
                    {m.actualLunch === null
                      ? 'Not logged'
                      : `L:${m.actualLunch} · D:${m.actualDinner}`}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-1">
          <button
            type="button"
            onClick={() => onSelectDate(selectedDay, 'schedule')}
            className="flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Calendar className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
            Edit Schedule for {selectedDay}
          </button>
          <button
            type="button"
            onClick={() => onSelectDate(selectedDay, 'actual')}
            className="flex h-10 items-center justify-center gap-2 rounded-lg bg-[#0B1324] text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
          >
            <Utensils className="h-3.5 w-3.5 text-[#14B8A6] dark:text-white" />
            Record Actual Meals for {selectedDay}
          </button>
        </div>
      </section>
    </div>
  );
}
