import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FormModal from './FormModal';
import api from './api';
import { showAppAlert, showAppConfirm } from './appDialogs';
import { clearSession, storeSession } from './authSession';
import { readProjectDraft } from './projectDraft';

jest.mock('./api', () => ({ post: jest.fn(), get: jest.fn(), put: jest.fn() }));
jest.mock('./appDialogs', () => ({ showAppAlert: jest.fn(), showAppConfirm: jest.fn() }));
jest.mock('./RichTextEditor', () => ({ value, onChange }) => (
    <textarea aria-label="Description" value={value} onChange={event => onChange(event.target.value)} />
));
jest.mock('./CoordinatesPanel', () => ({ onSave }) => (
    <button type="button" onClick={() => onSave([{ lat: 45, lng: -121 }, { lat: 46, lng: -122 }])}>Save points</button>
));
jest.mock('./PolygonDrawingModal', () => () => null);
jest.mock('./ArcGISPickerModal', () => () => null);
jest.mock('./CustomLayerPickerModal', () => ({ onAdd }) => (
    <button type="button" onClick={() => onAdd([{
        service_key: 'rivers', item_type: 'uploaded_custom', display_name: 'Survey rivers', state_code: '', folder_name: 'Root',
    }])}>Add rivers</button>
));
jest.mock('./OnboardingCreateCardModal', () => () => null);
jest.mock('react-modal', () => ({ __esModule: true, default: ({ isOpen, onRequestClose, children }) =>
    isOpen ? <div role="dialog" onKeyDown={e => { if (e.key === 'Escape') onRequestClose(); }}>{children}</div> : null }));

const email = 'field@example.invalid';
const another = 'other@example.invalid';
const id = '65bcbf1a-31bd-42d8-b9b8-39761f77d221';
const copyId = '65bcbf1a-31bd-42d8-b9b8-39761f77d222';
const path = '/workspace/drafts/' + id;
let stored;
const form = (props = {}) => <FormModal isOpen email={email} username="Researcher" {...props} />;
const button = name => screen.getByRole('button', { name });
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
    sessionStorage.clear();
    jest.clearAllMocks();
    stored = null;
    Object.defineProperty(window, 'crypto', { configurable: true, value: { randomUUID: jest.fn(() => id) } });
    api.put.mockImplementation(async (url, { version, payload }) => {
        stored = { id: url.split('/').pop(), version: version + 1, payload };
        return { data: { draft: stored } };
    });
    api.get.mockImplementation(async () => ({ data: { draft: stored } }));
    api.post.mockResolvedValue({ data: { card_id: 100 } });
    showAppConfirm.mockResolvedValue(true);
    showAppAlert.mockResolvedValue(true);
});

afterEach(() => {
    jest.restoreAllMocks();
    delete window.atlasMapInstance;
    sessionStorage.clear();
});

