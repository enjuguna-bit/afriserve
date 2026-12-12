/**
 * Business-day rules for reporting.
 *
 * Decision (2026-12-12): the business day is Kenya time (Africa/Nairobi, UTC+3,
 * no daylight saving). Days-past-due, PAR and aging must all be measured on
 * this calendar so every report agrees. See docs/audit/2026-12-12-audit-report.md.
 */
export const BUSINESS_TIME_ZONE_OFFSET_HOURS = 3;
export const BUSINESS_DATE_SHIFT_SQL = `+${BUSINESS_TIME_ZONE_OFFSET_HOURS} hours`;

const OFFSET_MS = BUSINESS_TIME_ZONE_OFFSET_HOURS * 60 * 60 * 1000;

export function shiftDateToBusinessTimezone(date: Date): Date {
  return new Date(date.getTime() + OFFSET_MS);
}

export function shiftDateFromBusinessTimezone(date: Date): Date {
  return new Date(date.getTime() - OFFSET_MS);
}

/** SQLite expression giving the business (Kenya) calendar date of a stored timestamp. */
export function businessDateSql(sqlExpression: string): string {
  return `date(datetime(${sqlExpression}, '${BUSINESS_DATE_SHIFT_SQL}'))`;
}

export function resolveBusinessDayBoundaryIso(date: Date, boundary: "start" | "end", dayOffset = 0): string {
  const businessDate = shiftDateToBusinessTimezone(date);
  businessDate.setUTCDate(businessDate.getUTCDate() + dayOffset);
  if (boundary === "start") {
    businessDate.setUTCHours(0, 0, 0, 0);
  } else {
    businessDate.setUTCHours(23, 59, 59, 999);
  }
  return shiftDateFromBusinessTimezone(businessDate).toISOString();
}

export function formatUtcDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isUtcCalendarBoundary(date: Date): boolean {
  const isStartOfDay = date.getUTCHours() === 0
    && date.getUTCMinutes() === 0
    && date.getUTCSeconds() === 0
    && date.getUTCMilliseconds() === 0;
  const isEndOfDay = date.getUTCHours() === 23
    && date.getUTCMinutes() === 59
    && date.getUTCSeconds() === 59
    && date.getUTCMilliseconds() === 999;
  return isStartOfDay || isEndOfDay;
}

/**
 * Converts a report date parameter to a business date (YYYY-MM-DD).
 * Report filters often arrive as full UTC calendar-day bounds, while dashboard
 * deep links use Nairobi-shifted timestamps. Explicit UTC day bounds are kept;
 * other instants are shifted into the business timezone.
 */
export function resolveBusinessDateParam(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  if (isUtcCalendarBoundary(parsed)) {
    return formatUtcDateOnly(parsed);
  }
  return formatUtcDateOnly(shiftDateToBusinessTimezone(parsed));
}
