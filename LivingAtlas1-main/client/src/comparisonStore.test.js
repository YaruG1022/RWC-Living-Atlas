import api from './api';
import { fetchComparison, loadComparisons, removeComparison, saveComparison } from './comparisonStore';
import { getSessionToken } from './authSession';
import { fetchUserPreferences, saveUserPreferences } from './userPreferencesApi';

jest.mock('./api', () => ({ get: jest.fn() }));
jest.mock('./authSession', () => ({ getSessionToken: jest.fn() }));
jest.mock('./userPreferencesApi', () => ({ fetchUserPreferences: jest.fn(), saveUserPreferences: jest.fn() }));

const owner = 'member@example.test';
const cancelled = { name: 'AbortError' };
let preferences;

beforeEach(() => {
    jest.resetAllMocks();
    let sequence = 0;
    Object.defineProperty(window, 'crypto', { configurable: true, value: { randomUUID: () => 'set-' + ++sequence } });
    localStorage.setItem('email', owner);
    getSessionToken.mockReturnValue('current');
    preferences = { ui: { display: 'list' } };
    fetchUserPreferences.mockImplementation(async () => preferences);
    saveUserPreferences.mockImplementation(async (email, patch) => {
        if (email !== owner) throw new Error('Unexpected account');
        preferences = { ...preferences, ...patch };
    });
});
afterEach(() => localStorage.removeItem('email'));

test('fetches each project again for a guest, preserving order and omitting inaccessible or mismatched responses', async () => {
    getSessionToken.mockReturnValue(null);
    const { signal } = new AbortController();
    api.get.mockResolvedValueOnce({ data: { cardID: 9 } })
        .mockRejectedValueOnce({ response: { status: 404 } })
        .mockResolvedValueOnce({ data: { cardID: 4 } })
        .mockResolvedValueOnce({ data: { cardID: 87 } });
    expect(await fetchComparison([9, 2, 4, 7], signal)).toEqual({
        cards: [{ cardID: 9 }, { cardID: 4 }], unavailableIds: [2, 7],
    });
    expect(api.get).toHaveBeenCalledWith('/card/9', { signal, skipRetry: true });
    api.get.mockRejectedValueOnce({ response: { status: 403 } })
        .mockRejectedValueOnce({ response: { status: 401 } });
    expect(await fetchComparison([9, 4])).toEqual({ cards: [], unavailableIds: [9, 4] });
    expect(api.get).toHaveBeenCalledTimes(6);
});

test('network failures do not return partial comparison data', async () => {
    api.get.mockResolvedValueOnce({ data: { cardID: 3 } }).mockRejectedValueOnce(new Error('Offline'));
    await expect(fetchComparison([3, 4])).rejects.toThrow('Offline');
});

test('aborted requests and changes to or from guest sessions discard results', async () => {
    api.get.mockImplementation(async path => ({ data: { cardID: Number(path.split('/').pop()) } }));
    const controller = new AbortController();
    const request = fetchComparison([1, 2], controller.signal);
    controller.abort();
    await expect(request).rejects.toMatchObject(cancelled);
    await expect(fetchComparison([1, 2], controller.signal)).rejects.toMatchObject(cancelled);
    expect(api.get).toHaveBeenCalledTimes(2);
    for (const session of [null, 'another']) {
        const stale = fetchComparison([1, 2]);
        getSessionToken.mockReturnValue(session);
        await expect(stale).rejects.toMatchObject(cancelled);
    }
});

test('rejects invalid selections before any project or preference reads', async () => {
    for (const ids of [[], [2], [2, 2], [1, 0], [1, '2'], [1, 2.5], [1, 2 ** 54], [1, 2, 3, 4, 5]]) {
        await expect(fetchComparison(ids)).rejects.toThrow('2 to 4');
        await expect(saveComparison(owner, ids)).rejects.toThrow('2 to 4');
    }
    expect(api.get).not.toHaveBeenCalled();
    expect(fetchUserPreferences).not.toHaveBeenCalled();
    expect(saveUserPreferences).not.toHaveBeenCalled();
});

test('persists ordered identifiers only and deduplicates permutations without replacing unrelated preferences', async () => {
    const original = { id: 'first', projectIds: [5, 4] };
    preferences.workspaceComparisons = [
        { ...original, title: 'Old title', cards: [{ cardID: 5 }] }, { id: 'repeat', projectIds: [4, 5] },
        null, { id: 'short', projectIds: [2] }, { id: 'first', projectIds: [8, 9] },
    ];
    expect(await loadComparisons(owner)).toEqual([original]);
    expect(await saveComparison(owner, [4, 5])).toEqual([original]);
    expect(saveUserPreferences).not.toHaveBeenCalled();
    const added = { id: 'set-1', projectIds: [7, 9, 2] };
    expect(await saveComparison(owner, added.projectIds)).toEqual([added, original]);
    expect(saveUserPreferences).toHaveBeenCalledWith(owner, { workspaceComparisons: [added, original] });
    expect(await removeComparison(owner, 'first')).toEqual([added]);
    expect(preferences).toEqual({ ui: { display: 'list' }, workspaceComparisons: [added] });
});

test('overlapping edits use the latest preferences and continue after a write error', async () => {
    saveUserPreferences.mockRejectedValueOnce(new Error('Offline'));
    await expect(saveComparison(owner, [5, 6])).rejects.toThrow('Offline');
    await Promise.all([saveComparison(owner, [2, 3]), saveComparison(owner, [4, 5])]);
    expect((await loadComparisons(owner)).map(set => set.projectIds)).toEqual([[4, 5], [2, 3]]);
});

test('refuses account mismatch, guest persistence, and session changes during a read', async () => {
    await expect(loadComparisons('someone@example.test')).rejects.toMatchObject(cancelled);
    getSessionToken.mockReturnValue(null);
    await expect(saveComparison(owner, [1, 2])).rejects.toMatchObject(cancelled);
    expect(fetchUserPreferences).not.toHaveBeenCalled();
    getSessionToken.mockReturnValue('signed-in');
    fetchUserPreferences.mockImplementationOnce(async () => {
        getSessionToken.mockReturnValue('changed');
        return { workspaceComparisons: [{ id: 'one', projectIds: [1, 2] }] };
    });
    await expect(removeComparison(owner, 'one')).rejects.toMatchObject(cancelled);
    expect(saveUserPreferences).not.toHaveBeenCalled();
});