test('Save draft never publishes and restores privacy, contacts, rich text, links, tags and a map placement', async () => {
    const close = jest.fn();
    const { unmount } = render(form({ onRequestClose: close }));
    expect(button('Save draft')).toBeDisabled();
    change('Visibility:', 'false');
    change(/Author Name/, 'Author');
    change(/Contact Email/, 'contact@example.invalid');
    change(/Title/, 'Oxygen levels');
    fireEvent.click(screen.getByText('Research details'));
    change('Start year', '2019');
    change('Project status', 'Ongoing');
    change('Methodology', '  Monthly surveys  ');
    change('Data availability', 'Open data');
    change('Description', '<p>Water <em>quality</em></p>');
    change('Link address 1', 'https://example.invalid/data');
    change('Tags (optional):', 'sampling, field');
    window.atlasMapInstance = {};
    fireEvent.click(button('Add Points on Map'));
    fireEvent.click(button('Save points'));
    expect(screen.getByText('2 points added')).toBeInTheDocument();
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith(path, { version: 0, payload: expect.any(Object) }, { skipRetry: true });
    expect(stored.payload.owner).toBeUndefined();
    expect(readProjectDraft(email)).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
    unmount();

    sessionStorage.clear();
    render(form({ draftId: id }));
    expect(await screen.findByLabelText(/Title/)).toHaveValue('Oxygen levels');
    expect(api.get).toHaveBeenCalledWith(path, expect.objectContaining({ skipRetry: true }));
    expect(screen.getByLabelText('Visibility:')).toHaveValue('false');
    expect(screen.getByLabelText('Visibility:')).toHaveAccessibleDescription(/you and administrators/);
    expect(screen.getByText('4 fields added')).toBeVisible();
    fireEvent.click(screen.getByText('Research details'));
    expect(screen.getByLabelText('Methodology')).toHaveValue('  Monthly surveys  ');
    expect(screen.getByLabelText(/Contact Email/)).toHaveValue('contact@example.invalid');
    expect(screen.getByLabelText('Description')).toHaveValue('<p>Water <em>quality</em></p>');
    expect(screen.getByLabelText('Tags (optional):')).toHaveValue('field');
    expect(screen.getByLabelText('Link address 1')).toHaveValue('https://example.invalid/data');
    expect(screen.getByText('2 points added')).toBeVisible();
    fireEvent.click(button('Visible to you and administrators'));
    expect(screen.getByLabelText('Visibility:')).toHaveFocus();
    fireEvent.click(button('Submit'));
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
    const data = api.post.mock.calls[0][1];
    expect(data.get('is_public')).toBe('false');
    expect(data.get('team_only')).toBe('false');
    expect(data.get('draft_id')).toBe(id);
    expect(data.get('draft_version')).toBe('1');
    expect(data.get('tags')).toBe('sampling, field');
    expect(JSON.parse(data.get('research'))).toEqual({
        start_year: 2019, status: 'Ongoing', methodology: 'Monthly surveys', data_availability: 'Open data',
    });
    expect(JSON.parse(data.get('multipoint_coordinates'))).toHaveLength(2);
    expect(readProjectDraft(email)).toBeNull();
});

test('research alone creates a draft and unfinished years survive reload without publishing', () => {
    const { unmount } = render(form());
    fireEvent.click(screen.getByText('Research details'));
    change('Start year', '20');
    expect(button('Save draft')).toBeEnabled();
    expect(readProjectDraft(another)).toBeNull();
    unmount();
    render(form());
    fireEvent.click(button('Resume draft'));
    fireEvent.click(screen.getByText('Research details'));
    expect(screen.getByLabelText('Start year')).toHaveValue('20');
    change('Start year', '');
    expect(readProjectDraft(email)).toBeNull();
    expect(button('Save draft')).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
});

test('older drafts without research fields can be resumed', () => {
    const { unmount } = render(form());
    change(/Title/, 'Earlier study');
    unmount();
    const draft = readProjectDraft(email);
    delete draft.research;
    delete draft.formData.team_only;
    sessionStorage.setItem('livingAtlasProjectDraft.v1', JSON.stringify(draft));
    render(form());
    fireEvent.click(button('Resume draft'));
    expect(screen.getByLabelText(/Title/)).toHaveValue('Earlier study');
    fireEvent.click(screen.getByText('Research details'));
    expect(screen.getByLabelText('Start year')).toHaveValue('');
});

test('a refresh restores the last edit, without exposing it to another account or after sign-out', () => {
    storeSession(email, 'test-session');
    const { unmount } = render(form());
    change(/Title/, 'Sensitive study');
    unmount();
    const { unmount: unmountOther } = render(form({ email: another }));
    expect(screen.queryByText('Sensitive study')).toBeNull();
    expect(screen.getByLabelText(/Title/)).toHaveValue('');
    unmountOther();
    const { unmount: unmountOriginal } = render(form());
    expect(screen.getByText('Sensitive study')).toBeVisible();
    unmountOriginal();
    clearSession();
    expect(readProjectDraft(email)).toBeNull();
    render(form());
    change(/Title/, 'New draft');
    storeSession(another, 'another-session');
    expect(readProjectDraft(email)).toBeNull();
});

test('close, escape and discard are reversible and the restore prompt never overwrites a draft', async () => {
    const close = jest.fn();
    const { unmount } = render(form({ onRequestClose: close }));
    change(/Title/, 'Survey');
    showAppConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(showAppConfirm).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ confirmLabel: 'Save draft' }));
    fireEvent.click(button('Cancel'));
    expect(showAppConfirm).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ confirmLabel: 'Discard draft' }));
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(button('Close create project'));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(stored.payload.formData.title).toBe('Survey');
    expect(readProjectDraft(email)).toBeNull();
    // Editing another project still leaves its local recovery copy on reload.
    change(/Title/, 'Survey in progress');
    unmount();
    render(form());
    expect(screen.getByText('Survey in progress')).toBeVisible();
    fireEvent.click(button('Start over'));
    expect(await screen.findByLabelText(/Title/)).toHaveValue('');
    expect(readProjectDraft(email)).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

