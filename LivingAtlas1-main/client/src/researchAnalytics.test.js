import { groupCounts, matchesGroup, normalizeGroup, normalizeTimeline, projectCounts, yearSeries } from './researchAnalytics';
import { studyPeriod, overlapsPeriod } from './projectResearch';

const cards = [
    { org: 'River Lab', tags: 'Stream, stream, Salmon', research: { status: 'Completed', start_year: 2019, end_year: 2021, data_availability: 'Open data' } },
    { org: ' river lab ', tags: 'SALMON', research: { start_year: '2021' } },
    { research: { end_year: 2023 } }, { date_posted: '2020-01-01', research: { status: 'Ongoing' } },
];

test('year counts distinguish starts, incomplete periods, inactive gaps and posting dates', () => {
    expect(yearSeries(cards)).toEqual({ domain: { min: 2019, max: 2023 }, years: [
        { year: 2019, active: 1, started: 1 }, { year: 2020, active: 1, started: 0 },
        { year: 2021, active: 2, started: 1 }, { year: 2022, active: 0, started: 0 },
        { year: 2023, active: 1, started: 0 },
    ] });
    expect(projectCounts(cards)).toEqual({ total: 4, ongoing: 1, completed: 1, undated: 1, open: 1 });
    expect(yearSeries([cards[3]])).toEqual({ domain: null, years: [] });
    expect(studyPeriod({ start_year: 2014, status: 'Ongoing' }, 2025)).toEqual({ from: 2014, to: 2025, start: 2014 });
    expect(studyPeriod({ start_year: 2024, end_year: 2023 })).toBeNull();
    expect(studyPeriod({ start_year: '12' })).toBeNull();
    expect(overlapsPeriod(cards[0].research, 2021, 2024)).toBe(true);
    expect(overlapsPeriod(cards[3].research, 2019, 2024)).toBe(false);
    expect(overlapsPeriod(cards[3].research, 2019, 2024, true)).toBe(true);
});

test('the same tag on one study counts once, and filter choices match exactly', () => {
    expect(groupCounts(cards, 'topic')).toEqual({ missing: 2, rows: [
        { field: 'topic', label: 'Salmon', count: 2 }, { field: 'topic', label: 'Stream', count: 1 },
    ] });
    expect(groupCounts(cards, 'organization')).toEqual({ missing: 2, rows: [
        { field: 'organization', label: 'River Lab', count: 2 },
    ] });
    expect(matchesGroup(cards[0], { field: 'topic', label: 'salmon' })).toBe(true);
    expect(matchesGroup(cards[0], { field: 'organization', label: 'River' })).toBe(false);
    expect(matchesGroup(cards[0], { field: 'data', label: 'Open data' })).toBe(true);
    expect(matchesGroup(cards[0], { field: 'status', label: 'Completed' })).toBe(true);
    expect(normalizeGroup({ field: 'toString', label: 'invalid' })).toBeNull();
    expect(normalizeTimeline({ from: 2022, to: 2021 })).toBeNull();
});
