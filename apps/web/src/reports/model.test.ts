import { describe, expect, it } from 'vitest';
import {
  createEmptySection,
  createReportGenerationMetadata,
  createPartialSection,
  createReadySection,
  createUnavailableSection,
  DEFAULT_REPORT_CONFIGURATION,
  isReportDateRange,
  parseReportConfiguration,
  REPORT_SECTIONS,
  resetReportConfiguration,
  toggleReportSection,
} from './model.ts';

describe('report configuration', () => {
  it('provides a reusable default with overview and weekly statistics but no collaboration requests', () => {
    expect(DEFAULT_REPORT_CONFIGURATION).toEqual({
      title: 'Repository report',
      selectedSections: ['repository-overview', 'development-activity', 'contributors'],
      dateRange: null,
      pullRequestDateEvent: 'createdAt',
      issueDateEvent: 'createdAt',
    });
    expect(REPORT_SECTIONS.map((section) => section.id)).toHaveLength(6);
  });

  it('toggles sections while preserving the canonical section order and permits an empty selection', () => {
    const withIssues = toggleReportSection(DEFAULT_REPORT_CONFIGURATION, 'issues');
    expect(withIssues.selectedSections).toEqual([
      'repository-overview',
      'development-activity',
      'contributors',
      'issues',
    ]);

    const noSections = withIssues.selectedSections.reduce(
      (configuration, section) => toggleReportSection(configuration, section),
      withIssues,
    );
    expect(noSections.selectedSections).toEqual([]);
    expect(parseReportConfiguration(noSections)).toEqual({
      valid: true,
      configuration: noSections,
    });
  });

  it('restores defaults without sharing the mutable section array', () => {
    const first = resetReportConfiguration();
    const second = resetReportConfiguration();

    expect(first).toEqual(DEFAULT_REPORT_CONFIGURATION);
    expect(first.selectedSections).not.toBe(second.selectedSections);
  });

  it('captures report generation and repository identity without changing configuration', () => {
    const configuration = {
      ...DEFAULT_REPORT_CONFIGURATION,
      dateRange: { from: '2024-01-01', to: '2024-01-31' },
    };
    expect(
      createReportGenerationMetadata(
        { id: 8, fullName: 'octo/project' },
        configuration,
        '2024-02-01T10:00:00Z',
      ),
    ).toEqual({
      repositoryId: 8,
      repositoryFullName: 'octo/project',
      generatedAt: '2024-02-01T10:00:00Z',
      selectedSections: ['repository-overview', 'development-activity', 'contributors'],
      dateRange: { from: '2024-01-01', to: '2024-01-31' },
    });
  });

  it('validates, trims and canonicalizes a custom configuration', () => {
    const result = parseReportConfiguration({
      title: '  Release report  ',
      selectedSections: ['issues', 'repository-overview'],
      dateRange: { from: '2024-02-29', to: '2024-03-01' },
      pullRequestDateEvent: 'mergedAt',
      issueDateEvent: 'closedAt',
    });

    expect(result).toEqual({
      valid: true,
      configuration: {
        title: 'Release report',
        selectedSections: ['repository-overview', 'issues'],
        dateRange: { from: '2024-02-29', to: '2024-03-01' },
        pullRequestDateEvent: 'mergedAt',
        issueDateEvent: 'closedAt',
      },
    });
  });

  it.each([
    [null, 'Configuration must be an object.'],
    [{ title: ' ', selectedSections: [] }, 'Report title must not be empty.'],
    [{ title: 'Report', selectedSections: ['unknown'] }, 'Selected report sections are invalid.'],
    [
      { title: 'Report', selectedSections: ['issues', 'issues'] },
      'Selected report sections are invalid.',
    ],
    [
      {
        title: 'Report',
        selectedSections: [],
        dateRange: { from: '2024-02-30', to: '2024-03-01' },
      },
      'Report date range is invalid.',
    ],
    [
      {
        title: 'Report',
        selectedSections: [],
        dateRange: null,
        pullRequestDateEvent: 'openedAt',
        issueDateEvent: 'createdAt',
      },
      'Pull Request date event is invalid.',
    ],
    [
      {
        title: 'Report',
        selectedSections: [],
        dateRange: null,
        pullRequestDateEvent: 'createdAt',
        issueDateEvent: 'mergedAt',
      },
      'Issue date event is invalid.',
    ],
  ])('returns an explicit error for invalid configuration %j', (configuration, reason) => {
    expect(parseReportConfiguration(configuration)).toEqual({ valid: false, reason });
  });

  it('validates leap days, ordering and strict date formats', () => {
    expect(isReportDateRange({ from: '2024-02-29', to: '2024-02-29' })).toBe(true);
    expect(isReportDateRange({ from: '2023-02-29', to: '2023-03-01' })).toBe(false);
    expect(isReportDateRange({ from: '2024-03-02', to: '2024-03-01' })).toBe(false);
    expect(isReportDateRange({ from: '2024-3-01', to: '2024-03-01' })).toBe(false);
  });
});

describe('report section availability states', () => {
  const completeness = {
    kind: 'current-snapshot' as const,
    asOf: '2024-01-01T00:00:00Z',
  };

  it('keeps unavailable, empty, ready and partial states distinct', () => {
    expect(createUnavailableSection('pending', 'Calculating')).toMatchObject({
      status: 'pending',
      data: null,
      completeness: null,
    });
    expect(createEmptySection(completeness, 'No rows')).toMatchObject({
      status: 'empty',
      data: null,
      completeness,
    });
    expect(createReadySection({ count: 1 }, completeness)).toMatchObject({
      status: 'ready',
      data: { count: 1 },
    });
    expect(createPartialSection({ count: 1 }, completeness, 'Bounded sample')).toMatchObject({
      status: 'partial',
      data: { count: 1 },
      detail: 'Bounded sample',
    });
  });
});
