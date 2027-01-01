import { validate } from 'mapbox-gl/dist/style-spec/index.cjs';
import { createProjectHeatmap, heatmapData, HEATMAP_GRADIENT } from './projectHeatmap';

const first = { cardID: 1, longitude: '-120', latitude: 46, title: 'Research title', email: 'private@example.invalid' };
const second = { cardID: 2, longitude: -117, latitude: 47 };
const vertices = (...points) => points.map(([lng, lat, ring = 0]) => ({ lng, lat, ring }));

test('counts each distinct project once, splitting its weight among valid sites without copying record fields', () => {
    const study = { ...second, location_type: 'multipoint', polygon_vertices: vertices(
        [-115, 46], ['-119', '45.5'], [0, 0], [null, null], [-115, 99], ['bad', 46],
    ) };
    const collection = heatmapData([first, { ...first, cardID: '1' }, study]);
    expect(collection.type).toBe('FeatureCollection');
    expect(collection.features.map(f => f.geometry.coordinates)).toEqual([[-120, 46], [-115, 46], [-119, 45.5], [0, 0]]);
    expect(collection.features.map(f => f.properties)).toEqual([1, 1 / 3, 1 / 3, 1 / 3].map(weight => ({ weight })));
    expect(JSON.stringify(collection)).not.toMatch(/private|cardID|title|email/);
});

test('skips invalid coordinates rather than plotting missing locations at zero', () => {
    expect(heatmapData([null, {}, ...[NaN, Infinity, ' ', null, 182, false].map((longitude, i) => ({
        cardID: i + 1, longitude, latitude: 12,
    })), { cardID: 10, latitude: -91, longitude: 1 }]).features).toEqual([]);
    expect(heatmapData(null).features).toEqual([]);
});

test.each(['polygon', 'image'])('%s uses its stored center or the largest unwrapped footprint', location_type => {
    const card = { location_type, cardID: 1, polygon_vertices: vertices(
        [0, 0], [0, 1], [1, 0], [-120, 43, 1], [-118, 43, 1], [-118, 47, 1], [-120, 47, 1],
    ) };
    const center = data => heatmapData([data]).features.map(f => f.geometry.coordinates);
    expect(center({ ...card, latitude: 46, longitude: -119.5 })).toEqual([[-119.5, 46]]);
    expect(center(card)).toEqual([[-119, 45]]);
    expect(center({ ...card, latitude: 46, longitude: 0,
        polygon_vertices: vertices([179, 45], [-179, 45], [-179, 47], [179, 47]),
    })).toEqual([[-180, 46]]);
    expect(center({ ...card, polygon_vertices: [null] })).toEqual([]);
});

const id = 'atlas-project-heatmap';

function fixture() {
    const handlers = new Map();
    let source, layer;
    return {
        ready: true,
        on: (event, fn) => handlers.set(event, fn),
        off: event => handlers.delete(event),
        emit: event => handlers.get(event)?.(),
        handlers,
        dropStyle() { source = layer = null; this.ready = false; },
        isStyleLoaded() { return this.ready; },
        getStyle: () => ({ layers: [{ type: 'symbol', id: 'road-label' }] }),
        getSource: () => source,
        getLayer: () => layer,
        addLayer: jest.fn(value => { layer = value; }),
        addSource: jest.fn((_, spec) => {
            source = { ...spec, setData: jest.fn(data => { source.data = data; }) };
        }),
        removeSource: jest.fn(() => {
            if (layer) throw new Error('Layer still uses source');
            source = null;
        }),
        removeLayer: jest.fn(() => { layer = null; }),
    };
}

test('adds a valid Mapbox heatmap below labels and updates the same source while tiles load', () => {
    const map = fixture();
    const controller = createProjectHeatmap(map);
    controller.update([first]);
    const spec = map.addSource.mock.calls[0][1];
    expect(validate({ version: 8, sources: { [id]: spec }, layers: [map.getLayer(id)] })).toEqual([]);
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ type: 'heatmap', source: id }), 'road-label');
    expect(map.getLayer(id).paint['heatmap-weight']).toEqual(['get', 'weight']);
    expect(HEATMAP_GRADIENT).toMatch(/^linear-gradient/);
    map.ready = false;
    controller.update([second]);
    map.emit('idle');
    expect(map.getSource(id).data).toEqual(heatmapData([second]));
    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.addLayer).toHaveBeenCalledTimes(1);
    controller.destroy();
    expect(map.handlers.size).toBe(0);
    expect(map.getSource(id)).toBeNull();
});

test('switching styles or accounts restores only the latest visible projects', () => {
    const map = fixture();
    const controller = createProjectHeatmap(map);
    map.ready = false;
    controller.update([first]);
    controller.update([second]);
    expect(map.addSource).not.toHaveBeenCalled();
    map.emit('idle');
    expect(map.getSource(id).data).toEqual(heatmapData([second]));
    map.dropStyle();
    controller.update([first]);
    map.emit('style.load');
    expect(map.getSource(id).data).toEqual(heatmapData([first]));
    controller.update([]);
    expect(map.getSource(id)).toBeNull();
    map.emit('style.load');
    expect(map.getLayer(id)).toBeNull();
    map.ready = true;
    controller.update([first]);
    map.dropStyle();
    controller.update(null);
    map.emit('style.load');
    expect(map.getSource(id)).toBeNull();
    controller.destroy();
});

test('restores a diffed basemap on idle and discards a pending activation that was switched off', () => {
    const map = fixture();
    const controller = createProjectHeatmap(map);
    map.ready = false;
    controller.update([first]);
    controller.update(null);
    map.emit('idle');
    expect(map.addSource).not.toHaveBeenCalled();
    map.ready = true;
    controller.update([second]);
    map.dropStyle();
    map.emit('idle');
    map.emit('idle');
    expect(map.addSource).toHaveBeenCalledTimes(2);
    expect(map.getSource(id).data).toEqual(heatmapData([second]));
    controller.update(null);
    map.emit('idle');
    expect(map.getLayer(id)).toBeNull();
    expect(map.getSource(id)).toBeNull();
    controller.destroy();
});

test('map removal and repeated cleanup never call a removed map or revive the last data', () => {
    const map = fixture();
    const controller = createProjectHeatmap(map);
    controller.update([first]);
    map.emit('remove');
    controller.update([second]);
    controller.destroy();
    expect(map.handlers.size).toBe(0);
    expect(map.removeSource).not.toHaveBeenCalled();
    expect(map.addSource).toHaveBeenCalledTimes(1);
});
