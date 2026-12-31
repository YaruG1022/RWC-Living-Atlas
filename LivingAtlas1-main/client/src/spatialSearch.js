// All public coordinates use GeoJSON order [longitude, latitude]. Search shapes
// keep only geometry, never uploaded layer properties or cached project records.
const labels = {
    watershed: 'Watershed', layer: 'Custom layer', polygon: 'Drawn polygon',
    rectangle: 'Drawn rectangle', radius: 'Radius',
};
const EPS = 1e-10;
const RAD = Math.PI / 180;
const EARTH_KM = 6371.0088;
const near = (x, origin) => x + 360 * Math.round((origin - x) / 360);
const valid = (p, limit = 180) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
    && Math.abs(p[0]) <= limit && Math.abs(p[1]) <= 90;
const nameFor = (kind, value) => (typeof value === 'string' && value.trim().slice(0, 140)) || labels[kind];

function bounds(points) {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const [x, y] of points) {
        west = Math.min(west, x);
        east = Math.max(east, x);
        south = Math.min(south, y);
        north = Math.max(north, y);
    }
    return { west, east, south, north, center: (west + east) / 2 };
}

function side(a, b, point) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const cross = dx * (point[1] - a[1]) - dy * (point[0] - a[0]);
    return Math.abs(cross) <= EPS * (Math.abs(dx) + Math.abs(dy)) ? 0 : Math.sign(cross);
}

const between = (x, a, b) => x >= Math.min(a, b) - EPS && x <= Math.max(a, b) + EPS;

function touches(a, b, c, d) {
    for (const i of [0, 1]) {
        if (Math.max(a[i], b[i]) < Math.min(c[i], d[i]) - EPS ||
            Math.max(c[i], d[i]) < Math.min(a[i], b[i]) - EPS) return false;
    }
    return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
}

// Treat each edge as taking the short way across the antimeridian. The drawn
// outline, fitBounds and the matcher must all use the same world copy.
function closeRing(raw, origin, restoring = false) {
    if (!Array.isArray(raw) || raw.length < 3) return null;
    const ring = [];
    for (const p of raw) {
        const last = ring[ring.length - 1];
        // Only the continuation of a known ring or multipolygon may contain
        // the unwrapped longitude we previously wrote to saved searches.
        if (!valid(p, restoring && (last || origin != null) ? 540 : 180)) return null;
        const x = near(p[0], last?.[0] ?? origin ?? p[0]);
        if (Math.abs(p[0]) > 180 && x !== p[0]) return null;
        if (!last || x !== last[0] || p[1] !== last[1]) ring.push([x, p[1]]);
    }
    const last = ring[ring.length - 1];
    if (Math.abs(last[0] - ring[0][0]) > 180) return null;
    if (last[0] !== ring[0][0] || last[1] !== ring[0][1]) ring.push(ring[0]);
    if (ring.length < 4 || !ring.some(p => side(ring[0], ring[1], p))) return null;
    return ring;
}

function simple(ring) {
    const edges = ring.slice(1).map((end, i) => ({
        i, west: Math.min(ring[i][0], end[0]), east: Math.max(ring[i][0], end[0]),
    })).sort((a, b) => a.west - b.west);
    for (let a = 0; a < edges.length; a++) {
        const { i, east } = edges[a];
        for (let b = a + 1; b < edges.length && edges[b].west <= east + EPS; b++) {
            const j = edges[b].i;
            if (Math.abs(i - j) === 1 || Math.abs(i - j) === edges.length - 1) continue;
            if (touches(ring[i], ring[i + 1], ring[j], ring[j + 1])) return false;
        }
    }
    return true;
}

