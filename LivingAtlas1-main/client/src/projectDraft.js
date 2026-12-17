import { researchDraft } from './projectResearch';

// One draft per signed-in tab. Never carry over authentication, previews,
// file handles, layer data or the editor's temporary file references.
const storageKey = 'livingAtlasProjectDraft.v1';

export const emptyProject = email => ({
    name: '', contact_email: email || '', title: '', category: '', description: '',
    funding: '', org: '', link: '', tags: '', latitude: '', longitude: '', is_public: true,
});

export function readProjectDraft(email) {
    if (!email) return null;
    try {
        const draft = JSON.parse(sessionStorage.getItem(storageKey));
        if (!draft || draft.owner !== email) return null;
        const defaults = emptyProject(email);
        if (!Object.keys(defaults).every(key => typeof draft.formData[key] === typeof defaults[key]) ||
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

export function clearProjectDraft(email) {
    try {
        if (!email || readProjectDraft(email)) sessionStorage.removeItem(storageKey);
        return true;
    } catch {
        return false;
    }
}

const projectLayer = ({ service_key, layer_id, sublayer_index, display_name, item_type, state_code, folder_name }) =>
    ({ service_key, layer_id, sublayer_index, display_name, item_type, state_code, folder_name });

export function makeProjectDraft({
    email, formData, research, tagInput, links, locationType, multiPoints, polygonVertices, polygonFillColor,
    polygonLineStyle, pendingArcgisItems, pendingCustomLayerItems, needsFiles,
}) {
    const defaults = emptyProject(email);
    const details = researchDraft(research);
    if (!Object.keys(defaults).some(key => defaults[key] !== formData[key]) && !Object.keys(details).length && !tagInput &&
        !links.some(link => link.url || link.text) && locationType === 'point' && !multiPoints.length &&
        !pendingArcgisItems.length && !pendingCustomLayerItems.length && !needsFiles) return null;

    let description = formData.description;
    if (description.includes('#pending-file-')) {
        const doc = new DOMParser().parseFromString(description, 'text/html');
        doc.querySelectorAll('a[href^="#pending-file-"]').forEach(link => link.replaceWith(link.textContent));
        description = doc.body.innerHTML;
        needsFiles = true;
    }
    return {
        owner: email,
        formData: { ...formData, description },
        research: details,
        tagInput, links, locationType, polygonFillColor, polygonLineStyle, needsFiles,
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
        sessionStorage.setItem(storageKey, snapshot);
        return true;
    } catch {
        return false;
    }
}
