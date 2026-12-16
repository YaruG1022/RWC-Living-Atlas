import { projectInView } from './projectInView';

const bounds = { SW: { Lat: -1, Lng: -1 }, NE: { Lat: 1, Lng: 1 } };
const shape = (location_type, ...coords) => ({
    location_type, latitude: 8, longitude: 8,
    polygon_vertices: coords.map(([lng, lat, ring]) => ({ lng, lat, ring })),
});

test('zero coordinates are valid, missing coordinates are not, and any site can match', () => {
    expect(projectInView({ latitude: 0, longitude: 0 }, bounds)).toBe(true);
    expect(projectInView({ latitude: null, longitude: 0 }, bounds)).toBe(false);
    expect(projectInView(shape('multipoint', [8, 8], [1, 1]), bounds)).toBe(true);
    expect(projectInView(shape('multipoint', [-2, 0], [2, 0]), bounds)).toBe(false);
});

test('overlapping, enclosing and disjoint areas use their boundaries, not only the centroid', () => {
    expect(projectInView(shape('polygon', [-2, 0], [2, 0], [2, 2]), bounds)).toBe(true);
    expect(projectInView(shape('image', [-2, 2], [2, 2], [2, -2], [-2, -2]), bounds)).toBe(true);
    expect(projectInView(shape('polygon', [-3, 0, 0], [-2, 1, 0], [-2, 0, 0], [2, 0, 1], [3, 1, 1], [2, 1, 1]), bounds)).toBe(false);
});

test('handles a map spanning the date line and avoids drawing an edge through Greenwich', () => {
    const crossing = { SW: { Lat: -1, Lng: 175 }, NE: { Lat: 1, Lng: -175 } };
    expect(projectInView({ latitude: 0, longitude: -178 }, crossing)).toBe(true);
    expect(projectInView(shape('polygon', [-179, 0], [179, 0], [179, 1]), bounds)).toBe(false);
});
