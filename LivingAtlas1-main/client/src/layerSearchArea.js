import { fetchCustomLayerGeojson } from './arcgisServicesDb';
import { makeSpatialArea } from './spatialSearch';

// Search the entire layer irrespective of which features are currently rendered.
export async function loadLayerArea(service, layer, email, signal) {
    let data;
    if (service.type === 'uploaded') {
        data = await fetchCustomLayerGeojson(email, service.key, signal);
    } else {
        const url = new URL(service.url);
        if (!['http:', 'https:'].includes(url.protocol) || !Number.isInteger(layer?.id)
            || layer.geometryType !== 'esriGeometryPolygon') throw new Error('Unsupported layer');
        url.pathname = url.pathname.replace(/\/+$/, '') + '/' + layer.id + '/query';
        url.search = new URLSearchParams({ where: '1=1', returnGeometry: 'true', outSR: '4326', f: 'geojson' });
        const response = await fetch(url.toString(), { signal, credentials: 'omit' });
        if (!response.ok) throw new Error('Layer unavailable');
        data = await response.json();
    }
    if (data?.error || !data) throw new Error('Layer unavailable');
    if (data.exceededTransferLimit || data.properties?.exceededTransferLimit) {
        return { message: 'The service returned only part of the layer. Upload a smaller polygon layer or draw an area to search.' };
    }
    const area = makeSpatialArea('layer', layer?.name || service.label, data);
    return area ? { area } : { message: 'Choose a layer with valid polygons. Points and lines alone cannot define a search area.' };
}
