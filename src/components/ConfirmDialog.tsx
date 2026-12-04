import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  targetTab: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  reasonInput?: {
    label: string;
    placeholder?: string;
    required?: boolean;
    minLength?: number;
  };
  onConfirm: (reason?: string) => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  targetTab,
  description,
  details = [],
  confirmLabel = 'Confirm Update',
  destructive = false,
  busy = false,
  reasonInput,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setReason('');
      setReasonError(null);
    }
  }, [open, title]);

  if (!open) return null;

  const handleConfirmClick = () => {
    if (reasonInput) {
      const trimmed = reason.trim();
      const minLen = reasonInput.minLength ?? (reasonInput.required ? 4 : 0);
      if ((reasonInput.required || minLen > 0) && trimmed.length < minLen) {
        setReasonError(`Please enter at least ${Math.max(1, minLen)} characters.`);
        return;
      }
      setReasonError(null);
      onConfirm(trimmed || undefined);
      return;
    }
    onConfirm();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1324]/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                destructive
                  ? 'border-red-200 bg-red-50 text-red-600 dark:border-red-900 dark:bg-red-950/60 dark:text-red-400'
                  : 'border-teal-200 bg-teal-50 text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/60 dark:text-[#14B8A6]'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h3
                id="confirm-dialog-title"
                className="font-display text-base font-semibold text-[#0B1324] dark:text-slate-100"
              >
                {title}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Database Target <span aria-hidden="true">·</span>{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {targetTab}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {description}
        </p>

        {details.length > 0 && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-[#F7F7F5] px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
            <ul className="space-y-1 font-mono">
              {details.map((line, idx) => (
                <li key={idx} className="truncate">
                  {line}
                </li>
              ))}
            </ul>
          </div>
        )}

        {reasonInput && (
          <div className="mt-4">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {reasonInput.label}
              {reasonInput.required ? ' *' : ''}
            </label>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) setReasonError(null);
              }}
              disabled={busy}
              placeholder={reasonInput.placeholder || 'Provide an audit reason...'}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0B1324] placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            {reasonError && (
              <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                {reasonError}
              </p>
            )}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmClick}
            disabled={busy}
            className={`h-10 rounded-lg px-4 text-sm font-semibold text-white transition-colors disabled:opacity-60 ${
              destructive
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-[#0F766E] hover:bg-[#0D625B]'
            }`}
          >
            {busy ? 'Applying Update...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