function polygonArea(kind, label, data, restoring) {
    if (!['rectangle', 'polygon', 'watershed', 'layer'].includes(kind)) return null;
    const parts = [];
    let origin;
    const drawn = kind === 'rectangle' || kind === 'polygon';
    function collect(item, depth = 0) {
        if (depth > 16 || !item) return false;
        const many = children => Array.isArray(children) && children.every(child => collect(child, depth + 1));
        switch (item.type) {
            case 'FeatureCollection': return many(item.features);
            case 'GeometryCollection': return many(item.geometries);
            case 'Feature': return item.geometry === null || collect(item.geometry, depth + 1);
            case 'MultiPolygon':
                return Array.isArray(item.coordinates) && item.coordinates.length > 0 &&
                    item.coordinates.every(coordinates => collect({ type: 'Polygon', coordinates }, depth + 1));
            case 'Polygon': {
                if (!Array.isArray(item.coordinates) || !item.coordinates.length) return false;
                const polygon = [];
                for (const raw of item.coordinates) {
                    const ring = closeRing(raw, polygon[0]?.[0][0] ?? origin, restoring);
                    if (!ring || (drawn && !simple(ring))) return false;
                    if (origin == null) origin = ring[0][0];
                    polygon.push(ring);
                }
                parts.push(polygon);
                return true;
            }
            default: return ['Point', 'MultiPoint', 'LineString', 'MultiLineString'].includes(item.type);
        }
    }
    if (!collect(data) || !parts.length) return null;
    const geometry = parts.length === 1
        ? { type: 'Polygon', coordinates: parts[0] }
        : { type: 'MultiPolygon', coordinates: parts };
    return { kind, label: nameFor(kind, label), geometry };
}

export function makeSpatialArea(kind, label, geojson) {
    return polygonArea(kind, label, geojson, false);
}

export function makeRadiusArea(label, center, radiusKm) {
    if (!valid(center) || !Number.isFinite(radiusKm) || radiusKm < 0.001 || radiusKm > 1000) return null;
    const [lng, lat] = center;
    const angular = radiusKm / EARTH_KM;
    if (Math.abs(lat) * RAD + angular >= Math.PI / 2) return null;
    const phi = lat * RAD;
    const ring = [];
    for (let index = 0; index < 128; index++) {
        const bearing = -2 * Math.PI * index / 128;
        const y = Math.asin(Math.sin(phi) * Math.cos(angular)
            + Math.cos(phi) * Math.sin(angular) * Math.cos(bearing));
        const dx = Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(phi),
            Math.cos(angular) - Math.sin(phi) * Math.sin(y));
        ring.push([lng + dx / RAD, y / RAD]);
    }
    ring.push(ring[0]);
    return { kind: 'radius', label: nameFor('radius', label), center: [lng, lat], radiusKm,
        geometry: { type: 'Polygon', coordinates: [ring] } };
}

export function normalizeSpatialArea(area) {
    if (area?.kind === 'radius') return makeRadiusArea(area.label, area.center, area.radiusKm);
    if (!['Polygon', 'MultiPolygon'].includes(area?.geometry?.type)) return null;
    return polygonArea(area.kind, area.label, area.geometry, true);
}

const polygons = geometry => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

export function areaBounds(area) {
    if (!area?.geometry) return null;
    if (area.kind === 'radius') {
        const [x, y] = area.center;
        const dy = area.radiusKm / EARTH_KM;
        const dx = Math.asin(Math.sin(dy) / Math.cos(y * RAD)) / RAD;
        return [[x - dx, y - dy / RAD], [x + dx, y + dy / RAD]];
    }
    const { west, south, east, north } = bounds(polygons(area.geometry).flatMap(part => part[0]));
    return [[west, south], [east, north]];
}

// Even-odd winding excludes interior holes. Their boundaries still touch.
function inside(point, edges) {
    const [x, y] = point;
    let hit = false;
    for (const [a, b] of edges) {
        if (!between(y, a[1], b[1])) continue;
        const direction = side(a, b, point);
        if (!direction && between(x, a[0], b[0])) return true;
        if ((a[1] > y) !== (b[1] > y) && (direction > 0) === (b[1] > a[1])) hit = !hit;
    }
    return hit;
}

const ringEdges = ring => ring.slice(1).map((b, i) => [ring[i], b]);

