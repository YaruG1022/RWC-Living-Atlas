import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ComparisonMap, { comparisonBounds } from './ComparisonMap';

const creek = { cardID: 1, title: 'Creek', longitude: '-120', latitude: 46 };
const coast = { cardID: 2, title: 'Coast', location_type: 'multipoint',
    polygon_vertices: [{ lng: -120, lat: 46 }, { lng: -124, lat: 43 }, { lng: null, lat: 0 }] };
const missing = { cardID: 3, title: 'No coordinates', longitude: ' ', latitude: 0 };

function fixture() {
    render(<div className="AtlasMap" data-testid="atlas-map" />);
    const host = screen.getByTestId('atlas-map');
    const listeners = new Map();
    const map = {
        getContainer: () => host,
        getCanvasContainer: () => host,
        getCenter: () => ({ lng: -120, lat: 46 }),
        getZoom: () => 6,
        getBearing: () => 35,
        getPitch: () => 10,
        fitBounds: jest.fn(),
        jumpTo: jest.fn(),
        project: ([lng, lat]) => ({ x: lng * 30, y: lat * 30 }),
        on: (type, handler) => listeners.set(type, handler),
        off: (type, handler) => { if (listeners.get(type) === handler) listeners.delete(type); },
    };
    window.atlasMapInstance = map;
    return { host, map, listeners };
}

afterEach(() => {
    delete window.atlasMapInstance;
});

const badges = () => screen.queryAllByText(/^[1-4]$/, { selector: '.comparison-map-pin .comparison-map-number' })
    .map(badge => badge.textContent);

test('the shortest span crosses the date line in the world copy nearest the viewer', () => {
    const sites = [[-179, 41], [179, 42], [-178, 40]];
    expect(comparisonBounds(sites, -160)).toEqual([[-181, 40], [-178, 42]]);
    expect(comparisonBounds(sites, 170)).toEqual([[179, 40], [182, 42]]);
    expect(comparisonBounds([[0, 0]], 0)).toEqual([[0, 0], [0, 0]]);
    expect(comparisonBounds([], 0)).toBeNull();
});

test('fits valid sites, shares co-located badges, handles missing locations and removes overlays', () => {
    const { host, map, listeners } = fixture();
    const onExit = jest.fn(), onBack = jest.fn();
    const { unmount } = render(<ComparisonMap cards={[creek, coast, missing]} onExit={onExit} onBack={onBack} />);
    const all = [[-124, 43], [-120, 46]];
    expect(map.fitBounds).toHaveBeenCalledWith(all, expect.objectContaining({ maxZoom: 14 }));
    expect(screen.getByRole('button', { name: /No coordinates No location/ })).toBeDisabled();
    expect(badges()).toEqual(['1', '2', '2']);
    map.project = ([lng, lat]) => ({ x: lng, y: lat });
    act(() => listeners.get('move')());
    expect(badges()).toEqual(['1', '2']);
    fireEvent.click(screen.getByRole('button', { name: /Creek/ }));
    expect(map.fitBounds).toHaveBeenLastCalledWith([[-120, 46], [-120, 46]], expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Fit all' }));
    expect(map.fitBounds).toHaveBeenLastCalledWith(all, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Back to comparison' }));
    fireEvent.click(screen.getByRole('button', { name: 'Exit comparison map' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledTimes(1);
    unmount();
    expect(listeners.size).toBe(0);
    expect(host).toBeEmptyDOMElement();
    expect(map.jumpTo).toHaveBeenCalledWith({ center: { lng: -120, lat: 46 }, zoom: 6, bearing: 35, pitch: 10 });
});

test.each(['polygon', 'image'])('displays a center but fits the full %s footprint', location_type => {
    const { map } = fixture();
    const area = { cardID: 4, title: 'Study area', location_type,
        polygon_vertices: [{ lng: 179, lat: 40 }, { lng: -179, lat: 40 }, { lng: -179, lat: 43 }, { lng: 179, lat: 43 }] };
    const { unmount } = render(<ComparisonMap cards={[area, missing]} />);
    expect(screen.getByText(/center points/)).toBeInTheDocument();
    expect(map.fitBounds).toHaveBeenCalledWith([[-181, 40], [-179, 43]], expect.anything());
    expect(badges()).toEqual(['1']);
    unmount();
});

test('missing coordinates do not move the map or create a pin at zero', () => {
    const { map } = fixture();
    const { unmount } = render(<ComparisonMap cards={[missing, { ...coast, polygon_vertices: [] }]} />);
    expect(screen.getByRole('button', { name: 'Fit all' })).toBeDisabled();
    expect(badges()).toHaveLength(0);
    expect(map.fitBounds).not.toHaveBeenCalled();
    unmount();
    expect(map.jumpTo).not.toHaveBeenCalled();
});

test('removing the map drops project names and pins without moving a disposed map', () => {
    const { map, listeners } = fixture();
    const { unmount } = render(<ComparisonMap cards={[creek, coast]} />);
    act(() => listeners.get('remove')());
    expect(screen.getByText('Map unavailable.')).toBeVisible();
    expect(screen.queryByText('Creek')).toBeNull();
    expect(badges()).toHaveLength(0);
    expect(listeners.size).toBe(0);
    expect(map.jumpTo).not.toHaveBeenCalled();
    unmount();
});
