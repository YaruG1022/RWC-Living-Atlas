import fs from 'fs';
import path from 'path';
import { builtinDataUrl } from './builtinLayers';
import { spatialMatcher } from './spatialSearch';
import { loadWatersheds, prepareWatersheds, watershedStats } from './watershedStats';

const box = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const basin = (code, name, ...coordinates) => ({
    type: 'Feature', properties: { code, name }, geometry: { type: 'Polygon', coordinates },
});
const collection = (...features) => ({ type: 'FeatureCollection', features });
const site = (cardID, longitude, latitude, data_availability) => ({
    cardID, longitude, latitude, research: { data_availability },
});
const shape = (cardID, location_type, points) => ({
    ...site(cardID, -10, -10, 'Open data'), location_type,
    polygon_vertices: points.map(([lng, lat]) => ({ lng, lat })),
});
const west = basin('10000001', 'West', box(0, 0, 4, 4), box(1, 1, 2, 2));
const east = basin('10000002', 'East', box(4, 0, 8, 4));
const prepared = prepareWatersheds(collection(west, east));
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('counts distinct projects crossing boundaries and reuses the exact area for map searches', () => {
    const cards = [
        site(1, 4, 1, 'Restricted'), // shared boundary
        site(2, 1.5, 1.5), // interior hole
        shape(3, 'multipoint', [[3, 3], [3, 2], [6, 1]]),
        shape(4, 'polygon', box(-1, 2, 9, 3)), // only edges intersect
        shape(5, 'image', box(-1, -1, 4.5, 5)),
        site(6, -2, 4, 'Open data'), site(7, null, null),
    ];
    const { rows, outside } = watershedStats(prepared, [...cards, { ...cards[0], cardID: '1' }, cards[5]]);
    expect(outside).toBe(3);
    expect(rows.map(r => [r.name, r.count, r.open])).toEqual([['East', 4, 3], ['West', 4, 3]]);
    for (const row of rows) {
        expect(row.area).toMatchObject({ label: row.name, kind: 'watershed' });
        expect(cards.filter(spatialMatcher(row.area))).toHaveLength(row.count);
    }
});

test('recounts only the current visible subset without retaining earlier matches or open counts', () => {
    const data = [site(1, 2, 3, 'Open data'), site(2, 0, 0, 'On request'), site(3, 6, 2)];
    expect(watershedStats(prepared, data).rows.map(r => [r.name, r.count, r.open]))
        .toEqual([['West', 2, 1], ['East', 1, 0]]);
    expect(watershedStats(prepared, [site(1, 6, 2, 'Restricted')]).rows.map(r => [r.name, r.count, r.open]))
        .toEqual([['East', 1, 0]]);
    expect(watershedStats(prepared, [])).toEqual({ rows: [], outside: 0 });
});

test('rejects invalid or duplicate watershed records instead of reporting incomplete counts', async () => {
    expect(() => prepareWatersheds(collection())).toThrow('Invalid');
    expect(() => prepareWatersheds(collection(west, west))).toThrow('Invalid');
    expect(() => prepareWatersheds(collection(west, { ...east, geometry: null }))).toThrow('Invalid');
    global.fetch = jest.fn().mockResolvedValue({ ok: false });
    await expect(loadWatersheds()).rejects.toThrow('Could not load');
});

test('reads the same local HUC8 data as the map and forwards cancellation', async () => {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/data/builtin-layers/watersheds.geojson'), 'utf8'));
    const { signal } = new AbortController();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => data });
    const boundaries = await loadWatersheds(signal);
    expect(global.fetch).toHaveBeenCalledWith(builtinDataUrl('watersheds.geojson'), { signal });
    expect(boundaries).toHaveLength(data.features.length);
    const sites = [site(1, -117.17, 46.73), site(2, -120.5, 46.6), site(3, -116.205, 43.615), site(4, 0, 0)];
    const stats = watershedStats(boundaries, sites);
    expect(stats.outside).toBe(1);
    expect(stats.rows.map(r => [r.code, r.name])).toEqual([
        ['17050114', 'Lower Boise'], ['17030003', 'Lower Yakima'], ['17060108', 'Palouse'],
    ]);
});
