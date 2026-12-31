import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SpatialSearchTool from './SpatialSearchTool';

function mockMap() {
    const container = document.createElement('div');
    const surface = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Map canvas');
    container.className = 'AtlasMap';
    container.appendChild(surface);
    surface.appendChild(canvas);
    document.body.appendChild(container);

    const callbacks = {};
    const layers = new Map();
    let source;
    let loaded = true;
    let zoom = true;
    const map = {
        getCanvas: () => canvas,
        getCanvasContainer: () => surface,
        getContainer: () => container,
        isStyleLoaded: () => loaded,
        doubleClickZoom: {
            isEnabled: () => zoom,
            enable: jest.fn(() => { zoom = true; }),
            disable: jest.fn(() => { zoom = false; }),
        },
        unproject: ([x, y]) => ({ wrap: () => ({ lng: x - 120, lat: 48 - y, distanceTo: () => 34567 }) }),
        getSource: () => source,
        addSource: jest.fn((id, settings) => {
            source = { ...settings, setData: data => { source.data = data; } };
        }),
        removeSource: jest.fn(() => { source = undefined; }),
        addLayer: layer => layers.set(layer.id, layer),
        getLayer: id => layers.get(id),
        removeLayer: id => layers.delete(id),
        on: (name, fn) => { (callbacks[name] ||= new Set()).add(fn); },
        off: (name, fn) => callbacks[name]?.delete(fn),
        once: (name, fn) => map.on(name, fn),
        emit: (name, data) => callbacks[name]?.forEach(fn => fn(data)),
        reloadStyle: () => {
            source = undefined;
            layers.clear();
            loaded = true;
            map.emit('style.load');
        },
        delayStyle: () => { loaded = false; },
        easeTo: jest.fn(),
    };
    window.atlasMapInstance = map;
    return map;
}

const button = name => screen.getByRole('button', { name });
function point(x, y) {
    const canvas = screen.getByLabelText('Map canvas');
    fireEvent.pointerDown(canvas, { clientX: x, clientY: y });
    fireEvent.click(canvas, { clientX: x, clientY: y });
}
function enterCoordinates(lat, lng, action = 'Add point') {
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: String(lat) } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: String(lng) } });
    fireEvent.click(button(action));
}

let map, props;

test('a collapsed project panel keeps a visible way to reopen results or clear the area', () => {
    const area = { kind: 'rectangle', label: 'Test area', geometry: { type: 'Polygon',
        coordinates: [[[-121, 46], [-120, 46], [-120, 47], [-121, 47], [-121, 46]]] } };
    const show = jest.fn();
    render(<SpatialSearchTool {...props} open={false} area={area} onShowResults={show} />);
    fireEvent.click(button('Area · Test area'));
    expect(show).toHaveBeenCalled();
    fireEvent.click(button('Remove area'));
    expect(props.onApply).toHaveBeenCalledWith(null);
});

beforeEach(() => {
    map = mockMap();
    props = { open: true, area: null, onApply: jest.fn(), onCancel: jest.fn(), onWatershed: jest.fn(), onLayers: jest.fn() };
});
afterEach(() => {
    map.getContainer().remove();
    delete window.atlasMapInstance;
});

test('rectangle uses opposite corners, previews on pointer movement and survives a basemap change', () => {
    const { rerender, unmount } = render(<SpatialSearchTool {...props} />);
    const regularMapClick = jest.fn();
    map.getCanvasContainer().addEventListener('click', regularMapClick);
    expect(map.doubleClickZoom.isEnabled()).toBe(false);
    point(0, 0);
    act(() => map.emit('mousemove', { lngLat: { wrap: () => ({ lng: -118 }), lat: 46 } }));
    expect(map.getSource().data.features[0].geometry.type).toBe('Polygon');
    expect(button('Search projects')).toBeDisabled();
    point(4, 2);
    expect(regularMapClick).not.toHaveBeenCalled();
    fireEvent.click(button('Search projects'));
    const area = props.onApply.mock.calls[0][0];
    expect(area.label).toBe('Rectangle · 47.000, -118.000');
    expect(area.geometry.coordinates[0]).toEqual([[-120, 48], [-116, 48], [-116, 46], [-120, 46], [-120, 48]]);
    rerender(<SpatialSearchTool {...props} open={false} area={area} />);
    expect(map.doubleClickZoom.isEnabled()).toBe(true);
    point(2, 8);
    expect(regularMapClick).toHaveBeenCalledTimes(1);
    act(() => map.reloadStyle());
    expect(map.getSource().data.features).toHaveLength(1);
    expect(map.getSource().data.features[0].geometry).toEqual(area.geometry);
    expect(map.getLayer('atlas-search-area-edge')).toBeDefined();
    unmount();
    expect(map.getSource()).toBeUndefined();
    expect(map.getLayer('atlas-search-area-edge')).toBeUndefined();
    act(() => map.reloadStyle());
    expect(map.getSource()).toBeUndefined();
});

