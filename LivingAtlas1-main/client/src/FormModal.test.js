import { showAppAlert, showAppConfirm } from './appDialogs';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FormModal from './FormModal';
import api from './api';
import { readProjectDraft } from './projectDraft';

jest.mock('./appDialogs', () => ({ showAppAlert: jest.fn(), showAppConfirm: jest.fn() }));
jest.mock('./api', () => ({ post: jest.fn() }));
jest.mock('./RichTextEditor', () => () => null);
jest.mock('./PolygonDrawingModal', () => () => null);
jest.mock('./CoordinatesPanel', () => () => null);
jest.mock('./ArcGISPickerModal', () => () => null);
jest.mock('./CustomLayerPickerModal', () => () => null);
jest.mock('./OnboardingCreateCardModal', () => () => null);
jest.mock('react-modal', () => ({ __esModule: true, default: ({ isOpen, children }) => isOpen ? <div role="dialog">{children}</div> : null }));

const account = { username: 'river-researcher', email: 'different.email@example.invalid' };
const view = props => <FormModal isOpen {...props} />;
const field = name => screen.getByLabelText({
    name: /Author Name/, title: /Title/, contact_email: /Contact Email/, latitude: /Latitude/,
    longitude: /Longitude/, tags: 'Tags (optional):', is_public: 'Visibility:',
}[name]);
const fillProject = () => {
    for (const [name, value] of Object.entries({ name: 'Project author', title: 'River project', latitude: '46', longitude: '-117' })) {
        fireEvent.change(field(name), { target: { value } });
    }
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

beforeEach(() => {
    sessionStorage.clear();
    jest.clearAllMocks();
    showAppAlert.mockReset().mockResolvedValue(true);
    showAppConfirm.mockReset().mockResolvedValue(true);
    api.post.mockResolvedValue({ data: { card_id: 101 } });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('uses the current account when login arrives after the modal mounted', async () => {
    const { rerender } = render(view({}));
    rerender(view(account));
    expect(field('contact_email').value).toBe(account.email);
    expect(field('contact_email').readOnly).toBe(false);
    fillProject();
    submit();
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const payload = api.post.mock.calls[0][1];
    expect(payload.get('username')).toBe(account.username);
    expect(payload.get('email')).toBe(account.email);
    expect(payload.get('contact_email')).toBe(account.email);
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
});

test('switching accounts closes the old draft and uses only the new username and email on reopen', async () => {
    const onRequestClose = jest.fn();
    const next = { username: 'new-contributor', email: 'new@example.invalid', onRequestClose };
    const { rerender } = render(view({ ...account, onRequestClose }));
    fillProject();
    rerender(view(next));
    expect(onRequestClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(view({ ...next, isOpen: false }));
    rerender(view(next));
    expect(field('title')).toHaveValue('');
    expect(field('contact_email').value).toBe('new@example.invalid');
    fillProject();
    submit();
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0][1].get('username')).toBe('new-contributor');
    expect(api.post.mock.calls[0][1].get('email')).toBe('new@example.invalid');
});

test.each([{ username: account.username }, { email: account.email }, {}])('missing account identity stops upload and explains recovery: %j', props => {
    render(view(props));
    fillProject();
    submit();
    expect(api.post).not.toHaveBeenCalled();
    expect(showAppAlert.mock.calls[0][0]).toContain('sign in again');
});

test.each([
    [{ response: { status: 401, data: { detail: 'Sign in again or request a new password reset link.' } } }, 'Please sign in again before creating this project.'],
    [{ response: { data: { detail: 'Email must match the registered account.' } } }, 'Email must match the registered account.'],
    [{ response: { data: { detail: [{ loc: ['body', 'email'], msg: 'field required' }] } } }, 'email: field required'],
    [new Error('Network Error'), 'Unable to reach the server. Check your connection and try again.'],
    [{ response: { status: 500, data: {} } }, 'Please try again. If the problem continues, contact support.'],
])('explains upload failures and preserves the draft for retry', async (error, message) => {
    api.post.mockRejectedValueOnce(error);
    const onRequestClose = jest.fn();
    render(view({ ...account, onRequestClose }));
    fillProject();
    submit();
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith(`Upload failed: ${message}`));
    expect(field('title').value).toBe('River project');
    expect(onRequestClose).not.toHaveBeenCalled();
    submit();
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
    expect(onRequestClose).toHaveBeenCalledTimes(1);
});


test('a different contact email is submitted separately from account ownership', async () => {
    const { rerender } = render(view({}));
    fireEvent.change(field('contact_email'), { target: { value: 'colleague@example.invalid' } });
    rerender(view(account));
    expect(field('contact_email').value).toBe('colleague@example.invalid');
    fillProject();
    submit();
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const payload = api.post.mock.calls[0][1];
    expect(payload.get('email')).toBe(account.email);
    expect(payload.get('username')).toBe(account.username);
    expect(payload.get('contact_email')).toBe('colleague@example.invalid');
});

test('a private upload sends the boolean value understood by the backend', async () => {
    render(view(account));
    fillProject();
    fireEvent.change(field('is_public'), { target: { value: 'false' } });
    submit();
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0][1].get('is_public')).toBe('false');
    expect(api.post.mock.calls[0][1].has('research')).toBe(false);
});

