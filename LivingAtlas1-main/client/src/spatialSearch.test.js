import { makeSpatialArea, makeRadiusArea, normalizeSpatialArea, areaBounds, spatialMatcher } from './spatialSearch';

const box = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const polygon = (...coordinates) => ({ type: 'Polygon', coordinates });
const feature = geometry => ({ type: 'Feature', properties: { private: 'discard' }, geometry });
const point = (longitude, latitude) => ({ longitude, latitude });
const shape = (location_type, coords) => ({
    location_type, longitude: 0, latitude: 0,
    polygon_vertices: coords.map(([lng, lat, ring]) => ({ lng, lat, ring })),
});
const area = makeSpatialArea('rectangle', 'Sample', polygon(box(-1, -1, 1, 1)));

test('a missing selection does not filter the results', () => {
    expect(spatialMatcher(null)({})).toBe(true);
    expect(areaBounds(null)).toBeNull();
});

test('sites include boundaries and numeric zeroes but exclude missing and invalid coordinates', () => {
    const matches = spatialMatcher(area);
    for (const site of [point(0, 0), point('-0.125', '0.6'), point(1, 0), point(1, -1)]) {
        expect(matches(site)).toBe(true);
    }
    for (const site of [point(1.01, 0), point(-1.1, -1), point(null, null), point(false, ' '),
        point('0', null), point(360, 0), point(0, NaN), null, {}]) {
        expect(matches(site)).toBe(false);
    }
});

test('multi-site projects match any actual point, never an inferred edge or project centroid', () => {
    const matches = spatialMatcher(area);
    expect(matches(shape('multipoint', [[2, 2], [0, 1], [10, 10]]))).toBe(true);
    expect(matches(shape('multipoint', [[-2, 0], [2, 0]]))).toBe(false);
    expect(matches(shape('multipoint', []))).toBe(false);
    expect(matches(shape('multipoint', [[null, null], [2, 2]]))).toBe(false);
});

test('areas intersect by edge crossing, touching and full enclosure in both directions', () => {
    const matches = spatialMatcher(area);
    expect(matches(shape('polygon', [[-3, -0.3], [3, -0.3], [3, 0.7], [-3, 0.7]]))).toBe(true);
    expect(matches(shape('polygon', box(-0.2, -0.2, 0.2, 0.2)))).toBe(true);
    expect(matches(shape('polygon', [[-3, 0], [0, 3], [-3, 3]]))).toBe(false);
    expect(matches(shape('polygon', box(1, 1, 3, 3)))).toBe(true);
    expect(matches(shape('image', box(-3, -3, 3, 3).slice(0, 4)))).toBe(true);
    expect(matches(shape('image', box(-3, 2, 3, 3)))).toBe(false);
    expect(matches(shape('image', [[0, 0], [1, 1], [0, 1]]))).toBe(false);
    expect(matches(shape('polygon', []))).toBe(false);
    expect(matches(shape('polygon', [[-3, 0], [-2, 0], [-2, 1], [2, 0, 1], [3, 0, 1], [2, 1, 1]]))).toBe(false);
    expect(matches(shape('polygon', [[-3, 0], [-2, 0], [-2, 1], [0, 0, 1], [3, 0, 1], [2, 1, 1]]))).toBe(true);
});

test('watersheds preserve all polygon parts and exclude projects entirely inside holes', () => {
    const basin = { type: 'MultiPolygon', coordinates: [
        [box(0, 0, 8, 8), box(1, 1, 5, 5).reverse()], [box(10, 10, 14, 14)],
    ] };
    const region = makeSpatialArea('watershed', 'Basin', feature(basin));
    expect(region.geometry).toEqual(basin);
    expect(areaBounds(region)).toEqual([[0, 0], [14, 14]]);
    const matches = spatialMatcher(region);
    expect(matches(point(0.5, 2))).toBe(true);
    expect(matches(point(12, 12))).toBe(true);
    expect(matches(point(9, 9))).toBe(false);
    expect(matches(point(2, 2))).toBe(false);
    expect(matches(point(1, 2))).toBe(true);
    expect(matches(shape('polygon', box(2, 2, 3, 3)))).toBe(false);
    expect(matches(shape('polygon', box(2, 2, 5, 3)))).toBe(true);
    expect(matches(shape('image', box(2, 2, 6, 3)))).toBe(true);
});

test('a mixed personal layer includes nested polygon features without storing other data', () => {
    const layer = { type: 'FeatureCollection', features: [
        feature({ type: 'Point', coordinates: [22, 12] }),
        feature({ type: 'GeometryCollection', geometries: [
            { type: 'LineString', coordinates: [[1, 2], [5, 5]] },
            polygon(box(1, 1, 2, 2)), polygon(box(3, 3, 4, 4)),
        ] }),
    ] };
    const region = makeSpatialArea('layer', '  Basins  ', layer);
    expect(region.label).toBe('Basins');
    expect(region.geometry.type).toBe('MultiPolygon');
    const restored = normalizeSpatialArea({ ...JSON.parse(JSON.stringify(region)), projectIDs: [27], email: 'test' });
    expect(restored).toEqual(region);
    expect(JSON.stringify(restored)).not.toContain('private');
    expect(spatialMatcher(region)(point(3.5, 3.5))).toBe(true);
    expect(areaBounds(region)).toEqual([[1, 1], [4, 4]]);
});

