import api from './api';
import { getSessionToken } from './authSession';
import { fetchUserPreferences, saveUserPreferences } from './userPreferencesApi';

function validIds(ids) {
    return Array.isArray(ids) && ids.length >= 2 && ids.length <= 4 &&
        new Set(ids).size === ids.length && [...ids].every(id => Number.isSafeInteger(id) && id > 0);
}

function guardSession(signal, email) {
    const session = getSessionToken();
    return () => {
        if (signal?.aborted || getSessionToken() !== session ||
            (email !== undefined && (!session || !email || localStorage.getItem('email') !== email))) {
            throw new DOMException('Comparison request cancelled.', 'AbortError');
        }
    };
}

// Every open, map action and export goes through the existing visibility check.
// A guest signing in mid-request invalidates the result just like a logout.
export async function fetchComparison(ids, signal) {
    if (!validIds(ids)) throw new Error('Select 2 to 4 different projects.');
    const check = guardSession(signal);
    check();
    const requested = [...ids];
    const results = await Promise.all(requested.map(async id => {
        try {
            const { data } = await api.get('/card/' + id, { signal, skipRetry: true });
            return data?.cardID === id ? data : null;
        } catch (error) {
            check();
            if ([401, 403, 404].includes(error.response?.status)) return null;
            throw error;
        }
    }));
    check();
    return {
        cards: results.filter(Boolean),
        unavailableIds: requested.filter((id, index) => !results[index]),
    };
}

const setKey = ids => [...ids].sort((a, b) => a - b).join(',');

async function readSets(email, check) {
    check();
    const { workspaceComparisons } = await fetchUserPreferences(email);
    check();
    if (!Array.isArray(workspaceComparisons)) return [];
    const keys = new Set();
    const seen = new Set();
    const sets = [];
    for (const item of workspaceComparisons) {
        const id = typeof item?.id === 'string' ? item.id.trim() : '';
        if (!id || seen.has(id) || !validIds(item.projectIds)) continue;
        const key = setKey(item.projectIds);
        if (keys.has(key)) continue;
        keys.add(key);
        seen.add(id);
        sets.push({ id, projectIds: [...item.projectIds] });
    }
    return sets;
}

export async function loadComparisons(email) {
    return readSets(email, guardSession(null, email ?? ''));
}

// The preferences API replaces one top-level array. Serialize this tab's
// edits and read the latest list before each write, even after a failed edit.
let pending = Promise.resolve();
function updateSets(email, edit) {
    const check = guardSession(null, email ?? '');
    const operation = pending.then(async () => {
        const previous = await readSets(email, check);
        check();
        const next = edit(previous);
        if (next !== previous) {
            await saveUserPreferences(email, { workspaceComparisons: next });
            check();
        }
        return next;
    });
    pending = operation.catch(() => {});
    return operation;
}

export async function saveComparison(email, ids) {
    if (!validIds(ids)) throw new Error('Select 2 to 4 different projects.');
    const projectIds = [...ids];
    const key = setKey(projectIds);
    return updateSets(email, previous => previous.some(item => setKey(item.projectIds) === key)
        ? previous : [{ id: crypto.randomUUID(), projectIds }, ...previous]);
}

export async function removeComparison(email, id) {
    return updateSets(email, previous => previous.some(item => item.id === id)
        ? previous.filter(item => item.id !== id) : previous);
}
