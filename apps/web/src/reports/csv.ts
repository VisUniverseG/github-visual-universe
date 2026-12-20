export type CsvValue = string | number | boolean | Date | null | undefined;

function formatCsvValue(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError('CSV numeric values must be finite.');
  }

  let text = String(value);
  if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly CsvValue[])[],
): string {
  if (headers.length === 0) throw new TypeError('CSV requires at least one column header.');
  for (const [index, row] of rows.entries()) {
    if (row.length !== headers.length) {
      throw new TypeError(
        `CSV row ${index + 1} has ${row.length} values; expected ${headers.length}.`,
      );
    }
  }

  const records = [headers, ...rows].map((row) => row.map(formatCsvValue).join(','));
  return `\uFEFF${records.join('\r\n')}\r\n`;
}
