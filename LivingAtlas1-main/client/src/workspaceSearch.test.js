import { loadSearches, rememberProject, removeSearch, saveSearch } from './workspaceSearch';
import { getSessionToken } from './authSession';
import { fetchUserPreferences, saveUserPreferences } from './userPreferencesApi';

jest.mock('./authSession', () => ({ getSessionToken: jest.fn() }));
jest.mock('./userPreferencesApi', () => ({ fetchUserPreferences: jest.fn(), saveUserPreferences: jest.fn() }));

const owner = 'tester@example.test';
let preferences;

beforeEach(() => {
    preferences = {};
    let sequence = 0;
    Object.defineProperty(window, 'crypto', { configurable: true, value: { randomUUID: () => 'query-' + ++sequence } });
    getSessionToken.mockReturnValue('test');
    fetchUserPreferences.mockImplementation(async () => preferences);
    saveUserPreferences.mockImplementation(async (account, changes) => {
        if (account === owner) preferences = { ...preferences, ...changes };
    });
});

test('restore only supported search fields and remove the saved query without changing other preferences', async () => {
    preferences = { colors: { water: 'blue' } };
    const input = {
        query: ' summer ', tags: ['streams'], favorites: true, category: 'River', inView: true,
        research: { start_year: '2020', end_year: '2024', topic: 'water', study_area: 'Yakima', ignored: 'no' },
        results: ['confidential'], owner: 'ignored',
    };
    const item = await saveSearch(owner, input);
    expect(item.id).toBeTruthy();
    expect(item.label).toContain('2020–2024');
    expect(item.label).toContain('Yakima');
    expect(item).toMatchObject({ query: 'summer', tags: ['streams'], favorites: true, inView: true });
    expect(item).not.toHaveProperty('results');
    expect(item.research).not.toHaveProperty('ignored');
    await saveSearch(owner, input);
    expect(await loadSearches(owner)).toEqual([item]);
    expect(await removeSearch(owner, item.id)).toEqual([]);
    expect(preferences.colors.water).toBe('blue');
});

test('a keyword and a filter with the same text are distinct searches', async () => {
    await saveSearch(owner, { query: 'Favorites' });
    await saveSearch(owner, { favorites: true });
    expect(await loadSearches(owner)).toHaveLength(2);
});

test('history keeps only distinct project IDs and bounds the list', async () => {
    preferences.workspaceRecent = [3, 2, 'bad', 1];
    await Promise.all([rememberProject(owner, 8), rememberProject(owner, 3)]);
    expect(preferences.workspaceRecent).toEqual([3, 8, 2, 1]);
    for (let i = 10; i <= 22; i++) await rememberProject(owner, i);
    expect(preferences.workspaceRecent).toHaveLength(12);
    expect(preferences.workspaceRecent[0]).toBe(22);
});

test('no recent history is written after a session change', async () => {
    getSessionToken.mockReturnValueOnce('original').mockReturnValue('changed');
    await rememberProject(owner, 5);
    expect(saveUserPreferences).not.toHaveBeenCalled();
});
