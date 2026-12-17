import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Content2 from './Content2';
import api from './api';
import { clearSession, getSessionToken, storeSession } from './authSession';

jest.mock('./Card', () => ({ formData }) => <div className="card">{formData.title} preview</div>);
jest.mock('axios', () => ({}));
jest.mock('./FormModal', () => () => null);
jest.mock('./FilterDropdown', () => () => null);
jest.mock('./SortDropdown', () => () => null);
jest.mock('./OnboardingCardPanel', () => () => null);
jest.mock('./Content1', () => ({ curLocationCoordinates: {}, searchLocationCoordinates: {} }));
jest.mock('./Filter', () => ({ showAll: jest.fn(), filterCategory: jest.fn(), filterTag: jest.fn(), filterCategoryAndTag: jest.fn() }));
jest.mock('./api', () => ({ get: jest.fn(() => Promise.resolve({ data: { data: [{cardID: 1, title: 'River'}, {cardID: 2, title: 'Basin'}] } })) }));

const props = {
    initialCardViewMode: 'list', cardPanelSide: 'right', isCollapsed: false,
    filterCondition: '', searchCondition: '', CategoryCondition: '', sortCondition: '', boundCondition: ''
};
const view = overrides => <MemoryRouter><Content2 {...props} {...overrides} /></MemoryRouter>;
const preview = () => screen.queryByTestId('project-hover-preview');
const advance = ms => act(() => jest.advanceTimersByTime(ms));

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    api.get.mockClear();
    api.get.mockResolvedValue({data: {data: [{cardID: 1, title: 'River'}, {cardID: 2, title: 'Basin'}]}});
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({left: 600, right: 910, top: 180, bottom: 700, width: 310, height: 520});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('pins in selection order, and re-pinning moves a card behind earlier pins', async () => {
    await setup({initialCardViewMode: 'grid', isLoggedIn: true});
    const wrappers = () => screen.getAllByRole('listitem');
    const pin = title => {
        const row = wrappers().find(item => item.textContent.includes(title));
        fireEvent.click(within(row).getByRole('button', { name: /Pin to top|Unpin/ }));
    };
    pin('Basin');
    pin('River');
    expect(wrappers().map(row => row.textContent)).toEqual(['Basin preview', 'River preview']);
    expect(JSON.parse(localStorage.getItem('pinned_card_ids'))).toEqual([2, 1]);
    pin('Basin');
    pin('Basin');
    expect(wrappers().map(row => row.textContent)).toEqual(['River preview', 'Basin preview']);
    expect(JSON.parse(localStorage.getItem('pinned_card_ids'))).toEqual([1, 2]);
});

test('restores pin chronology in list view when the dataset order differs', async () => {
    localStorage.setItem('pinned_card_ids', JSON.stringify([2, 99, 1]));
    await setup();
    expect(screen.getAllByRole('button', { name: /Basin|River/ }).map(button => button.textContent)).toEqual(['Basin', 'River']);
    expect(JSON.parse(localStorage.getItem('pinned_card_ids'))).toEqual([2, 99, 1]);
});

async function setup(overrides) {
    const utils = render(view(overrides));
    await act(async () => { await Promise.resolve(); });
    return {...utils, row: screen.queryAllByRole('listitem')[0]};
}

test('a guest does not use or overwrite the account stored for another tab', async () => {
    localStorage.setItem('username', 'Researcher');
    localStorage.setItem('email', 'researcher@example.invalid');
    api.get.mockResolvedValue({ data: { data: [], bookmarkedCards: [] } });

    await setup();
    await act(async () => { jest.advanceTimersByTime(50); });

    expect(api.get).toHaveBeenCalledWith('/allCards', { params: {}, signal: expect.any(AbortSignal) });
    expect(api.get.mock.calls.some(([path]) => path === '/getBookmarkedCards')).toBe(false);
    expect(localStorage.getItem('username')).toBe('Researcher');
    expect(localStorage.getItem('email')).toBe('researcher@example.invalid');
});

