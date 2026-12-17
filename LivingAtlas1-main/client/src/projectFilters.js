import { htmlToPlainText } from './richTextUtils';

export const RESEARCH_SEARCH_FIELDS = [
    {
        key: 'topic', label: 'Research topic', example: 'Water quality',
        read: (card, study) => [card.title, card.tags, card.category, study.questions, study.variables,
            htmlToPlainText(card.description)].join(' '),
    },
    { key: 'study_area', label: 'Study area', example: 'Yakima Basin' },
    {
        key: 'researcher', label: 'Researcher', example: 'Author, lead or team',
        read: (card, study) => [card.name, card.username, study.principal_investigator, study.team].join(' '),
    },
    { key: 'organization', label: 'Organization', example: 'University or agency', read: card => card.org },
    { key: 'methodology', label: 'Methodology', example: 'Field survey' },
];

export function researchChips(filters) {
    const { start_year: from, end_year: to } = filters;
    const chips = RESEARCH_SEARCH_FIELDS.concat([
        { key: 'status', label: 'Status' },
        { key: 'data_availability', label: 'Data' },
    ]).filter(({ key }) => filters[key]).map(({ key, label }) => ({
        key, label: label + ' · ' + filters[key],
    }));
    if (from || to) {
        const label = !to ? 'From ' + from : !from ? 'Through ' + to : from === to ? from : from + '–' + to;
        chips.push({ key: 'period', label: 'Years · ' + label });
    }
    return chips;
}

function overlaps({ start_year: start, end_year: end, status }, from, to) {
    // Undated studies must not be matched by their posting date. With a
    // single recorded year, only assume a longer span for ongoing studies.
    if (!start && !end) return false;
    const first = start || end;
    const last = end || (status === 'Ongoing' ? Math.max(first, new Date().getFullYear()) : first);
    return (!from || last >= Number(from)) && (!to || first <= Number(to));
}

// Apply the field-specific criteria only to projects returned for this viewer.
// Build each list of terms once per search, not once per card or map movement.
export function researchMatcher(filters) {
    const { start_year: from, end_year: to, status, data_availability } = filters;
    const textMatches = RESEARCH_SEARCH_FIELDS.filter(({ key }) => filters[key]).map(({ key, read }) => {
        const terms = filters[key].toLowerCase().split(/\s+/);
        return (card, research) => {
            const text = (read ? read(card, research) : research[key]) || '';
            const lower = text.toLowerCase();
            return terms.every(term => lower.includes(term));
        };
    });
    return card => {
        const research = card.research || {};
        if (status && research.status !== status) return false;
        if (data_availability && research.data_availability !== data_availability) return false;
        if ((from || to) && !overlaps(research, from, to)) return false;
        return textMatches.every(matches => matches(card, research));
    };
}
