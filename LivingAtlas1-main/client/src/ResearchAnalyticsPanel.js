import React, { useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChartColumn, faChevronLeft, faChevronRight, faClock, faFire, faTimes, faArrowRight } from '@fortawesome/free-solid-svg-icons';
import ProjectFilterChips from './ProjectFilterChips';
import { groupCounts } from './researchAnalytics';
import { loadWatersheds, watershedStats } from './watershedStats';
import { HEATMAP_GRADIENT } from './projectHeatmap';
import './ResearchAnalyticsPanel.css';

const views = ['Years', 'Breakdown', 'Watersheds'];
const pageSize = 8;

function YearChart({ years, timeline, onTimeline, onToggleTimeline, timelineExpanded }) {
    const last = Math.max(0, years.length - pageSize);
    const [page, setPage] = useState(null);
    const index = timeline ? years.findIndex(row => row.year >= timeline.from) : -1;
    const start = Math.min(page ?? (index < 0 ? last : Math.floor(index / pageSize) * pageSize), last);
    const rows = years.slice(start, start + pageSize);
    const peak = Math.max(1, ...rows.map(row => row.active));
    return <section className="ra-section">
        <div className="ra-row"><h3>Projects by year</h3>
            {last > 0 && <div className="ra-arrows">
                <button type="button" aria-label="Earlier years" disabled={!start}
                    onClick={() => setPage(Math.max(0, start - pageSize))}><FontAwesomeIcon icon={faChevronLeft} /></button>
                <button type="button" aria-label="Later years" disabled={start === last}
                    onClick={() => setPage(Math.min(last, start + pageSize))}><FontAwesomeIcon icon={faChevronRight} /></button>
            </div>}
        </div>
        {!rows.length ? <p>No research years recorded for these projects. Posting dates are excluded.</p> : <>
            <div className="ra-key"><span>In study period</span><span>Started</span></div>
            <div className="ra-years">
                {rows.map(({ year, started, active }) => {
                    const selected = !!timeline && year >= timeline.from && year <= timeline.to;
                    return <button key={year} type="button" aria-pressed={selected}
                        aria-label={year + ', ' + active + ' in study period, ' + started + ' started'}
                        onClick={() => onTimeline(timeline?.from === year && timeline.to === year
                            ? null : { from: year, to: year, includeUndated: false })}>
                        <span>{year}</span>
                        <span className="ra-year-track" aria-hidden="true">
                            <i style={{ width: 100 * active / peak + '%' }} />
                            <i style={{ width: 100 * started / peak + '%' }} />
                        </span>
                        <b>{active}</b><b>{started}</b>
                    </button>;
                })}
            </div>
            <p>Select a year to filter the map and totals. This chart keeps all years for context. Starts use recorded start years only.</p>
            <button type="button" className="ra-outline" onClick={() => onToggleTimeline(!timelineExpanded)}>
                <FontAwesomeIcon icon={faClock} /> {timelineExpanded ? 'Collapse timeline' : 'Open research timeline'}
            </button>
        </>}
    </section>;
}