test('invalid research reopens its section and focuses the issue before posting', async () => {
    render(view(account));
    fillProject();
    const toggle = () => fireEvent.click(screen.getByText('Research details'));
    const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    toggle();
    change('Start year', '2020');
    change('End year', '2019');
    change(/Digital object identifier/, 'https://example.org/article');
    toggle();
    submit();
    expect(screen.getByLabelText('End year')).toBeVisible();
    expect(screen.getByLabelText('End year')).toHaveFocus();
    expect(screen.getByLabelText('End year')).toHaveAccessibleDescription(/same as or later/);
    change('End year', '2024');
    submit();
    expect(screen.getByLabelText('End year')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText(/Digital object identifier/)).toHaveFocus();
    expect(api.post).not.toHaveBeenCalled();
    change(/Digital object identifier/, '10.1234/test');
    submit();
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
    expect(JSON.parse(api.post.mock.calls[0][1].get('research'))).toEqual({
        start_year: 2020, end_year: 2024, doi: '10.1234/test',
    });
});

test('Enter and commas add tags below the field, and saving includes the unfinished tag once', async () => {
    const { rerender } = render(view(account));
    fillProject();
    const input = screen.getByLabelText('Tags (optional):');
    fireEvent.change(input, { target: { value: ' River ' } });
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
    expect(input).toHaveValue('');
    const tags = screen.getByRole('list', { name: 'Project tags' });
    expect(input.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(input, { target: { value: 'Ecology' } });
    fireEvent.keyDown(input, { key: ',' });
    fireEvent.input(input, { inputType: 'insertFromPaste', target: { value: 'river, flood plain, Watershed' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(input).toHaveValue('');
    fireEvent.keyDown(input, { key: 'Backspace' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag Ecology' }));
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: ' forest ' } });
    expect(api.post).not.toHaveBeenCalled();
    submit();
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
    expect(api.post.mock.calls[0][1].getAll('tags')).toEqual(['River, flood plain, forest']);
    rerender(view({ ...account, isOpen: false }));
    rerender(view(account));
    expect(field('tags')).toHaveValue('');
    expect(screen.queryByRole('list', { name: 'Project tags' })).toBeNull();
});

test('composition confirmation does not add a tag, and confirmed Cancel resets tags and unfinished input', async () => {
    const onRequestClose = jest.fn();
    const { rerender } = render(view({ ...account, onRequestClose }));
    const input = field('tags');
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '河流' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(input).toHaveValue('河流');
    expect(screen.queryByRole('list', { name: 'Project tags' })).toBeNull();
    fireEvent.change(input, { target: { value: '河流，地图' } });
    expect(screen.getByRole('button', { name: 'Remove tag 河流' })).toBeInTheDocument();
    expect(input).toHaveValue('地图');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onRequestClose).toHaveBeenCalledTimes(1));
    expect(showAppConfirm).toHaveBeenCalledTimes(1);
    rerender(view({ ...account, isOpen: false }));
    rerender(view(account));
    expect(field('tags')).toHaveValue('');
    expect(screen.queryByRole('list', { name: 'Project tags' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

test('location controls expose the active placement and keyboard-accessible pickers open once', () => {
    render(view(account));
    expect(screen.getByRole('button', { name: 'Single Point', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Polygon Area' }));
    expect(screen.getByRole('button', { name: 'Polygon Area', pressed: true })).toBeInTheDocument();
    const imageClick = jest.spyOn(screen.getByLabelText('Project images'), 'click');
    const fileClick = jest.spyOn(screen.getByLabelText('Project files'), 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Choose Images' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose Files' }));
    expect(imageClick).toHaveBeenCalledTimes(1);
    expect(fileClick).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
});

test('project creation generates from unsaved links and files without submitting the project', async () => {
    api.post.mockResolvedValue({ data: { description: 'Draft from the survey.' } });
    render(view(account));
    fireEvent.change(field('title'), { target: { value: 'River survey' } });
    fireEvent.change(screen.getByPlaceholderText('URL'), { target: { value: 'https://example.invalid/survey' } });
    const file = new File(['survey results'], 'survey.txt', { type: 'text/plain' });
    const fileInput = screen.getByLabelText('Project files');
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    await screen.findByText('Draft added to Description.');
    expect(api.post).toHaveBeenCalledTimes(1);
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/cards/generate-description');
    expect(body.get('title')).toBe('River survey');
    expect(JSON.parse(body.get('links'))).toEqual([{ url: 'https://example.invalid/survey', text: '' }]);
    expect(body.get('files').name).toBe('survey.txt');
});

test('large images get bounded previews; partial uploads retry only failures without creating another project', async () => {
    URL.createObjectURL = jest.fn(() => 'blob:display');
    URL.revokeObjectURL = jest.fn();
    let failSecond = true;
    api.post.mockImplementation((url, body) => {
        if (url === '/imagePreview') return Promise.resolve({ data: new Blob(['display'], { type: 'image/webp' }) });
        if (url === '/uploadForm') return Promise.resolve({ data: { card_id: 101 } });
        if (body.get('image').name === 'second.png' && failSecond) {
            failSecond = false;
            return Promise.reject({ response: { data: { detail: 'Temporary storage failure' } } });
        }
        return Promise.resolve({ data: { imageID: 7 } });
    });
    render(view(account));
    fillProject();
    const first = new File([new Uint8Array(11 * 1024 * 1024)], 'first.png', { type: 'image/png' });
    const second = new File(['second'], 'second.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Project images'), { target: { files: [first, second] } });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Adjust framing' })).toHaveLength(2));
    submit();
    const retry = await screen.findByRole('button', { name: 'Retry remaining images' });
    expect(readProjectDraft(account.email)).toBeNull();
    await waitFor(() => expect(retry.disabled).toBe(false));
    expect(screen.getByText(/Project created. Some images failed/)).toBeTruthy();
    const token = api.post.mock.calls.find(([url, body]) => url === '/uploadCardImage' && body.get('image').name === 'second.png')[1].get('upload_token');
    fireEvent.click(retry);
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Upload Successful'));
    expect(api.post.mock.calls.filter(([url]) => url === '/uploadForm')).toHaveLength(1);
    const uploads = api.post.mock.calls.filter(([url]) => url === '/uploadCardImage');
    expect(uploads.map(([, body]) => body.get('image').name)).toEqual(['first.png', 'second.png', 'second.png']);
    expect(uploads[2][1].get('upload_token')).toBe(token);
    expect(uploads[0][1].get('presentation')).toContain('cover');
});
