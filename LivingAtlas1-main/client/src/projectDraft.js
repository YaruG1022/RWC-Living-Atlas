import { researchDraft } from './projectResearch';

// Keep the original key for unsaved projects. Each account draft gets its
// own recovery slot so opening another project never overwrites local edits.
const storageKey = 'livingAtlasProjectDraft.v1';
export const validDraftId = id => typeof id === 'string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const keyFor = id => id ? storageKey + '.' + id : storageKey;

export const emptyProject = email => ({
    name: '', contact_email: email || '', title: '', category: '', description: '',
    funding: '', org: '', link: '', tags: '', latitude: '', longitude: '', is_public: true, team_only: false,
});

export function restoreDraft(draft, email, id) {
    try {
        if (!email || !draft || draft.owner !== email || (draft.id || '') !== (id || '')) return null;
        if (id && !(validDraftId(id) && Number.isSafeInteger(draft.version) && draft.version > 0)) return null;
        const defaults = emptyProject(email);
        // Drafts from the original single-tab editor predate team visibility.
        if (draft.formData.team_only === undefined) draft.formData.team_only = false;
        if (!Object.keys(defaults).every(key => typeof draft.formData[key] === typeof defaults[key]) ||
            (draft.formData.is_public && draft.formData.team_only) ||
            !['point', 'polygon', 'image'].includes(draft.locationType) ||
            typeof draft.tagInput !== 'string' ||
            !draft.links.length || !draft.links.every(link => typeof link.url === 'string' && typeof link.text === 'string') ||
            ![draft.multiPoints, draft.polygonVertices].every(points => points.every(p =>
                Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))) ||
            ![draft.arcgis, draft.custom].every(items => items.every(item =>
                typeof item.service_key === 'string' && typeof item.display_name === 'string'))) return null;
        // Only restore form fields understood by the current client.
        draft.formData = Object.fromEntries(Object.keys(defaults).map(key => [key, draft.formData[key]]));
        draft.research = researchDraft(draft.research);
        return draft;
    } catch {
        return null;
    }
}

export function readProjectDraft(email, id) {
    try {
        return restoreDraft(JSON.parse(sessionStorage.getItem(keyFor(id))), email, id);
    } catch {
        return null;
    }
}

export function tabDrafts(email) {
    try {
        return Object.keys(sessionStorage)
            .filter(key => key === storageKey || key.startsWith(storageKey + '.'))
            .map(key => readProjectDraft(email, key.slice(storageKey.length + 1)))
            .filter(Boolean);
    } catch {
        return [];
    }
}

export function clearProjectDraft(email, id) {
    try {
        if (!email) {
            // Sign-out and account changes must also clear every recovery slot.
            Object.keys(sessionStorage).filter(key => key === storageKey || key.startsWith(storageKey + '.'))
                .forEach(key => sessionStorage.removeItem(key));
        } else if (readProjectDraft(email, id)) {
            sessionStorage.removeItem(keyFor(id));
        }
        return true;
    } catch {
        return false;
    }
}

const projectLayer = ({ service_key, layer_id, sublayer_index, display_name, item_type, state_code, folder_name }) =>
    ({ service_key, layer_id, sublayer_index, display_name, item_type, state_code, folder_name });

const temporaryFile = value => /^\s*(?:#pending-file-|blob:|data:|file:)/i.test(value);

export function makeProjectDraft({
    email, id, version, formData, research, tagInput, links, locationType, multiPoints, polygonVertices, polygonFillColor,
    polygonLineStyle, pendingArcgisItems, pendingCustomLayerItems, needsFiles,
}) {
    const defaults = emptyProject(email);
    const details = researchDraft(research);
    if (!id && !Object.keys(defaults).some(key => defaults[key] !== formData[key]) && !Object.keys(details).length && !tagInput &&
        !links.some(link => link.url || link.text) && locationType === 'point' && !multiPoints.length &&
        !pendingArcgisItems.length && !pendingCustomLayerItems.length && !needsFiles) return null;

    let description = formData.description;
    if (/(?:#pending-file-|blob:|data:|file:)/i.test(description)) {
        const doc = new DOMParser().parseFromString(description, 'text/html');
        doc.querySelectorAll('[href], [src]').forEach(element => {
            if (!temporaryFile(element.getAttribute('href')) && !temporaryFile(element.getAttribute('src'))) return;
            element.replaceWith(temporaryFile(element.textContent) ? '' : element.textContent);
            needsFiles = true;
        });
        description = doc.body.innerHTML;
    }
    const portableLinks = links.map(({ url, text }) => {
        if (!temporaryFile(url)) return { url, text };
        needsFiles = true;
        return { url: '', text: temporaryFile(text) ? '' : text };
    });
    return {
        owner: email, id, version,
        formData: { ...Object.fromEntries(Object.keys(defaults).map(key => [key, formData[key]])), description },
        research: details,
        tagInput, links: portableLinks, locationType, polygonFillColor, polygonLineStyle, needsFiles,
        multiPoints: multiPoints.map(({ lat, lng, icon, color, opacity }) => ({ lat, lng, icon, color, opacity })),
        polygonVertices: locationType === 'polygon' ? polygonVertices.map(
            ({ lat, lng, ring, fillColor, fillOpacity, lineStyle }) => ({ lat, lng, ring, fillColor, fillOpacity, lineStyle })
        ) : [],
        arcgis: pendingArcgisItems.map(projectLayer),
        custom: pendingCustomLayerItems.map(projectLayer),
    };
}

export function saveProjectDraft(draft) {
    if (!draft?.owner) return false;
    try {
        const snapshot = JSON.stringify(draft);
        // Bound large watershed geometries; leave the previous save intact on failure.
        if (snapshot.length > 1000000) return false;
        sessionStorage.setItem(keyFor(draft.id), snapshot);
        return true;
    } catch {
        return false;
    }
}
