jest.mock('./appDialogs', () => ({ showAppAlert: jest.fn(), showAppConfirm: jest.fn() }));
import { showAppAlert, showAppConfirm } from './appDialogs';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Card from './Card';
import api from './api';
import { storeSession } from './authSession';
import { fetchAllArcgisServices } from './arcgisServicesDb';
import { fetchUserPreferences } from './userPreferencesApi';
import { toggleSharedCardLayer } from './sharedCardLayers';

jest.mock('./api', () => ({ defaults: { baseURL: '' }, get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() }));
jest.mock('./sharedCardLayers', () => ({toggleSharedCardLayer:jest.fn()}));
jest.mock('jspdf', () => ({ jsPDF: jest.fn() }));
jest.mock('./arcgisDataUtils', () => ({ fetchArcgisLegend: jest.fn() }));
jest.mock('./userPreferencesApi', () => ({ fetchUserPreferences: jest.fn().mockResolvedValue({}) }));
jest.mock('./arcgisServicesDb', () => ({ fetchAllArcgisServices: jest.fn().mockResolvedValue([]) }));
jest.mock('./RichTextEditor', () => () => null);
jest.mock('./PolygonDrawingModal', () => ({ mode, initialVertices, onCancel }) => <div data-testid="shape-editor" data-mode={mode} data-vertices={JSON.stringify(initialVertices)}><button onClick={onCancel}>Cancel shape editing</button></div>);
jest.mock('./CoordinatesPanel', () => ({ initialPoints, onCancel }) => <div data-testid="coordinate-editor" data-points={JSON.stringify(initialPoints)}><button onClick={onCancel}>Cancel coordinate editing</button></div>);
jest.mock('./ArcGISPickerModal', () => () => null);
jest.mock('./CustomLayerPickerModal', () => () => null);
jest.mock('./OnboardingLearnMore', () => ({ __esModule: true, default: () => null, LEARN_MORE_EDIT_MODE_STEP: 0 }));
jest.mock('react-modal', () => ({ __esModule: true, default: ({ isOpen, children }) => isOpen ? <div role="dialog">{children}</div> : null }));

const originalImages = Array.from({ length: 3 }, (_, index) => ({ imageID: index + 1, url: `/fixture-${index + 1}.jpg`, alt: `Fixture ${index + 1}` }));
let savedCard;
beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    fetchAllArcgisServices.mockResolvedValue([]);
    fetchUserPreferences.mockResolvedValue({});
    toggleSharedCardLayer.mockResolvedValue();
    api.patch.mockResolvedValue({data:{}});
    showAppAlert.mockReset().mockResolvedValue(true);
    showAppConfirm.mockReset().mockResolvedValue(true);
    localStorage.setItem('email', 'fixture@example.invalid');
    storeSession('fixture@example.invalid', 'fixture-session');
    savedCard = { cardID: 101, title: 'Gallery fixture', username: 'fixture', email: 'fixture@example.invalid', name: 'Fixture', category: 'River', latitude: 46, longitude: -117, images: originalImages, gallery_layout: 'grid-3' };
    api.get.mockImplementation(url => Promise.resolve({ data: url.startsWith('/cardImages/')
        ? { images: savedCard.images, galleryLayout: savedCard.gallery_layout, galleryImageIDs: savedCard.gallery_image_ids }
        : url.startsWith('/allCards') ? { data: [savedCard] } : { data: [] } }));
    api.post.mockResolvedValue({ data: {} });
    api.put.mockResolvedValue({ data: {} });
    api.delete.mockResolvedValue({ data: {} });
});

async function editCard(onCardDelete) {
    const { container } = render(<Card formData={savedCard} isLoggedIn onCardUpdate={() => {}} onCardDelete={onCardDelete} />);
    fireEvent.click(container.querySelector('.card'));
    fireEvent.click(await screen.findByRole('button', { name: /Edit/i }));
    await waitFor(() => expect(screen.getByLabelText('Image layout').value).toBe('multi'));
    return screen.getByRole('region', { name: 'Project image gallery' });
}

