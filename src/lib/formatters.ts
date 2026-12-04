/**
 * Bangladesh-style Taka formatting:
 * Examples:
 * - ৳100.00
 * - ৳1,250.00
 * - ৳12,500.00
 * - ৳1,25,000.00
 */
export function formatBDT(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const neg = safe < -0.0001;
  const fixed = Math.abs(safe).toFixed(2);
  const [intPart, decPart] = fixed.split('.');

  let grouped = intPart;
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const remaining = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${remaining},${lastThree}`;
  }
  return `${neg ? '-' : ''}৳${grouped}.${decPart}`;
}

export function formatBDTCompact(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : '';
  if (abs >= 100000) return `${sign}৳${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}৳${(abs / 1000).toFixed(1)}K`;
  return formatBDT(safe);
}

export function formatMonthLabel(monthCode: string): string {
  if (!monthCode || monthCode === 'ALL') return 'All Financial Periods';
  const [y, m] = monthCode.split('-').map(Number);
  if (!y || !m) return monthCode;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

export function formatShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Formats an ISO timestamp strictly in Bangladesh Standard Time (Asia/Dhaka).
 */
export function formatDhakaDateTime(isoTimestamp: string): string {
  if (!isoTimestamp) return '—';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' BST'
  );
}
