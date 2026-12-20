import { describe, expect, it } from 'vitest';
import {
  filterRecordsByDateRange,
  filterWeeklyRecordsByDateRange,
  parseUtcTimestamp,
} from './dateFilters.ts';
import type { ReportDateRange } from './model.ts';

function weekStart(value: string): number {
  return Date.parse(`${value}T00:00:00Z`) / 1000;
}

describe('parseUtcTimestamp', () => {
  it('requires a valid ISO timestamp with an explicit timezone', () => {
    expect(parseUtcTimestamp('2024-02-29T12:30:00Z')).toBe(Date.parse('2024-02-29T12:30:00Z'));
    expect(parseUtcTimestamp('2024-02-30T12:30:00Z')).toBeNull();
    expect(parseUtcTimestamp('2024-01-01T12:30:00')).toBeNull();
    expect(parseUtcTimestamp('not-a-date')).toBeNull();
    expect(parseUtcTimestamp(null)).toBeNull();
  });
});

describe('filterRecordsByDateRange', () => {
  const day: ReportDateRange = { from: '2024-01-01', to: '2024-01-01' };

  it('includes both UTC date boundaries and normalizes timestamp offsets', () => {
    const records = [
      { timestamp: '2023-12-31T23:30:00-01:00' },
      { timestamp: '2024-01-01T23:59:59.999Z' },
      { timestamp: '2024-01-02T00:00:00Z' },
      { timestamp: '2024-01-01T00:30:00+01:00' },
    ];

    expect(filterRecordsByDateRange(records, day, (record) => record.timestamp)).toMatchObject({
      matching: records.slice(0, 2),
      unknown: [],
      outsideRange: records.slice(2),
    });
  });

  it('accounts for missing and invalid timestamps rather than silently dropping them', () => {
    const records = [
      { timestamp: null },
      { timestamp: 'invalid' },
      { timestamp: '2023-12-31T23:59:59Z' },
    ];

    const filtered = filterRecordsByDateRange(records, day, (record) => record.timestamp);
    expect(filtered.matching).toEqual([]);
    expect(filtered.unknown).toEqual([
      { record: records[0], index: 0, reason: 'missing' },
      { record: records[1], index: 1, reason: 'invalid' },
    ]);
    expect(filtered.outsideRange).toEqual([records[2]]);
  });

  it('keeps records when filtering is disabled while still accounting for unknown dates', () => {
    const records = [{ timestamp: null }, { timestamp: 'invalid' }];
    const filtered = filterRecordsByDateRange(records, null, (record) => record.timestamp);

    expect(filtered.matching).toEqual(records);
    expect(filtered.unknown).toHaveLength(2);
    expect(filtered.outsideRange).toEqual([]);
  });

  it('rejects invalid date ranges explicitly', () => {
    expect(() =>
      filterRecordsByDateRange([], { from: '2024-02-30', to: '2024-03-01' }, () => null),
    ).toThrow(RangeError);
  });
});

describe('filterWeeklyRecordsByDateRange', () => {
  it('selects overlapping weeks and reports partial boundary buckets', () => {
    const records = [
      { week: weekStart('2023-12-31'), total: 4 },
      { week: weekStart('2024-01-07'), total: 6 },
      { week: weekStart('2024-01-14'), total: 8 },
    ];
    const range = { from: '2024-01-03', to: '2024-01-10' };

    expect(filterWeeklyRecordsByDateRange(records, range)).toEqual({
      matching: records.slice(0, 2),
      unknown: [],
      outsideRange: records.slice(2),
      partialBoundaryWeeks: 2,
    });
  });

  it('preserves invalid week accounting and full input when no range is selected', () => {
    const records = [{ week: Number.NaN }, { week: weekStart('2024-01-07') }];
    const filtered = filterWeeklyRecordsByDateRange(records, null);

    expect(filtered.matching).toEqual(records);
    expect(filtered.unknown).toEqual([{ record: records[0], index: 0, reason: 'invalid' }]);
    expect(filtered.partialBoundaryWeeks).toBe(0);
  });

  it('uses the entire final date in the inclusive range', () => {
    const records = [{ week: weekStart('2024-01-07') }, { week: weekStart('2024-01-14') }];
    const range = { from: '2024-01-07', to: '2024-01-13' };

    expect(filterWeeklyRecordsByDateRange(records, range).matching).toEqual([records[0]]);
  });
});
