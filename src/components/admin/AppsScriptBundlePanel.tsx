import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  RotateCcw,
} from 'lucide-react';
import { APPS_SCRIPT_BUNDLE, type AppsScriptFileEntry } from '../../lib/appsScriptTemplate';
import { copyToClipboard } from '../../lib/clipboard';

function getAppsScriptBaseName(filename: string): string {
  return filename.replace(/\.(gs|html)$/i, '');
}

export function AppsScriptBundlePanel() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedSet, setCopiedSet] = useState<Record<string, boolean>>({});
  const [justCopiedKey, setJustCopiedKey] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const activeEntry = APPS_SCRIPT_BUNDLE[activeIndex] || APPS_SCRIPT_BUNDLE[0];
  const copiedCount = useMemo(
    () => APPS_SCRIPT_BUNDLE.filter((f) => copiedSet[f.filename]).length,
    [copiedSet]
  );

  const markCopied = (filename: string, feedbackText: string) => {
    setCopiedSet((prev) => ({ ...prev, [filename]: true }));
    setJustCopiedKey(filename);
    setCopyFeedback(feedbackText);
    setTimeout(() => {
      setJustCopiedKey((cur) => (cur === filename ? null : cur));
    }, 1800);
  };

  const handleCopyFile = async (entry: AppsScriptFileEntry) => {
    const ok = await copyToClipboard(entry.content);
    if (ok) {
      markCopied(
        entry.filename,
        `Copied ${entry.filename} (${entry.content.split('\n').length} lines). Paste into "${getAppsScriptBaseName(entry.filename)}" in Apps Script.`
      );
    } else {
      setCopyFeedback(
        `Clipboard access was blocked by browser policy. Select inside the code box below and press Ctrl+C / Cmd+C.`
      );
    }
  };

  const handleCopyName = async (entry: AppsScriptFileEntry) => {
    const base = getAppsScriptBaseName(entry.filename);
    const ok = await copyToClipboard(base);
    if (ok) {
      setCopyFeedback(`Copied file name "${base}".`);
    }
  };

  const handleCopyAndNext = async () => {
    await handleCopyFile(activeEntry);
    if (activeIndex < APPS_SCRIPT_BUNDLE.length - 1) {
      setActiveIndex(activeIndex + 1);
    }
  };

  const handleDownloadSingle = (entry: AppsScriptFileEntry) => {
    const blob = new Blob([entry.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadBundleTxt = () => {
    const combined = APPS_SCRIPT_BUNDLE.map((f, idx) => {
      const sep = '='.repeat(72);
      return `${sep}\n[${idx + 1}/${APPS_SCRIPT_BUNDLE.length}] ${f.filename} (${f.kind})\nApps Script File Name: ${getAppsScriptBaseName(f.filename)}\n${sep}\n\n${f.content}\n`;
    }).join('\n');
    const blob = new Blob([combined], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'THE-MESS-MEAL-2027-Apps-Script-Bundle.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B1324] dark:text-slate-100">
            One-Click Google Apps Script Copy &amp; Deploy Center
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Copy all {APPS_SCRIPT_BUNDLE.length} files one by one into{' '}
            <span className="font-mono font-semibold text-[#0B1324] dark:text-slate-200">
              script.google.com
            </span>{' '}
            to host THE MESS (MEAL 2027) directly as a standalone Google Apps Script Web App.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://script.google.com/home/start"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Open script.google.com
          </a>
          <button
            type="button"
            onClick={handleDownloadBundleTxt}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B1324] px-3 text-xs font-semibold text-white hover:bg-[#16223C] dark:bg-[#0F766E] dark:hover:bg-[#0D625B]"
          >
            <Download className="h-3.5 w-3.5" /> Download All (1 File)
          </button>
        </div>
      </div>

      {/* Quick 4-step guide */}
      <div className="rounded-xl border border-slate-200 bg-[#F7F7F5] p-4 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[#0B1324] dark:text-slate-100">
            Live Deployment Checklist
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] font-bold text-[#0F766E] dark:text-[#14B8A6]">
              {copiedCount} / {APPS_SCRIPT_BUNDLE.length} files copied
            </span>
            {copiedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCopiedSet({});
                  setCopyFeedback(null);
                  setActiveIndex(0);
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <RotateCcw className="h-2.5 w-2.5" /> Reset
              </button>
            )}
          </div>
        </div>
        <ol className="list-decimal space-y-1 pl-4">
          <li>
            Click <span className="font-semibold">New project</span> at{' '}
            <span className="font-mono">script.google.com</span> and name it{' '}
            <span className="font-mono font-semibold">THE MESS — MEAL 2027</span>.
          </li>
          <li>
            Replace <span className="font-mono">Code.gs</span> first, then use{' '}
            <span className="font-mono font-semibold">+ → Script</span> for the next 9{' '}
            <span className="font-mono">.gs</span> files and{' '}
            <span className="font-mono font-semibold">+ → HTML</span> for the 3{' '}
            <span className="font-mono">.html</span> files (paste exact name without extension).
          </li>
          <li>
            Click <span className="font-semibold">Deploy → New deployment → Web app</span> with{' '}
            <span className="font-mono">Execute as: Me</span> and{' '}
            <span className="font-mono">Who has access: Anyone</span>, then authorize Sheets,
            Drive, and Mail permissions.
          </li>
          <li>
            Open your Web App URL and click <span className="font-semibold">Create Database</span>{' '}
            in Step 1 of the Setup Wizard (optionally run{' '}
            <span className="font-mono">installMonthlyAutoCloseTrigger</span> once for monthly
            automation).
          </li>
        </ol>
      </div>

      {copyFeedback && (
        <div className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-[#0F766E] dark:border-teal-900 dark:bg-teal-950/50 dark:text-[#14B8A6]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{copyFeedback}</span>
        </div>
      )}

      {/* Quick-Copy Grid of All 13 Files */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800">
        <div className="border-b border-slate-200 bg-[#F7F7F5] px-4 py-2.5 text-xs font-semibold text-[#0B1324] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
          All {APPS_SCRIPT_BUNDLE.length} Files — Click Any Row&apos;s Copy Button
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {APPS_SCRIPT_BUNDLE.map((file, idx) => {
            const isCopied = Boolean(copiedSet[file.filename]);
            const isJustCopied = justCopiedKey === file.filename;
            const isActive = idx === activeIndex;
            const baseName = getAppsScriptBaseName(file.filename);
            const isHtml = file.kind.includes('HTML');
            const lineCount = file.content.split('\n').length;

            return (
              <div
                key={file.filename}
                className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${
                  isActive ? 'bg-teal-50/40 dark:bg-teal-950/20' : ''
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold ${
                      isCopied
                        ? 'bg-[#0F766E] text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {isCopied ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveIndex(idx)}
                        className="font-mono text-xs font-bold text-[#0B1324] hover:text-[#0F766E] dark:text-slate-100 dark:hover:text-[#14B8A6]"
                      >
                        {file.filename}
                      </button>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          isHtml
                            ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {isHtml ? '+ HTML' : '+ Script'}: {baseName}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {lineCount} lines
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {file.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 pl-9 sm:pl-0">
                  <button
                    type="button"
                    onClick={() => handleCopyName(file)}
                    title={`Copy "${baseName}"`}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:text-[#0B1324] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    Name
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveIndex(idx);
                      handleCopyFile(file);
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[11px] font-semibold transition-colors ${
                      isJustCopied
                        ? 'bg-[#0F766E] text-white'
                        : isCopied
                        ? 'border border-[#0F766E]/40 bg-teal-50 text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/50 dark:text-[#14B8A6]'
                        : 'bg-[#0B1324] text-white hover:bg-[#16223C] dark:bg-[#0F766E] dark:hover:bg-[#0D625B]'
                    }`}
                  >
                    {isJustCopied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {isJustCopied ? 'Copied!' : isCopied ? 'Copy Again' : 'Copy Code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className="inline-flex h-8 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    View
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Active Code Preview + Copy & Next */}
      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-[#F7F7F5] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 text-[#0F766E]" />
            <span className="font-mono font-bold text-[#0B1324] dark:text-slate-100">
              [{activeIndex + 1}/{APPS_SCRIPT_BUNDLE.length}] {activeEntry.filename}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              ({activeEntry.content.split('\n').length} lines)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleCopyFile(activeEntry)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-[11px] font-semibold text-[#0B1324] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {justCopiedKey === activeEntry.filename ? (
                <Check className="h-3.5 w-3.5 text-[#0F766E]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {justCopiedKey === activeEntry.filename ? 'Copied' : 'Copy Code'}
            </button>
            <button
              type="button"
              onClick={handleCopyAndNext}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#0F766E] px-3 text-[11px] font-semibold text-white hover:bg-[#0D625B]"
            >
              Copy &amp; Next File
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleDownloadSingle(activeEntry)}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" /> Download
            </button>
          </div>
        </div>
        <pre className="max-h-96 select-all overflow-auto bg-[#0B1324] p-4 font-mono text-[11px] leading-relaxed text-slate-200">
          {activeEntry.content}
        </pre>
      </div>
    </div>
  );
}
