const ZONE = "Europe/Berlin";

const berlin = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(ZONE);

/** Berlin calendar date (YYYY-MM-DD) of an instant. */
export const berlinDate = (ms: number) => berlin(ms).toPlainDate().toString();

/**
 * Instant (epoch ms) of Berlin wall time `time` (HH:MM) on `date`. A repeated time takes the first
 * occurrence; a skipped one moves to the end of the gap ("compatible" alone would add the gap length).
 * Throws RangeError for an invalid date.
 */
export function occurrenceOn(date: Temporal.PlainDate | string, time: string): number {
  const plainTime = Temporal.PlainTime.from(time);
  const at = Temporal.PlainDate.from(date, { overflow: "reject" }).toZonedDateTime({ timeZone: ZONE, plainTime });
  return (at.toPlainTime().equals(plainTime) ? at : at.getTimeZoneTransition("previous")!).epochMilliseconds;
}

/** First occurrence after `now` of Berlin wall time `time` on one of `weekdays` (1 = Monday … 7; empty = any day). */
export function nextOccurrence(time: string, weekdays: number[], now: number): number {
  for (let day = berlin(now).toPlainDate(); ; day = day.add({ days: 1 })) {
    if (weekdays.length && !weekdays.includes(day.dayOfWeek)) continue;
    const at = occurrenceOn(day, time);
    if (at > now) return at;
  }
}

/** Berlin local time as `YYYY-MM-DD HH:MM`. */
export const berlinMinute = (ms: number) => berlin(ms).toPlainDateTime().toString({ smallestUnit: "minute" }).replace("T", " ");
