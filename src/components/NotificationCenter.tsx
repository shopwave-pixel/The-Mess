import { useEffect, useRef, useState } from 'react';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { markAllNotificationsReadApi, markNotificationReadApi } from '../lib/api';
import { formatDhakaDateTime } from '../lib/formatters';
import type { AuthSessionUser, MessDashboardData } from '../types/mess';

interface NotificationCenterProps {
  dashboard: MessDashboardData;
  currentUser: AuthSessionUser;
  onRefresh: () => Promise<void>;
}

export function NotificationCenter({
  dashboard,
  currentUser,
  onRefresh,
}: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    try {
      await markNotificationReadApi(dashboard.inspection.spreadsheetId, id);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAll = async () => {
    setBusyId('ALL');
    try {
      await markAllNotificationsReadApi(dashboard.inspection.spreadsheetId);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const unreadCount = dashboard.unreadNotificationCount;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#0B1324] transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-md bg-[#0F766E] px-1 font-mono text-[10px] font-bold text-white tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-96 dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <div>
              <div className="font-display text-xs font-bold uppercase tracking-wider text-[#0B1324] dark:text-slate-100">
                Notification Center
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {unreadCount} unread alert(s) for {currentUser.username}
              </div>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleMarkAll}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-[#14B8A6] dark:hover:bg-slate-800"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
            {dashboard.notifications.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No notifications recorded yet.
              </div>
            ) : (
              dashboard.notifications.slice(0, 30).map((n) => {
                const isUnread = !n.readBy.includes(currentUser.username);
                return (
                  <div
                    key={n.id}
                    className={`px-4 py-3 transition-colors ${
                      isUnread
                        ? 'bg-teal-50/45 dark:bg-teal-950/25'
                        : 'bg-white dark:bg-[#0F172A]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#0F766E] dark:text-[#14B8A6]">
                            {n.category}
                          </span>
                          {isUnread && (
                            <span className="font-mono text-[10px] font-bold uppercase text-[#0B1324] dark:text-white">
                              · Unread
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                          {n.title}
                        </div>
                      </div>

                      {isUnread && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => handleMarkRead(n.id)}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Check className="h-3 w-3 text-[#0F766E] dark:text-[#14B8A6]" />
                          Read
                        </button>
                      )}
                    </div>

                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {n.message}
                    </p>
                    <div className="mt-1.5 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                      {formatDhakaDateTime(n.createdAt)} · {n.createdBy}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
