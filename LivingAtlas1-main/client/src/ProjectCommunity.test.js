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
const editor = { ...viewer, role: 'editor', member: true, updated_at: '2026-12-16T05:00:00Z' };
const teamProject = { ...project, is_public: false, team_only: true, can_edit: false };
const details = { title: project.title, name: 'Jane Doe', contact_email: 'jane@example.invalid',
    org: 'Lab', funding: '', description: '<p>Stream data</p>' };
const projectEditor = { ...editor, role: 'project_editor', details, team_only: true };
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

function mount(state = viewer, card = project) {
    api.get.mockResolvedValue({ data: state });
    const saved = jest.fn();
    render(<ProjectHeading project={card} isLoggedIn onResearchSaved={saved} />, { wrapper: MemoryRouter });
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
    const existing = { username: 'Sam', status: 'editor', role: 'editor' };
    mount({ ...owner, members: [existing] });
    fireEvent.click(await ready('Manage team'));
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
    expect(button('Invite')).toBeDisabled();
    change('Username', '  Morgan  ');
    expect(screen.getByRole('combobox', { name: 'Role' })).toHaveValue('viewer');
    change('Role', 'project_editor');
    api.get.mockResolvedValueOnce({ data: { ...owner, members: [existing, { username: 'Morgan', status: 'invited', role: 'project_editor' }] } });
    fireEvent.click(button('Invite'));
    const withdraw = await ready('Withdraw invitation for Morgan');
    expect(api.post).toHaveBeenCalledWith(url + '/invite', { username: 'Morgan', role: 'project_editor' }, writeOptions);
    expect(screen.getByRole('combobox', { name: 'Role for Morgan' })).toHaveValue('project_editor');
    expect(screen.getByLabelText('Username')).toHaveValue('');
    showAppConfirm.mockResolvedValueOnce(false);
    fireEvent.click(withdraw);
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledTimes(1);
    fireEvent.click(withdraw);
    await waitFor(() => expect(screen.queryByText('Morgan')).toBeNull());
    expect(api.post).toHaveBeenLastCalledWith(url + '/remove', { username: 'Morgan' }, writeOptions);
    api.get.mockResolvedValueOnce({ data: owner });
    fireEvent.click(button('Remove member Sam'));
    await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
    expect(api.post).toHaveBeenLastCalledWith(url + '/remove', { username: 'Sam' }, writeOptions);
});

test.each(['invited', 'editor'])('a creator can confirm a role change for a %s member of a team-only project', async status => {
    const member = { username: 'Sam ', status, role: 'viewer' };
    const teamOwner = { ...owner, team_only: true, members: [member] };
    mount(teamOwner, { ...teamProject, can_edit: true });
    fireEvent.click(await ready('Manage team'));
    const select = screen.getByRole('combobox', { name: 'Role for Sam' });
    showAppConfirm.mockResolvedValueOnce(false);
    fireEvent.change(select, { target: { value: 'editor' } });
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(api.post).not.toHaveBeenCalled();
    expect(select).toHaveValue('viewer');
    api.get.mockResolvedValueOnce({ data: { ...teamOwner, members: [{ ...member, role: 'editor' }] } });
    fireEvent.change(select, { target: { value: 'editor' } });
    await waitFor(() => expect(select).toHaveValue('editor'));
    expect(api.post).toHaveBeenCalledWith(url + '/role', { username: 'Sam ', role: 'editor' }, writeOptions);
});

test('team viewers have a role label and no public follow or editing controls', async () => {
    mount({ ...viewer, member: true, team_only: true }, teamProject);
    expect(await screen.findByText('Viewer')).toBeVisible();
    expect(screen.getByText('Team only')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Follow|Edit|Manage team/ })).toBeNull();
});

test('read access alone does not label an administrator as a team member', async () => {
    mount({ ...viewer, member: false, team_only: true }, teamProject);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(url, expect.anything()));
    expect(screen.queryByText('Viewer')).toBeNull();
    expect(screen.queryByRole('button', { name: /Follow|Edit|Manage team/ })).toBeNull();
});

test('a visitor is not presented as a member, and an invitation alone confers no editing rights', async () => {
    mount({ ...viewer, role: 'invited', invitation_role: 'project_editor' });
    fireEvent.click(await ready('Review invitation'));
    expect(screen.getByText('Project editor invitation')).toBeVisible();
    expect(screen.queryByText('Project editor')).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit|Manage team/ })).toBeNull();
});

test('a project editor can edit just the basic fields, then use the new revision to edit research', async () => {
    const saved = mount(projectEditor, teamProject);
    fireEvent.click(await ready('Edit project details'));
    expect(screen.getByRole('dialog', { name: 'Edit project details' })).toBeVisible();
    expect(screen.queryByLabelText(/visibility|creator|tags/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Manage team|Follow/ })).toBeNull();
    expect(button('Save project details')).toBeDisabled();
    change('Title', '  ');
    fireEvent.click(button('Save project details'));
    expect(screen.getByRole('alert')).toHaveTextContent(/title/);
    expect(api.put).not.toHaveBeenCalled();
    change('Title', 'Cold streams');
    change('Organization', '');
    const result = { details: { ...details, title: 'Cold streams', org: '' }, updated_at: '2026-12-16T06:00:00Z' };
    api.put.mockResolvedValueOnce({ data: result });
    fireEvent.click(button('Save project details'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.put).toHaveBeenCalledWith(url + '/details', {
        ...result.details, updated_at: editor.updated_at,
    }, writeOptions);
    expect(saved).toHaveBeenCalledWith(result);
    fireEvent.click(button('Edit research'));
    change('Methodology', 'Revised');
    fireEvent.click(button('Save research'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.put).toHaveBeenLastCalledWith(url + '/research',
        expect.objectContaining({ updated_at: result.updated_at }), writeOptions);
});

test('a downgraded project editor keeps unsaved changes visible without gaining a retry', async () => {
    mount(projectEditor, teamProject);
    fireEvent.click(await ready('Edit project details'));
    change('Funding', 'Unsaved');
    api.put.mockRejectedValueOnce({ response: { status: 409 } });
    fireEvent.click(button('Save project details'));
    api.get.mockResolvedValue({ data: editor });
    fireEvent.click(await ready('Reload latest'));
    expect(await screen.findByText(/no longer edit/)).toBeVisible();
    expect(screen.getByLabelText('Funding')).toHaveValue('Unsaved');
    expect(screen.queryByRole('button', { name: 'Save project details' })).toBeNull();
    fireEvent.click(button('Close'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit project details' })).toBeNull());
    expect(button('Edit research')).toBeVisible();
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
    expect(screen.queryByRole('button', { name: 'Edit project details' })).toBeNull();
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
