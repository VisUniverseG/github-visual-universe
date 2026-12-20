import { describe, expect, it } from 'vitest';
import { serializeCsv } from './csv.ts';
import { safeCsvFilename } from './csvExport.ts';

describe('serializeCsv', () => {
  it('uses a UTF-8 BOM, stable CRLF records, and ISO dates', () => {
    const csv = serializeCsv(
      ['name', 'created_at'],
      [['東京', new Date('2026-03-01T10:00:00-05:00')]],
    );

    expect(csv).toBe('\uFEFFname,created_at\r\n東京,2026-03-01T15:00:00.000Z\r\n');
  });

  it('quotes commas, quotes, and embedded LF/CRLF while preserving Unicode', () => {
    const csv = serializeCsv(['value'], [['comma, quote " and\nline\r\n続き']]);

    expect(csv).toBe('\uFEFFvalue\r\n"comma, quote "" and\nline\r\n続き"\r\n');
  });

  it('represents null and undefined as empty cells without changing zero values', () => {
    const csv = serializeCsv(['missing_a', 'missing_b', 'zero'], [[null, undefined, 0]]);

    expect(csv).toBe('\uFEFFmissing_a,missing_b,zero\r\n,,0\r\n');
  });

  it('neutralizes spreadsheet formulas and rejects malformed rows', () => {
    expect(serializeCsv(['text'], [['=1+1']])).toBe("\uFEFFtext\r\n'=1+1\r\n");
    expect(() => serializeCsv(['one', 'two'], [[1]])).toThrow(/expected 2/);
    expect(() => serializeCsv(['value'], [[Number.NaN]])).toThrow(/must be finite/);
    expect(() => serializeCsv([], [])).toThrow(/at least one column/);
  });
});

describe('safeCsvFilename', () => {
  it('keeps predictable repository and section names with one CSV extension', () => {
    expect(safeCsvFilename('octo/alpha', 'Release report', 'pull-requests')).toBe(
      'octo-alpha-Release-report-pull-requests.csv',
    );
  });

  it('replaces unsafe characters, supplies fallbacks, and bounds long names', () => {
    const filename = safeCsvFilename('..\\CON:<repo>?', '   ', 'metadata');

    expect(filename).toBe('CON-repo-report-metadata.csv');
    expect(filename).not.toMatch(/[<>:"/\\|?*]/);
    expect(
      [...filename].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ),
    ).toBe(false);
    expect(safeCsvFilename('x'.repeat(200), 'y'.repeat(200), 'issues').length).toBeLessThanOrEqual(
      120,
    );
    expect(safeCsvFilename('', '', 'issues')).toBe('repository-report-issues.csv');
  });
});
