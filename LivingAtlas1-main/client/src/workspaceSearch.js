import { fetchUserPreferences, saveUserPreferences } from './userPreferencesApi';
import { RESEARCH_SEARCH_FIELDS, researchChips } from './projectFilters';
import { getSessionToken } from './authSession';
import { normalizeSpatialArea } from './spatialSearch';
import { groupLabel, normalizeGroup, normalizeTimeline, timelineLabel } from './researchAnalytics';

const criteria = [...RESEARCH_SEARCH_FIELDS.map(f => f.key), 'start_year', 'end_year', 'status', 'data_availability'];
const text = value => typeof value === 'string' ? value.trim() : '';

function searchRecord(raw) {
    const query = text(raw?.query);
    const category = text(raw?.category);
    const tags = Array.isArray(raw?.tags) ? raw.tags.map(text).filter(Boolean) : [];
    const favorites = raw?.favorites === true;
    const area = raw?.area == null ? null : normalizeSpatialArea(raw.area);
    const timeline = normalizeTimeline(raw?.timeline);
    const group = normalizeGroup(raw?.group);
    // Never silently turn a damaged spatial search into a worldwide query.
    if ((raw?.area != null && !area) || (raw?.timeline != null && !timeline) || (raw?.group != null && !group)) return null;
    const inView = !area && raw?.inView === true;
    const research = {};
    for (const key of criteria) {
        const value = text(raw?.research?.[key]);
        if (value) research[key] = value;
    }
    const label = [area && 'Area · ' + area.label, query, category && 'Category: ' + category, ...tags.map(t => '#' + t), ...researchChips(research).map(chip => chip.label),
        favorites && 'Favorites', inView && 'In current map view', timeline && timelineLabel(timeline),
        group && groupLabel(group)].filter(Boolean).join(' · ');
    return { id: text(raw?.id), label, query, category, tags, research, favorites, inView,
        ...(area && { area }), ...(timeline && { timeline }), ...(group && { group }) };
}

function storeSearches(email, searches) {
    // Keep the exact boundary without feature attributes, source URLs or
    // project records. Circles are reconstructed from the centre and distance.
    const workspaceSearches = searches.map(item => {
        if (item.area?.kind !== 'radius') return item;
        const { kind, label, center, radiusKm } = item.area;
        return { ...item, area: { kind, label, center, radiusKm } };
    });
    return saveUserPreferences(email, { workspaceSearches });
}

export async function loadSearches(email) {
    const { workspaceSearches } = await fetchUserPreferences(email);
    return Array.isArray(workspaceSearches) ? workspaceSearches.map(searchRecord).filter(item => item?.id && item.label) : [];
}

export async function saveSearch(email, input) {
    const item = searchRecord(input);
    if (!item?.label) throw new Error('Invalid search criteria');
    const existing = await loadSearches(email);
    const match = existing.find(other => JSON.stringify({ ...other, id: '' }) === JSON.stringify(item));
    if (match) return match;
    item.id = crypto.randomUUID();
    await storeSearches(email, [item, ...existing]);
    return item;
}

export async function removeSearch(email, id) {
    const remaining = (await loadSearches(email)).filter(row => row.id !== id);
    await storeSearches(email, remaining);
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