test('an admin deletes the saved card after changing its title in the editor', async () => {
    localStorage.setItem('email', 'admin@example.invalid');
    localStorage.setItem('isAdmin', 'true');
    storeSession('admin@example.invalid', 'admin-fixture-session');
    const onCardDelete = jest.fn();
    const { container } = render(<Card formData={savedCard} isLoggedIn onCardDelete={onCardDelete} />);
    fireEvent.click(container.querySelector('.card'));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project in Learn More modal' }));
    const title = screen.getByRole('dialog').querySelector('input[name="title"]');
    fireEvent.change(title, { target: { value: 'Unsaved title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(onCardDelete).toHaveBeenCalledWith(true));
    expect(api.delete).toHaveBeenCalledWith('/deleteCard', {
        params: { card_id: savedCard.cardID, username: savedCard.username, title: savedCard.title },
        skipRetry: true,
    });
});

test('editing a contact email leaves the card owner identity intact', async () => {
    savedCard.contact_email = 'colleague@example.invalid';
    await editCard();
    const input = screen.getByRole('dialog').querySelector('input[name="contact_email"]');
    expect(input.value).toBe('colleague@example.invalid');
    fireEvent.change(input, { target: { value: 'another@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/uploadForm', expect.any(FormData)));
    const payload = api.post.mock.calls.find(([url]) => url === '/uploadForm')[1];
    expect(payload.get('contact_email')).toBe('another@example.invalid');
    expect(payload.get('email')).toBe('fixture@example.invalid');
    expect(payload.get('original_email')).toBe('fixture@example.invalid');
    expect(payload.has('requester_email')).toBe(false);
});

test.each(['other-user','guest'])('a public card restores independent linked layer choices for %s', async audience => {
    savedCard.is_public = true;
    const email = audience === 'guest' ? '' : 'viewer@example.invalid';
    if (email) localStorage.setItem('email',email); else localStorage.removeItem('email');
    const links = [
        {id:11,service_key:'wa-river',layer_id:1,display_name:'Shared river',item_type:'layer',state_code:'WA',folder_name:'Water',is_visible:true,can_manage:false},
        {id:12,service_key:'uploaded-owner',display_name:'Shared upload',item_type:'uploaded_custom',folder_name:'Root',is_visible:true,shared_layer_key:'shared-custom-42',can_manage:false},
    ];
    const original = api.get.getMockImplementation();
    api.get.mockImplementation((url,...args) => url.startsWith('/cardArcGISLinks?') ? Promise.resolve({data:{data:links}}) : original(url,...args));
    const {container,unmount} = render(<Card formData={savedCard} isLoggedIn={!!email} />);
    fireEvent.click(container.querySelector('.card'));
    const customToggle=within((await screen.findByText('Shared upload')).closest('.learn-more-arcgis-link-item')).getByRole('checkbox');
    const arcgisToggle=within(screen.getByText('Shared river').closest('.learn-more-arcgis-link-item')).getByRole('checkbox');
    expect(customToggle.checked).toBe(!!email);expect(arcgisToggle.checked).toBe(!!email);
    fireEvent.click(customToggle);fireEvent.click(arcgisToggle);
    expect(toggleSharedCardLayer).toHaveBeenLastCalledWith(expect.objectContaining({id:12}),!email,undefined,email);
    if(email) {
        await waitFor(()=>expect(api.patch).toHaveBeenCalledWith('/cardArcGISLinks/12',{is_visible:false,requester_email:email}));
        expect(api.patch).toHaveBeenCalledWith('/cardArcGISLinks/11',{is_visible:false,requester_email:email});
    } else {
        expect(api.patch).not.toHaveBeenCalled();
        unmount();
        const next=render(<Card formData={savedCard} isLoggedIn={false}/>);
        fireEvent.click(next.container.querySelector('.card'));
        const restored=await screen.findByText('Shared upload');
        expect(within(restored.closest('.learn-more-arcgis-link-item')).getByRole('checkbox')).toBeChecked();
    }
});

test('the creator saves a personal display preference just like any other viewer',async()=>{
    const item={id:12,service_key:'uploaded-owner',display_name:'Creator upload',item_type:'uploaded_custom',folder_name:'Root',is_visible:true,shared_layer_key:'shared-custom-42',can_manage:true};
    const original=api.get.getMockImplementation();
    api.get.mockImplementation((url,...args)=>url.startsWith('/cardArcGISLinks?')?Promise.resolve({data:{data:[item]}}):original(url,...args));
    const {container}=render(<Card formData={savedCard} isLoggedIn/>);
    fireEvent.click(container.querySelector('.card'));
    const label=await screen.findByText('Creator upload');
    fireEvent.click(within(label.closest('.learn-more-arcgis-link-item')).getByRole('checkbox'));
    await waitFor(()=>expect(api.patch).toHaveBeenCalledWith('/cardArcGISLinks/12',{is_visible:false,requester_email:'fixture@example.invalid'}));
    expect(toggleSharedCardLayer).toHaveBeenCalledWith(item,false,undefined,'fixture@example.invalid');
});

test('a creator viewing an upload supplied by another account uses that exact shared asset',async()=>{
    const links=[{id:12,service_key:'same-key',display_name:'Admin supplied upload',item_type:'uploaded_custom',folder_name:'Root',
        is_visible:true,shared_layer_key:'shared-custom-99',can_manage:true,source_is_personal:false}];
    const original=api.get.getMockImplementation();
    api.get.mockImplementation((url,...args)=>url.startsWith('/cardArcGISLinks?')?Promise.resolve({data:{data:links}}):original(url,...args));
    const {container}=render(<Card formData={savedCard} isLoggedIn />);
    fireEvent.click(container.querySelector('.card'));
    await screen.findByText('Admin supplied upload');
    expect(toggleSharedCardLayer).toHaveBeenCalledWith(links[0],true,undefined,'fixture@example.invalid');
});

test('personal ArcGIS pins do not override linked-layer choices or disable their checkboxes',async()=>{
    const item={id:11,service_key:'wa-pinned',layer_id:1,display_name:'Pinned river',item_type:'layer',state_code:'WA',folder_name:'Water',is_visible:false,can_manage:true};
    fetchUserPreferences.mockResolvedValue({arcgis:{pinnedItems:[{serviceKey:'wa-pinned',layerId:1,sublayerIndex:null}]}});
    const original=api.get.getMockImplementation();
    api.get.mockImplementation((url,...args)=>url.startsWith('/cardArcGISLinks?')?Promise.resolve({data:{data:[item]}}):original(url,...args));
    const {container}=render(<Card formData={savedCard} isLoggedIn />);
    fireEvent.click(container.querySelector('.card'));
    const name=await screen.findByText('Pinned river');
    const checkbox=within(name.closest('.learn-more-arcgis-link-item')).getByRole('checkbox');
    expect(checkbox).not.toBeChecked();expect(checkbox).toBeEnabled();expect(api.patch).not.toHaveBeenCalled();
    fireEvent.click(checkbox);
    await waitFor(()=>expect(api.patch).toHaveBeenCalledWith('/cardArcGISLinks/11',{is_visible:true,requester_email:'fixture@example.invalid'}));
});

test('switching accounts clears previous map layers and restores the next account preference',async()=>{
    const item={id:12,service_key:'same-key',display_name:'Account upload',item_type:'uploaded_custom',folder_name:'Root',shared_layer_key:'shared-custom-42'};
    const original=api.get.getMockImplementation();
    api.get.mockImplementation((url,...args)=>url.startsWith('/cardArcGISLinks?')?Promise.resolve({data:{data:[{...item,is_visible:url.includes('fixture%40')} ]}}):original(url,...args));
    const view=render(<Card formData={savedCard} isLoggedIn/>);
    fireEvent.click(view.container.querySelector('.card'));
    const name=await screen.findByText('Account upload');
    expect(within(name.closest('.learn-more-arcgis-link-item')).getByRole('checkbox')).toBeChecked();
    localStorage.setItem('email','second@example.invalid');
    view.rerender(<Card formData={savedCard} isLoggedIn/>);
    await waitFor(()=>expect(api.get).toHaveBeenCalledWith(expect.stringContaining('second%40example.invalid')));
    await waitFor(()=>expect(within(screen.getByText('Account upload').closest('.learn-more-arcgis-link-item')).getByRole('checkbox')).not.toBeChecked());
    expect(toggleSharedCardLayer).toHaveBeenCalledWith(expect.objectContaining({id:12}),false,undefined,'fixture@example.invalid');
    expect(api.patch).not.toHaveBeenCalled();
});

test('a failed personal visibility save restores the checkbox and shows a retry message',async()=>{
    const item={id:11,service_key:'wa-river',layer_id:1,display_name:'Save failure river',item_type:'layer',is_visible:false};
    const original=api.get.getMockImplementation();
    api.get.mockImplementation((url,...args)=>url.startsWith('/cardArcGISLinks?')?Promise.resolve({data:{data:[item]}}):original(url,...args));
    api.patch.mockRejectedValueOnce(new Error('Offline'));
    const view=render(<Card formData={savedCard} isLoggedIn/>);
    fireEvent.click(view.container.querySelector('.card'));
    const checkbox=within((await screen.findByText('Save failure river')).closest('.learn-more-arcgis-link-item')).getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(checkbox).not.toBeChecked();
});

test('a contact email does not grant permission to edit the project', async () => {
    savedCard.contact_email = 'colleague@example.invalid';
    localStorage.setItem('email', savedCard.contact_email);
    const { container } = render(<Card formData={savedCard} isLoggedIn />);
    fireEvent.click(container.querySelector('.card'));
    expect(await screen.findByText(savedCard.contact_email, { exact: false })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project in Learn More modal', exact: true }));
    expect(showAppAlert).toHaveBeenCalledWith(expect.stringContaining("You don't have permission to edit"));
    expect(screen.getByRole('dialog').querySelector('input[name="contact_email"]')).toBeNull();
});

test('location preview closes details and uses the existing locate callback', async () => {
    const onZoom = jest.fn();
    const { container } = render(<Card formData={savedCard} isLoggedIn onZoom={onZoom} onCardUpdate={() => {}} />);
    fireEvent.click(container.querySelector('.card'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Locate this location on map' })).toBeTruthy());
    expect(screen.getByText('Map location:')).toBeTruthy();
    expect(screen.queryByText('Map representation')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Locate this location on map' }));
    await waitFor(() => expect(onZoom).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
});

test('canceling draft discard keeps details open when locating from the preview', async () => {
    await editCard();
    fireEvent.change(screen.getByRole('dialog').querySelector('input[name="title"]'), { target: { value: 'Unsaved title' } });
    showAppConfirm.mockResolvedValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Locate this location on map' }));
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeTruthy();
});

test('attachment batches accumulate without duplicates and save every remaining file', async () => {
    await editCard();
    const input = screen.getByLabelText('Add files');
    expect(input.multiple).toBe(true);
    const first = new File(['one'], 'report.txt', { lastModified: 1 });
    const second = new File(['two'], 'data.csv', { lastModified: 2 });
    const third = new File(['three'], 'notes.txt', { lastModified: 3 });
    fireEvent.change(input, { target: { files: [first, second] } });
    expect(screen.getByRole('status').textContent).toContain('2 files ready');
    fireEvent.change(input, { target: { files: [second, third] } });
    expect(screen.getByRole('status').textContent).toContain('3 files ready');
    fireEvent.click(screen.getByRole('button', { name: 'Remove data.csv from upload' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/uploadForm', expect.any(FormData)));
    expect(api.post.mock.calls.find(([url]) => url === '/uploadForm')[1].getAll('files').map(file => file.name)).toEqual(['report.txt', 'notes.txt']);
});

test('a failed attachment save preserves the batch for retry and cancel clears the draft', async () => {
    await editCard();
    fireEvent.change(screen.getByLabelText('Add files'), { target: { files: [new File(['one'], 'report.txt'), new File(['two'], 'data.csv')] } });
    api.post.mockRejectedValueOnce({ response: { data: { detail: 'File upload failed' }, status: 500 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Error: File upload failed'));
    expect(screen.getByRole('status').textContent).toContain('2 files ready');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel', exact: true }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project in Learn More modal', exact: true }));
    await waitFor(() => expect(screen.getByLabelText('Add files')).toBeTruthy());
    expect(screen.queryByRole('status')).toBeNull();
});

test.each(['point', 'multipoint'])('%s shows coordinates only in Representation without inline coordinate inputs', async locationType => {
    savedCard = { ...savedCard, location_type: locationType, latitude: 0, longitude: -117,
        polygon_vertices: locationType === 'multipoint' ? [{ lat: 0, lng: -117 }] : [] };
    await editCard();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('input[name="latitude"]')).toBeNull();
    expect(dialog.querySelector('input[name="longitude"]')).toBeNull();
    const representation = dialog.querySelector('.learn-more-representation-preview');
    expect(representation.textContent).toContain('Latitude: 0');
    expect(representation.textContent).toContain('Longitude: -117');
    expect(within(dialog).getByRole('button', { name: 'Edit Coordinate' })).toBeTruthy();
});

test('selected numbers and cover follow main-page dragging; all-images has no sorting arrows', async () => {
    await editCard();
    fireEvent.click(screen.getByRole('button', { name: 'See all 3 images' }));
    const label = index => screen.getByRole('checkbox', { name: `Show image ${index} on main page` }).closest('label');
    expect(within(label(1)).getByLabelText('Display order 1')).toBeTruthy();
    expect(label(1).title).toBe('Project cover');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show image 1 on main page' }));
    expect(within(label(2)).getByLabelText('Display order 2')).toBeTruthy();
    expect(label(2).title).not.toBe('Project cover');
    expect(label(1).querySelector('.learn-more-gallery-order').textContent).toBe('');
    expect(label(2).querySelector('input').nextElementSibling.getAttribute('aria-label')).toBe('Display order 2');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Learn More', exact: true }));
    const returnedGallery = screen.getByRole('region', { name: 'Project image gallery' });
    const dataTransfer = { setData: jest.fn() };
    fireEvent.dragStart(within(returnedGallery).getByRole('button', { name: 'Open image 2' }).parentElement, { dataTransfer });
    const target = within(returnedGallery).getByRole('button', { name: 'Open image 1' }).parentElement;
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    expect(within(returnedGallery).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual(['/fixture-3.jpg', '/fixture-2.jpg']);
    fireEvent.change(screen.getByLabelText('Image layout'), { target: { value: 'slideshow' } });
    expect(within(returnedGallery).getByRole('img').getAttribute('src')).toBe('/fixture-3.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'See all 3 images' }));
    expect(within(label(2)).getByLabelText('Display order 1')).toBeTruthy();
    expect(label(2).title).toBe('Project cover');
    expect(within(label(3)).getByLabelText('Display order 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move image up' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move image down' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(screen.queryAllByRole('checkbox', { name: /on main page/ })).toHaveLength(0));
    expect(screen.queryByRole('button', { name: 'Save', exact: true })).toBeNull();
    expect(document.querySelector('.learn-more-all-image-item.is-main-selected')).toBeNull();
    expect(api.post.mock.calls[0][1].get('gallery_image_ids')).toBe('[3,2]');
});

test.each(['point', 'multipoint', 'polygon', 'image'])('map popup editing opens the existing %s tool and cancel returns to the card draft', async locationType => {
    window.atlasMapInstance = { flyTo: jest.fn(), fitBounds: jest.fn(), getLayer: jest.fn(() => false), setLayoutProperty: jest.fn() };
    const vertices = [{ lat: 46, lng: -117, icon: 'pin', markerColor: '#123456', markerOpacity: .7 }, { lat: 47, lng: -117 }, { lat: 47, lng: -116 }, { lat: 46, lng: -116 }];
    savedCard = { ...savedCard, location_type: locationType, polygon_vertices: vertices };
    render(<Card formData={savedCard} isLoggedIn forceOpenLearnMoreSignal={100} forceEditLocation />);
    const isShape = locationType === 'polygon' || locationType === 'image';
    const editor = await screen.findByTestId(isShape ? 'shape-editor' : 'coordinate-editor');
    if (isShape) {
        expect(editor.getAttribute('data-mode')).toBe(locationType);
        expect(JSON.parse(editor.getAttribute('data-vertices'))).toEqual(vertices);
    } else {
        const points = JSON.parse(editor.getAttribute('data-points'));
        expect(points).toHaveLength(locationType === 'multipoint' ? 4 : 1);
        if (locationType === 'multipoint') expect(points[0]).toMatchObject({ color: '#123456', opacity: .7, icon: 'pin' });
    }
    fireEvent.click(screen.getByRole('button', { name: isShape ? 'Cancel shape editing' : 'Cancel coordinate editing' }));
    expect(await screen.findByRole('button', { name: 'Save', exact: true })).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    delete window.atlasMapInstance;
});

test('map popup editing preserves owner permissions', () => {
    localStorage.setItem('email', 'other@example.invalid');
    localStorage.setItem('isAdmin', 'false');
    render(<Card formData={savedCard} isLoggedIn forceOpenLearnMoreSignal={101} forceEditLocation />);
    expect(showAppAlert).toHaveBeenCalledWith(expect.stringContaining("don't have permission"));
    expect(screen.queryByTestId('coordinate-editor')).toBeNull();
    expect(screen.queryByTestId('shape-editor')).toBeNull();
});

test.each([8, 29, 30])('all-images upload availability at %i images respects the 30-image cap', async count => {
    savedCard.images = Array.from({ length: count }, (_, index) => ({ imageID: index + 1, url: `/limit-${index + 1}.jpg` }));
    await editCard();
    fireEvent.click(screen.getByRole('button', { name: `See all ${count} images` }));
    expect(screen.getByRole('button', { name: 'Add New Image' }).disabled).toBe(count === 30);
    expect(screen.getAllByRole('checkbox', { name: /on main page/ })).toHaveLength(count);
    expect(screen.getAllByRole('checkbox', { name: /on main page/ }).filter(input => input.checked)).toHaveLength(6);
});

test('clearing number five preserves six and assigns five to the next selected image', async () => {
    savedCard.images = Array.from({ length: 7 }, (_, index) => ({ imageID: index + 1, url: `/vacancy-${index + 1}.jpg` }));
    await editCard();
    fireEvent.click(screen.getByRole('button', { name: 'See all 7 images' }));
    const back = screen.getByRole('button', { name: 'Back to Learn More', exact: true });
    expect(back.querySelector('svg[data-icon="arrow-left"]')).toBeTruthy();
    expect(back.parentElement.contains(screen.getByRole('button', { name: 'Add New Image' }))).toBe(true);
    expect(back.parentElement.contains(screen.getByRole('button', { name: 'Delete Selected (0)' }))).toBe(true);
    const label = index => screen.getByRole('checkbox', { name: `Show image ${index} on main page` }).closest('label');
    expect(label(5).textContent).toBe('5');
    expect(label(5).closest('.learn-more-all-image-item').classList.contains('is-main-selected')).toBe(true);
    const bulkSelect = within(label(5).closest('.learn-more-all-image-item')).getByRole('button', { name: 'Select image' });
    expect(bulkSelect.querySelector('svg[data-icon="check"]')).toBeTruthy();
    fireEvent.click(bulkSelect);
    expect(bulkSelect.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Delete Selected (1)' }).disabled).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show image 5 on main page' }));
    expect(within(label(6)).getByLabelText('Display order 6')).toBeTruthy();
    expect(label(5).querySelector('.learn-more-gallery-order').textContent).toBe('');
    expect(label(5).closest('.learn-more-all-image-item').classList.contains('is-main-selected')).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show image 7 on main page' }));
    expect(within(label(7)).getByLabelText('Display order 5')).toBeTruthy();
    expect(within(label(6)).getByLabelText('Display order 6')).toBeTruthy();
    fireEvent.click(back);
    expect(within(screen.getByRole('region', { name: 'Project image gallery' })).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual([1,2,3,4,7,6].map(id => `/vacancy-${id}.jpg`));
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(screen.queryByLabelText('Image layout')).toBeNull());
    expect(api.post.mock.calls[0][1].get('gallery_image_ids')).toBe('[1,2,3,4,7,6]');
});

test('main-page selection caps at six and applies to both modes; cancel restores selection', async () => {
    savedCard.images = Array.from({ length: 8 }, (_, index) => ({ imageID: index + 1, url: `/selection-${index + 1}.jpg` }));
    const gallery = await editCard();
    fireEvent.click(screen.getByRole('button', { name: 'See all 8 images' }));
    expect(screen.getAllByRole('checkbox', { name: /on main page/ })).toHaveLength(8);
    expect(screen.getByRole('checkbox', { name: 'Show image 7 on main page' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show image 1 on main page' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show image 7 on main page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Learn More', exact: true }));
    const mainGallery = screen.getByRole('region', { name: 'Project image gallery' });
    expect(within(mainGallery).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual([7,2,3,4,5,6].map(id => `/selection-${id}.jpg`));
    fireEvent.change(screen.getByLabelText('Image layout'), { target: { value: 'slideshow' } });
    expect(within(mainGallery).getAllByRole('button', { name: /^Show gallery image/ })).toHaveLength(6);
    fireEvent.click(within(mainGallery).getByRole('button', { name: 'Show gallery image 6' }));
    expect(within(mainGallery).getByRole('img').getAttribute('src')).toBe('/selection-6.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    await waitFor(() => expect(screen.queryByLabelText('Image layout')).toBeNull());
    expect(within(screen.getByRole('region', { name: 'Project image gallery' })).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual([1,2,3,4,5,6].map(id => `/selection-${id}.jpg`));
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
});

test('selection saves as JSON and remains visible after refreshing the saved card', async () => {
    await editCard();
    fireEvent.click(screen.getByRole('button', { name: 'See all 3 images' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show image 1 on main page' }));
    api.post.mockImplementation((url, fields) => {
        savedCard = { ...savedCard, gallery_image_ids: JSON.parse(fields.get('gallery_image_ids')) };
        return Promise.resolve({ data: {} });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(screen.queryAllByRole('checkbox', { name: /on main page/ })).toHaveLength(0));
    expect(screen.queryByRole('button', { name: 'Save', exact: true })).toBeNull();
    expect(document.querySelector('.learn-more-all-image-item.is-main-selected')).toBeNull();
    expect(api.post.mock.calls[0][1].get('gallery_image_ids')).toBe('[2,3]');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Learn More', exact: true }));
    expect(within(screen.getByRole('region', { name: 'Project image gallery' })).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual(['/fixture-2.jpg','/fixture-3.jpg']);
});

test('cancel restores layout, image order and staged deletion without database writes', async () => {
    const gallery = await editCard();
    fireEvent.change(screen.getByLabelText('Image layout'), { target: { value: 'multi' } });
    fireEvent.click(within(gallery).getByRole('button', { name: 'Move image 2 earlier' }));
    fireEvent.click(within(gallery).getByRole('button', { name: 'Delete image 3' }));
    await waitFor(() => expect(within(gallery).getAllByRole('img')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByLabelText('Image layout')).toBeNull());
    expect(within(gallery).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual(originalImages.map(image => image.url));
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
});

test('save sends layout and reordered IDs and view mode retains the saved layout', async () => {
    const gallery = await editCard();
    fireEvent.change(screen.getByLabelText('Image layout'), { target: { value: 'multi' } });
    fireEvent.click(within(gallery).getByRole('button', { name: 'Move image 2 earlier' }));
    api.post.mockImplementation((url, body) => {
        if (url === '/uploadForm') savedCard = { ...savedCard, gallery_layout: body.get('gallery_layout') };
        return Promise.resolve({ data: {} });
    });
    api.put.mockImplementation((url, order) => {
        savedCard = { ...savedCard, images: order.map(id => originalImages.find(image => image.imageID === id)) };
        return Promise.resolve({ data: {} });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByLabelText('Image layout')).toBeNull());
    expect(api.post.mock.calls[0][1].get('gallery_layout')).toBe('multi');
    expect(api.put).toHaveBeenCalledWith('/reorderCardImages?cardID=101', [2, 1, 3]);
    expect(gallery.querySelector('.lm-gallery-layout-grid-3')).toBeTruthy();
    expect(within(gallery).getAllByRole('img')[0].getAttribute('src')).toBe(originalImages[1].url);
});

test('upload preserves draft layout and order; cancel removes only the new upload', async () => {
    const gallery = await editCard();
    fireEvent.change(screen.getByLabelText('Image layout'), { target: { value: 'multi' } });
    fireEvent.click(within(gallery).getByRole('button', { name: 'Move image 2 earlier' }));
    api.post.mockImplementation(() => {
        savedCard = { ...savedCard, images: [...originalImages, { imageID: 4, url: '/fixture-4.jpg' }] };
        return Promise.resolve({ data: { imageID: 4 } });
    });
    const input = document.querySelector('input[type="file"][accept^="image/"][multiple]');
    fireEvent.change(input, { target: { files: [new File(['fixture'], 'fixture.png', { type: 'image/png' })] } });
    await waitFor(() => expect(within(gallery).getAllByRole('img')).toHaveLength(4));
    expect(screen.getByLabelText('Image layout').value).toBe('multi');
    expect(within(gallery).getAllByRole('img').map(image => image.getAttribute('src'))).toEqual(['/fixture-2.jpg', '/fixture-1.jpg', '/fixture-3.jpg', '/fixture-4.jpg']);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/deleteCardImage/4'));
    expect(api.delete).toHaveBeenCalledTimes(1);
});

test('a failed image order save keeps the editor open and preserves the committed title for deletion', async () => {
    const onCardDelete = jest.fn();
    const gallery = await editCard(onCardDelete);
    fireEvent.change(screen.getByRole('dialog').querySelector('input[name="title"]'), { target: { value: 'Committed title' } });
    fireEvent.change(screen.getByLabelText('Image layout'), { target: { value: 'multi' } });
    fireEvent.click(within(gallery).getByRole('button', { name: 'Move image 2 earlier' }));
    api.put.mockRejectedValueOnce(new Error('Fixture failure'));
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showAppAlert).toHaveBeenCalledWith('Image order could not be saved. Please try saving again.'));
    expect(screen.getByLabelText('Image layout').value).toBe('multi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    await waitFor(() => expect(onCardDelete).toHaveBeenCalledWith(true));
    expect(api.delete).toHaveBeenCalledWith('/deleteCard', expect.objectContaining({
        params: expect.objectContaining({ card_id: savedCard.cardID, title: 'Committed title' }),
    }));
    errors.mockRestore();
});

test('uploads hide the legacy cover, and Cancel removes only the new upload', async () => {
    const defaultCover = { imageID: 61, url: '/CEREO-logo.png', alt: 'Project cover' };
    savedCard = { ...savedCard, images: [defaultCover], thumbnail_link: defaultCover.url };
    const gallery = await editCard();
    expect(within(gallery).queryByRole('img')).toBeNull();
    api.post.mockImplementation(() => {
        savedCard = { ...savedCard, images: [defaultCover, { imageID: 62, url: '/new.png' }] };
        return Promise.resolve({ data: { imageID: 62 } });
    });
    fireEvent.change(document.querySelector('input[type="file"][accept^="image/"][multiple]'), { target: { files: [new File(['fixture'], 'new.png', { type: 'image/png' })] } });
    await waitFor(() => expect(within(gallery).getAllByRole('img')).toHaveLength(1));
    expect(within(gallery).getByRole('img').getAttribute('src')).toBe('/new.png');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByLabelText('Image layout')).toBeNull());
    expect(screen.queryByRole('region', { name: 'Project image gallery' })).toBeNull();
    expect(screen.queryByRole('img', { name: 'Project image 1' })).toBeNull();
    expect(api.delete).toHaveBeenCalledWith('/deleteCardImage/62');
    expect(api.delete).not.toHaveBeenCalledWith('/deleteCardImage/61');
});

test.each(['/CEREO-logo.png', 'https://example.invalid/images/thumbnails/default_cereo_thumbnail.png'])('legacy placeholder %s is absent from the main gallery and See All', async url => {
    savedCard = { ...savedCard, images: [{imageID:61,url}], thumbnail_link:url };
    const gallery = await editCard();
    expect(within(gallery).queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name:'Manage images' }));
    expect(document.querySelector('.learn-more-all-image')).toBeNull();
    expect(screen.getByText('Showing 0 images')).toBeTruthy();
    expect(api.delete).not.toHaveBeenCalled();
});

test('an unillustrated project opens directly on its details and stays editable', async () => {
    savedCard = { ...savedCard, images: [], category: 'None', description: '<p></p>', org: 'River Lab' };
    render(<Card formData={savedCard} isLoggedIn />);
    expect(screen.getByText('46.0°N · 117.0°W')).toBeInTheDocument();
    expect(screen.getByText('River Lab')).toBeInTheDocument();
    expect(screen.queryByText(/No image|No tags/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Gallery fixture/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('region', { name: 'Project image gallery' })).toBeNull();
    expect(dialog).not.toHaveTextContent(/See all 0 images|N\/A|None|Description:|Tags:|Funding:|Links:/);
    expect(dialog).toHaveTextContent('Organization: River Lab');
    fireEvent.click(screen.getByRole('button', { name: /Edit/i }));
    expect(await screen.findByRole('button', { name: 'Add image 1' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Manage images' })).toBeInTheDocument();
});

test('an unillustrated area project uses its actual polygon as the cover', () => {
    savedCard = { ...savedCard, images: [], location_type: 'polygon',
        polygon_vertices: [{ lat: 46, lng: -117 }, { lat: 47, lng: -116 }, { lat: 46, lng: -116 }] };
    render(<Card formData={savedCard} />);
    expect(screen.getByRole('img', { name: 'Polygon appearance preview' })).toBeInTheDocument();
    expect(screen.getByText('Study area')).toBeInTheDocument();
});

test('See All uses an accessible Font Awesome pen button for framing', async () => {
    await editCard();
    fireEvent.click(screen.getByRole('button', { name:'See all 3 images' }));
    const adjust = screen.getByRole('button', {name:'Adjust framing for image 1'});
    expect(adjust.querySelector('svg[data-icon="pen"]')).toBeTruthy();
    fireEvent.click(adjust);
    expect(screen.getByText('Adjust framing')).toBeTruthy();
});

test('framing survives image refresh, is staged until Save, and Cancel restores it', async () => {
    await editCard();
    fireEvent.click(screen.getByRole('button', { name: 'Adjust framing for image 1' }));
    fireEvent.change(screen.getByLabelText('Horizontal position'), { target: { value: '85' } });
    fireEvent.click(screen.getByText('Use framing'));
    expect(screen.getByRole('button', { name: 'Open image 1' }).querySelector('img').style.objectPosition).toBe('85% 50%');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/uploadForm', expect.any(FormData)));
    const body = api.post.mock.calls.find(([url]) => url === '/uploadForm')[1];
    expect(JSON.parse(body.get('image_presentations'))['1']).toEqual({ fit: 'cover', x: 85, y: 50, zoom: 1 });
});

test('a failed image upload keeps its file and token for a single-image retry', async () => {
    await editCard();
    api.post.mockRejectedValueOnce({ response: { data: { detail: 'Temporary storage failure' } } });
    const input = screen.getByRole('dialog').querySelector('input[type="file"][accept^="image/"][multiple]');
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'retry.png', { type: 'image/png' })] } });
    const retry = await screen.findByRole('button', { name: 'Retry retry.png' });
    await waitFor(() => expect(retry.disabled).toBe(false));
    const token = api.post.mock.calls[0][1].get('upload_token');
    api.post.mockResolvedValueOnce({ data: { imageID: 99 } });
    fireEvent.click(retry);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1][1].get('upload_token')).toBe(token);
    expect(api.post.mock.calls[1][1].get('image').name).toBe('retry.png');
});
