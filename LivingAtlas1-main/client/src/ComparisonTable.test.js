import React from 'react';
import { render, screen, within } from '@testing-library/react';
import ComparisonTable from './ComparisonTable';
import { comparisonCsv, comparisonRows, downloadComparison } from './comparisonExport';

const stream = {
    cardID: 5, title: 'Shade & fish', org: 'Water Lab',
    email: 'private@example.test', contact_email: 'other@example.test', username: 'private-account',
    files: [{ filename: 'restricted.txt' }], comments: ['hidden discussion'],
    research: {
        study_area: 'Yakima', start_year: 2020, end_year: 2023, methodology: 'Field survey',
        sampling_frequency: 'Weekly', data_availability: 'Open data', publications: 'River paper\r\n \r\n Fish paper\n',
        internal: 'sensitive field',
    },
};
const coast = {
    cardID: 7, title: 'Ocean temperatures', org: ' Water Lab ',
    research: { study_area: 'Coast', start_year: 2015, status: 'Ongoing', publications: 'N/A' },
};
const projects = [stream, coast];

test('shows study periods, missing data, publication entries and project links in selection order', () => {
    render(<ComparisonTable cards={projects} />);
    const table = screen.getByRole('table', { name: 'Research fields by project' });
    const links = within(table).getAllByRole('link');
    expect(links.map(link => link.pathname)).toEqual(['/projects/5', '/projects/7']);
    const years = screen.getByRole('row', { name: /Study period/ });
    expect(years).toHaveTextContent('2020–2023');
    expect(years).toHaveTextContent('2015–Present');
    const publications = screen.getByRole('row', { name: /Publication count/ });
    expect(within(publications).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['2', 'Not reported']);
    expect(within(publications).getByRole('img', { name: 'Different values' })).toBeInTheDocument();
    const organization = screen.getByRole('row', { name: /Organization/ });
    expect(within(organization).queryByRole('img')).toBeNull();
    expect(table).not.toHaveTextContent(/example\.test|private-account|restricted\.txt|hidden discussion|sensitive field/);
});

test('compares all four columns and keeps only differences, including missing values', () => {
    const projects = [1, 2, 3, 4].map(cardID => ({ ...stream, cardID, org: cardID === 4 ? 'None' : stream.org }));
    const { rerender } = render(<ComparisonTable cards={projects} differencesOnly />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    expect(screen.getAllByRole('rowheader')).toHaveLength(1);
    expect(screen.getByRole('rowheader')).toHaveTextContent('Organization');
    expect(screen.getByText('Not reported')).toBeInTheDocument();
    rerender(<ComparisonTable cards={projects.slice(0, 3)} differencesOnly />);
    expect(screen.getByRole('status')).toHaveTextContent('No differences');
});

test('keeps the main fields for projects without research and does not infer dates from upload dates', () => {
    const records = [{ cardID: 11, date: '2025-01-02' }, { cardID: 9, research: {} }];
    expect(comparisonRows(records)).toHaveLength(7);
    expect(comparisonRows(records, true)).toEqual([]);
    expect(comparisonCsv(records)).toContain('"Study period","",""');
    expect(comparisonCsv(records)).not.toContain('2025');
});

test('exports the displayed rows, escapes quotes and line breaks and omits account and attachment data', () => {
    const full = comparisonCsv(projects);
    expect(full).toContain('"Organization","Water Lab","Water Lab"');
    expect(full).not.toMatch(/example\.test|private-account|restricted\.txt|hidden discussion|sensitive field/);
    const csv = comparisonCsv([{ ...stream, title: 'River, "Cold"\nZone' }, coast], true);
    expect(csv).toMatch(/^\uFEFF"Project","River, ""Cold""\nZone","Ocean temperatures"\r\n/);
    expect(csv).toContain('/projects/5"');
    expect(csv).toContain('"Publication count","2",""');
    expect(csv).not.toContain('Organization');
    expect(csv.endsWith('\r\n')).toBe(true);
});

test('treats spreadsheet formula prefixes as text in project names and fields', () => {
    const csv = comparisonCsv([
        { cardID: 1, title: '\t=1+2', org: ' +123', research: { methodology: '@example' } },
        { cardID: 2, title: '-12', org: '＝3+2', research: { methodology: 'Ordinary text' } },
    ]);
    expect(csv).toContain('"Project","\'=1+2","\'-12"');
    expect(csv).toContain('"Organization","\'+123","\'＝3+2"');
    expect(csv).toContain('"Methodology","\'@example","Ordinary text"');
});

test('downloads a CSV file and releases its object URL', () => {
    jest.useFakeTimers();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = jest.fn(() => 'blob:comparison');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
        downloadComparison(projects, false);
        expect(URL.createObjectURL.mock.calls[0][0].type).toBe('text/csv;charset=utf-8');
        expect(click.mock.instances[0].download).toBe('living-atlas-comparison.csv');
        jest.runAllTimers();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:comparison');
    } finally {
        click.mockRestore();
        URL.createObjectURL = createObjectURL;
        URL.revokeObjectURL = revokeObjectURL;
        jest.useRealTimers();
    }
});
