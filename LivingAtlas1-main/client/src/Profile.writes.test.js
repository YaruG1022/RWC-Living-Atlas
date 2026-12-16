import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Profile from './Profile';
import api from './api';
import { clearSession, storeSession } from './authSession';

jest.mock('./api', () => ({ get: jest.fn(), post: jest.fn(), defaults: { baseURL: 'http://localhost:8000/' } }));
jest.mock('./TwoFactorSettings', () => () => null);

const email = 'member@example.invalid';
const setUsername = jest.fn();

beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('email', email);
    storeSession(email, 'fixture-session');
    api.get.mockResolvedValue({ data: { success: false } });
});

function editProfile() {
    render(<MemoryRouter><Profile email={email} username="Lee" setUsername={setUsername} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }));
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: ' Robin ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Bio' }), { target: { value: 'Rivers' } });
}

test('profile saves check the selected account and never retry personal writes automatically', async () => {
    api.post.mockResolvedValueOnce({ data: { success: true, username: 'Robin' } })
        .mockResolvedValueOnce({ data: { success: true, bio: 'Rivers' } })
        .mockResolvedValueOnce({ data: { success: true, profile_image: '/uploads/robin.webp' } });
    editProfile();
    const image = new File(['test'], 'avatar.png', { type: 'image/png' });
    const previous = URL.createObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:preview');
    try {
        fireEvent.change(screen.getByLabelText('Profile image'), { target: { files: [image] } });
    } finally {
        URL.createObjectURL = previous;
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Profile updated successfully.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/updateUsername', { email, new_username: 'Robin' }, { skipRetry: true });
    expect(api.post).toHaveBeenCalledWith('/updateBio', { email, bio: 'Rivers' }, { skipRetry: true });
    expect(api.post).toHaveBeenCalledWith('/uploadProfileImage', expect.any(FormData), expect.objectContaining({ skipRetry: true }));
    const upload = api.post.mock.calls[2][1];
    expect(upload.get('email')).toBe(email);
    expect(upload.get('image')).toBe(image);
    expect(setUsername).toHaveBeenCalledWith('Robin');
    expect(localStorage.getItem('profileImage')).toBe('/uploads/robin.webp');
    expect(screen.getByRole('img', { name: 'Profile' })).toHaveAttribute('src', 'http://localhost:8000/uploads/robin.webp');
});

test('no writes start if a profile tab has no matching session', () => {
    editProfile();
    clearSession();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('status')).toHaveTextContent('Please sign in again');
    expect(api.post).not.toHaveBeenCalled();
});

test.each([401, 403])('a rejected write (%s) leaves the draft and stops subsequent changes', async status => {
    api.post.mockRejectedValueOnce({ response: { status } });
    editProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Please sign in again');
    expect(screen.getByLabelText('Username')).toHaveValue(' Robin ');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(setUsername).not.toHaveBeenCalled();
});

test('a response for a replaced session cannot update the new account or continue saving', async () => {
    api.post.mockImplementationOnce(async () => {
        storeSession(email, 'replacement-session');
        return { data: { success: true, username: 'Robin' } };
    });
    editProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(setUsername).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledTimes(1);
});
