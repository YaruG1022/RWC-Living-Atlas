import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from './api';
import { showAppConfirm } from './appDialogs';
import { ProjectHeading } from './ProjectDetails';
import AppDialogHost from './AppDialogHost';

jest.mock('./api', () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn() }));
jest.mock('./appDialogs', () => ({ ...jest.requireActual('./appDialogs'), showAppConfirm: jest.fn() }));

const project = { cardID: 12, title: 'Pacific streams', username: 'RiverLab', is_public: true };
const url = '/workspace/projects/12';
const research = { start_year: 2010, end_year: 2020, methodology: 'Field survey' };
const viewer = { role: 'viewer', following: false, notify_comments: false, members: [], research, updated_at: null };
const owner = { ...viewer, role: 'owner', owner: true };
const editor = { ...viewer, role: 'editor', updated_at: '2026-12-16T05:00:00Z' };
const writeOptions = { skipRetry: true };

beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterAll(() => {
    delete HTMLDialogElement.prototype.showModal;
    delete HTMLDialogElement.prototype.close;
});
beforeEach(() => {
    api.put.mockReset().mockResolvedValue({ data: {} });
    api.post.mockReset().mockResolvedValue({ data: {} });
    api.get.mockReset();
    showAppConfirm.mockReset().mockResolvedValue(true);
});

function mount(state = viewer) {
    api.get.mockResolvedValue({ data: state });
    const saved = jest.fn();
    render(<ProjectHeading project={project} isLoggedIn onResearchSaved={saved} />, { wrapper: MemoryRouter });
    return saved;
}

const button = name => screen.getByRole('button', { name });
const ready = name => screen.findByRole('button', { name });
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('guest and private projects do not request personal settings or offer collaboration', () => {
    const { rerender } = render(<ProjectHeading project={project} />);
    expect(button('Cite')).toBeVisible();
    rerender(<ProjectHeading project={{ ...project, is_public: false, can_edit: true }} isLoggedIn />);
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Follow|Manage team/ })).toBeNull();
});

test('following includes comments by default, can switch to updates only and can unfollow', async () => {
    const refreshed = jest.fn();
    window.addEventListener('atlas:workspace-changed', refreshed);
    try {
        mount();
        fireEvent.click(await ready('Follow'));
        expect(api.put).toHaveBeenCalledWith(url + '/follow', { following: true, notify_comments: true }, writeOptions);
        const checkbox = await screen.findByRole('checkbox', { name: 'New comments' });
        expect(checkbox).toBeChecked();
        fireEvent.click(checkbox);
        await waitFor(() => expect(checkbox).not.toBeChecked());
        expect(api.put).toHaveBeenLastCalledWith(url + '/follow', { following: true, notify_comments: false }, writeOptions);
        fireEvent.click(button('Cite'));
        expect(screen.getByLabelText('Citation format')).toBeVisible();
        expect(screen.queryByRole('checkbox')).toBeNull();
        fireEvent.click(button('Following'));
        expect(screen.queryByLabelText('Citation format')).toBeNull();
        fireEvent.click(button('Unfollow'));
        expect(await ready('Follow')).toBeEnabled();
        expect(api.put).toHaveBeenLastCalledWith(url + '/follow', { following: false, notify_comments: false }, writeOptions);
        expect(refreshed).toHaveBeenCalledTimes(3);
    } finally {
        window.removeEventListener('atlas:workspace-changed', refreshed);
    }
});

test('owners invite by username, see current roles, and confirm before withdrawing or removing', async () => {
    const existing = { username: 'Sam', status: 'editor' };
    mount({ ...owner, members: [existing] });
    fireEvent.click(await ready('Manage team'));
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
    expect(button('Invite')).toBeDisabled();
    change('Username', '  Morgan  ');
    api.get.mockResolvedValueOnce({ data: { ...owner, members: [existing, { username: 'Morgan', status: 'invited' }] } });
    fireEvent.click(button('Invite'));
    const withdraw = await ready('Withdraw invitation for Morgan');
    expect(api.post).toHaveBeenCalledWith(url + '/invite', { username: 'Morgan' }, writeOptions);
    expect(screen.getByLabelText('Username')).toHaveValue('');
    showAppConfirm.mockResolvedValueOnce(false);
    fireEvent.click(withdraw);
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledTimes(1);
    fireEvent.click(withdraw);
    await waitFor(() => expect(screen.queryByText('Morgan')).toBeNull());
    expect(api.post).toHaveBeenLastCalledWith(url + '/remove', { username: 'Morgan' }, writeOptions);
    api.get.mockResolvedValueOnce({ data: owner });
    fireEvent.click(button('Remove editor Sam'));
    await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
    expect(api.post).toHaveBeenLastCalledWith(url + '/remove', { username: 'Sam' }, writeOptions);
});

