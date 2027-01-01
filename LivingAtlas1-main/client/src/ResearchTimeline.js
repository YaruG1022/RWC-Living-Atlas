import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCalendarDays, faChevronDown, faChevronUp, faPause, faPlay, faRotateLeft } from '@fortawesome/free-solid-svg-icons';
import './ResearchTimeline.css';

function YearInput({ label, year, min, max, pause, onYear }) {
    const [draft, setDraft] = useState(null);
    return <label className="research-time-year">{label}
        <input type="number" inputMode="numeric" min={min} max={max} step="1"
            title={label + ' year (' + min + '–' + max + ')'}
            value={draft ?? year} onFocus={pause}
            onChange={event => {
                const input = event.target;
                if (/^\d+$/.test(input.value) && input.validity.valid) {
                    setDraft(null);
                    onYear(input.valueAsNumber);
                } else setDraft(input.value);
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={event => {
                if (event.key === 'Escape' && draft !== null) {
                    event.stopPropagation();
                    setDraft(null);
                }
                if (event.key === 'Enter') event.currentTarget.blur();
            }} />
    </label>;
}

function YearRange({ min, max, from, to, changeYear, pause }) {
    const rail = useRef(null);
    const drag = useRef(null);
    const start = useRef(null);
    const end = useRef(null);
    const percent = years => (years / (max - min)) * 100 + '%';

    // Route a tap to the closest endpoint. When both are at one year the
    // direction of the first movement chooses the thumb, including on touch.
    function move(event) {
        const current = drag.current;
        if (!current || event.pointerId !== current.id) return;
        const { left, width } = rail.current.getBoundingClientRect();
        if (!width) return;
        const fraction = Math.max(0, Math.min(1, (event.clientX - left) / width));
        const year = min + Math.round(fraction * (max - min));
        if (!current.side) {
            if (from === to && year === from) return;
            current.side = year <= (from + to) / 2 ? 'from' : 'to';
            (current.side === 'from' ? start : end).current.focus({ preventScroll: true });
        }
        changeYear(current.side, year);
    }

    return <div className="research-time-range" role="group" aria-label="Research year range"
        onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            pause();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId };
            move(event);
        }}
        onPointerMove={move} onLostPointerCapture={() => { drag.current = null; }}>
        <div className="research-time-rail" ref={rail}>
            <div style={{ left: percent(from - min), width: percent(to - from) }} />
        </div>
        <input type="range" ref={start} aria-label="Start year" min={min} max={max}
            value={from} onChange={event => changeYear('from', event.target.valueAsNumber)} />
        <input type="range" ref={end} aria-label="End year" min={min} max={max}
            value={to} onChange={event => changeYear('to', event.target.valueAsNumber)} />
        <div className="research-time-ends" aria-hidden="true"><span>{min}</span><span>{max}</span></div>
    </div>;
}

function Timeline({ domain, value, onChange, counts, expanded, onExpandedChange }) {
    const [playing, setPlaying] = useState(false);
    const toggle = useRef(null);
    const { min, max } = domain || {};
    const { from, to, includeUndated } = value ?? { from: min, to: max, includeUndated: false };
    const range = from === to ? from : from + '–' + to;
    const canPlay = min < max;
    const active = Boolean(value);
    const action = playing ? 'Pause' : from === max ? 'Replay' : 'Play';

    // A new map view or count update must not restart a running frame.
    const change = useRef(onChange);
    useEffect(() => { change.current = onChange; }, [onChange]);
    useEffect(() => {
        if (!playing) return;
        if (!expanded || !active || from !== to || from >= max || !canPlay) {
            setPlaying(false);
            return;
        }
        const next = from + 1;
        const timer = setTimeout(() => change.current({ from: next, to: next, includeUndated }), 1100);
        return () => clearTimeout(timer);
    }, [playing, expanded, active, from, to, max, canPlay, includeUndated]);

    function play() {
        if (!playing) {
            const first = from >= max ? min : from;
            onChange({ from: first, to: first, includeUndated });
        }
        setPlaying(!playing);
    }

    function changeYear(side, year) {
        setPlaying(false);
        const next = side === 'from' ? Math.min(to, year) : Math.max(from, year);
        if (next !== (side === 'from' ? from : to)) onChange({ from, to, includeUndated, [side]: next });
    }

    return <section className={'research-time' + (expanded ? ' research-time--expanded' : '')}
        aria-label="Research timeline" onKeyDown={event => {
            if (expanded && event.key === 'Escape') {
                event.stopPropagation();
                toggle.current.focus();
                onExpandedChange(false);
            }
        }}>
        <div className="research-time-heading">
            <button type="button" ref={toggle} className="research-time-toggle"
                data-onboarding-target="map-research-timeline" aria-expanded={expanded}
                aria-label="Research timeline" onClick={() => onExpandedChange(!expanded)}>
                <FontAwesomeIcon icon={faCalendarDays} />
                <span>Research timeline</span>
                {!expanded && value && <strong>{range}</strong>}
                <FontAwesomeIcon icon={expanded ? faChevronDown : faChevronUp} />
            </button>
            {expanded && <>
                <button type="button" className="research-time-reset" title="Reset timeline" aria-label="Reset timeline"
                    disabled={!value} onClick={() => { setPlaying(false); onChange(null); }}>
                    <FontAwesomeIcon icon={faRotateLeft} /><span>Reset</span>
                </button>
                {canPlay && <button className="research-time-play" type="button" aria-label={action}
                    title={action + ' research years'} onClick={play}>
                    <FontAwesomeIcon icon={playing ? faPause : faPlay} /><span>{action}</span>
                </button>}
            </>}
        </div>
        {expanded && <>
            {canPlay ? <div className="research-time-selection">
                <YearInput label="From" year={from} min={min} max={to} pause={() => setPlaying(false)}
                    onYear={year => changeYear('from', year)} />
                <YearRange min={min} max={max} from={from} to={to} changeYear={changeYear} pause={() => setPlaying(false)} />
                <YearInput label="To" year={to} min={from} max={max} pause={() => setPlaying(false)}
                    onYear={year => changeYear('to', year)} />
            </div> : <p className="research-time-empty">
                {domain ? <>The only recorded research year is <b>{min}</b>.</>
                    : counts.total ? 'No research years recorded. Posting dates are excluded.' : 'No dated projects match these filters.'}
                {!domain && value && <> Selected years <b>{range}</b>.</>}
            </p>}
            <div className="research-time-summary">
                <div role="status" aria-atomic="true">
                    <strong>{counts.total} {counts.total === 1 ? 'project' : 'projects'}</strong>{' '}
                    <span>{counts.ongoing} ongoing</span>{' '}
                    <span>{counts.completed} completed</span>
                </div>
                {(domain || value) && <label title="Include projects without a recorded research year">
                    <input type="checkbox" checked={!value || includeUndated}
                        onChange={event => onChange({ from, to, includeUndated: event.target.checked })} />
                    Include undated{counts.undated > 0 && ' (' + counts.undated + ')'}
                </label>}
            </div>
        </>}
    </section>;
}

export default function ResearchTimeline({ hidden, ...props }) {
    const [host, setHost] = useState(null);
    useEffect(() => {
        if (!hidden) setHost(window.atlasMapInstance?.getContainer?.()?.closest('.AtlasMap') ?? document.querySelector('.AtlasMap'));
    }, [hidden]);
    if (hidden) return null;
    const timeline = <Timeline {...props} key={props.domain?.min + '-' + props.domain?.max} />;
    return host ? createPortal(timeline, host) : timeline;
}
