import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from './api';
import { showAppConfirm } from './appDialogs';
import { clearSession } from './authSession';
import { emptyProject, readProjectDraft, saveProjectDraft } from './projectDraft';
import WorkspaceDrafts, { fetchDraftList } from './WorkspaceDrafts';

jest.mock('./api', () => ({ get: jest.fn(), delete: jest.fn() }));
jest.mock('./appDialogs', () => ({ showAppConfirm: jest.fn() }));

const email = 'user@example.invalid';
const first = { id: '2e8b0b06-2561-47d0-922c-4e7e1eba9fe9', version: 3, title: 'Warm streams' };
const second = { id: '650777ec-21de-4e1a-a99b-fdb72810f5f1', version: 1, title: 'Cold streams' };
const onRefresh = jest.fn();
const view = (drafts, failed = false) => render(
    <MemoryRouter><WorkspaceDrafts email={email} drafts={drafts} failed={failed} onRefresh={onRefresh} /></MemoryRouter>
);
const recovery = (draft = {}) => {
    saveProjectDraft({
        owner: email, id: draft.id, version: draft.version, formData: { ...emptyProject(email), title: 'Field notes' },
        tagInput: '', links: [{ url: '', text: '' }], locationType: 'point', multiPoints: [], polygonVertices: [],
        arcgis: [], custom: [],
    });
};

beforeEach(() => {
    sessionStorage.clear();
    jest.clearAllMocks();
    api.get.mockResolvedValue({ data: { drafts: [first, second] } });
    api.delete.mockResolvedValue({ data: { deleted: true } });
    showAppConfirm.mockResolvedValue(true);
});

afterEach(() => sessionStorage.clear());

test('merges local changes by ID and preserves other drafts on confirmed removal', async () => {
    recovery(first);
    recovery(second);
    recovery();
    const items = await fetchDraftList(email);
    expect(items).toHaveLength(3);
    expect(items[1]).toMatchObject({ ...first, title: 'Field notes', local: true });
    view(items);
    const links = screen.getAllByRole('link', { name: 'Continue' });
    expect(links[0]).toHaveAttribute('href', '/?workspace=create');
    expect(links[1]).toHaveAttribute('href', '/?workspace=create&draftId=' + first.id);
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(api.delete).toHaveBeenCalledWith('/workspace/drafts/' + first.id, {
        params: { version: 3 }, skipRetry: true,
    });
    expect(readProjectDraft(email, first.id)).toBeNull();
    expect(readProjectDraft(email, second.id).version).toBe(1);
    expect(readProjectDraft(email)).toBeTruthy();
    clearSession();
    expect(readProjectDraft(email, second.id)).toBeNull();
    expect(readProjectDraft(email)).toBeNull();
});

test('declining or losing a deletion race never discards the local recovery copy', async () => {
    recovery(second);
    view(await fetchDraftList(email));
    showAppConfirm.mockResolvedValueOnce(false);
    api.delete.mockRejectedValueOnce({ response: { status: 409 } });
    const remove = screen.getAllByRole('button', { name: 'Delete' })[1];
    fireEvent.click(remove);
    fireEvent.click(remove);
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed or was removed/);
    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(readProjectDraft(email, second.id).version).toBe(1);
    expect(onRefresh).not.toHaveBeenCalled();
});

test('filters drafts by title without changing saved items', async () => {
    view(await fetchDraftList(email));
    const search = screen.getByRole('searchbox', { name: 'Search drafts' });
    fireEvent.change(search, { target: { value: 'WARM' } });
    expect(screen.getByText(first.title)).toBeVisible();
    expect(screen.queryByText(second.title)).toBeNull();
    fireEvent.change(search, { target: { value: 'Desert' } });
    expect(screen.getByText('No matching drafts.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText(second.title)).toBeVisible();
    expect(api.delete).not.toHaveBeenCalled();
});

test('when the list is offline, recovery copies stay private and usable', async () => {
    recovery(first);
    recovery();
    expect(await fetchDraftList('other@example.invalid')).toEqual([first, second]);
    view([], true);
    expect(screen.getByRole('alert')).toHaveTextContent(/drafts are unavailable/);
    expect(screen.getAllByText(/Unsaved changes in this tab/)).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Discard changes' })[0]);
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(api.delete).not.toHaveBeenCalled();
});
