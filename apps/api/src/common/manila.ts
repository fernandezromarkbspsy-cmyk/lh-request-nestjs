/**
 * Business dates are Asia/Manila (UTC+8, no daylight saving).
 * Dates must never be computed with the server's local time zone.
 */
const MANILA_OFFSET = '+08:00';

export function manilaDateString(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function manilaHour(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Manila',
      hour: '2-digit',
      hour12: false,
    }).format(now),
  );
}

export function manilaDayStart(date: string): Date {
  return new Date(`${date}T00:00:00${MANILA_OFFSET}`);
}

export function manilaDayEnd(date: string): Date {
  return new Date(new Date(`${date}T00:00:00${MANILA_OFFSET}`).getTime() + 86_400_000 - 1);
}

export function manilaYesterday(date: string): string {
  const start = manilaDayStart(date);
  return manilaDateString(new Date(start.getTime() - 86_400_000));
}

/** Default view window: today, plus yesterday before 06:00 Manila. */
export function defaultBusinessDates(now = new Date()): { dateFrom: string; dateTo: string } {
  const dateTo = manilaDateString(now);
  return {
    dateFrom: manilaHour(now) < 6 ? manilaYesterday(dateTo) : dateTo,
    dateTo,
  };
}
