import { clearProjectDraft, readProjectDraft } from './projectDraft';

const storageKey = 'livingAtlasSession';
export const SESSION_EXPIRED_EVENT = 'atlas:session-expired';

export function storeSession(email, token) {
    if (!readProjectDraft(email)) clearProjectDraft();
    sessionStorage.setItem(storageKey, JSON.stringify({ email, token }));
}

export function getSessionToken(requireEmailMatch = true) {
    try {
        const session = JSON.parse(sessionStorage.getItem(storageKey));
        if (!session || (requireEmailMatch && session.email !== localStorage.getItem('email'))) return null;
        return session.token;
    } catch {
        return null;
    }
}

export function clearSession() {
    clearProjectDraft();
    sessionStorage.removeItem(storageKey);
}
