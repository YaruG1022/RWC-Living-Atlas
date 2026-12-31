import { fireEvent, screen } from '@testing-library/react';
import { groupNearbyPoints, createProjectClusters } from './projectClusters';
import { setCardLocationEditing } from './cardLocationEditing';

class Marker {
    constructor({ element }) { this.element = element; }
    getElement() { return this.element; }
    setLngLat(coords) { this.coords = coords; return this; }
    addTo(map) { map.getContainer().append(this.element); return this; }
    remove() { this.element.remove(); }
}

class Popup extends Marker {
    setDOMContent(element) { this.element = element; return this; }
    on(event, close) { this.close = close; }
    remove() { super.remove(); this.close(); }
}

function fixture() {
    const handlers = {};
    const map = {
        zoom: 2,
        getCenter: () => ({ lng: 0 }),
        getZoom: () => map.zoom,
        getMaxZoom: () => 22,
        easeTo: jest.fn(),
        getContainer: () => document.body,
        project: ([lng, lat]) => ({ x: lng * map.zoom, y: lat * map.zoom }),
        unproject: ([x, y]) => [x / map.zoom, y / map.zoom],
        on: (type, callback) => { handlers[type] = callback; },
        off: type => { delete handlers[type]; },
    };
    const point = (cardID, lng, title = 'Project ' + cardID) => {
        const element = document.createElement('div');
        element.textContent = 'Map pin ' + cardID;
        return { marker: new Marker({ element }), coordinates: [lng, 4], feature: { title, cardID } };
    };
    const closePin = jest.fn();
    const controller = createProjectClusters(map, { Marker, Popup }, closePin);
    return { map, handlers, point, closePin, controller };
}

afterEach(() => {
    document.body.replaceChildren();
    setCardLocationEditing(1, false);
});

test('clusters across grid boundaries and splits by zoom while leaving single-study site icons intact', () => {
    const { controller, handlers, point, map } = fixture();
    const points = [point(1, 21), point(1, 21), point(2, 26), point(3, -78)];
    controller.update(points, { visible: true });
    expect(screen.getByRole('button', { name: 'Show 2 nearby projects' })).toHaveTextContent('2');
    expect(screen.getByText('Map pin 3')).toBeVisible();
    expect(screen.queryByText('Map pin 2')).not.toBeInTheDocument();
    map.zoom = 20;
    handlers.zoomend();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getAllByText('Map pin 1')).toHaveLength(2);
    expect(screen.getByText('Map pin 2')).toBeVisible();
    controller.destroy();
    expect(screen.queryByText('Map pin 2')).not.toBeInTheDocument();
    expect(handlers).toEqual({});
});

test('points straddling the antimeridian use the nearest copy of the world', () => {
    const { map, point } = fixture();
    map.getCenter = () => ({ lng: -179 });
    const groups = groupNearbyPoints([point(1, 179), point(2, -179)], map);
    expect(groups).toHaveLength(1);
    expect(groups[0].projects.size).toBe(2);
});

test('same-location projects remain individually accessible at maximum zoom with safe text and stable IDs', () => {
    const { controller, point, map, closePin } = fixture();
    const open = jest.fn();
    window.addEventListener('atlas:open-card-learn-more', open);
    try {
        map.zoom = 22;
        controller.update([point(1, 1), point(1, 1), point(2, 1, '<b>Second</b>')], { visible: true });
        const bubble = screen.getByRole('button', { name: 'Show 2 nearby projects' });
        fireEvent.click(bubble);
        expect(closePin).toHaveBeenCalledTimes(1);
        expect(screen.getAllByRole('listitem')).toHaveLength(2);
        expect(screen.queryByText('Zoom in')).not.toBeInTheDocument();
        fireEvent.keyDown(screen.getByText('Project 1'), { key: 'Escape' });
        expect(bubble).toHaveFocus();
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
        fireEvent.click(bubble);
        fireEvent.click(screen.getByRole('button', { name: '<b>Second</b>' }));
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0][0].detail).toEqual({ cardID: 2 });
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
    } finally {
        window.removeEventListener('atlas:open-card-learn-more', open);
        controller.destroy();
    }
});

test('zoom centers the group, toggle restores pins, filtered and edited projects cannot enter a cluster', () => {
    const { controller, map, point } = fixture();
    const points = [point(1, 2), point(2, 4), point(3, 6)];
    const selected = { visible: true, ids: new Set(['1', '3']) };
    controller.update(points, selected);
    fireEvent.click(screen.getByRole('button', { name: /Show 2/ }));
    expect(screen.queryByText('Project 2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Zoom in'));
    expect(map.easeTo).toHaveBeenCalledWith({ center: [4, 4], zoom: 4 });
    expect(controller.toggle()).toBe(false);
    expect(screen.getAllByText(/Map pin/)).toHaveLength(2);
    expect(screen.queryByText('Map pin 2')).not.toBeInTheDocument();
    expect(controller.toggle()).toBe(true);
    setCardLocationEditing(1, true);
    controller.update(points, selected);
    expect(screen.getByText('Map pin 3')).toBeVisible();
    expect(screen.queryByText('Map pin 1')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    controller.destroy();
});

test('drawing, changing users and hiding the entire layer never leave an interactive popup', () => {
    const { controller, point } = fixture();
    const points = [point(1, 1), point(2, 2)];
    const cluster = () => screen.getByRole('button', { name: /Show 2/ });
    controller.update(points, { visible: true, drawing: true });
    fireEvent.click(cluster());
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    controller.update(points, { visible: true });
    fireEvent.click(cluster());
    expect(screen.getByRole('list')).toBeVisible();
    controller.update(points, { visible: false });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    controller.update(points, { visible: true });
    fireEvent.click(cluster());
    controller.update([point(3, 1)], { visible: true });
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByText('Map pin 3')).toBeVisible();
    controller.update(points, { visible: true, ids: new Set() });
    expect(screen.queryByText(/Map pin/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    controller.destroy();
});