test('a new polygon replaces only the location and only after explicit approval', () => {
    const { unmount } = render(form());
    change('Visibility:', 'false');
    change(/Title/, 'Study area');
    change(/Latitude/, '41');
    unmount();
    render(form({ initialPolygonData: {
        vertices: [{ lat: 45, lng: -120 }, { lat: 46, lng: -121 }, { lat: 47, lng: -120 }],
        centroid: { lat: 46, lng: -120.333333 },
    } }));
    expect(readProjectDraft(email).formData.latitude).toBe('41');
    fireEvent.click(button('Resume with new location'));
    expect(screen.getByText('Polygon saved: 3 points')).toBeInTheDocument();
    expect(screen.getByLabelText('Visibility:')).toHaveValue('false');
    expect(readProjectDraft(email).polygonVertices).toHaveLength(3);
});

test('files, inline file handles and overlays never enter storage and must be selected again', async () => {
    const close = jest.fn();
    const file = new File(['private contents'], 'survey.txt');
    const { unmount } = render(form({
        initialImageOverlayData: { vertices: [], imageFile: file, previewUrl: 'blob:temporary', imageSlots: [{ file }] },
        onRequestClose: close,
    }));
    change('Description', '<p><a href="#pending-file-abc">Survey report</a><img src="data:image/png;base64,temporary"></p>');
    change('Link address 1', 'blob:temporary');
    fireEvent.change(screen.getByLabelText('Project files'), { target: { files: [file] } });
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(showAppConfirm).toHaveBeenCalledWith(expect.stringMatching(/reselect files/), expect.any(Object));
    expect(JSON.stringify(sessionStorage)).not.toMatch(/private contents|temporary|pending-file|survey\.txt/);
    expect(JSON.stringify(stored)).not.toMatch(/private contents|temporary|pending-file|survey\.txt/);
    expect(stored.payload.needsFiles).toBe(true);
    unmount();
    render(form({ draftId: id }));
    expect(await screen.findByText(/Reselect images and files/)).toBeVisible();
    expect(screen.getByLabelText('Description')).toHaveValue('<p>Survey report</p>');
    expect(screen.getByLabelText('Link address 1')).toHaveValue('');
    expect(button('Add Image to Map')).toBeVisible();
});

test('storage and network errors together keep the form open and preserve input', async () => {
    const close = jest.fn();
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded'); });
    api.put.mockRejectedValueOnce(new Error('offline'));
    render(form({ onRequestClose: close }));
    change(/Title/, 'Still here');
    expect(screen.getByText(/Draft not saved/)).toBeVisible();
    fireEvent.click(button('Save draft'));
    await screen.findByText(/Could not save to My Workspace/);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Still here');
});

test('offline changes survive refresh and retry, and deleting another recovery copy never clears them', async () => {
    const close = jest.fn();
    const { unmount } = render(form({ onRequestClose: close }));
    expect(screen.getByLabelText('Visibility:')).toHaveValue('true');
    change('Visibility:', 'team');
    change(/Title/, 'Team survey');
    api.put.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(button('Save draft'));
    await screen.findByText(/Could not save to My Workspace/);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(button('Keep in this tab'));
    expect(close).toHaveBeenCalledTimes(1);
    unmount();
    const { unmount: leave } = render(form());
    fireEvent.click(button('Resume draft'));
    expect(screen.getByLabelText('Visibility:')).toHaveValue('team');
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(readProjectDraft(email)).toBeNull());
    expect(stored.payload.formData).toMatchObject({ is_public: false, team_only: true });
    leave();
    const { unmount: switchEditor } = render(form());
    change(/Title/, 'Unrelated project');
    switchEditor();
    render(form({ draftId: id }));
    expect(await screen.findByLabelText(/Title/)).toHaveValue('Team survey');
    change(/Author Name/, 'Author');
    change(/Latitude/, '45');
    change(/Longitude/, '-116');
    expect(readProjectDraft(email, id).version).toBe(1);
    expect(readProjectDraft(another, id)).toBeNull();
    fireEvent.click(button('Submit'));
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
    expect(api.post.mock.calls[0][1].get('team_only')).toBe('true');
    expect(api.post.mock.calls[0][1].get('is_public')).toBe('false');
    expect(readProjectDraft(email, id)).toBeNull();
    expect(readProjectDraft(email).formData.title).toBe('Unrelated project');
});