test('rejected invitation retains the username and makes no role change', async () => {
    mount(owner);
    api.post.mockRejectedValueOnce({ response: { status: 404 } });
    fireEvent.click(await ready('Manage team'));
    change('Username', 'Unknown');
    fireEvent.click(button('Invite'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/username/i);
    expect(screen.getByLabelText('Username')).toHaveValue('Unknown');
    expect(api.get).toHaveBeenCalledTimes(1);
});

test.each([true, false])('invitations require explicit action and refreshed access (accept %s)', async accept => {
    mount({ ...viewer, role: 'invited' });
    fireEvent.click(await ready('Review invitation'));
    expect(screen.queryByRole('button', { name: 'Edit research' })).toBeNull();
    api.get.mockResolvedValueOnce({ data: accept ? editor : viewer });
    fireEvent.click(button(accept ? 'Accept' : 'Decline'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Review invitation' })).toBeNull());
    expect(api.post).toHaveBeenCalledWith(url + '/respond', { accept }, writeOptions);
    expect(Boolean(screen.queryByRole('button', { name: 'Edit research' }))).toBe(accept);
});

test('accepted editors only submit validated research plus the revision and can clear a field', async () => {
    const saved = mount(editor);
    fireEvent.click(await ready('Edit research'));
    expect(screen.getByRole('dialog', { name: 'Edit research' })).toBeVisible();
    expect(screen.queryByLabelText(/visibility/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage team' })).toBeNull();
    change('End year', '2008');
    fireEvent.click(button('Save research'));
    expect(screen.getByLabelText('End year')).toHaveFocus();
    expect(api.put).not.toHaveBeenCalled();
    change('End year', '2024');
    change('Methodology', '');
    const result = { research: { start_year: 2010, end_year: 2024 }, updated_at: '2026-12-16T06:00:00Z' };
    api.put.mockResolvedValueOnce({ data: result });
    fireEvent.click(button('Save research'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.put).toHaveBeenCalledWith(url + '/research', {
        research: { ...result.research, methodology: null }, updated_at: editor.updated_at,
    }, writeOptions);
    expect(saved).toHaveBeenCalledWith(result);
});

test('stale edits remain visible until the editor confirms reloading the latest version', async () => {
    mount(editor);
    fireEvent.click(await ready('Edit research'));
    change('Methodology', 'Sampling');
    api.put.mockRejectedValueOnce({ response: { status: 409 } });
    fireEvent.click(button('Save research'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/updated this project/);
    expect(screen.getByLabelText('Methodology')).toHaveValue('Sampling');
    expect(screen.queryByRole('button', { name: 'Save research' })).toBeNull();
    showAppConfirm.mockResolvedValueOnce(false);
    fireEvent.click(button('Reload latest'));
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(api.get).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValueOnce({ data: { ...editor, research: { methodology: 'New values' } } });
    fireEvent.click(button('Reload latest'));
    expect(await screen.findByDisplayValue('New values')).toBeEnabled();
    expect(button('Save research')).toBeDisabled();
});

test('revocation blocks further saves and hides editing controls after refresh', async () => {
    mount(editor);
    fireEvent.click(await ready('Edit research'));
    change('Study variables', 'Shade');
    showAppConfirm.mockResolvedValueOnce(false);
    fireEvent.click(button('Cancel'));
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Study variables')).toHaveValue('Shade');
    api.put.mockRejectedValueOnce({ response: { status: 403 } });
    fireEvent.click(button('Save research'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/editing access has changed/);
    api.get.mockResolvedValueOnce({ data: viewer });
    fireEvent.click(button('Close'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit research' })).toBeNull());
    expect(api.put).toHaveBeenCalledTimes(1);
});

test('Escape stays in the research editor and discarding edits requires confirmation', async () => {
    api.get.mockResolvedValue({ data: editor });
    showAppConfirm.mockImplementation(jest.requireActual('./appDialogs').showAppConfirm);
    const outerKeyDown = jest.fn();
    render(<>
        <div onKeyDown={outerKeyDown}>
            <ProjectHeading project={project} isLoggedIn />
        </div>
        <AppDialogHost />
    </>, { wrapper: MemoryRouter });
    fireEvent.click(await ready('Edit research'));
    const dialog = screen.getByRole('dialog', { name: 'Edit research' });
    change('Study variables', 'Shade');
    fireEvent.keyDown(screen.getByLabelText('Study variables'), { key: 'Escape' });
    expect(outerKeyDown).not.toHaveBeenCalled();
    expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
    const confirm = await screen.findByRole('dialog', { name: 'Confirm action' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Study variables')).toHaveValue('Shade');
    fireEvent.click(button('Cancel'));
    fireEvent.click(await ready('Confirm'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.put).not.toHaveBeenCalled();
});
