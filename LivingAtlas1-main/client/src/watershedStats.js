import { BUILTIN_LAYERS, builtinDataUrl } from './builtinLayers';
import { areaBounds, makeSpatialArea, spatialMatcher } from './spatialSearch';

const watersheds = BUILTIN_LAYERS.find(layer => layer.codeLabel === 'HUC8');

export async function loadWatersheds(signal) {
    const response = await fetch(builtinDataUrl(watersheds.file), { signal });
    if (!response.ok) throw new Error('Could not load watershed boundaries.');
    return prepareWatersheds(await response.json());
}

// Prepare the bundled public boundaries once. Never cache a viewer’s projects
// or counts here, as the same index can outlive a search or sign-in.
export function prepareWatersheds(data) {
    const invalid = () => { throw new Error('Invalid watershed boundaries.'); };
    if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) invalid();
    const seen = new Set();
    return data.features.map(feature => {
        const { code, name } = feature?.properties || {};
        if (!/^\d{8}$/.test(code) || seen.has(code) || typeof name !== 'string' || !name.trim()) invalid();
        seen.add(code);
        const area = makeSpatialArea('watershed', name, feature.geometry);
        if (!area) invalid();
        const [[west, south], [east, north]] = areaBounds(area);
        return { code, name, area, west, south, east, north, matches: spatialMatcher(area) };
    });
}

// Reject disjoint boxes before running the exact 4A intersection test. A
// boundary or project spanning the date line needs the wrapped matcher.
function projectBounds(card) {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    function add(lng, lat) {
        const x = Number(lng), y = Number(lat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        west = Math.min(west, x);
        east = Math.max(east, x);
        south = Math.min(south, y);
        north = Math.max(north, y);
    }
    if (['multipoint', 'polygon', 'image'].includes(card.location_type)) {
        if (Array.isArray(card.polygon_vertices)) {
            for (const vertex of card.polygon_vertices) add(vertex?.lng, vertex?.lat);
        }
    } else add(card.longitude, card.latitude);
    return { west, east, south, north };
}

export function watershedStats(prepared, cards) {
    const counts = new Map();
    const seen = new Set();
    const epsilon = 1e-10;
    let outside = 0;
    for (const card of cards) {
        if (!card) continue;
        const id = card.cardID == null ? card : String(card.cardID);
        if (seen.has(id)) continue;
        seen.add(id);
        const { west, east, south, north } = projectBounds(card);
        let matched = false;
        for (const basin of prepared) {
            if (south > basin.north + epsilon || north < basin.south - epsilon) continue;
            if (east - west < 180 && basin.west > -180 && basin.east < 180 &&
                (west > basin.east + epsilon || east < basin.west - epsilon)) continue;
            if (!basin.matches(card)) continue;
            matched = true;
            const { code, name, area } = basin;
            if (!counts.has(code)) counts.set(code, { code, name, area, count: 0, open: 0 });
            const row = counts.get(code);
            row.count++;
            if (card.research?.data_availability === 'Open data') row.open++;
        }
        if (!matched) outside++;
    }
    const rows = Array.from(counts.values()).sort((a, b) =>
        b.count - a.count || a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
    return { rows, outside };
}
