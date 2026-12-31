import { loadLayerArea } from './layerSearchArea';

jest.mock('./arcgisServicesDb', () => ({}));
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('ArcGIS search uses the entire polygon layer, requesting only geographic boundaries', async () => {
    const service = { type: 'MapServer', url: 'https://example.invalid/basins/MapServer/' };
    const layer = { id: 0, name: 'Study zones', geometryType: 'esriGeometryPolygon' };
    const data = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: {
        type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
    } }] };
    const get = () => loadLayerArea(service, layer, 'private@example.invalid', new AbortController().signal);
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => data }));
    expect((await get()).area).toEqual({ kind: 'layer', label: layer.name, geometry: data.features[0].geometry });
    expect(global.fetch).toHaveBeenCalledWith('https://example.invalid/basins/MapServer/0/query?where=1%3D1&returnGeometry=true&outSR=4326&f=geojson',
        expect.objectContaining({ credentials: 'omit' }));
    data.properties = { exceededTransferLimit: true };
    expect((await get()).message).toMatch(/only part/);
    data.properties = {};
    data.features = [];
    expect((await get()).message).toMatch(/valid polygons/);
});