function Breakdown({ cards, group, field, title, onGroup }) {
    const [expanded, setExpanded] = useState(false);
    const { rows, missing } = useMemo(() => groupCounts(cards, field), [cards, field]);
    return <section className="ra-section">
        <h3>{title}</h3>
        {field === 'topic' && <p>Based on tags. A project can have several topics.</p>}
        {(expanded ? rows : rows.slice(0, 5)).map(row => {
            const active = group?.field === field && group.label.toLowerCase() === row.label.toLowerCase();
            return <button type="button" key={row.label} className="ra-bar" aria-pressed={active}
                onClick={() => onGroup(active ? null : { field, label: row.label })}>
                <span>{row.label}</span><b>{row.count}</b>
                <i aria-hidden="true"><i style={{ width: 100 * row.count / cards.length + '%' }} /></i>
            </button>;
        })}
        {missing > 0 && <p>{missing} of {cards.length} missing {title.toLowerCase()}</p>}
        {rows.length > 5 && <button type="button" className="ra-link" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show all ' + rows.length}</button>}
    </section>;
}

function BasinTable({ cards, onArea, replacing }) {
    const [basins, setBasins] = useState(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        loadWatersheds(controller.signal).then(data => {
            if (!controller.signal.aborted) setBasins(data);
        }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [attempt]);
    const results = useMemo(() => basins && watershedStats(basins, cards), [basins, cards]);
    if (failed) return <div role="alert"><p>Could not load watershed boundaries.</p>
        <button type="button" className="ra-outline" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Try again</button></div>;
    if (!results) return <p role="status">Loading watershed boundaries…</p>;
    return <section className="ra-section">
        <h3>Projects by watershed</h3>
        <p>Open data is the share of projects marked “Open data” in each watershed. A project can intersect several watersheds.</p>
        {results.rows.length > 0 && <>
            <p>Select a watershed to {replacing ? 'replace the current search area' : 'search its full boundary'}.</p>
            <table className="ra-basins">
                <thead><tr><th scope="col">Watershed</th><th scope="col">Projects</th><th scope="col">Open data</th></tr></thead>
                <tbody>{results.rows.map(row => <tr key={row.code}>
                    <th scope="row"><button type="button" onClick={() => onArea(row.area)}
                        title={'Search in ' + row.name}>{row.name}<small>{row.code}</small></button></th>
                    <td>{row.count}</td><td>{Math.round(100 * row.open / row.count)}%<small>{row.open} of {row.count}</small></td>
                </tr>)}</tbody>
            </table>
        </>}
        {results.outside > 0 && <p>{results.outside} of {cards.length} outside coverage or missing a usable location.</p>}
        <p>Based on {basins.length} generalized USGS HUC8 subbasins intersecting Washington, Oregon and Idaho.</p>
    </section>;
}

export default function ResearchAnalyticsPanel({ cards, counts, years, timeline, onTimeline, group, onGroup, chips, onClear,
    onArea, failed, loading, onRetry, heatmap, onHeatmapChange, onClose, onShowProjects, onToggleTimeline, timelineExpanded }) {
    const [view, setView] = useState(views[0]);
    useEffect(() => {
        const escape = event => {
            if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) onClose();
        };
        document.addEventListener('keydown', escape);
        return () => document.removeEventListener('keydown', escape);
    }, [onClose]);
    return <aside aria-label="Research analytics" className="research-analytics" data-onboarding-target="analytics-panel">
        <div className="ra-title ra-row">
            <h2><FontAwesomeIcon icon={faChartColumn} /> Research analytics</h2>
            <button type="button" className="ra-close" aria-label="Close research analytics" onClick={onClose}><FontAwesomeIcon icon={faTimes} /></button>
        </div>
        <div className="ra-scroll">
            <p className="ra-scope">Only Living Atlas projects you can access that match your current filters are counted.</p>
            {chips.length > 0 && <div className="ra-filters"><ProjectFilterChips chips={chips} />
                <button type="button" className="ra-link" onClick={onClear}>Clear all</button></div>}
            {failed ? <div role="alert"><p>Could not load projects for analysis.</p>
                <button type="button" className="ra-outline" onClick={onRetry}>Try again</button></div>
                : loading ? <p role="status">Loading projects…</p> : <>
                <dl className="ra-counts" aria-label="Matching projects">
                    <div><dt>Projects</dt><dd>{counts.total}</dd></div>
                    <div><dt>Ongoing</dt><dd>{counts.ongoing}</dd></div>
                    <div><dt>Completed</dt><dd>{counts.completed}</dd></div>
                </dl>
                <div className="ra-row ra-minor"><span>{counts.undated} undated</span><span>{counts.open} with open data</span></div>
                <button type="button" className="ra-switch ra-row" role="switch" aria-checked={heatmap}
                    onClick={() => onHeatmapChange(!heatmap)}>
                    <span><FontAwesomeIcon icon={faFire} /> Density heatmap</span><i aria-hidden="true" />
                </button>
                {heatmap && <div className="ra-density">
                    <div>Low <i style={{ background: HEATMAP_GRADIENT }} /> High</div>
                    <p>Relative density at this zoom. Each mapped project has equal weight, shared across its sites. Areas use a center point.</p>
                </div>}
                <div className="ra-tabs" role="group" aria-label="Analysis view">
                    {views.map(name => <button type="button" key={name} aria-pressed={name === view} onClick={() => setView(name)}>{name}</button>)}
                </div>
                {!counts.total && <p role="status">No matching projects. Try a wider search area or remove a filter.</p>}
                {view === 'Years' && <YearChart years={years} timeline={timeline} onTimeline={onTimeline}
                    onToggleTimeline={onToggleTimeline} timelineExpanded={timelineExpanded} />}
                {view === 'Breakdown' && counts.total > 0 && <>
                    <p>Choose a group to filter the map. Remove its filter to see all groups again.</p>
                    {[['topic', 'Topics'], ['organization', 'Organizations'], ['status', 'Project status'], ['data', 'Data availability']]
                        .map(([field, title]) => <Breakdown key={field} {...{ field, title, cards, group, onGroup }} />)}
                </>}
                {view === 'Watersheds' && <BasinTable cards={cards} onArea={onArea} replacing={chips.some(c => ['scope', 'area'].includes(c.key))} />}
            </>}
        </div>
        <div className="ra-bottom"><button type="button" onClick={onShowProjects}>View projects <FontAwesomeIcon icon={faArrowRight} /></button></div>
    </aside>;
}