test('a conflicting edit can be saved as a separate draft and never overwrites the new version', async () => {
    const { unmount } = render(form());
    change(/Title/, 'River catchment');
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(stored).not.toBeNull());
    unmount();
    const { unmount: reload } = render(form({ draftId: id }));
    expect(await screen.findByLabelText(/Title/)).toHaveValue('River catchment');
    change(/Title/, 'Older copy');
    reload();
    render(form({ draftId: id }));
    expect(screen.getByLabelText(/Title/)).toHaveValue('Older copy');
    api.put.mockRejectedValueOnce({ response: { status: 409 } });
    fireEvent.click(button('Save draft'));
    await screen.findByText(/saved draft changed/);
    expect(api.put).toHaveBeenLastCalledWith(path, expect.objectContaining({ version: 1 }), { skipRetry: true });
    expect(button('Submit')).toBeDisabled();
    expect(readProjectDraft(email, id).formData.title).toBe('Older copy');
    window.crypto.randomUUID.mockReturnValueOnce(copyId);
    fireEvent.click(button('Save a copy'));
    await waitFor(() => expect(readProjectDraft(email, id)).toBeNull());
    expect(stored).toMatchObject({ id: copyId, version: 1, payload: { formData: { title: 'Older copy' } } });
});

test('retrying a lost save response cannot silently create a second draft', async () => {
    render(form());
    change(/Title/, 'Lost response');
    api.put.mockRejectedValueOnce(new Error('timeout'));
    fireEvent.click(button('Save draft'));
    await screen.findByText(/Could not save to My Workspace/);
    api.put.mockRejectedValueOnce({ response: { status: 409 } });
    fireEvent.click(button('Save draft'));
    await screen.findByText(/saved draft changed/);
    expect(api.put.mock.calls.map(([url]) => url)).toEqual([path, path]);
    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1);
    expect(readProjectDraft(email).formData.title).toBe('Lost response');
});

test('a missing or malformed workspace draft does not open a blank form', async () => {
    api.get.mockRejectedValueOnce({ response: { status: 404 } });
    const { unmount } = render(form({ draftId: id }));
    await screen.findByText(/Could not open this draft/);
    unmount();
    render(form({ draftId: 'bad/id' }));
    expect(screen.getByText(/Could not open this draft/)).toBeVisible();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText(/Title/)).toBeNull();
});

test('restoring layer choices reports incomplete links without offering to create a duplicate', async () => {
    const { unmount } = render(form());
    change(/Author Name/, 'Author');
    change(/Title/, 'River survey');
    change(/Latitude/, '45');
    change(/Longitude/, '-119');
    fireEvent.click(button('Link Custom Layer'));
    fireEvent.click(button('Add rivers'));
    unmount();
    render(form());
    fireEvent.click(button('Resume draft'));
    expect(screen.getByText('Survey rivers')).toBeVisible();
    api.post.mockResolvedValueOnce({ data: { card_id: 100 } }).mockRejectedValueOnce(new Error('Link failed'));
    fireEvent.click(button('Submit'));
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith(expect.stringMatching(/Project created. 1 item was not linked/)));
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(readProjectDraft(email)).toBeNull();
});

test('validation places focus on the first issue and explains coordinate limits in place', () => {
    render(form());
    change(/Latitude/, '95');
    change(/Longitude/, '181');
    fireEvent.click(button('Submit'));
    expect(screen.getByLabelText(/Author Name/)).toHaveFocus();
    expect(screen.getByLabelText(/Title/)).toHaveAccessibleDescription(/Enter a project title/);
    expect(screen.getByLabelText(/Latitude/)).toHaveAccessibleDescription(/90/);
    expect(screen.getByLabelText(/Longitude/)).toHaveAccessibleDescription(/180/);
    change(/Latitude/, '45');
    expect(screen.getByLabelText(/Latitude/)).not.toHaveAttribute('aria-invalid');
    expect(api.post).not.toHaveBeenCalled();
});
