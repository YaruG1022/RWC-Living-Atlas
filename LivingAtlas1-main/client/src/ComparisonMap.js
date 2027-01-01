import React, { useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faExpand, faTimes } from '@fortawesome/free-solid-svg-icons';
import { groupNearbyPoints } from './projectClusters';
import { heatmapData } from './projectHeatmap';
import './ComparisonMap.css';

const colors = ['#126961', '#315a9a', '#a05221', '#7254a0'];

// Exclude the largest gap around the globe so sites on opposite sides of
// the date line share a local extent. Use the closest copy to the camera.
export function comparisonBounds(points, center) {
    if (!points.length) return null;
    const longitudes = [];
    let south = Infinity, north = -Infinity;
    for (const [lng, lat] of points) {
        longitudes.push(lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
    }
    longitudes.sort((a, b) => a - b);
    let west = longitudes[0], east = longitudes[longitudes.length - 1];
    let gap = west + 360 - east;
    for (let i = 1; i < longitudes.length; i++) {
        const width = longitudes[i] - longitudes[i - 1];
        if (width > gap) {
            gap = width;
            west = longitudes[i];
            east = longitudes[i - 1] + 360;
        }
    }
    const offset = 360 * Math.round((center - (west + east) / 2) / 360);
    return [[west + offset, south], [east + offset, north]];
}

function mapProject(card, index) {
    // Use the same validated sites and area centers as the density view.
    const sites = heatmapData([card]).features.map(point => point.geometry.coordinates);
    const area = ['polygon', 'image'].includes(card.location_type);
    const extent = [...sites];
    if (area && sites.length && Array.isArray(card.polygon_vertices)) {
        for (const vertex of card.polygon_vertices) {
            const { lng, lat } = vertex || {};
            if ([lng, lat].every(n => Number.isFinite(n) || (typeof n === 'string' && n.trim())) &&
                Math.abs(lng) <= 180 && Math.abs(lat) <= 90) extent.push([Number(lng), Number(lat)]);
        }
    }
    return { cardID: card.cardID, index, title: card.title || 'Untitled project', sites, extent, area };
}

function fit(map, points, key) {
    if (!map || !points.length) return;
    const { clientHeight, clientWidth } = map.getContainer();
    const side = Math.min(70, Math.floor(clientWidth * 0.22));
    const top = Math.min(75, Math.floor(clientHeight * 0.2));
    const bottom = Math.min(key.offsetHeight + 90, Math.floor(clientHeight * 0.6));
    map.fitBounds(comparisonBounds(points, map.getCenter().lng), {
        padding: { top, bottom, left: side, right: side }, maxZoom: 14, duration: 0,
    });
}

function NumberBadge({ index }) {
    return <span className="comparison-map-number" style={{ background: colors[index] }}>{index + 1}</span>;
}

function SiteMarkers({ map, projects }) {
    const [, redraw] = useReducer(n => n + 1, 0);
    useLayoutEffect(() => {
        map.on('move', redraw);
        map.on('resize', redraw);
        return () => {
            map.off('move', redraw);
            map.off('resize', redraw);
        };
    }, [map]);
    const points = useMemo(() => projects.flatMap(feature =>
        feature.sites.map(coordinates => ({ feature, coordinates }))), [projects]);
    // Co-located studies share a pin with one visible number per project.
    // Render below the map controls, without adding data to the basemap style.
    return createPortal(<div aria-hidden="true" className="comparison-map-sites">
        {groupNearbyPoints(points, map).map(({ projects: group, points: sites, sumX, sumY }, i) =>
            <div key={i} className="comparison-map-pin"
                style={{ left: sumX / sites.length, top: sumY / sites.length }}>
                {Array.from(group.values(), project => <NumberBadge key={project.index} index={project.index} />)}
            </div>)}
    </div>, map.getCanvasContainer());
}

export default function ComparisonMap({ cards, onBack, onExit }) {
    const key = useRef(null);
    const [map, setMap] = useState(() => window.atlasMapInstance);
    const projects = useMemo(() => cards.map(mapProject), [cards]);
    const all = useMemo(() => projects.flatMap(project => project.extent), [projects]);
    useLayoutEffect(() => {
        if (!map) return;
        const camera = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
        let disposed = false;
        const removed = () => {
            disposed = true;
            setMap(null);
        };
        map.on('remove', removed);
        fit(map, all, key.current);
        return () => {
            map.off('remove', removed);
            // Keep a previous In View search at its original location.
            if (!disposed && window.atlasMapInstance === map && all.length) map.jumpTo(camera);
        };
    }, [map, all]);
    const legend = <section className="comparison-map-key" aria-label="Comparison map" ref={key}>
        <div className="comparison-map-actions">
            <button type="button" onClick={onBack} aria-label="Back to comparison">
                <FontAwesomeIcon icon={faArrowLeft} /> Comparison
            </button>
            <button type="button" disabled={!map || !all.length} onClick={() => fit(map, all, key.current)}>
                <FontAwesomeIcon icon={faExpand} /> Fit all
            </button>
            <button type="button" onClick={onExit} aria-label="Exit comparison map" title="Exit comparison map">
                <FontAwesomeIcon icon={faTimes} />
            </button>
        </div>
        {map ? <div className="comparison-map-projects">
            {projects.map(project => <button type="button" key={project.cardID}
                disabled={!project.sites.length} title={project.title}
                onClick={() => fit(map, project.extent, key.current)}>
                <NumberBadge index={project.index} />
                <span className="comparison-map-title">{project.title}</span>
                {!project.sites.length && <small>No location</small>}
            </button>)}
        </div> : <p role="status">Map unavailable.</p>}
        {map && projects.some(p => p.area && p.sites.length) && <p>Areas and images use center points.</p>}
    </section>;
    const host = map?.getContainer().closest('.AtlasMap');
    return <>
        {map && <SiteMarkers map={map} projects={projects} />}
        {createPortal(legend, host || document.body)}
    </>;
}
