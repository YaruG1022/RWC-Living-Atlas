import { hasCardLocationEdits, isCardLocationEditing } from './cardLocationEditing';

// Compare screen pixels so the same threshold works with fractional zoom,
// latitude, rotation and pitch. Each anchor is indexed in one grid cell.
// Checking the eight adjacent cells avoids seams at cell boundaries.
const RADIUS = 44;

export function groupNearbyPoints(points, map) {
    const grid = new Map();
    const groups = [];
    const center = map.getCenter().lng;
    for (const point of points) {
        const [lng, lat] = point.coordinates;
        // Project the same copy of the world as the user's map.
        const wrappedLng = lng + 360 * Math.round((center - lng) / 360);
        const { x, y } = map.project([wrappedLng, lat]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const col = Math.floor(x / RADIUS);
        const row = Math.floor(y / RADIUS);
        let nearest;
        let distance = RADIUS ** 2;
        for (let i = col - 1; i <= col + 1; i++) {
            for (let j = row - 1; j <= row + 1; j++) {
                const bucket = grid.get(i + ':' + j);
                if (!bucket) continue;
                for (const group of bucket) {
                    const squared = (group.x - x) ** 2 + (group.y - y) ** 2;
                    if (squared <= distance) {
                        nearest = group;
                        distance = squared;
                    }
                }
            }
        }
        if (!nearest) {
            nearest = { x, y, points: [], projects: new Map(), sumX: 0, sumY: 0 };
            groups.push(nearest);
            const key = col + ':' + row;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(nearest);
        }
        nearest.points.push(point);
        nearest.projects.set(String(point.feature.cardID), point.feature);
        nearest.sumX += x;
        nearest.sumY += y;
    }
    return groups;
}

function projectList(projects, open, zoom) {
    const panel = document.createElement('section');
    panel.className = 'atlas-cluster-list';
    const heading = document.createElement('h3');
    heading.textContent = projects.size + ' nearby projects';
    const list = document.createElement('ul');
    for (const project of projects.values()) {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = project.title || 'Untitled project';
        const author = project.org || project.name || project.username;
        if (author) {
            const text = document.createElement('small');
            text.textContent = author;
            button.append(text);
        }
        button.addEventListener('click', () => open(project.cardID));
        row.append(button);
        list.append(row);
    }
    panel.append(heading, list);
    if (zoom) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'atlas-cluster-zoom';
        button.textContent = 'Zoom in';
        button.addEventListener('click', zoom);
        panel.append(button);
    }
    return panel;
}

// Only attach individual markers that are currently shown. Detached Mapbox
// markers do not run a per-frame move handler or intercept search drawing.
export function createProjectClusters(map, mapboxgl, closePin) {
    let points = [];
    let singles = new Set();
    let clusters = [];
    let popup;
    let options = {};
    let enabled = true;

    function closeList() {
        popup?.remove();
        popup = null;
    }

    function showProjects(button, projects, center) {
        if (hasCardLocationEdits() || options.drawing) return;
        const wasOpen = button.getAttribute('aria-expanded') === 'true';
        closeList();
        if (wasOpen) return;
        closePin();
        const open = cardID => {
            closeList();
            window.dispatchEvent(new CustomEvent('atlas:open-card-learn-more', { detail: { cardID } }));
        };
        const zoom = map.getZoom() < map.getMaxZoom() ? () => {
            closeList();
            map.easeTo({ center, zoom: Math.min(map.getMaxZoom(), map.getZoom() + 2) });
        } : null;
        const list = projectList(projects, open, zoom);
        list.style.setProperty('--cluster-map-width', map.getContainer().clientWidth + 'px');
        list.style.setProperty('--cluster-map-height', map.getContainer().clientHeight + 'px');
        button.setAttribute('aria-expanded', 'true');
        popup = new mapboxgl.Popup({ className: 'atlas-cluster-popup', offset: 22, maxWidth: 'none' })
            .setLngLat(center).setDOMContent(list).addTo(map);
        const current = popup;
        current.getElement().addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                current.remove();
                button.focus();
            }
        });
        current.on('close', () => {
            if (popup === current) popup = null;
            button.setAttribute('aria-expanded', 'false');
        });
    }

    function refresh() {
        closeList();
        clusters.forEach(marker => marker.remove());
        clusters = [];
        const { visible, ids, drawing } = options;
        const candidates = visible ? points.filter(({ feature }) =>
            (!ids || ids.has(String(feature.cardID))) && !isCardLocationEditing(feature.cardID)
        ) : [];
        const next = new Set();
        const groups = enabled ? groupNearbyPoints(candidates, map) : [{ points: candidates }];
        for (const group of groups) {
            // A single multipoint study retains its individual site icons.
            if (!enabled || group.projects.size === 1) {
                for (const { marker } of group.points) {
                    const el = marker.getElement();
                    el.classList.toggle('atlas-search-match', Boolean(ids));
                    el.inert = Boolean(drawing);
                    if (!singles.has(marker)) marker.addTo(map);
                    next.add(marker);
                }
                continue;
            }
            const center = map.unproject([group.sumX / group.points.length, group.sumY / group.points.length]);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'atlas-project-cluster';
            button.textContent = String(group.projects.size);
            button.setAttribute('aria-label', 'Show ' + group.projects.size + ' nearby projects');
            button.setAttribute('aria-expanded', 'false');
            button.inert = Boolean(drawing);
            button.addEventListener('click', event => {
                event.stopPropagation();
                showProjects(button, group.projects, center);
            });
            clusters.push(new mapboxgl.Marker({ element: button }).setLngLat(center).addTo(map));
        }
        singles.forEach(marker => { if (!next.has(marker)) marker.remove(); });
        singles = next;
    }

    map.on('zoomend', refresh);
    map.on('pitchend', refresh);
    return {
        closeList,
        update(nextPoints, nextOptions) {
            points = nextPoints;
            options = nextOptions;
            refresh();
        },
        toggle() {
            enabled = !enabled;
            refresh();
            return enabled;
        },
        destroy() {
            map.off('zoomend', refresh);
            map.off('pitchend', refresh);
            closeList();
            clusters.forEach(marker => marker.remove());
            singles.forEach(marker => marker.remove());
        },
    };
}
