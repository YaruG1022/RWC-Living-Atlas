import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faChevronUp, faCompassDrafting, faDrawPolygon, faLayerGroup,
    faLocationCrosshairs, faMagnifyingGlass, faRotateLeft, faTrashCan, faWater } from '@fortawesome/free-solid-svg-icons';
import { faSquare } from '@fortawesome/free-regular-svg-icons';
import { areaBounds, makeRadiusArea, makeSpatialArea } from './spatialSearch';
import { useAreaDrawing, useSelectionOverlay } from './spatialSearchMap';
import './SpatialSearchTool.css';

const modes = {
    rectangle: { title: 'Rectangle', icon: faSquare },
    polygon: { title: 'Polygon', icon: faDrawPolygon },
    radius: { title: 'Radius', icon: faCompassDrafting },
};
const empty = [];
const coordinates = ([x, y]) => y.toFixed(3) + ', ' + x.toFixed(3);

function selection(kind, points, km) {
    if (!points.length) return null;
    if (kind === 'radius') {
        return makeRadiusArea(km + ' km · ' + coordinates(points[0]), points[0], km);
    }
    let ring = points;
    if (kind === 'rectangle' && points.length === 2) {
        const [[x, y], [u, v]] = points;
        ring = [[x, y], [u, y], [u, v], [x, v]];
    }
    if (ring.length < 3) return null;
    const area = makeSpatialArea(kind, '', { type: 'Polygon', coordinates: [[...ring, ring[0]]] });
    if (!area) return null;
    const [[west, south], [east, north]] = areaBounds(area);
    const center = [((east + west) / 2 + 540) % 360 - 180, (north + south) / 2];
    return { ...area, label: modes[kind].title + ' · ' + coordinates(center) };
}

function instruction(kind, count, ready, km) {
    if (kind === 'radius') {
        if (!(km >= 0.001 && km <= 1000)) return 'Enter a radius between 0.001 and 1,000 km.';
        if (!count) return 'Choose a center on the map or enter coordinates.';
        return ready ? 'Adjust the radius here or tap the map to set the edge.' : 'Choose a smaller radius or move the center away from the pole.';
    }
    if (kind === 'rectangle') {
        if (!count) return 'Tap two opposite corners on the map.';
        if (count === 1) return 'Tap the opposite corner to complete the rectangle.';
        return ready ? 'Tap to adjust the second corner, or search now.' : 'Choose corners with different latitudes and longitudes.';
    }
    if (count < 3) return 'Tap at least three points on the map. ' + count + ' of 3 added.';
    return ready ? count + ' vertices. Add more points or search now.' : 'Undo a point to fix crossed edges or a flat shape.';
}

function CoordinateEntry({ kind, onAdd }) {
    function submit(event) {
        event.preventDefault();
        const fields = event.currentTarget.elements;
        onAdd([fields.longitude.valueAsNumber, fields.latitude.valueAsNumber]);
        event.currentTarget.reset();
        fields.latitude.focus();
    }
    return <form className="space-search-coordinates" onSubmit={submit}>
        <label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required placeholder="46.73" /></label>
        <label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required placeholder="-117.12" /></label>
        <button type="submit">{kind === 'radius' ? 'Set center' : 'Add point'}</button>
    </form>;
}