test('discards invalid geometry and refuses to silently remove a broken hole', () => {
    for (const source of [null, {}, polygon([]), polygon([[0, 0], [0, 1], [0, 2]]),
        polygon([[0, 0], [0, 1], ['1', 2]]), polygon(box(0, 0, 2, 2), [[0, 0], [1, 2]]),
        polygon(box(0, 0, 1, 92)), polygon(box(0, 0, 202, 2)),
        { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [1, 1] })] },
        { type: 'MultiPolygon', coordinates: [[], [box(0, 0, 1, 1)]] }]) {
        expect(makeSpatialArea('layer', 'Bad', source)).toBeNull();
    }
    expect(makeSpatialArea('radius', 'Radius', area.geometry)).toBeNull();
    expect(makeSpatialArea('polygon', 'Cross', polygon([[0, 0], [3, 3], [3, 0], [0, 3]]))).toBeNull();
    expect(normalizeSpatialArea({ ...area, kind: 'unknown' })).toBeNull();
    expect(normalizeSpatialArea({ ...area, geometry: null })).toBeNull();
    expect(normalizeSpatialArea({ ...area, geometry: polygon(box(380, 0, 381, 1)) })).toBeNull();
    expect(normalizeSpatialArea({ kind: 'radius', geometry: area.geometry })).toBeNull();
});

test('a concave shape is not replaced with its bounding box', () => {
    const shape = makeSpatialArea('polygon', '', polygon([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]]));
    const matches = spatialMatcher(shape);
    expect(matches(point(1.5, 1.5))).toBe(false);
    expect(matches(point(1.5, 0.4))).toBe(true);
    expect(matches(point(1, 1.5))).toBe(true);
    expect(matches(point(1, 1))).toBe(true);
});

test('dateline polygons and project edges use the same short longitude range', () => {
    const cross = makeSpatialArea('polygon', 'Crossing', polygon(box(179, -3, -179, 3)));
    expect(areaBounds(cross)).toEqual([[179, -3], [181, 3]]);
    expect(normalizeSpatialArea(cross)).toEqual(cross);
    const matches = spatialMatcher(cross);
    expect(matches(point(-179.1, 2))).toBe(true);
    expect(matches(point(179.5, 1))).toBe(true);
    expect(matches(point(0, 0))).toBe(false);
    expect(matches(shape('polygon', box(-179.8, -2, -178, 2)))).toBe(true);
    expect(spatialMatcher(area)(shape('polygon', box(-179, -1, 179, 1)))).toBe(false);
});

test('radius is in kilometres on a sphere, including high latitudes and longitude wrap', () => {
    const circle = makeRadiusArea('Sample', [179.99, 60], 10);
    expect(circle.geometry.coordinates[0][0]).toEqual(circle.geometry.coordinates[0].at(-1));
    const matches = spatialMatcher(circle);
    expect(matches(point(-179.90, 60))).toBe(true);
    expect(matches(point(179.99, 60.1))).toBe(false);
    expect(matches(point(...circle.geometry.coordinates[0][1]))).toBe(true);
    expect(matches(shape('polygon', box(-179.8, 59.5, 179, 60.8)))).toBe(true);
    expect(normalizeSpatialArea({ ...circle, geometry: area.geometry })).toEqual(circle);
    expect(normalizeSpatialArea({ kind: 'radius', label: 'Sample', center: [179.99, 60], radiusKm: 10 })).toEqual(circle);
    for (const radius of [0, -1, '10', null, Infinity, 1001]) expect(makeRadiusArea('Invalid', [0, 0], radius)).toBeNull();
    expect(makeRadiusArea('Invalid', [90, 90], 10)).toBeNull();
    expect(makeRadiusArea('Invalid', [0, -100], 20)).toBeNull();
    expect(makeRadiusArea('Invalid', ['1', 10], 20)).toBeNull();
});

test('a radius checks project edges against the true distance between sampled circle vertices', () => {
    const circle = makeRadiusArea('Sample', [0, 60], 1000);
    const matches = spatialMatcher(circle);
    const [[, south], [east, north]] = areaBounds(circle);
    expect(matches(shape('polygon', box(east, south, east + 1, north)))).toBe(true);
    expect(matches(shape('polygon', box(east + 0.00001, south, east + 1, north)))).toBe(false);
    expect(matches(shape('polygon', box(-east - 5, 59, east + 5, 61)))).toBe(true);
    expect(matches(shape('polygon', box(-east - 5, 55, east + 5, 56)))).toBe(true);
});

test('each component of a layer crossing the date line survives a saved-search round trip', () => {
    const geometry = { type: 'MultiPolygon', coordinates: [
        [box(178, 0, -178, 3), box(-179.8, 1, -179.2, 2)], [box(-178, 5, -177, 6)],
    ] };
    const selection = makeSpatialArea('layer', 'Islands', geometry);
    const restored = normalizeSpatialArea(selection);
    expect(restored).toEqual(selection);
    expect(areaBounds(restored)).toEqual([[178, 0], [183, 6]]);
    const matches = spatialMatcher(restored);
    expect(matches(point(-179.5, 1.5))).toBe(false);
    expect(matches(point(-177.5, 5.5))).toBe(true);
});
