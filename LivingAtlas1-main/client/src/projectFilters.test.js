import { researchMatcher } from './projectFilters';

const olderRecord = {
    date: '2022-10-02', title: 'Stream survey', tags: 'Urban, Water',
    description: '<p>Stream <strong>quality</strong> &amp; salmon</p>',
    name: 'S. Wu', username: 'project-user', org: 'River Center',
};

test('matches existing project fields without requiring research metadata or matching HTML', () => {
    expect(researchMatcher({ topic: 'QUALITY survey urban', researcher: 'wu', organization: 'river' })(olderRecord)).toBe(true);
    expect(researchMatcher({ researcher: 'project-USER' })(olderRecord)).toBe(true);
    expect(researchMatcher({ topic: 'strong' })(olderRecord)).toBe(false);
    expect(researchMatcher({ methodology: 'survey' })(olderRecord)).toBe(false);
    expect(researchMatcher({ study_area: 'River' })(olderRecord)).toBe(false);
    expect(researchMatcher({ data_availability: 'Not available' })(olderRecord)).toBe(false);
});

const overlaps = researchMatcher({ start_year: '2019', end_year: '2024' });

test.each([
    [undefined, false],
    [{}, false],
    [{ start_year: 2014, end_year: 2018 }, false],
    [{ start_year: 2014, end_year: 2019 }, true],
    [{ start_year: 2024, end_year: 2025 }, true],
    [{ start_year: 2025 }, false],
    [{ end_year: 2017 }, false],
    [{ start_year: 2014, end_year: 2026 }, true],
    [{ start_year: 2023 }, true],
    [{ end_year: 2021 }, true],
    [{ start_year: 2013, status: 'Completed' }, false],
    [{ start_year: 2013, status: 'Ongoing' }, true],
])('matches inclusive study years, ignoring a 2022 posting date for %j', (research, expected) => {
    expect(overlaps({ ...olderRecord, research })).toBe(expected);
});

test('accepts either bound and stops ongoing ranges at the current year', () => {
    const study = { research: { start_year: 2000, status: 'Ongoing' } };
    const now = new Date().getFullYear();
    expect(researchMatcher({ start_year: String(now) })(study)).toBe(true);
    expect(researchMatcher({ start_year: String(now + 1) })(study)).toBe(false);
    expect(researchMatcher({ end_year: '2000' })(study)).toBe(true);
    expect(researchMatcher({ end_year: '1999' })(study)).toBe(false);
});
