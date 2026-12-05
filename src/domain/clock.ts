const NPT_OFFSET_MS = (5 * 60 + 45) * 60_000;

/** Today's date in Nepal (UTC+5:45, no DST) as YYYY-MM-DD. */
export function todayNpt(now: Date): string {
  return new Date(now.getTime() + NPT_OFFSET_MS).toISOString().slice(0, 10);
}

const timestampFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kathmandu',
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** "Dec 5, 2026, 11:42 AM" in Nepal time. */
export function formatTimestampNpt(iso: string): string {
  return timestampFormat.format(new Date(iso));
}
