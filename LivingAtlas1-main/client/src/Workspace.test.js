import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import Workspace from './Workspace';
import api from './api';
import { showAppConfirm } from './appDialogs';
import { readProjectDraft } from './projectDraft';
import { loadSearches, removeSearch } from './workspaceSearch';

jest.mock('./api', () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock('./appDialogs', () => ({ showAppConfirm: jest.fn() }));
jest.mock('./projectDraft', () => ({ readProjectDraft: jest.fn() }));
jest.mock('./workspaceSearch', () => ({ loadSearches: jest.fn(), removeSearch: jest.fn() }));

const email = 'one@example.invalid';
const project = { cardID: 15, title: 'Cold streams', username: 'owner', org: 'River lab', is_public: true };
const comment = { id: 38, cardID: 15, title: project.title, body: 'Were probes calibrated?' };
const notification = { id: 52, cardID: 15, title: project.title, kind: 'comment', actor: 'visitor', read: false };
const workspace = {
    projects: [], saved: [], following: [], collaborating: [], invitations: [],
    comments: [], notifications: [], unread: 0, recent: [],
};
const result = overrides => ({ data: { ...workspace, ...overrides } });

function openWorkspace(tab = 'projects') {
    return render(
        <MemoryRouter initialEntries={['/workspace?tab=' + tab]}>
            <Route path="/workspace"><Workspace email={email} /></Route>
            <Route path="/projects/:id" render={({ location }) => (
                <p>{location.state?.fromWorkspace && 'Return to workspace'}</p>
            )} />
        </MemoryRouter>
    );
}

beforeEach(() => {
    api.get.mockResolvedValue(result());
    api.post.mockResolvedValue({ data: {} });
    loadSearches.mockResolvedValue([]);
});

test('links to the current draft, layers and project without caching private data in history', async () => {
    readProjectDraft.mockReturnValue({ formData: { title: 'Salmon survey' }, needsFiles: true });
    api.get.mockResolvedValue(result({ projects: [{ ...project, is_public: false }] }));
    openWorkspace();
    const link = await screen.findByRole('link', { name: project.title });
    expect(link).toHaveAttribute('href', '/projects/15');
    expect(screen.getByText('Private')).toBeVisible();
    expect(readProjectDraft).toHaveBeenCalledWith(email);
    expect(screen.getByText('Salmon survey')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Resume draft' })).toHaveAttribute('href', '/?workspace=create');
    expect(screen.getByRole('link', { name: 'My layers' })).toHaveAttribute('href', '/?workspace=layers');
    fireEvent.click(link);
    expect(screen.getByText('Return to workspace')).toBeVisible();
});

test('searches the selected section and resets the query when changing sections', async () => {
    api.get.mockResolvedValue(result({ saved: [project], recent: [project], following: [project], comments: [comment] }));
    openWorkspace('saved');
    expect(await screen.findByText(project.title)).toBeVisible();
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'LAB cold' } });
    expect(screen.getByText(project.title)).toBeVisible();
    fireEvent.change(input, { target: { value: 'no matches' } });
    expect(screen.queryByText(project.title)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText(project.title)).toBeVisible();
    fireEvent.change(input, { target: { value: 'unknown' } });
    fireEvent.click(screen.getByRole('link', { name: /Recently viewed/ }));
    expect(screen.getByText(project.title)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Workspace section'), { target: { value: 'following' } });
    expect(screen.getByRole('heading', { name: 'Following' })).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: /My comments/ }));
    expect(screen.getByText(comment.body)).toBeVisible();
    expect(screen.getByText(project.title)).toHaveAttribute('href', '/projects/15?comments=1');
});

