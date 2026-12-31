export const PROJECT_STATUSES = ['Planned', 'Ongoing', 'Completed'];
export const DATA_AVAILABILITY = ['Open data', 'On request', 'Restricted', 'Not available'];

const recordedYear = value => /^[1-9]\d{3}$/.test(String(value ?? '').trim()) ? Number(value) : null;

// Missing endpoints must have the same meaning in search, playback and charts.
// An end year alone tells us nothing about when a study started.
export function studyPeriod(research, currentYear = new Date().getFullYear()) {
    const start = recordedYear(research?.start_year);
    const end = recordedYear(research?.end_year);
    if ((!start && !end) || (start && end && start > end)) return null;
    const from = start || end;
    const to = end || (research.status === 'Ongoing' ? Math.max(from, currentYear) : from);
    return { from, to, start };
}

export function overlapsPeriod(research, from, to, includeUndated = false) {
    const period = studyPeriod(research);
    if (!period) return includeUndated;
    return (!from || period.to >= Number(from)) && (!to || period.from <= Number(to));
}

const years = ['start_year', 'end_year'];
const fields = [
    ...years, 'status', 'study_area', 'principal_investigator', 'team',
    'questions', 'methodology', 'variables', 'sampling_frequency',
    'data_availability', 'data_license', 'datasets', 'publications', 'doi',
];

// Drafts can contain unfinished input, including an incomplete year. Only
// restore known, editable fields, never arbitrary nested data from storage.
export function researchDraft(value) {
    const result = {};
    for (const key of fields) {
        const text = value?.[key];
        if ((typeof text === 'string' && text.trim()) || (years.includes(key) && Number.isInteger(text))) {
            result[key] = text;
        }
    }
    return result;
}

// On edit, null explicitly removes a previously saved value. Omitted keys
// are unchanged so editing another part of a project does not clear its study.
export function normalizeResearch(value, { includeEmpty = false } = {}) {
    const result = {};
    for (const key of fields) {
        if (!Object.prototype.hasOwnProperty.call(value || {}, key)) continue;
        const text = String(value[key] ?? '').trim();
        if (text) result[key] = years.includes(key) ? Number(text) : text;
        else if (includeEmpty) result[key] = null;
    }
    return result;
}

export function bareDoi(doi) {
    const match = String(doi ?? '').trim().match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i);
    return match ? match[1] : '';
}

export function researchErrors(value) {
    const errors = {};
    for (const key of fields) {
        const text = String(value?.[key] ?? '').trim();
        if (!text) continue;
        if (years.includes(key)) {
            if (!/^[1-9]\d{3}$/.test(text)) {
                errors[key] = 'Enter a four-digit year from 1000 to 9999.';
            } else if (key === 'end_year' && !errors.start_year && Number(text) < Number(value.start_year)) {
                errors.end_year = 'The end year must be the same as or later than the start year.';
            }
            continue;
        }
        const limit = key === 'doi' ? 512 : 4000;
        if (typeof value[key] !== 'string' || text.includes('\0') || /[\ud800-\udfff]/u.test(text)) {
            errors[key] = 'Enter plain text.';
        } else if (text.length > limit && Array.from(text).length > limit) {
            errors[key] = 'Shorten this field to ' + limit + ' characters.';
        } else if (key === 'status' && !PROJECT_STATUSES.includes(text)) {
            errors.status = 'Select a project status.';
        } else if (key === 'data_availability' && !DATA_AVAILABILITY.includes(text)) {
            errors.data_availability = 'Select a data availability option.';
        } else if (key === 'doi' && !bareDoi(text)) {
            errors.doi = 'Enter a DOI such as 10.1234/example or its doi.org link.';
        }
    }
    return errors;
}

export function validateResearch(value) {
    return Object.values(researchErrors(value))[0] || '';
}

export function formatResearchPeriod(research) {
    const { start_year: start, end_year: end, status } = research || {};
    if (!start) return end ? 'Until ' + end : '';
    if (end && Number(start) !== Number(end)) return start + '–' + end;
    if (!end && status === 'Ongoing' && Number(start) <= new Date().getFullYear()) return start + '–Present';
    return String(start);
}
