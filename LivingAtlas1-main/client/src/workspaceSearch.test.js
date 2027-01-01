import { loadSearches, rememberProject, removeSearch, saveSearch } from './workspaceSearch';
import { getSessionToken } from './authSession';
import { makeRadiusArea } from './spatialSearch';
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

test('saved areas omit project records and layer properties and keep distinct shapes with identical labels', async () => {
    const area = makeRadiusArea('Study', [-117, 46], 1);
    const record = await saveSearch(owner, { area: { ...area, properties: { source: 'private' } }, inView: true, query: 'river' });
    expect(preferences.workspaceSearches[0].area).toEqual({ kind: 'radius', label: 'Study', center: [-117, 46], radiusKm: 1 });
    expect(record.inView).toBe(false);
    expect(await loadSearches(owner)).toEqual([record]);
    const layer = { kind: 'layer', label: 'Basins', geometry: { type: 'Polygon',
        coordinates: [[[-117, 46], [-117, 47], [-116, 47], [-117, 46]]], properties: { source: 'private' } } };
    await saveSearch(owner, { area: layer, results: [7] });
    await saveSearch(owner, { area: { ...area, radiusKm: 2 }, query: 'river' });
    await saveSearch(owner, { area, query: 'river' });
    expect(JSON.stringify(preferences)).not.toMatch(/private|results/);
    expect(await loadSearches(owner)).toHaveLength(3);
    preferences.workspaceSearches.push({ id: 'invalid', query: 'river', area: { kind: 'layer' } });
    expect(await loadSearches(owner)).toHaveLength(3);
    await expect(saveSearch(owner, { area: { kind: 'radius' }, query: 'river' })).rejects.toThrow('Invalid');
});

test('stores timeline and group criteria without aggregate counts or project details', async () => {
    const timeline = { from: 2020, to: 2022, includeUndated: true };
    const group = { field: 'organization', label: 'Stream Lab' };
    const entry = await saveSearch(owner, { timeline: { ...timeline, results: [99] }, group: { ...group, count: 5 } });
    expect(entry).toMatchObject({ timeline, group });
    expect(entry.label).toContain('Timeline · 2020–2022 + undated');
    expect(entry.label).toContain('Organization · Stream Lab');
    expect(preferences.workspaceSearches[0].timeline).toEqual(timeline);
    expect(preferences.workspaceSearches[0].group).toEqual(group);
    preferences.workspaceSearches.push({ id: 'damaged', query: 'river', timeline: { from: 0, to: 2024 } });
    expect(await loadSearches(owner)).toEqual([entry]);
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
