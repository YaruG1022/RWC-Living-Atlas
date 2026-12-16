import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Content2 from './Content2';
import api from './api';
import { storeSession } from './authSession';
import { showAppAlert } from './appDialogs';

jest.mock('./api', () => ({ defaults: { baseURL: '' }, get: jest.fn(), post: jest.fn() }));
jest.mock('./appDialogs', () => ({ showAppAlert: jest.fn() }));
jest.mock('./FormModal', () => () => null);
jest.mock('./FilterDropdown', () => () => null);
jest.mock('./SortDropdown', () => () => null);
jest.mock('./OnboardingCardPanel', () => () => null);
jest.mock('./Content1', () => ({ curLocationCoordinates: {}, searchLocationCoordinates: {} }));
jest.mock('./Filter', () => ({ showAll: jest.fn() }));
jest.mock('./arcgisServicesDb', () => ({ fetchAllArcgisServices: jest.fn() }));
jest.mock('./arcgisDataUtils', () => ({ fetchArcgisLegend: jest.fn() }));
jest.mock('./RichTextEditor', () => () => null);
jest.mock('./PolygonDrawingModal', () => () => null);
jest.mock('./CoordinatesPanel', () => () => null);
jest.mock('./ArcGISPickerModal', () => () => null);
jest.mock('./CustomLayerPickerModal', () => () => null);
jest.mock('jspdf', () => ({}));

const viewer = { isLoggedIn: true, email: 'reader@example.invalid', username: 'Reader' };
const project = { cardID: 42, username: 'Project owner', title: 'River', email: 'owner@example.invalid', images: [] };
function panel(layout, account = viewer) {
    return <MemoryRouter>
        <Content2 initialCardViewMode={layout} cardPanelSide="right" isCollapsed={false}
            filterCondition="" searchCondition="" CategoryCondition="" sortCondition="" boundCondition="" {...account} />
    </MemoryRouter>;
}

beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('email', viewer.email);
    storeSession(viewer.email, 'test-session');
    api.get.mockImplementation(path => Promise.resolve({ data: path === '/getBookmarkedCards'
        ? { bookmarkedCards: [] } : { data: [project] } }));
    api.post.mockResolvedValue({ data: {} });
});

function expectPersonalRequests() {
    const [, readConfig] = api.get.mock.calls.find(([path]) => path === '/getBookmarkedCards');
    expect(readConfig.params).toBeUndefined();
    expect(api.post.mock.calls.map(([path]) => path)).toEqual(['/bookmarkCard', '/unbookmarkCard']);
    for (const [, data, config] of api.post.mock.calls) {
        expect(Array.from(data.entries())).toEqual([['cardID', '42']]);
        expect(config.skipRetry).toBe(true);
    }
}

test('grid favorites send only the project ID and use no username for reads', async () => {
    render(panel('grid'));
    fireEvent.click(await screen.findByTitle('Add to favorites'));
    fireEvent.click(await screen.findByTitle('Remove from favorites'));
    expect(await screen.findByTitle('Add to favorites')).toBeInTheDocument();
    expectPersonalRequests();
});

test('list favorites use the same account-scoped requests', async () => {
    render(panel('list'));
    fireEvent.click(await screen.findByTitle('More options'));
    fireEvent.click(screen.getByText('Favorite'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTitle('More options'));
    fireEvent.click(await screen.findByText('Unfavorite'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expectPersonalRequests();
});

test('guest and mismatched tab cannot send a favorite write', async () => {
    const { rerender } = render(panel('grid', { isLoggedIn: false }));
    fireEvent.click(await screen.findByTitle('Add to favorites'));
    expect(screen.getByRole('link', { name: 'Log In' })).toBeInTheDocument();
    expect(api.get.mock.calls.some(([path]) => path === '/getBookmarkedCards')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    localStorage.setItem('email', 'changed@example.invalid');
    rerender(panel('grid'));
    fireEvent.click(await screen.findByTitle('Add to favorites'));
    expect(screen.getByRole('link', { name: 'Log In' })).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
});

test('a rejected write leaves the favorite unchanged and shows a generic error', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 404 } });
    render(panel('grid'));
    fireEvent.click(await screen.findByTitle('Add to favorites'));
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith(expect.stringContaining('Could not update favorites')));
    expect(screen.getByTitle('Add to favorites')).toBeInTheDocument();
});

test('a previous account’s delayed response cannot change another viewer’s favorites', async () => {
    let complete;
    api.post.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const { rerender } = render(panel('grid'));
    fireEvent.click(await screen.findByTitle('Add to favorites'));
    const next = { ...viewer, email: 'second@example.invalid', username: 'Second' };
    localStorage.setItem('email', next.email);
    storeSession(next.email, 'another-test-session');
    rerender(panel('grid', next));
    expect(await screen.findByTitle('Add to favorites')).toBeInTheDocument();
    await act(async () => { complete({ data: {} }); });
    expect(screen.getByTitle('Add to favorites')).toBeInTheDocument();
});
