import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Content2 from './Content2';
import api from './api';

jest.mock('./Card', () => ({ formData }) => <div>{formData.title}</div>);
jest.mock('./FormModal', () => () => null);
jest.mock('./SortDropdown', () => () => null);
jest.mock('./OnboardingCardPanel', () => () => null);
jest.mock('./Content1', () => ({ curLocationCoordinates: {}, searchLocationCoordinates: {} }));
jest.mock('./api', () => ({ get: jest.fn() }));

const bounds = { SW: { Lat: 45, Lng: -118 }, NE: { Lat: 47, Lng: -116 } };
const nearby = { cardID: 1, title: 'Water sites', latitude: 46, longitude: -117, category: 'River', tags: 'Water' };
const other = { cardID: 2, title: 'Water quality', latitude: 49, longitude: -117, category: 'River', tags: 'Water, pH' };
const response = (...cards) => ({ data: { data: cards } });
const button = name => screen.getByRole('button', { name });
const search = title => {
    const input = screen.getByRole('textbox', { name: 'Search projects, researchers, topics' });
    fireEvent.change(input, { target: { value: title } });
    fireEvent.keyDown(input, { key: 'Enter' });
};

function Harness({ initialSearch = '', tags = '', category = '', ...rest }) {
    const [query, setQuery] = useState(initialSearch);
    const [tagFilter, setTags] = useState(tags);
    const [type, setType] = useState(category);
    return <Content2 cardPanelSide="right" searchCondition={query} setSearchCondition={setQuery}
        filterCondition={tagFilter} setFilterCondition={setTags} CategoryCondition={type}
        setCategoryConditionCondition={setType} boundCondition={bounds} {...rest} />;
}

beforeEach(() => {
    api.get.mockReset();
    localStorage.clear();
});

