import { makeSpatialArea } from './spatialSearch';

const ID = 'atlas-project-heatmap';
const colors = [
    [0.04, '#3966ac'], [0.23, '#0faba5'], [0.48, '#f7dc72'],
    [0.72, '#ef843d'], [1, '#ac2545'],
];
export const HEATMAP_GRADIENT = 'linear-gradient(to right, ' +
    colors.map(([stop, color]) => color + ' ' + stop * 100 + '%').join(', ') + ')';

function coordinate(lng, lat) {
    const number = v => typeof v === 'string' && v.trim() ? Number(v) : v;
    const x = number(lng), y = number(lat);
    return Number.isFinite(x) && Math.abs(x) <= 180 && Number.isFinite(y) && Math.abs(y) <= 90
        ? [x, y] : null;
}

// The editor stores a mean of the vertices. For older records without a
// center, use the largest independent ring rather than joining separate sites.
// Reuse the search geometry's ring closure and antimeridian unwrapping.
function footprintCenter(vertices) {
    const rings = new Map();
    for (const vertex of vertices) {
        const index = vertex?.ring ?? 0;
        if (!rings.has(index)) rings.set(index, []);
        rings.get(index).push(coordinate(vertex?.lng, vertex?.lat));
    }
    let largest = 0;
    let center = null;
    for (const points of rings.values()) {
        const area = makeSpatialArea('layer', '', { type: 'Polygon', coordinates: [points] });
        if (!area) continue;
        const ring = area.geometry.coordinates[0];
        const [x0, y0] = ring[0];
        let sum = 0, cx = 0, cy = 0;
        // Translate to the first vertex to preserve precision for small plots.
        for (let i = 1; i < ring.length - 1; i++) {
            const x = ring[i][0] - x0, y = ring[i][1] - y0;
            const u = ring[i + 1][0] - x0, v = ring[i + 1][1] - y0;
            const cross = x * v - u * y;
            sum += cross;
            cx += (x + u) * cross;
            cy += (y + v) * cross;
        }
        if (Math.abs(sum) <= largest) continue;
        const lng = x0 + cx / (3 * sum);
        const candidate = coordinate((lng + 540) % 360 - 180, y0 + cy / (3 * sum));
        if (candidate) {
            largest = Math.abs(sum);
            center = candidate;
        }
    }
    return center;
}

function projectSites(card) {
    const vertices = Array.isArray(card.polygon_vertices) ? card.polygon_vertices : [];
    if (card.location_type === 'multipoint' && vertices.length) {
        return vertices.map(v => coordinate(v?.lng, v?.lat)).filter(Boolean);
    }
    let center = coordinate(card.longitude, card.latitude);
    if (card.location_type === 'polygon' || card.location_type === 'image') {
        // A plain mean of 179° and −179° incorrectly lands at Greenwich.
        const wraps = vertices.some((v, i) => Math.abs(v?.lng - vertices[i - 1]?.lng) > 180);
        if (!center || (wraps && Math.abs(center[0]) < 90)) {
            center = footprintCenter(vertices) || center;
        }
    }
    return center ? [center] : [];
}

export function heatmapData(cards) {
    const features = [];
    const seen = new Set();
    for (const card of cards || []) {
        if (card?.cardID == null || seen.has(String(card.cardID))) continue;
        const sites = projectSites(card);
        if (!sites.length) continue;
        seen.add(String(card.cardID));
        const weight = 1 / sites.length;
        for (const coordinates of sites) {
            features.push({ type: 'Feature', properties: { weight }, geometry: { type: 'Point', coordinates } });
        }
    }
    return { type: 'FeatureCollection', features };
}

function heatmapLayer() {
    return {
        id: ID, type: 'heatmap', source: ID,
        paint: {
            'heatmap-weight': ['get', 'weight'],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 16, 6, 42, 12, 65, 19, 90],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 0.36, 6, 0.75, 14, 0.95],
            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
                0, 'rgba(57,102,172,0)', ...colors.flat()],
            'heatmap-opacity': 0.82,
        },
    };
}

export function createProjectHeatmap(map) {
    let data = null;
    let source = null;
    let disposed = false;

    function clear() {
        if (!source) return;
        if (map.getLayer(ID)) map.removeLayer(ID);
        if (map.getSource(ID)) map.removeSource(ID);
        source = null;
    }

    function attach() {
        if (disposed || !data) return;
        if (map.getSource(ID)) map.getSource(ID).setData(data);
        else map.addSource(ID, { type: 'geojson', data });
        source = map.getSource(ID);
        if (!map.getLayer(ID)) {
            const labels = map.getStyle?.()?.layers?.find(layer => layer.type === 'symbol');
            map.addLayer(heatmapLayer(), labels?.id);
        }
    }

    function onIdle() {
        // A style diff can remove custom sources without firing style.load.
        // Also handle first activation while the initial tiles are loading.
        if (data && (!source || map.getSource(ID) !== source || !map.getLayer(ID))) attach();
    }

    function onRemove() {
        source = null;
        destroy();
    }

    function destroy() {
        if (disposed) return;
        disposed = true;
        data = null;
        map.off('remove', onRemove);
        map.off('style.load', attach);
        map.off('idle', onIdle);
        clear();
    }

    map.on('remove', onRemove);
    map.on('style.load', attach);
    map.on('idle', onIdle);

    return {
        update(cards) {
            if (disposed) return;
            const next = cards?.length ? heatmapData(cards) : null;
            data = next?.features.length ? next : null;
            if (!data) {
                clear();
                return;
            }
            // isStyleLoaded() can be false during a source refresh. Keep
            // updates flowing to the current source while its tiles load.
            if (source && map.getSource(ID) === source) source.setData(data);
            else {
                source = null;
                if (map.isStyleLoaded()) attach();
            }
        },
        destroy,
    };
}
