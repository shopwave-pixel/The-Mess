interface BrandLogoProps {
  variant?: 'dark' | 'light';
  size?: 'sm' | 'md' | 'lg';
  subtitle?: string;
  brandTitle?: string;
}

export function BrandLogo({
  variant = 'dark',
  size = 'md',
  subtitle = 'MEAL 2027 · Smart Mess Management',
  brandTitle = 'THE MESS',
}: BrandLogoProps) {
  const markSize = size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-11 w-11' : 'h-9 w-9';
  const titleSize =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-lg' : 'text-[15px]';

  const isLight = variant === 'light';

  return (
    <div className="flex items-center gap-3 select-none min-w-0">
      {/* Geometric Architectural THE MESS Monogram */}
      <div
        className={`relative flex shrink-0 items-center justify-center rounded-lg border ${markSize} ${
          isLight
            ? 'border-white/15 bg-white/10 text-white'
            : 'border-[#0B1324]/15 bg-[#0B1324] text-white dark:border-slate-700 dark:bg-slate-900'
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" fill="none" className="h-5 w-5">
          <rect
            x="4"
            y="4"
            width="24"
            height="24"
            rx="3"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.2"
          />
          <path
            d="M8 10.5H20.5M14.25 10.5V22.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="square"
          />
          <path
            d="M19 22.5V14L22.5 18.2L26 14V22.5"
            stroke="#14B8A6"
            strokeWidth="2"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
        </svg>
      </div>

      <div className="min-w-0">
        <div
          className={`truncate font-display font-bold tracking-[0.05em] leading-tight whitespace-nowrap ${titleSize} ${
            isLight ? 'text-white' : 'text-[#0B1324] dark:text-slate-100'
          }`}
        >
          {brandTitle}
        </div>
        {subtitle ? (
          <div
            className={`mt-0.5 truncate text-[11px] font-medium whitespace-nowrap ${
              isLight ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {subtitle}
          </div>
        ) : null}
      </div>
    </div>
  );
}
