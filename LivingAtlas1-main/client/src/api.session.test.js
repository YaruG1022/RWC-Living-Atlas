import api, { signOutSession } from './api';
import { getSessionToken, storeSession } from './authSession';

const email = 'fixture@example.invalid';
const token = 'test-session-token';

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('email', email);
    storeSession(email, token);
    api.defaults.adapter = jest.fn(config => Promise.resolve({ config, status: 200, data: {} }));
});

test('sends the active session only to protected first-party routes', async () => {
    const deletion = await api.delete('/deleteCard', { params: { card_id: 17 } });
    expect(deletion.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
    expect(deletion.config.params).toEqual({ card_id: 17 });
    const publicRequest = await api.get('/cards/summary');
    expect(publicRequest.config.headers.get('Authorization')).toBeUndefined();
    const otherOrigin = await api.delete('/deleteCard', { baseURL: 'https://fixture.example.invalid' });
    expect(otherOrigin.config.headers.get('Authorization')).toBeUndefined();
    const twoFactor = await api.get('/account/two-factor');
    expect(twoFactor.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
    const enrollment = await api.post('/account/two-factor/verify', {});
    expect(enrollment.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
    const resend = await api.post('/account/two-factor/resend', {});
    expect(resend.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
    const suspension = await api.post('/set_user_suspension', {});
    expect(suspension.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
});

test('only first-party comment and workspace routes receive the active session', async () => {
    for (const url of ['/cards/12/comments?before_id=5', '/cards/12/comments/8',
        '/workspace/drafts', '/workspace/drafts/b518b780-413a-4523-a704-a3c03db4a019?version=1',
        '/workspace/projects/12/role', '/workspace/projects/12/leave', '/workspace/projects/12/details']) {
        expect((await api.get(url)).config.headers.get('Authorization')).toBe(`Bearer ${token}`);
        expect((await api.get(url, { baseURL: 'https://fixture.example.invalid' })).config.headers.get('Authorization')).toBeUndefined();
    }
    expect((await api.get('/cards/12/comments/other')).config.headers.get('Authorization')).toBeUndefined();
});

const personalRequests = [
    ['get', '/allCards'], ['get', '/allCardsByTag'], ['get', '/searchBar'], ['get', '/getMarkers'],
    ['get', '/card/8'], ['get', '/cardImages/8'], ['get', '/cardImageProxy/9'], ['get', '/downloadFile?fileID=3'],
    ['get', '/imageUrlProxy'], ['post', '/uploadCardImage'], ['delete', '/deleteCardImage/8'], ['delete', '/deleteFile'],
    ['get', '/cardArcGISLinks/public-custom-layer/42'], ['get', '/arcgis/custom-layers/geojson'],
    ['post', '/updateUsername'], ['post', '/updateBio'], ['post', '/uploadProfileImage'],
    ['get', '/user_preferences'], ['post', '/user_preferences'],
    ['post', '/bookmarkCard'], ['post', '/unbookmarkCard'], ['get', '/getBookmarkedCards'],
];

test.each(personalRequests)('%s %s only sends the session to the configured backend for this account', async (method, url) => {
    const local = await api({ method, url });
    expect(local.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
    const external = await api({ method, url, baseURL: 'https://other.example.invalid' });
    expect(external.config.headers.get('Authorization')).toBeUndefined();
    localStorage.setItem('email', 'different@example.invalid');
    const otherTab = await api({ method, url });
    expect(otherTab.config.headers.get('Authorization')).toBeUndefined();
});

test('a mismatched tab account never sends a stale session for deletion', async () => {
    localStorage.setItem('email', 'other@example.invalid');
    const deletion = await api.delete('/deleteCard');
    expect(deletion.config.headers.get('Authorization')).toBeUndefined();
    const login = await api.post('/profileAccount', {});
    expect(login.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
});

test.each([
    ...personalRequests,
    ['post', '/uploadForm'],
    ['post', '/list_database'],
    ['post', '/set_user_suspension'],
    ['post', '/cards/12/comments'],
    ['delete', '/cards/12/comments/8'],
    ['delete', '/deleteCard'],
    ['post', '/session/heartbeat'],
])('a 401 from %s %s invalidates the session sent by that request', async (method, url) => {
    api.defaults.adapter.mockImplementationOnce(config => Promise.reject({ config, response: { status: 401 } }));
    const headers = url === '/session/heartbeat' ? { Authorization: `Bearer ${token}` } : undefined;
    await expect(api({ method, url, headers })).rejects.toMatchObject({ response: { status: 401 } });
    expect(getSessionToken()).toBeNull();
});

test('a delayed response for a rejected session leaves a replacement session active', async () => {
    api.defaults.adapter.mockImplementationOnce(config => {
        storeSession(email, 'replacement-session');
        return Promise.reject({ config, response: { status: 401 } });
    });
    await expect(api.delete('/deleteCard')).rejects.toMatchObject({ response: { status: 401 } });
    expect(getSessionToken()).toBe('replacement-session');
});

test('logout immediately clears the local session and revokes its captured token', async () => {
    const revocation = signOutSession();
    expect(getSessionToken(false)).toBeNull();
    const response = await revocation;
    expect(response.config.url).toBe('/session');
    expect(response.config.headers.get('Authorization')).toBe(`Bearer ${token}`);
});
