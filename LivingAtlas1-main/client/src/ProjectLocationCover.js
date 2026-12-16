import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMap } from '@fortawesome/free-solid-svg-icons';
import RepresentationPreview from './RepresentationPreview';
import { validCoordinate } from './representationGeometry';

function formatCoordinate(value, positive, negative) {
    const number = Number(value);
    return `${Math.abs(number).toFixed(1)}°${number < 0 ? negative : positive}`;
}

// Reuse the detail view's geography without issuing map or image requests.
export default function ProjectLocationCover({ project }) {
    const anchor = { lat: project.latitude, lng: project.longitude };
    const points = Array.isArray(project.polygon_vertices) ? project.polygon_vertices.filter(validCoordinate) : [];
    const area = ['image', 'polygon'].includes(project.location_type) && points.length >= 3;
    const sites = project.location_type === 'multipoint' && points.length > 0;
    const center = sites ? points[0] : anchor;
    const valid = area || sites || validCoordinate(anchor);
    const label = area ? 'Study area' : sites && points.length > 1 ? `${points.length} sites`
        : valid ? `${formatCoordinate(center.lat, 'N', 'S')} · ${formatCoordinate(center.lng, 'E', 'W')}`
        : 'Research project';
    return (
        <div className="card-thumbnail card-location-cover">
            {valid ? <RepresentationPreview data={{
                ...project,
                location_type: area ? 'polygon' : sites ? 'multipoint' : 'point',
                polygon_vertices: points,
            }} /> : <FontAwesomeIcon icon={faMap} className="card-location-symbol" />}
            <span>{label}</span>
        </div>
    );
}
