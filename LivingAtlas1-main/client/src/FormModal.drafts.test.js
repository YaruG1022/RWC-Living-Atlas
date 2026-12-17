import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FormModal from './FormModal';
import api from './api';
import { showAppAlert, showAppConfirm } from './appDialogs';
import { clearSession, storeSession } from './authSession';
import { readProjectDraft } from './projectDraft';

jest.mock('./api', () => ({ post: jest.fn() }));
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
const form = (props = {}) => <FormModal isOpen email={email} username="Researcher" {...props} />;
const button = name => screen.getByRole('button', { name });
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
    sessionStorage.clear();
    jest.clearAllMocks();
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
    expect(close).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
    unmount();

    render(form());
    expect(screen.getByText('Oxygen levels')).toBeVisible();
    fireEvent.click(button('Resume draft'));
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
    unmount();
    render(form());
    expect(screen.getByText('Survey')).toBeVisible();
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
    change('Description', '<p><a href="#pending-file-abc">Survey report</a></p>');
    fireEvent.change(screen.getByLabelText('Project files'), { target: { files: [file] } });
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(showAppConfirm).toHaveBeenCalledWith(expect.stringMatching(/reselect files/), expect.any(Object));
    expect(JSON.stringify(sessionStorage)).not.toMatch(/private contents|temporary|pending-file|survey\.txt/);
    unmount();
    render(form());
    expect(screen.getByText(/Reselect files and images/)).toBeVisible();
    fireEvent.click(button('Resume draft'));
    expect(screen.getByLabelText('Description')).toHaveValue('<p>Survey report</p>');
    expect(button('Add Image to Map')).toBeVisible();
});

test('storage errors keep the form open and preserve input', () => {
    const close = jest.fn();
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded'); });
    render(form({ onRequestClose: close }));
    change(/Title/, 'Still here');
    expect(screen.getByText(/Draft not saved/)).toBeVisible();
    fireEvent.click(button('Save draft'));
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Still here');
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
