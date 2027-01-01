import { studyPeriod } from './projectResearch';
import { parseTags } from './CardTags';

const dimensions = {
    topic: 'Topic',
    organization: 'Organization',
    data: 'Data availability',
    status: 'Status',
};

export function normalizeGroup(group) {
    if (!Object.hasOwn(dimensions, group?.field) || typeof group?.label !== 'string') return null;
    const label = group.label.trim();
    return label ? { field: group.field, label } : null;
}

export const groupLabel = group => dimensions[group.field] + ' · ' + group.label;

export function normalizeTimeline(range) {
    const { from, to, includeUndated } = range || {};
    if (![from, to].every(y => Number.isInteger(y) && y >= 1000 && y <= 9999) || from > to) return null;
    return { from, to, includeUndated: includeUndated === true };
}

export const timelineLabel = range => 'Timeline · ' + (range.from === range.to
    ? range.from : range.from + '–' + range.to) + (range.includeUndated ? ' + undated' : '');

function values(card, field) {
    if (field === 'topic') return parseTags(card.tags);
    const name = field === 'organization' ? card.org
        : field === 'data' ? card.research?.data_availability : card.research?.status;
    return typeof name === 'string' && name.trim() ? [name.trim()] : [];
}

export function matchesGroup(card, group) {
    return values(card, group.field).some(value => value.toLowerCase() === group.label.toLowerCase());
}

// The project result loader has already deduplicated records by ID. Repeated
// spellings of a tag on a single project still count only once for that topic.
export function groupCounts(cards, field) {
    const groups = new Map();
    let missing = 0;
    for (const card of cards) {
        const names = values(card, field);
        if (!names.length) missing++;
        const seen = new Set();
        for (const label of names) {
            const key = label.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            if (!groups.has(key)) groups.set(key, { field, label, count: 0 });
            groups.get(key).count++;
        }
    }
    const rows = [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return { rows, missing };
}

export function projectCounts(cards) {
    let ongoing = 0, completed = 0, undated = 0, open = 0;
    for (const { research } of cards) {
        if (research?.status === 'Ongoing') ongoing++;
        if (research?.status === 'Completed') completed++;
        if (research?.data_availability === 'Open data') open++;
        if (!studyPeriod(research)) undated++;
    }
    return { total: cards.length, ongoing, completed, undated, open };
}

// One pass over the selected studies and one over the years. A study that
// spans many years contributes to the running total only at its endpoints.
export function yearSeries(cards) {
    const changes = new Map();
    const starts = new Map();
    let min = Infinity, max = -Infinity;
    for (const { research } of cards) {
        const period = studyPeriod(research);
        if (!period) continue;
        const { from, to, start } = period;
        min = Math.min(min, from);
        max = Math.max(max, to);
        changes.set(from, (changes.get(from) || 0) + 1);
        changes.set(to + 1, (changes.get(to + 1) || 0) - 1);
        if (start) starts.set(start, (starts.get(start) || 0) + 1);
    }
    const years = [];
    let active = 0;
    for (let year = min; year <= max; year++) {
        active += changes.get(year) || 0;
        years.push({ year, active, started: starts.get(year) || 0 });
    }
    return { domain: years.length ? { min, max } : null, years };
}
