import { projectUrl } from './projectCitation';
import { formatResearchPeriod } from './projectResearch';

function text(value) {
    const clean = typeof value === 'string' ? value.trim().replace(/\r\n?/g, '\n') : '';
    return /^(none|n\/a)$/i.test(clean) ? '' : clean;
}

function publicationCount(value) {
    const entries = text(value).split('\n').filter(line => line.trim());
    return entries.length ? String(entries.length) : '';
}

// Keep the table and the download on the same explicit list. Never enumerate
// an entire card, which also carries contact, account and attachment data.
const mainFields = [
    ['Study area', card => card.research?.study_area],
    ['Study period', card => formatResearchPeriod(card.research)],
    ['Organization', card => card.org],
    ['Methodology', card => card.research?.methodology],
    ['Sampling frequency', card => card.research?.sampling_frequency],
    ['Data availability', card => card.research?.data_availability],
    ['Publication count', card => publicationCount(card.research?.publications)],
];

const extraFields = [
    ['Project status', card => card.research?.status],
    ['Category', card => card.category],
    ['Topics', card => card.tags],
    ['Principal investigator', card => card.research?.principal_investigator],
    ['Research team', card => card.research?.team],
    ['Research questions', card => card.research?.questions],
    ['Study variables', card => card.research?.variables],
    ['Data license', card => card.research?.data_license],
    ['Datasets', card => card.research?.datasets],
    ['Publications', card => card.research?.publications],
    ['DOI', card => card.research?.doi],
];

export function comparisonRows(cards, differencesOnly = false) {
    return [...mainFields, ...extraFields].map(([label, read]) => {
        const values = cards.map(card => text(read(card)));
        return { label, values, differs: new Set(values).size > 1 };
    }).filter((row, index) => differencesOnly ? row.differs : index < mainFields.length || row.values.some(Boolean));
}

function csvCell(value) {
    // Quoting alone does not stop a spreadsheet from evaluating a formula.
    const prefix = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(value) ? "'" : '';
    return '"' + prefix + value.replace(/"/g, '""') + '"';
}

export function comparisonCsv(cards, differencesOnly = false) {
    const lines = [
        ['Project', ...cards.map(card => text(card.title) || 'Untitled project')],
        ['Project link', ...cards.map(card => projectUrl(card.cardID))],
        ...comparisonRows(cards, differencesOnly).map(({ label, values }) => [label, ...values]),
    ];
    return '\uFEFF' + lines.map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function downloadComparison(cards, differencesOnly = false) {
    const file = new Blob([comparisonCsv(cards, differencesOnly)], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'living-atlas-comparison.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
