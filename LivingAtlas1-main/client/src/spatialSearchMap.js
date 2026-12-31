import { useEffect, useRef } from 'react';

const source = 'atlas-search-area';
const boundary = ['!=', '$type', 'Point'];
const layers = [
    { id: 'fill', type: 'fill', filter: ['==', '$type', 'Polygon'],
        paint: { 'fill-color': '#07867e', 'fill-opacity': 0.12 } },
    { id: 'halo', type: 'line', filter: boundary,
        paint: { 'line-color': '#ffffff', 'line-opacity': 0.94, 'line-width': 5 } },
    { id: 'edge', type: 'line', filter: boundary,
        paint: { 'line-color': '#086963', 'line-width': 2.4, 'line-dasharray': [4, 2] } },
    { id: 'points', type: 'circle', filter: ['==', '$type', 'Point'],
        paint: { 'circle-color': '#086963', 'circle-radius': 5, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
].map(layer => ({ ...layer, source, id: source + '-' + layer.id }));

const feature = geometry => ({ type: 'Feature', properties: {}, geometry });

export function useSelectionOverlay(map, geometry, points) {
    const latest = useRef(null);
    const activeSource = useRef(null);
    useEffect(() => {
        const features = points.map(coordinates => feature({ type: 'Point', coordinates }));
        if (geometry) features.unshift(feature(geometry));
        else if (points.length > 1) {
            // Keep showing the outline while a polygon is incomplete or invalid.
            const path = [];
            for (const [x, y] of points) {
                const previous = path.length ? path[path.length - 1][0] : x;
                path.push([x + 360 * Math.round((previous - x) / 360), y]);
            }
            features.unshift(feature({ type: 'LineString', coordinates: path }));
        }
        latest.current = { type: 'FeatureCollection', features };
        activeSource.current?.setData(latest.current);
    }, [geometry, points]);

    useEffect(() => {
        if (!map?.addSource) return;
        let removed = false;
        const attach = () => {
            if (!map.getSource(source)) map.addSource(source, { type: 'geojson', data: latest.current });
            activeSource.current = map.getSource(source);
            for (const layer of layers) {
                if (!map.getLayer(layer.id)) map.addLayer(layer);
            }
        };
        const onRemove = () => { removed = true; activeSource.current = null; };
        map.on('remove', onRemove);
        map.on('style.load', attach);
        // The style may already be installed but waiting for its first tiles.
        if (map.isStyleLoaded()) attach();
        else map.once('idle', attach);
        return () => {
            activeSource.current = null;
            map.off('remove', onRemove);
            map.off('style.load', attach);
            map.off('idle', attach);
            if (removed || (map.getStyle && !map.getStyle())) return;
            for (const { id } of layers) {
                if (map.getLayer(id)) map.removeLayer(id);
            }
            if (map.getSource(source)) map.removeSource(source);
        };
    }, [map]);
}

// Intercept canvas clicks before Mapbox dispatches them to markers and layers.
// Leave pointer events intact for normal panning, wheel zoom and pinch zoom.
export function useAreaDrawing(map, onPoint) {
    const handler = useRef(onPoint);
    handler.current = onPoint;
    useEffect(() => {
        if (!map?.getCanvas) return;
        const canvas = map.getCanvas();
        const surface = map.getCanvasContainer();
        const container = map.getContainer();
        const zoomEnabled = map.doubleClickZoom.isEnabled();
        if (zoomEnabled) map.doubleClickZoom.disable();
        container.classList.add('spatial-drawing');
        let start;
        let dragged = false;
        const pointerDown = event => {
            start = [event.clientX, event.clientY];
            dragged = event.isPrimary === false;
        };
        const trackDrag = event => {
            if (start && Math.hypot(event.clientX - start[0], event.clientY - start[1]) >= 4) dragged = true;
        };
        const click = event => {
            event.stopPropagation();
            trackDrag(event);
            start = null;
            if (event.detail > 1 || dragged || event.button !== 0) return;
            const box = canvas.getBoundingClientRect();
            const location = map.unproject([event.clientX - box.left, event.clientY - box.top]).wrap();
            handler.current(location);
        };
        surface.addEventListener('pointerdown', pointerDown, true);
        surface.addEventListener('pointermove', trackDrag, true);
        surface.addEventListener('click', click, true);
        return () => {
            surface.removeEventListener('pointerdown', pointerDown, true);
            surface.removeEventListener('pointermove', trackDrag, true);
            surface.removeEventListener('click', click, true);
            container.classList.remove('spatial-drawing');
            if (zoomEnabled && window.atlasMapInstance === map) map.doubleClickZoom.enable();
        };
    }, [map]);
}