test('session expiry removes private results and bookmarks from the project panel', async () => {
    localStorage.setItem('username', 'Researcher');
    localStorage.setItem('email', 'researcher@example.invalid');
    storeSession('researcher@example.invalid', 'researcher-session');
    api.get.mockImplementation(path => {
        if (path === '/getBookmarkedCards') {
            return Promise.resolve({ data: { bookmarkedCards: [{ cardID: 1 }] } });
        }
        const cards = [{ cardID: 1, title: 'River' }];
        if (getSessionToken()) cards.push({ cardID: 2, title: 'Private project' });
        return Promise.resolve({ data: { data: cards } });
    });
    const { rerender } = await setup({ isLoggedIn: true, username: 'Researcher', email: 'researcher@example.invalid' });
    await act(async () => { jest.advanceTimersByTime(50); });
    expect(screen.getByText('Private project')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/allCards', { params: {}, signal: expect.any(AbortSignal) });
    fireEvent.click(screen.getAllByTitle('More options')[0]);
    expect(screen.getByText('Unfavorite')).toBeInTheDocument();

    api.get.mockClear();
    clearSession();
    rerender(view());
    await act(async () => { await Promise.resolve(); });

    expect(screen.queryByText('Private project')).not.toBeInTheDocument();
    expect(screen.queryByText('Unfavorite')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle('More options'));
    expect(screen.getByText('Favorite')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/allCards', { params: {}, signal: expect.any(AbortSignal) });
    expect(api.get.mock.calls.some(([path]) => path === '/getBookmarkedCards')).toBe(false);
});

test('shows the grid card after 500ms on the map side and dismisses on leave', async () => {
    const {row} = await setup();
    expect(preview()).toBeEmptyDOMElement();
    expect(screen.queryByText('River preview')).toBeNull();
    expect(screen.queryByText('Basin preview')).toBeNull();
    fireEvent.mouseEnter(row);
    advance(499);
    expect(preview().style.display).toBe('none');
    advance(1);
    expect(preview().style.display).toBe('');
    expect(preview().style.left).toBe('352px');
    expect(preview().textContent).toContain('River preview');
    fireEvent.mouseLeave(row);
    expect(preview().style.display).toBe('none');
    expect(screen.queryByText('River preview')).toBeNull();
});

test('leaving before the delay prevents a stale preview', async () => {
    const {row} = await setup();
    fireEvent.mouseEnter(row);
    advance(200);
    fireEvent.mouseLeave(row);
    advance(500);
    expect(preview().style.display).toBe('none');
});

test('moving between rows cancels the earlier card timer', async () => {
    const {row} = await setup();
    fireEvent.mouseEnter(row);
    advance(300);
    fireEvent.mouseLeave(row);
    fireEvent.mouseEnter(screen.getAllByRole('listitem')[1]);
    advance(200);
    expect(preview()).not.toBeVisible();
    advance(300);
    expect(preview()).toBeVisible();
    expect(preview()).toHaveTextContent('Basin preview');
    expect(screen.queryByText('River preview')).toBeNull();
    fireEvent.resize(window);
    expect(preview()).not.toBeVisible();
});

test('left panel previews appear on the right and scrolling clears them', async () => {
    HTMLElement.prototype.getBoundingClientRect.mockReturnValue({left: 50, right: 360, top: 180, bottom: 700, width: 310, height: 520});
    const {row} = await setup({cardPanelSide: 'left'});
    fireEvent.mouseEnter(row);
    advance(500);
    expect(preview().style.left).toBe('368px');
    fireEvent.scroll(screen.getByRole('list', { name: 'Project results' }));
    expect(preview().style.display).toBe('none');
});

test('switching view or unmounting cancels pending previews', async () => {
    const {row, unmount} = await setup();
    fireEvent.mouseEnter(row);
    fireEvent.click(screen.getByTitle('Grid View'));
    advance(500);
    expect(preview()).toBeNull();
    fireEvent.click(screen.getByTitle('List View'));
    fireEvent.mouseEnter(screen.getAllByRole('listitem')[0]);
    unmount();
    advance(500);
    expect(preview()).toBeNull();
});
