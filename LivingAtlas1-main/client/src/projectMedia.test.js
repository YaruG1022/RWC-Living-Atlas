import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import api from './api';
import { getSessionToken } from './authSession';
import { ProjectImage, downloadAttachment } from './projectMedia';

jest.mock('./api', () => ({ defaults: { baseURL: 'http://localhost:8000' }, get: jest.fn() }));
jest.mock('./authSession', () => ({ getSessionToken: jest.fn() }));
jest.mock('./appDialogs', () => ({ showAppAlert: jest.fn() }));

const path = '/uploads/local_test/images/card_images/photo.png';
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(() => {
    getSessionToken.mockReturnValue('first');
    URL.createObjectURL = jest.fn(() => 'blob:temporary');
    URL.revokeObjectURL = jest.fn();
});
afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    jest.clearAllMocks();
});

test('uses the authorized image endpoint and releases the object URL on unmount', async () => {
    api.get.mockResolvedValueOnce({ data: new Blob(['photo']) });
    const { unmount } = render(<ProjectImage src={api.defaults.baseURL + path} alt="River" />);
    await waitFor(() => expect(screen.getByAltText('River')).toHaveAttribute('src', 'blob:temporary'));
    expect(api.get).toHaveBeenCalledWith('/imageUrlProxy', expect.objectContaining({ params: { url: path } }));
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:temporary');
});

test('a previous login cannot supply a delayed image to a new viewer', async () => {
    api.get.mockResolvedValueOnce({ data: new Blob(['photo']) });
    render(<ProjectImage src={path} alt="River" fallback={<p>Unavailable</p>} />);
    getSessionToken.mockReturnValue('next');
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
});

test('leaves external images and unrelated download links alone', async () => {
    const src = 'https://example.org/photo.jpg';
    render(<ProjectImage src={src} alt="River" />);
    expect(screen.getByAltText('River')).toHaveAttribute('src', src);
    const anchor = document.createElement('a');
    anchor.href = 'https://example.org/downloadFile?fileID=7';
    await downloadAttachment({ target: anchor });
    expect(api.get).not.toHaveBeenCalled();
});

test('discards an attachment if the account changes before download completes', async () => {
    const anchor = document.createElement('a');
    anchor.href = api.defaults.baseURL + '/downloadFile?fileID=7';
    api.get.mockResolvedValueOnce({ data: new Blob() });
    const pending = downloadAttachment({ target: anchor, preventDefault: jest.fn(), stopPropagation: jest.fn() });
    getSessionToken.mockReturnValue('next');
    await pending;
    expect(api.get).toHaveBeenCalledWith('/downloadFile', expect.objectContaining({ params: { fileID: '7' } }));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
});