function DrawArea({ map, area, side, onApply, onCancel, onWatershed, onLayers }) {
    const [kind, setKind] = useState('rectangle');
    const [points, setPoints] = useState(empty);
    const [typedRadius, setTypedRadius] = useState(String(area?.radiusKm || 20));
    const [edgeRadius, setEdgeRadius] = useState('');
    const [collapsed, setCollapsed] = useState(false);
    const [exact, setExact] = useState(false);
    const [pointer, setPointer] = useState(null);
    const title = useRef(null);
    const circle = kind === 'radius';
    const radius = circle && points.length > 1 ? edgeRadius : typedRadius;
    const km = Number(radius);
    const result = useMemo(() => selection(kind, points, km), [kind, points, km]);
    const hint = instruction(kind, points.length, !!result, km);
    const pendingCorner = kind === 'rectangle' && points.length === 1;
    const preview = pendingCorner && pointer ? selection(kind, [...points, pointer], km) : result;
    useSelectionOverlay(map, points.length ? preview?.geometry : area?.geometry, points);

    function addPoint(point) {
        setPoints(previous => {
            if (circle) return [point];
            if (kind === 'rectangle' && previous.length) return [previous[0], point];
            return [...previous, point];
        });
    }
    useAreaDrawing(map, location => {
        const point = [location.lng, location.lat];
        if (circle && points.length) {
            const [lng, lat] = points[0];
            setEdgeRadius(String(Math.round(location.distanceTo({ lng, lat })) / 1000));
            setPoints([points[0], point]);
        } else addPoint(point);
    });

    useEffect(() => {
        if (!pendingCorner || !map) return;
        const move = ({ lngLat }) => setPointer([lngLat.wrap().lng, lngLat.lat]);
        const stop = () => setPointer(null);
        map.on('mousemove', move);
        map.on('mouseout', stop);
        return () => {
            map.off('mousemove', move);
            map.off('mouseout', stop);
            setPointer(null);
        };
    }, [map, pendingCorner]);

    useEffect(() => {
        title.current.focus({ preventScroll: true });
    }, [map]);
    useEffect(() => {
        const cancel = event => {
            if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) onCancel();
        };
        document.addEventListener('keydown', cancel);
        return () => document.removeEventListener('keydown', cancel);
    }, [onCancel]);

    const toolbar = <section aria-label="Search by area" className={'space-search space-search--' + side}>
        <div className="space-search-header">
            <h2 ref={title} tabIndex={-1}>Search by area</h2>
            <button type="button" className="space-search-icon" aria-label={collapsed ? 'Expand area search' : 'Minimize area search'}
                aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
                <FontAwesomeIcon icon={collapsed ? faChevronUp : faChevronDown} />
            </button>
        </div>
        {!collapsed && <div className="space-search-body">
            <div role="group" aria-label="Area shape" className="space-search-shapes">
                {Object.entries(modes).map(([value, mode]) => <button type="button" key={value}
                    aria-pressed={kind === value} onClick={() => {
                        if (kind !== value) {
                            setKind(value);
                            setPoints(empty);
                        }
                    }}>
                    <FontAwesomeIcon icon={mode.icon} />{mode.title}
                </button>)}
            </div>
            <p role="status">{hint}</p>
            {circle && <label className="space-search-radius">Radius (km)
                <input type="number" step="any" min="0.001" max="1000" value={radius}
                    onChange={event => { setPoints(points.slice(0, 1)); setTypedRadius(event.target.value); }} />
            </label>}
            <div className="space-search-tools">
                <button type="button" aria-expanded={exact} onClick={() => setExact(!exact)}>
                    <FontAwesomeIcon icon={faLocationCrosshairs} />Coordinates
                </button>
                <button type="button" disabled={!points.length} onClick={() => setPoints(points.slice(0, -1))}>
                    <FontAwesomeIcon icon={faRotateLeft} />Undo
                </button>
                <button type="button" className="space-search-icon" aria-label="Clear drawing" title="Clear drawing"
                    disabled={!points.length} onClick={() => setPoints(empty)}>
                    <FontAwesomeIcon icon={faTrashCan} />
                </button>
            </div>
            {exact && <CoordinateEntry kind={kind} onAdd={point => {
                addPoint(point);
                map?.easeTo?.({ center: point, duration: 250 });
            }} />}
            <div className="space-search-sources">
                <button type="button" onClick={onWatershed}><FontAwesomeIcon icon={faWater} />Watershed</button>
                <button type="button" onClick={onLayers}><FontAwesomeIcon icon={faLayerGroup} />My layers</button>
            </div>
        </div>}
        <footer>
            <button type="button" onClick={onCancel}>Cancel</button>
            <button className="space-search-apply" type="button" disabled={!result} onClick={() => onApply(result)}>
                <FontAwesomeIcon icon={faMagnifyingGlass} />Search projects
            </button>
        </footer>
    </section>;
    const host = map?.getContainer?.()?.closest('.AtlasMap');
    return host ? createPortal(toolbar, host) : toolbar;
}

function ActiveArea({ map, area, onShowResults, onApply }) {
    useSelectionOverlay(map, area.geometry, empty);
    const host = map?.getContainer?.()?.closest('.AtlasMap');
    if (!host || !onShowResults) return null;
    return createPortal(<div className="space-search-active">
        <button type="button" onClick={onShowResults} title={'Show projects in ' + area.label}>
            <FontAwesomeIcon icon={faDrawPolygon} /> <span>Area · {area.label}</span>
        </button>
        <button type="button" onClick={() => onApply(null)} aria-label="Remove area" title="Remove area">×</button>
    </div>, host);
}

export default function SpatialSearchTool({ open, area, ...props }) {
    const [map, setMap] = useState(null);
    const active = open || !!area;
    useEffect(() => {
        if (!active) return;
        // The map owner creates the instance in its mount effect.
        if (window.atlasMapInstance) setMap(window.atlasMapInstance);
        else {
            const id = requestAnimationFrame(() => setMap(window.atlasMapInstance));
            return () => cancelAnimationFrame(id);
        }
    }, [active]);
    if (open) return <DrawArea map={map} area={area} {...props} />;
    return area ? <ActiveArea map={map} area={area} {...props} /> : null;
}