test('distinguishes initial loading, no projects and no title matches with a way back', async () => {
    api.get.mockResolvedValueOnce(response()).mockResolvedValueOnce(response()).mockResolvedValueOnce(response(nearby));
    render(<Harness />);
    expect(screen.getByText('Loading projects…')).toBeInTheDocument();
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    search('groundwater');
    expect(await screen.findByText('No matching projects')).toBeInTheDocument();
    expect(screen.getByText(/Map markers stay unchanged/)).toBeInTheDocument();
    expect(screen.getByText('0 matches')).toBeInTheDocument();
    fireEvent.click(button('Show all projects'));
    expect(await screen.findByText('1 total')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');
});

test('keeps search criteria on failure, retries and deduplicates counts', async () => {
    api.get.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(response(nearby, nearby, other));
    render(<Harness initialSearch="water" tags="pH" category="River" sortCondition="NewestFirst" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load projects');
    expect(screen.queryByText('No matching projects')).toBeNull();
    fireEvent.click(button('Try again'));
    expect(await screen.findByText('1 match')).toBeInTheDocument();
    expect(screen.getByText('Water quality')).toBeInTheDocument();
    expect(screen.queryByText('Water sites')).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get).toHaveBeenLastCalledWith('/searchBar', expect.objectContaining({
        params: { titleSearch: 'water', categoryString: 'River', tagString: 'pH', sortString: 'NewestFirst' }
    }));
});

test('combines map extent with title search and widens the area without discarding the search', async () => {
    api.get.mockResolvedValue(response(nearby, other));
    const { rerender } = render(<Harness initialSearch="water" />);
    expect(await screen.findByText('2 matches')).toBeInTheDocument();
    fireEvent.click(button('All Projects'));
    expect(screen.getByText('1 in view')).toBeInTheDocument();
    expect(screen.queryByText('Water quality')).toBeNull();
    rerender(<Harness initialSearch="water" boundCondition={{ SW: { Lat: 40, Lng: -120 }, NE: { Lat: 44, Lng: -111 } }} />);
    expect(screen.getByText('No projects in this area')).toBeInTheDocument();
    fireEvent.click(button('Search everywhere'));
    expect(screen.getByText('2 matches')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('water');
    expect(api.get).toHaveBeenCalledTimes(1);
});

test('does not restore stale results after a newer search or an account change', async () => {
    let resolveOldSearch, resolvePrivate;
    api.get.mockReturnValueOnce(new Promise(resolve => { resolveOldSearch = resolve; }))
        .mockResolvedValueOnce(response(nearby))
        .mockReturnValueOnce(new Promise(resolve => { resolvePrivate = resolve; }))
        .mockResolvedValueOnce({ data: { bookmarkedCards: [] } })
        .mockResolvedValueOnce(response(nearby));
    const { rerender } = render(<Harness />);
    search('sites');
    expect(await screen.findByText('Water sites')).toBeInTheDocument();
    expect(api.get.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => resolveOldSearch(response(other)));
    expect(screen.queryByText('Water quality')).toBeNull();
    rerender(<Harness isLoggedIn email="member@example.invalid" />);
    rerender(<Harness />);
    await act(async () => resolvePrivate(response({ cardID: 3, title: 'Private' })));
    expect(screen.queryByText('Private')).toBeNull();
    expect(screen.getByText('Water sites')).toBeInTheDocument();
});

test('counts favorites after all other filters and clears them together', async () => {
    api.get.mockImplementation(url => Promise.resolve(url === '/getBookmarkedCards'
        ? { data: { bookmarkedCards: [{ cardID: other.cardID }] } } : response(nearby, other)));
    render(<Harness isLoggedIn email="member@example.invalid" category="River" initialSearch="water" />);
    expect(await screen.findByText('2 matches')).toBeInTheDocument();
    fireEvent.click(button('Filter projects'));
    fireEvent.click(screen.getByRole('checkbox', { name: /favorited projects/i }));
    fireEvent.click(button(/apply/i));
    expect(screen.getByText('1 match')).toBeInTheDocument();
    expect(screen.queryByText('Water sites')).toBeNull();
    fireEvent.click(button('Clear all'));
    expect(await screen.findByText('2 total')).toBeInTheDocument();
});

const monitoring = {
    ...nearby, org: 'Watershed Center', name: 'R. Jones',
    research: {
        start_year: 2017, end_year: 2019, status: 'Completed', data_availability: 'Open data',
        principal_investigator: 'Sam Lee', team: 'Chen', study_area: 'Yakima River',
        questions: 'How are salmon affected?', variables: 'Temperature', methodology: 'Field survey',
    },
};
const setField = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('applies a pending keyword and all research fields together, then removes individual criteria', async () => {
    api.get.mockResolvedValue(response(monitoring, other));
    render(<Harness />);
    expect(await screen.findByText('2 total')).toBeInTheDocument();
    setField('Search projects, researchers, topics', 'temperature Yakima');
    fireEvent.click(button('Filter projects'));
    setField('Research topic', '  SALMON temperature  ');
    setField('Study area', 'Yakima');
    setField('Researcher', 'jones Lee Chen');
    setField('Organization', 'center');
    setField('Methodology', 'field');
    setField('From', '2019');
    setField('To', '2024');
    setField('Project status', 'Completed');
    setField('Data availability', 'Open data');
    setField('Category', 'River');
    fireEvent.change(screen.getByPlaceholderText('Enter tag...'), { target: { value: 'Water, WATER' } });
    fireEvent.click(button('Apply'));
    expect(await screen.findByText('1 match')).toBeInTheDocument();
    expect(screen.queryByText(other.title)).toBeNull();
    expect(api.get).toHaveBeenLastCalledWith('/searchBar', expect.objectContaining({
        params: { titleSearch: 'temperature Yakima', categoryString: 'River', tagString: 'Water' }
    }));
    expect(button('Filter projects')).toHaveTextContent('10');
    fireEvent.click(button('Remove Years · 2019–2024'));
    expect(screen.queryByText('Years · 2019–2024')).toBeNull();
    expect(button('Filter projects')).toHaveTextContent('9');
    expect(button('Remove Research topic · SALMON temperature')).toBeInTheDocument();
    fireEvent.click(button('Remove Tag · Water'));
    expect(await screen.findByText('1 match')).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith('/searchBar', expect.objectContaining({
        params: { titleSearch: 'temperature Yakima', categoryString: 'River' }
    }));
    fireEvent.click(button('Filter projects'));
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(screen.getByLabelText('To')).toHaveValue('');
    expect(screen.getByLabelText('Study area')).toHaveValue('Yakima');
    fireEvent.click(button('Clear'));
    expect(await screen.findByText('2 matches')).toBeInTheDocument();
    fireEvent.click(button('Remove “temperature Yakima”'));
    expect(await screen.findByText('2 total')).toBeInTheDocument();
});

test('year errors prevent applying filters and focus the field, Escape discards all pending edits', async () => {
    api.get.mockResolvedValue(response(monitoring));
    render(<Harness />);
    expect(await screen.findByText('1 total')).toBeInTheDocument();
    fireEvent.click(button('Filter projects'));
    setField('Study area', 'missing');
    setField('From', '20a0');
    fireEvent.click(button('Apply'));
    expect(screen.getByRole('alert')).toHaveTextContent('four-digit');
    expect(screen.getByLabelText('From')).toHaveFocus();
    setField('From', '2020');
    setField('To', '2019');
    fireEvent.click(button('Apply'));
    expect(screen.getByRole('alert')).toHaveTextContent(/later than the start year/);
    expect(screen.getByLabelText('To')).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText('To'), { key: 'Escape' });
    expect(screen.getByText('1 total')).toBeInTheDocument();
    fireEvent.click(button('Filter projects'));
    expect(screen.getByLabelText('Study area')).toHaveValue('');
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
});

test('combines advanced filters, map extent and favorites without a second project request', async () => {
    const distantStudy = { ...other, research: { status: 'Planned' } };
    api.get.mockImplementation(url => Promise.resolve(url === '/getBookmarkedCards'
        ? { data: { bookmarkedCards: [distantStudy] } } : response(monitoring, distantStudy)));
    render(<Harness isLoggedIn email="member@example.invalid" />);
    expect(await screen.findByText('2 total')).toBeInTheDocument();
    fireEvent.click(button('All Projects'));
    fireEvent.click(button('Filter projects'));
    setField('Project status', 'Completed');
    fireEvent.click(screen.getByRole('checkbox', { name: /favorited projects/i }));
    fireEvent.click(button('Apply'));
    expect(screen.getByText('No matching projects')).toBeInTheDocument();
    fireEvent.click(button('Remove Status · Completed'));
    expect(screen.getByText('No projects in this area')).toBeInTheDocument();
    fireEvent.click(button('Remove In view'));
    expect(screen.getByText('1 match')).toBeInTheDocument();
    fireEvent.click(button('Remove Favorites'));
    expect(screen.getByText('2 total')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
});

test('list summaries and map requests open the project by ID even when a filter hides the map project', async () => {
    const openProject = jest.fn();
    api.get.mockResolvedValue(response(monitoring, other));
    render(<Harness initialCardViewMode="list" onOpenProject={openProject} />);
    expect(await screen.findByText('2017–2019 · Completed · Watershed Center')).toBeInTheDocument();
    fireEvent.click(button(/^Water sites/));
    expect(openProject).toHaveBeenCalledWith(monitoring.cardID);
    fireEvent.click(button('Filter projects'));
    setField('Study area', 'Yakima');
    fireEvent.click(button('Apply'));
    expect(screen.getByText('1 match')).toBeInTheDocument();
    fireEvent(window, new CustomEvent('atlas:open-card-learn-more', { detail: { cardID: other.cardID, editLocation: true } }));
    expect(openProject).toHaveBeenLastCalledWith(other.cardID, true);
    expect(screen.getByText('1 match')).toBeInTheDocument();
});
