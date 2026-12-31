jest.mock('./appDialogs', () => ({ showAppAlert: jest.fn(), showAppConfirm: jest.fn() }));
import { showAppAlert, showAppConfirm } from './appDialogs';
import React from 'react';
import Modal from 'react-modal';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Card from './Card';
import api from './api';
import { fetchAllArcgisServices } from './arcgisServicesDb';
import { fetchUserPreferences } from './userPreferencesApi';

// Keep the real ReactModal to exercise overlay and keyboard close behavior.
jest.mock('./api', () => ({defaults:{baseURL:''},get:jest.fn(),post:jest.fn(),put:jest.fn(),delete:jest.fn()}));
jest.mock('jspdf', () => ({jsPDF:jest.fn()}));
jest.mock('./arcgisDataUtils', () => ({fetchArcgisLegend:jest.fn()}));
jest.mock('./userPreferencesApi', () => ({fetchUserPreferences:jest.fn()}));
jest.mock('./arcgisServicesDb', () => ({fetchAllArcgisServices:jest.fn()}));
jest.mock('./RichTextEditor', () => () => null);
jest.mock('./PolygonDrawingModal', () => () => null);
jest.mock('./CoordinatesPanel', () => () => null);
jest.mock('./ArcGISPickerModal', () => () => null);
jest.mock('./CustomLayerPickerModal', () => () => null);
jest.mock('./OnboardingLearnMore', () => ({__esModule:true,default:({isOpen,onClose})=>isOpen?require('react-dom').createPortal(<button onClick={onClose}>Finish tutorial</button>,global.document.body):null,LEARN_MORE_EDIT_MODE_STEP:0}));

let appRoot, card;
beforeEach(() => {
    jest.clearAllMocks(); localStorage.clear(); localStorage.setItem('email','fixture@example.invalid');
    showAppConfirm.mockReset().mockResolvedValue(false); showAppAlert.mockReset().mockResolvedValue(true);
    fetchAllArcgisServices.mockResolvedValue([]); fetchUserPreferences.mockResolvedValue({});
    appRoot=document.createElement('div'); document.body.append(appRoot); Modal.setAppElement(appRoot);
    card={cardID:101,title:'Close fixture',username:'fixture',name:'Fixture',email:'fixture@example.invalid',category:'River',
        latitude:46,longitude:-117,funding:'Original funding',org:'Original organization',is_public:true,images:[],gallery_layout:'multi'};
    api.get.mockImplementation(url=>Promise.resolve({data:url.startsWith('/cardImages/')?{images:[],galleryLayout:'multi'}:url==='/card/101'?card:{data:[]}}));
    api.post.mockResolvedValue({data:{}}); api.put.mockResolvedValue({data:{}}); api.delete.mockResolvedValue({data:{}});
});
afterEach(async () => { await act(async () => {}); cleanup(); appRoot.remove(); });

async function open(edit=true) {
    render(<Card formData={card} isLoggedIn onCardUpdate={()=>{}} />, {container:appRoot});
    fireEvent.click(appRoot.querySelector('.card'));
    const editButton=await screen.findByRole('button',{name:'Edit project in Learn More modal'});
    if(edit) fireEvent.click(editButton);
    await waitFor(()=>expect(screen.getByRole('dialog')).toBeInTheDocument());
}

function close(via) {
    if(via==='button') fireEvent.click(screen.getByRole('button',{name:'Close learn more modal'}));
    if(via==='overlay') {
        const overlay=document.querySelector('.ModalOverlay--learn-more');
        fireEvent.mouseDown(overlay); fireEvent.mouseUp(overlay); fireEvent.click(overlay);
    }
    if(via==='escape') {
        const input=screen.getByRole('dialog').querySelector('input[name="funding"]');
        input.focus(); fireEvent.keyDown(input,{key:'Escape',code:'Escape',keyCode:27});
    }
}

test.each(['button','overlay','escape'])('closing via %s confirms, keeps edits when declined, and discards only when accepted',async via=>{
    await open();
    const input=screen.getByRole('dialog').querySelector('input[name="funding"]');
    fireEvent.change(input,{target:{value:'Unsaved funding'}});
    close(via);
    expect(showAppConfirm).toHaveBeenCalledTimes(1);
    expect(showAppConfirm).toHaveBeenCalledWith('You have unsaved changes. Discard them and close?');
    expect(screen.getByRole('dialog')).toBeInTheDocument(); expect(input.value).toBe('Unsaved funding');
    expect(api.post).not.toHaveBeenCalled();
    showAppConfirm.mockResolvedValue(true); close(via);
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(appRoot.querySelector('.card'));
    fireEvent.click(await screen.findByRole('button',{name:'Edit project in Learn More modal'}));
    expect(screen.getByRole('dialog').querySelector('input[name="funding"]').value).toBe('Original funding');
});

