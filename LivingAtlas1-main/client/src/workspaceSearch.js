import { fetchUserPreferences, saveUserPreferences } from './userPreferencesApi';
import { RESEARCH_SEARCH_FIELDS, researchChips } from './projectFilters';
import { getSessionToken } from './authSession';

const criteria = [...RESEARCH_SEARCH_FIELDS.map(f => f.key), 'start_year', 'end_year', 'status', 'data_availability'];
const text = value => typeof value === 'string' ? value.trim() : '';

function searchRecord(raw) {
    const query = text(raw?.query);
    const category = text(raw?.category);
    const tags = Array.isArray(raw?.tags) ? raw.tags.map(text).filter(Boolean) : [];
    const favorites = raw?.favorites === true;
    const inView = raw?.inView === true;
    const research = {};
    for (const key of criteria) {
        const value = text(raw?.research?.[key]);
        if (value) research[key] = value;
    }
    const label = [query, category && 'Category: ' + category, ...tags.map(t => '#' + t), ...researchChips(research).map(chip => chip.label),
        favorites && 'Favorites', inView && 'In current map view'].filter(Boolean).join(' · ');
    return { id: text(raw?.id), label, query, category, tags, research, favorites, inView };
}

export async function loadSearches(email) {
    const { workspaceSearches } = await fetchUserPreferences(email);
    return Array.isArray(workspaceSearches) ? workspaceSearches.map(searchRecord).filter(item => item.id && item.label) : [];
}

export async function saveSearch(email, input) {
    const item = searchRecord(input);
    if (!item.label) throw new Error('No search criteria');
    const existing = await loadSearches(email);
    const match = existing.find(other => JSON.stringify({ ...other, id: '' }) === JSON.stringify(item));
    if (match) return match;
    item.id = crypto.randomUUID();
    await saveUserPreferences(email, { workspaceSearches: [item, ...existing] });
    return item;
}

export async function removeSearch(email, id) {
    const remaining = (await loadSearches(email)).filter(row => row.id !== id);
    await saveUserPreferences(email, { workspaceSearches: remaining });
    return remaining;
}

// Serialize quick successive visits in this tab. Store only numeric IDs, never cached private details.
let recording = Promise.resolve();
export function rememberProject(email, id) {
    const session = getSessionToken();
    if (!session || !Number.isSafeInteger(id) || id < 1) return;
    recording = recording.then(async () => {
        if (getSessionToken() !== session) return;
        const { workspaceRecent } = await fetchUserPreferences(email);
        if (getSessionToken() !== session) return;
        const previous = Array.isArray(workspaceRecent) ? workspaceRecent.filter(Number.isSafeInteger) : [];
        if (previous[0] !== id) {
            const ids = Array.from(new Set([id, ...previous])).slice(0, 12);
            await saveUserPreferences(email, { workspaceRecent: ids });
        }
    }).catch(() => {}); // A preferences outage must not interrupt a project visit.
    return recording;
}
