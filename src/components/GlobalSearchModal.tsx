import { useEffect, useMemo, useRef, useState } from 'react';
import { Receipt, Search, Users, Utensils, Wallet, X } from 'lucide-react';
import { formatBDT } from '../lib/formatters';
import type { MessDashboardData, NavSection } from '../types/mess';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  dashboard: MessDashboardData;
  onNavigate: (tab: NavSection) => void;
}

interface SearchHit {
  id: string;
  section: NavSection;
  group: 'Members' | 'Deposits' | 'Expenses' | 'Meals';
  title: string;
  subtitle: string;
  meta: string;
  statusTag?: string;
}

export function GlobalSearchModal({
  open,
  onClose,
  dashboard,
  onNavigate,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const results = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    const hits: SearchHit[] = [];

    for (const m of dashboard.members) {
      if (
        m.username.toLowerCase().includes(q) ||
        m.fullName.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q) ||
        m.roomOrUnit.toLowerCase().includes(q)
      ) {
        hits.push({
          id: `mem-${m.memberId}`,
          section: 'profile',
          group: 'Members',
          title: `${m.fullName} (${m.username})`,
          subtitle: `${m.role === 'MASTER_ADMIN' ? 'Master Admin' : 'Member'} · ${
            m.email || 'No email'
          }`,
          meta: m.roomOrUnit || m.memberId,
        });
      }
    }

    for (const d of dashboard.deposits) {
      if (
        d.id.toLowerCase().includes(q) ||
        d.username.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        (d.transactionRef || '').toLowerCase().includes(q) ||
        d.date.includes(q) ||
        String(d.amount).includes(q)
      ) {
        hits.push({
          id: `dep-${d.id}`,
          section: 'deposits',
          group: 'Deposits',
          title: `${d.id} · ${d.username}`,
          subtitle: `${d.description || 'Mess deposit'}${
            d.transactionRef ? ` · Ref: ${d.transactionRef}` : ''
          }`,
          meta: `${d.date} · ${formatBDT(d.amount)}`,
          statusTag: d.approvalStatus !== 'APPROVED' ? d.approvalStatus : undefined,
        });
      }
    }

    for (const ex of dashboard.expenses) {
      if (
        ex.id.toLowerCase().includes(q) ||
        ex.category.toLowerCase().includes(q) ||
        ex.description.toLowerCase().includes(q) ||
        ex.paidByUsername.toLowerCase().includes(q) ||
        (ex.transactionRef || '').toLowerCase().includes(q) ||
        ex.note.toLowerCase().includes(q) ||
        ex.date.includes(q) ||
        String(ex.amount).includes(q)
      ) {
        hits.push({
          id: `exp-${ex.id}`,
          section: 'expenses',
          group: 'Expenses',
          title: `${ex.id} · ${ex.description}`,
          subtitle: `${ex.category} · Paid by ${ex.paidByUsername}${
            ex.transactionRef ? ` · Ref: ${ex.transactionRef}` : ''
          }`,
          meta: `${ex.date} · ${formatBDT(ex.amount)}`,
          statusTag: ex.approvalStatus !== 'APPROVED' ? ex.approvalStatus : undefined,
        });
      }
    }

    for (const ml of dashboard.meals) {
      if (
        ml.id.toLowerCase().includes(q) ||
        ml.username.toLowerCase().includes(q) ||
        ml.date.includes(q) ||
        ml.note.toLowerCase().includes(q)
      ) {
        hits.push({
          id: `meal-${ml.id}`,
          section: 'meals',
          group: 'Meals',
          title: `${ml.date} · ${ml.username}`,
          subtitle: `Lunch: ${ml.lunch} · Dinner: ${ml.dinner} (${ml.totalMeals} total)`,
          meta: ml.id,
        });
      }
    }

    return hits.slice(0, 30);
  }, [dashboard, query]);

  if (!open) return null;

  const iconForGroup = (group: SearchHit['group']) => {
    if (group === 'Members') return <Users className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />;
    if (group === 'Deposits') return <Wallet className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />;
    if (group === 'Expenses') return <Receipt className="h-4 w-4 text-slate-600 dark:text-slate-300" />;
    return <Utensils className="h-4 w-4 text-[#0F766E] dark:text-[#14B8A6]" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#0B1324]/60 px-4 pt-16 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Global ledger search"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0F172A]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search members, DEP-ID, EXP-ID, bazar items, dates (YYYY-MM-DD)..."
            className="h-9 flex-1 bg-transparent text-sm text-[#0B1324] placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-200 px-2 py-1 font-mono text-[11px] text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            ESC
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
            aria-label="Close global search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-2">
          {!query.trim() ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Type a member username (<span className="font-mono">MRINAL</span>,{' '}
              <span className="font-mono">SALMAN</span>, <span className="font-mono">SAJIB</span>),
              transaction ID (<span className="font-mono">DEP-</span> /{' '}
              <span className="font-mono">EXP-</span>), expense category, or date to search the
              current period.
            </div>
          ) : results.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No records match &ldquo;{query}&rdquo; in the currently loaded period.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {results.map((hit) => (
                <button
                  key={hit.id}
                  type="button"
                  onClick={() => {
                    onNavigate(hit.section);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-4 rounded-lg px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-[#F7F7F5] dark:border-slate-700 dark:bg-slate-800">
                      {iconForGroup(hit.group)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 truncate text-xs font-semibold text-[#0B1324] dark:text-slate-100">
                        <span className="truncate">{hit.title}</span>
                        {hit.statusTag && (
                          <span className="shrink-0 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                            {hit.statusTag}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {hit.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#14B8A6]">
                      {hit.group}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                      {hit.meta}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