test.each([true, false])('responds to an invitation, accept=%s, and reloads current permissions', async accept => {
    api.get.mockResolvedValueOnce(result({ invitations: [project] }))
        .mockResolvedValue(result({ collaborating: accept ? [project] : [] }));
    openWorkspace('invitations');
    fireEvent.click(await screen.findByRole('button', { name: accept ? 'Accept' : 'Decline' }));
    expect(await screen.findByText('You have no pending invitations.')).toBeVisible();
    expect(api.post).toHaveBeenCalledWith('/workspace/projects/15/respond', { accept }, { skipRetry: true });
    fireEvent.click(screen.getByRole('link', { name: /^Collaborations/ }));
    expect(Boolean(screen.queryByText(project.title))).toBe(accept);
});

test('marks only the requested notification as read and updates the unread count', async () => {
    const changed = jest.fn();
    window.addEventListener('atlas:workspace-changed', changed);
    try {
        api.get.mockResolvedValueOnce(result({ notifications: [notification], unread: 1 }))
            .mockResolvedValue(result({ notifications: [{ ...notification, read: true }] }));
        openWorkspace('notifications');
        expect(await screen.findByText(project.title)).toHaveAttribute('href', '/projects/15?comments=1');
        fireEvent.click(screen.getByRole('button', { name: 'Mark as read' }));
        expect(await screen.findByRole('link', { name: /Notifications 0 unread/ })).toBeVisible();
        expect(screen.queryByText('Unread')).toBeNull();
        expect(api.post).toHaveBeenCalledWith('/workspace/read', { id: 52 }, { skipRetry: true });
        expect(changed).toHaveBeenCalledTimes(1);
    } finally {
        window.removeEventListener('atlas:workspace-changed', changed);
    }
});

test('unread events refresh the workspace and a failed write leaves unread items intact', async () => {
    api.get.mockResolvedValueOnce(result()).mockResolvedValue(result({
        invitations: [project], notifications: [{ ...notification, kind: 'invitation' }], unread: 1,
    }));
    api.post.mockRejectedValueOnce(new Error('offline'));
    openWorkspace('notifications');
    expect(await screen.findByText(/No notifications yet/)).toBeVisible();
    act(() => { window.dispatchEvent(new Event('atlas:workspace-unread')); });
    expect(await screen.findByRole('link', { name: 'Review invitation' })).toHaveAttribute('href', '/workspace?tab=invitations');
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm');
    expect(api.post).toHaveBeenCalledWith('/workspace/read', {}, { skipRetry: true });
    expect(screen.getByText('Unread')).toBeVisible();
});

test('opens searches by encoded ID and asks before removing them', async () => {
    loadSearches.mockResolvedValueOnce([{ id: 'a&b', label: 'Plants in 2023' }]);
    showAppConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    removeSearch.mockResolvedValue([]);
    openWorkspace('searches');
    expect(await screen.findByText('Plants in 2023')).toHaveAttribute('href', '/?searchId=a%26b');
    expect(loadSearches).toHaveBeenCalledWith(email);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(removeSearch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Saved search removed.')).toBeVisible();
    expect(removeSearch).toHaveBeenCalledWith(email, 'a&b');
    await waitFor(() => expect(screen.queryByText('Plants in 2023')).toBeNull());
});

test('a failed request is not an empty workspace and Refresh retries it', async () => {
    api.get.mockRejectedValueOnce(new Error('offline'));
    openWorkspace();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText(/Create a project to share/)).toBeVisible();
    expect(api.get).toHaveBeenCalledTimes(2);
});

test('switching accounts cannot retain the prior draft or private projects', async () => {
    readProjectDraft.mockImplementation(account => account === email ? { formData: { title: 'Draft one' } } : null);
    api.get.mockResolvedValueOnce(result({ projects: [{ ...project, is_public: false }] }));
    const view = render(<MemoryRouter><Workspace email={email} /></MemoryRouter>);
    expect(await screen.findByText(project.title)).toBeVisible();
    view.rerender(<MemoryRouter><Workspace email="two@example.invalid" /></MemoryRouter>);
    expect(screen.queryByText(project.title)).toBeNull();
    expect(screen.queryByText('Draft one')).toBeNull();
    expect(await screen.findByText(/Create a project to share/)).toBeVisible();
});