test.each(['org','is_public','filesToUpload'])('%s changes trigger close protection without changing title or other metadata',async field=>{
    await open();
    if(field==='org') fireEvent.change(screen.getByRole('dialog').querySelector('input[name="org"]'),{target:{value:'New organization'}});
    if(field==='is_public') fireEvent.change(screen.getByDisplayValue('Public (visible to everyone)'),{target:{value:'false'}});
    if(field==='filesToUpload') fireEvent.change(screen.getByLabelText('Add files'),{target:{files:[new File(['report'],'report.txt')]}});
    close('button');
    expect(showAppConfirm).toHaveBeenCalledTimes(1); expect(screen.getByRole('dialog')).toBeInTheDocument();
    if(field==='filesToUpload') expect(screen.getByRole('status')).toHaveTextContent('1 file ready');
});

test.each([false,true])('no confirmation without edits (edit mode: %s)',async edit=>{
    await open(edit); close('button');
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    expect(showAppConfirm).not.toHaveBeenCalled();
});

test.each([
    ['team', 'false', 'true'],
    ['false', 'false', 'false'],
    ['true', 'true', 'false'],
])('saving visibility %s preserves the original project details for conflict detection', async (value, isPublic, teamOnly) => {
    card.team_only = value !== 'team';
    card.is_public = !card.team_only;
    card.description = '<p>Early results</p>';
    await open();
    const visibility = screen.getByRole('combobox', { name: 'Visibility' });
    expect(visibility).toHaveValue(card.team_only ? 'team' : 'true');
    fireEvent.change(visibility, { target: { value } });
    expect(Boolean(screen.queryByText(/Existing team members/))).toBe(value === 'team');
    expect(Boolean(screen.queryByText(/removes all followers/))).toBe(value === 'false');
    expect(Boolean(screen.queryByText(/including locations, files and existing comments/))).toBe(value === 'true');
    fireEvent.change(screen.getByDisplayValue(card.org), { target: { value: 'New lab' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit project in Learn More modal' });
    const body = api.post.mock.calls[0][1];
    expect(body.get('team_only')).toBe(teamOnly);
    expect(body.get('is_public')).toBe(isPublic);
    expect(body.get('org')).toBe('New lab');
    expect(JSON.parse(body.get('original_details'))).toEqual({
        title: card.title, name: card.name, contact_email: card.email, org: card.org,
        funding: card.funding, description: card.description,
    });
});

test('an unsaved change from team only to private prompts even though both are non-public', async () => {
    card.team_only = true;
    card.is_public = false;
    await open();
    fireEvent.change(screen.getByRole('combobox', { name: 'Visibility' }), { target: { value: 'false' } });
    close('button');
    expect(showAppConfirm).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
});

test.each([true, false])('team-only discussion uses the server comment permission (%s)', async canPost => {
    card.is_public = false;
    card.team_only = true;
    card.can_edit = false;
    api.get.mockImplementation(url => Promise.resolve({ data: url === '/cards/101/comments'
        ? { comments: [], can_post: canPost, can_delete: false, has_more: false, team_only: true } : { data: [] } }));
    render(<Card formData={card} isLoggedIn forceOpenLearnMoreSignal={101} />, { container: appRoot });
    fireEvent.click(await screen.findByRole('button', { name: 'Comments' }));
    await screen.findByText(/No comments/i);
    expect(Boolean(screen.queryByRole('textbox', { name: 'Add a comment' }))).toBe(canPost);
    expect(Boolean(screen.queryByText(/read-only for your role/i))).toBe(!canPost);
});

test('restoring a field to its saved value removes the close warning',async()=>{
    await open();
    const input=screen.getByRole('dialog').querySelector('input[name="funding"]');
    fireEvent.change(input,{target:{value:'Temporary'}});
    fireEvent.change(input,{target:{value:'Original funding'}});
    close('overlay'); await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    expect(showAppConfirm).not.toHaveBeenCalled();
});

test('the comments toolbar opens the current card and protects a draft on return and close', async () => {
    await open(false);
    api.get.mockImplementation(url => Promise.resolve({ data: url === '/cards/101/comments'
        ? { comments: [], can_post: true, can_delete: false, has_more: false } : { data: [] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Comments' }));
    const draft = await screen.findByRole('textbox', { name: 'Add a comment' });
    fireEvent.change(draft, { target: { value: 'Keep this draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back to project' }));
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(draft).toHaveValue('Keep this draft');
    fireEvent.keyDown(draft, { key: 'Escape' });
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(2));
    expect(draft).toHaveValue('Keep this draft');
    showAppConfirm.mockResolvedValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to project' }));
    expect(await screen.findByRole('button', { name: 'Comments' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Add a comment' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

test('an administrator can read another person’s private study and its discussion without editing', async () => {
    card.is_public = false;
    card.can_edit = false;
    card.research = { methodology: 'Field surveys', start_year: 2003, end_year: 2006 };
    localStorage.setItem('isAdmin', 'true');
    render(<Card formData={card} isLoggedIn forceOpenLearnMoreSignal={101} />, { container: appRoot });
    expect(await screen.findByText('Field surveys')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit project in Learn More modal' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete project' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeVisible();
    api.get.mockResolvedValueOnce({ data: { comments: [], can_post: false, can_delete: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Comments' }));
    expect(await screen.findByText(/Only the creator can manage/)).toBeVisible();
    expect(screen.queryByText(/Sign in to leave/)).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Add a comment' })).toBeNull();
});

test('an uncategorized project can save research changes, clear a field and avoid reversed years', async () => {
    card.category = null;
    card.research = { methodology: 'Field surveys', start_year: 2003, end_year: 2006 };
    await open();
    fireEvent.click(screen.getByText('Research details'));
    fireEvent.change(screen.getByLabelText('End year'), { target: { value: '2001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/end year must/i)).toBeVisible();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('End year'), { target: { value: '2010' } });
    fireEvent.change(screen.getByLabelText('Methodology'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit project in Learn More modal' });
    const body = api.post.mock.calls[0][1];
    expect(JSON.parse(body.get('research'))).toEqual({ methodology: null, start_year: 2003, end_year: 2010 });
    expect(body.get('category')).toBe('None');
    expect(api.get).toHaveBeenCalledWith('/card/101');
});

test('Learn More protects a pending tag and restores saved tags after cancel', async () => {
    card.tags = 'River, wetlands';
    await open();
    const input = screen.getByLabelText('Tags:');
    fireEvent.change(input, { target: { value: 'Pending' } });
    close('button');
    expect(showAppConfirm).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('Pending');
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag River' }));
    showAppConfirm.mockResolvedValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('button', { name: 'Edit project in Learn More modal' });
    expect(screen.getByRole('list', { name: 'Project tags' })).toHaveTextContent('River');
    fireEvent.click(screen.getByRole('button', { name: 'Edit project in Learn More modal' }));
    expect(await screen.findByLabelText('Tags:')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Remove tag River' })).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
});

test('Learn More saves existing and pending tags together, then displays read-only tags', async () => {
    card.tags = 'River';
    api.post.mockImplementationOnce((url, body) => {
        card.tags = body.get('tags');
        return Promise.resolve({ data: {} });
    });
    await open();
    const input = screen.getByLabelText('Tags:');
    fireEvent.change(input, { target: { value: 'Ecology' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: 'Watershed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit project in Learn More modal' });
    expect(api.post.mock.calls[0][1].getAll('tags')).toEqual(['River, Ecology, Watershed']);
    expect(screen.getByRole('list', { name: 'Project tags' })).toHaveTextContent('Watershed');
    expect(screen.queryByRole('button', { name: /Remove tag/ })).toBeNull();
});

test('Learn More uses edited links and saved and new attachments without saving', async () => {
    card.link = 'https://example.invalid/saved';
    card.files = [{ fileid: 15, filename: 'saved.txt' }];
    card.description = '<p>Existing description</p>';
    api.post.mockResolvedValue({ data: { description: 'Generated draft' } });
    await open();
    fireEvent.change(screen.getByDisplayValue(card.link), {
        target: { value: 'https://example.invalid/edited' },
    });
    fireEvent.change(screen.getByLabelText('Add files'), {
        target: { files: [new File(['new survey'], 'new.txt')] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    await screen.findByText('Generated draft');
    expect(api.post).toHaveBeenCalledTimes(1);
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/cards/generate-description');
    expect(body.get('card_id')).toBe('101');
    expect(JSON.parse(body.get('links'))).toEqual([{ url: 'https://example.invalid/edited', text: '' }]);
    expect(JSON.parse(body.get('file_ids'))).toEqual([15]);
    expect(body.get('files').name).toBe('new.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.queryByText('Generated draft')).toBeNull();
    expect(api.post).toHaveBeenCalledTimes(1);
});

test('closing still protects a draft after a tutorial returns to view mode',async()=>{
    await open(false);
    fireEvent.click(screen.getByRole('button',{name:'Start detail view onboarding'}));
    const input=await waitFor(()=>screen.getByRole('dialog').querySelector('input[name="funding"]'));
    fireEvent.change(input,{target:{value:'Tutorial draft'}});
    fireEvent.click(screen.getByRole('button',{name:'Finish tutorial'}));
    await screen.findByRole('button',{name:'Edit project in Learn More modal'});
    close('button');
    expect(showAppConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    showAppConfirm.mockResolvedValue(true); close('button');
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
});
