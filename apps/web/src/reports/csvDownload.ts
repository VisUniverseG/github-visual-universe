import { downloadBlobFile } from './fileDownload.ts';

export interface CsvDownload {
  readonly filename: string;
  readonly content: string;
}

export function downloadCsvFile(download: CsvDownload): void {
  const blob = new Blob([download.content], { type: 'text/csv;charset=utf-8' });
  downloadBlobFile(download.filename, blob);
}