// Index watershed boundaries once by latitude. A point only scans edges in
// its own band. For polygons check crossed edges and containment in BOTH
// directions (e.g. a large project that encloses the whole search area).
function prepare(rings) {
    const box = bounds(rings[0]);
    const count = Math.min(256, Math.ceil(Math.sqrt(rings[0].length)));
    const bands = Array.from({ length: count }, () => []);
    const band = y => Math.min(count - 1, Math.max(0, Math.floor((y - box.south) / (box.north - box.south) * count)));
    for (const ring of rings) {
        for (let i = 1; i < ring.length; i++) {
            const a = ring[i - 1], b = ring[i];
            const first = band(Math.min(a[1], b[1]) - EPS), last = band(Math.max(a[1], b[1]) + EPS);
            const edge = [a, b];
            for (let j = first; j <= last; j++) bands[j].push(edge);
        }
    }
    function contains(point) {
        const x = near(point[0], box.center), y = point[1];
        if (!between(x, box.west, box.east) || !between(y, box.south, box.north)) return false;
        return inside([x, y], bands[band(y)]);
    }
    function overlaps(ring, extent) {
        const shift = near(extent.center, box.center) - extent.center;
        if (extent.south > box.north + EPS || extent.north < box.south - EPS ||
            extent.west + shift > box.east + EPS || extent.east + shift < box.west - EPS) return false;
        if (contains(ring[0])) return true;
        const aligned = shift ? ring.map(([x, y]) => [x + shift, y]) : ring;
        for (let i = 1; i < aligned.length; i++) {
            const a = aligned[i - 1], b = aligned[i];
            const first = band(Math.min(a[1], b[1])), last = band(Math.max(a[1], b[1]));
            for (let j = first; j <= last; j++) {
                if (bands[j].some(([c, d]) => touches(a, b, c, d))) return true;
            }
        }
        return inside(rings[0][0], ringEdges(aligned));
    }
    return { contains, overlaps };
}

// The map draws a sampled circle, but inclusion uses the requested spherical
// distance, even for an edge tangent between two outline vertices.
function prepareRadius(area) {
    const [[west, south], [east, north]] = areaBounds(area);
    const [lng, lat] = area.center;
    const limit = Math.sin(area.radiusKm / EARTH_KM / 2) ** 2 * (1 + 1e-9);
    const haversine = (x, y) => Math.sin((y - lat) * RAD / 2) ** 2
        + Math.cos(lat * RAD) * Math.cos(y * RAD) * Math.sin((x - lng) * RAD / 2) ** 2;
    const contains = point => haversine(...point) <= limit;
    function overlaps(ring, extent) {
        const offset = near(extent.center, lng) - extent.center;
        if (extent.north < south - EPS || extent.south > north + EPS ||
            extent.east + offset < west - EPS || extent.west + offset > east + EPS) return false;
        if (ring.some(contains) || inside([lng - offset, lat], ringEdges(ring))) return true;
        for (let i = 1; i < ring.length; i++) {
            const [x, y] = ring[i - 1], [u, v] = ring[i];
            if (Math.max(y, v) < south - EPS || Math.min(y, v) > north + EPS ||
                Math.max(x, u) + offset < west - EPS || Math.min(x, u) + offset > east + EPS) continue;
            // Minimize distance along the straight GeoJSON segment. This
            // also covers crossings with both endpoints outside the circle.
            const distance = t => haversine(x + (u - x) * t, y + (v - y) * t);
            let start = 0, end = 1;
            for (let step = 0; step < 72; step++) {
                const third = (end - start) / 3;
                const a = distance(start + third), b = distance(end - third);
                if (Math.min(a, b) <= limit) return true;
                if (a < b) end -= third;
                else start += third;
            }
        }
        return false;
    }
    return { contains, overlaps };
}

function coordinate(lng, lat) {
    const number = value => typeof value === 'string' && value.trim() ? Number(value) : value;
    const point = [number(lng), number(lat)];
    return valid(point) ? point : null;
}

export function spatialMatcher(area) {
    if (!area) return () => true;
    const parts = area.kind === 'radius' ? [prepareRadius(area)] : polygons(area.geometry).map(prepare);
    const contains = point => Boolean(point && parts.some(part => part.contains(point)));
    return card => {
        if (!card) return false;
        const vertices = Array.isArray(card.polygon_vertices) ? card.polygon_vertices : [];
        if (card.location_type === 'multipoint') return vertices.some(v => contains(coordinate(v?.lng, v?.lat)));
        if (!['polygon', 'image'].includes(card.location_type)) return contains(coordinate(card.longitude, card.latitude));

        // In Atlas the ring field numbers independent project polygons. It
        // does not encode GeoJSON holes. Never join two sites across the gap.
        const groups = new Map();
        for (const vertex of vertices) {
            const id = vertex?.ring ?? 0;
            if (!groups.has(id)) groups.set(id, []);
            groups.get(id).push(coordinate(vertex?.lng, vertex?.lat));
        }
        for (const points of groups.values()) {
            const ring = closeRing(points);
            if (!ring || (card.location_type === 'image' && ring.length < 5)) continue;
            const extent = bounds(ring);
            if (parts.some(part => part.overlaps(ring, extent))) return true;
        }
        return false;
    };
}
