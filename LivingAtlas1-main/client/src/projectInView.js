import { validCoordinate } from './representationGeometry';

// Include edges crossing the map, even when neither endpoint is visible.
function edgeTouchesBox(a, b, west, east, south, north) {
    let start = 0, end = 1;
    for (const [p, q, min, max] of [[a.x, b.x, west, east], [a.y, b.y, south, north]]) {
        if (p === q) {
            if (p < min || p > max) return false;
            continue;
        }
        const t1 = (min - p) / (q - p);
        const t2 = (max - p) / (q - p);
        start = Math.max(start, Math.min(t1, t2));
        end = Math.min(end, Math.max(t1, t2));
        if (start > end) return false;
    }
    return true;
}

function ringTouchesBox(ring, west, east, south, north) {
    if (ring.length < 3) return false;
    // If no edge crosses the map, test whether the map is inside the polygon.
    let inside = false;
    let a = ring[ring.length - 1];
    for (const b of ring) {
        if (edgeTouchesBox(a, b, west, east, south, north)) return true;
        if ((a.y > south) !== (b.y > south) && west < (b.x - a.x) * (south - a.y) / (b.y - a.y) + a.x) {
            inside = !inside;
        }
        a = b;
    }
    return inside;
}

export function projectInView(card, bounds) {
    if (!bounds?.NE || !bounds?.SW) return true;
    const { SW: { Lat: south, Lng: west }, NE: { Lat: north, Lng: right } } = bounds;
    const east = right < west ? right + 360 : right;
    const center = (west + east) / 2;
    const nearest = (lng, ref) => Number(lng) + 360 * Math.round((ref - lng) / 360);
    const visible = ({ lat, lng }) => lat >= south && lat <= north && Math.abs(nearest(lng, center) - center) <= (east - west) / 2;
    const anchor = { lat: card.latitude, lng: card.longitude };
    const points = Array.isArray(card.polygon_vertices) ? card.polygon_vertices.filter(validCoordinate) : [];
    if (!points.length || !['multipoint', 'polygon', 'image'].includes(card.location_type)) {
        return validCoordinate(anchor) && visible(anchor);
    }
    if (points.some(visible)) return true;
    if (card.location_type === 'multipoint') return false;

    const rings = new Map();
    for (const point of points) {
        const key = point.ring ?? 0;
        if (!rings.has(key)) rings.set(key, []);
        const ring = rings.get(key);
        ring.push({ x: nearest(point.lng, ring[0]?.x ?? center), y: Number(point.lat) });
    }
    return [...rings.values()].some(ring => ringTouchesBox(ring, west, east, south, north));
}
