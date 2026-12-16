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
    const input = screen.getByRole('textbox', { name: 'Search project titles' });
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
