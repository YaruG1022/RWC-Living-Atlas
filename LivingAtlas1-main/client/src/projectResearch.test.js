import { bareDoi, formatResearchPeriod, normalizeResearch, researchDraft, validateResearch } from './projectResearch';

test('normalizes supported values, without empty fields on creation or unrequested clears on edit', () => {
    const input = {
        start_year: ' 2018 ', end_year: null, status: 'Completed', questions: ' ', methodology: '  Survey  ',
        study_area: 'River basin', other: 'unrecognized',
    };
    const expected = { start_year: 2018, status: 'Completed', methodology: 'Survey', study_area: 'River basin' };
    expect(normalizeResearch(input)).toEqual(expected);
    expect(normalizeResearch(input, { includeEmpty: true })).toEqual({ ...expected, end_year: null, questions: null });
    expect(normalizeResearch(null, { includeEmpty: true })).toEqual({});
});

test('drafts keep incomplete text but never restore arbitrary keys or nested objects', () => {
    expect(researchDraft({ start_year: '2', end_year: 2020, status: ' ', team: {}, unexpected: 'omit' }))
        .toEqual({ start_year: '2', end_year: 2020 });
});

test.each([
    [{ start_year: '201' }, /four-digit/],
    [{ end_year: '2e03' }, /four-digit/],
    [{ start_year: 2024.5 }, /four-digit/],
    [{ start_year: '0001' }, /four-digit/],
    [{ start_year: 2020, end_year: 2019 }, /same as or later/],
    [{ status: 'unrecognized' }, /status/],
    [{ data_availability: 'unrecognized' }, /data availability/],
    [{ team: 'a'.repeat(4001) }, /4000/],
    [{ variables: 'temperature\0' }, /plain text/],
    [{ doi: 'https://example.invalid/10.1234/example' }, /DOI/],
    [{ doi: '10.1234/' + 'a'.repeat(505) }, /512/],
])('rejects invalid research field combinations %#', (value, message) => {
    expect(validateResearch(value)).toMatch(message);
});

test('all fields are optional and years are inclusive', () => {
    expect(validateResearch({})).toBe('');
    expect(validateResearch({ start_year: 2022, end_year: '2022' })).toBe('');
    expect(validateResearch({ start_year: 2022, status: 'Ongoing', data_availability: 'On request' })).toBe('');
    expect(validateResearch({ end_year: 2022 })).toBe('');
    expect(validateResearch({ methodology: '🐟'.repeat(4000) })).toBe('');
    expect(bareDoi('https://doi.org/10.1234/Study.1')).toBe('10.1234/Study.1');
    expect(bareDoi('10.1234/Study.1')).toBe('10.1234/Study.1');
    expect(bareDoi('https://example.invalid/10.1234/Study.1')).toBe('');
});

test.each([
    [{}, ''],
    [{ start_year: 2020, end_year: 2024 }, '2020–2024'],
    [{ start_year: 2020, end_year: 2020 }, '2020'],
    [{ status: 'Ongoing', start_year: 2020 }, '2020–Present'],
    [{ start_year: 2020 }, '2020'],
    [{ end_year: 2024 }, 'Until 2024'],
])('formats only the reported research period %#', (value, label) => {
    expect(formatResearchPeriod(value)).toBe(label);
});