test('polygon uses explicit completion, rejects self-crossing edges and allows undo and reset', () => {
    render(<SpatialSearchTool {...props} />);
    fireEvent.click(button('Polygon'));
    point(0, 0);
    point(5, 5);
    expect(button('Search projects')).toBeDisabled();
    point(5, 0);
    expect(button('Search projects')).toBeEnabled();
    point(0, 5);
    expect(screen.getByRole('status')).toHaveTextContent('crossed edges');
    expect(button('Search projects')).toBeDisabled();
    fireEvent.click(button('Undo'));
    fireEvent.click(button('Search projects'));
    expect(props.onApply.mock.calls[0][0].geometry.coordinates[0]).toHaveLength(4);
    fireEvent.click(button('Clear drawing'));
    expect(button('Search projects')).toBeDisabled();
    expect(map.getSource().data.features).toHaveLength(0);
});

test('radius accepts a typed center, manual distance, or a map edge and enforces limits', () => {
    render(<SpatialSearchTool {...props} />);
    fireEvent.click(button('Radius'));
    fireEvent.click(button('Coordinates'));
    enterCoordinates(46.735, -117.125, 'Set center');
    expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-117.125, 46.735] }));
    const radius = screen.getByLabelText('Radius (km)');
    fireEvent.change(radius, { target: { value: '1001' } });
    expect(button('Search projects')).toBeDisabled();
    fireEvent.change(radius, { target: { value: '1.25' } });
    fireEvent.click(button('Search projects'));
    expect(props.onApply).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'radius', radiusKm: 1.25, center: [-117.125, 46.735], label: '1.25 km · 46.735, -117.125',
    }));
    point(8, 4);
    expect(radius).toHaveValue(34.567);
    fireEvent.click(button('Search projects'));
    expect(props.onApply).toHaveBeenLastCalledWith(expect.objectContaining({ radiusKm: 34.567 }));
    fireEvent.click(button('Undo'));
    expect(radius).toHaveValue(1.25);
});

test('coordinates support keyboard-only searches and crossing the date line', () => {
    map.delayStyle();
    render(<SpatialSearchTool {...props} />);
    fireEvent.click(button('Coordinates'));
    enterCoordinates(40, 178);
    enterCoordinates(40, -179);
    expect(button('Search projects')).toBeDisabled();
    enterCoordinates(42, -179);
    fireEvent.click(button('Search projects'));
    expect(props.onApply.mock.calls[0][0].label).toBe('Rectangle · 41.000, 179.500');
    act(() => map.reloadStyle());
    expect(map.getSource().data.features[0].geometry.type).toBe('Polygon');
});

test('switching tools starts a fresh selection and preserves the existing filter on cancellation', () => {
    map.doubleClickZoom.disable();
    const { rerender } = render(<SpatialSearchTool {...props} />);
    point(1, 1);
    fireEvent.click(button('Minimize area search'));
    point(2, 3);
    expect(button('Search projects')).toBeEnabled();
    fireEvent.click(button('Expand area search'));
    fireEvent.click(button('Radius'));
    expect(button('Search projects')).toBeDisabled();
    fireEvent.click(button('Watershed'));
    fireEvent.click(button('My layers'));
    expect(props.onWatershed).toHaveBeenCalledTimes(1);
    expect(props.onLayers).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onApply).not.toHaveBeenCalled();
    rerender(<SpatialSearchTool {...props} open={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(map.doubleClickZoom.enable).not.toHaveBeenCalled();
});

test('a camera pan never places a corner and the next tap starts normally', () => {
    render(<SpatialSearchTool {...props} />);
    const canvas = screen.getByLabelText('Map canvas');
    fireEvent(canvas, new MouseEvent('pointerdown', { clientX: 5, clientY: 4, bubbles: true }));
    fireEvent(canvas, new MouseEvent('pointermove', { clientX: 17, clientY: 6, bubbles: true }));
    fireEvent.click(canvas, { clientX: 5, clientY: 4 });
    expect(button('Undo')).toBeDisabled();
    point(3, 1);
    expect(button('Undo')).toBeEnabled();
});

test('cancelling a replacement drawing restores the previous outline and clearing removes it', () => {
    const area = { kind: 'polygon', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } };
    const { rerender } = render(<SpatialSearchTool {...props} area={area} />);
    point(4, 6);
    expect(map.getSource().data.features[0].geometry.type).toBe('Point');
    fireEvent.click(button('Cancel'));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    rerender(<SpatialSearchTool {...props} area={area} open={false} />);
    expect(map.getSource().data.features[0].geometry).toEqual(area.geometry);
    rerender(<SpatialSearchTool {...props} open={false} />);
    expect(map.getSource()).toBeUndefined();
});
