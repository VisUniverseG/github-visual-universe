import { isReportDateRange, type ReportDateRange } from './model.ts';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const WEEK_MILLISECONDS = 7 * DAY_MILLISECONDS;

export interface UnknownDateRecord<T> {
  readonly record: T;
  readonly index: number;
  readonly reason: 'missing' | 'invalid';
}

export interface DateRangeFilterResult<T> {
  readonly matching: readonly T[];
  readonly unknown: readonly UnknownDateRecord<T>[];
  readonly outsideRange: readonly T[];
}

export interface WeeklyDateRangeFilterResult<T> extends DateRangeFilterResult<T> {
  readonly partialBoundaryWeeks: number;
}

function utcDayStart(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

function rangeBounds(range: ReportDateRange): readonly [number, number] {
  if (!isReportDateRange(range)) throw new RangeError('Invalid report date range.');
  const start = utcDayStart(range.from);
  const end = utcDayStart(range.to);
  if (start === null || end === null) throw new RangeError('Invalid report date range.');
  return [start, end + DAY_MILLISECONDS];
}

/** Parses an ISO timestamp with an explicit timezone into an absolute UTC instant. */
export function parseUtcTimestamp(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (match === null || utcDayStart(match[1] ?? '') === null) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/**
 * Filters records by one explicitly chosen event timestamp. Boundaries include both UTC dates.
 * With no range all records remain selected, while unknown timestamps are still counted.
 */
export function filterRecordsByDateRange<T>(
  records: readonly T[],
  range: ReportDateRange | null,
  timestampOf: (record: T) => string | null | undefined,
): DateRangeFilterResult<T> {
  const bounds = range === null ? null : rangeBounds(range);
  const matching: T[] = [];
  const unknown: UnknownDateRecord<T>[] = [];
  const outsideRange: T[] = [];

  records.forEach((record, index) => {
    const rawTimestamp = timestampOf(record);
    const timestamp = parseUtcTimestamp(rawTimestamp);
    if (timestamp === null) {
      unknown.push({
        record,
        index,
        reason:
          rawTimestamp === null || rawTimestamp === undefined || rawTimestamp === ''
            ? 'missing'
            : 'invalid',
      });
      if (bounds === null) matching.push(record);
      return;
    }
    if (bounds === null || (timestamp >= bounds[0] && timestamp < bounds[1])) {
      matching.push(record);
    } else {
      outsideRange.push(record);
    }
  });

  return { matching, unknown, outsideRange };
}

/**
 * Selects weekly buckets that overlap the inclusive UTC date range. A bucket that crosses either
 * date boundary is included and counted as partial rather than implying daily precision.
 */
export function filterWeeklyRecordsByDateRange<T extends { readonly week: number }>(
  records: readonly T[],
  range: ReportDateRange | null,
): WeeklyDateRangeFilterResult<T> {
  const bounds = range === null ? null : rangeBounds(range);
  const matching: T[] = [];
  const unknown: UnknownDateRecord<T>[] = [];
  const outsideRange: T[] = [];
  let partialBoundaryWeeks = 0;

  records.forEach((record, index) => {
    const start = record.week * 1000;
    const end = start + WEEK_MILLISECONDS;
    const validWeek =
      Number.isSafeInteger(record.week) &&
      record.week >= 0 &&
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      Math.abs(start) <= 8.64e15 &&
      Math.abs(end) <= 8.64e15;
    if (!validWeek) {
      unknown.push({ record, index, reason: 'invalid' });
      if (bounds === null) matching.push(record);
      return;
    }
    if (bounds === null || (start < bounds[1] && end > bounds[0])) {
      matching.push(record);
      if (bounds !== null && (start < bounds[0] || end > bounds[1])) {
        partialBoundaryWeeks += 1;
      }
    } else {
      outsideRange.push(record);
    }
  });

  return { matching, unknown, outsideRange, partialBoundaryWeeks };
}
