import type { TreeTotals } from './store.ts';

export interface CompactArchitectureSummary {
  readonly branch: string;
  readonly commitSha: string;
  readonly totals: TreeTotals;
}
