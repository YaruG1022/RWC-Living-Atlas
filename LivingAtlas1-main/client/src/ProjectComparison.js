import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Modal from 'react-modal';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faColumns, faDownload, faMap, faTimes, faBookmark, faCheck } from '@fortawesome/free-solid-svg-icons';
import { formatResearchPeriod } from './projectResearch';
import { fetchComparison, loadComparisons, saveComparison, removeComparison } from './comparisonStore';
import ComparisonTable from './ComparisonTable';
import { downloadComparison } from './comparisonExport';
import ComparisonMap from './ComparisonMap';
import './ProjectComparison.css';

export function CompareButton({ active, onClick }) {
    return <button type="button" className="pc-toggle" aria-pressed={active} onClick={onClick}
        title="Compare projects" data-onboarding-target="compare-projects">
        <FontAwesomeIcon icon={faColumns} /> Compare
    </button>;
}

function SavedSets({ email, cards, onOpen }) {
    const [sets, setSets] = useState([]);
    const [pending, setPending] = useState(true);
    const [error, setError] = useState('');
    const [confirmId, setConfirmId] = useState(null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        setPending(true);
        setError('');
        loadComparisons(email).then(items => {
            if (active) setSets(items);
        }).catch(() => {
            if (active) setError('Could not load saved comparisons.');
        }).finally(() => { if (active) setPending(false); });
        return () => { active = false; };
    }, [email, attempt]);

    async function remove(id) {
        setPending(true);
        try {
            setSets(await removeComparison(email, id));
            setConfirmId(null);
        } catch {
            setError('Could not remove this comparison.');
        } finally {
            setPending(false);
        }
    }

    if (pending) return <p role="status">Updating saved comparisons…</p>;
    if (error) return <p role="alert">{error} <button type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button></p>;
    if (!sets.length) return <p>No saved comparisons yet. Select two to four projects, compare them, then choose Save.</p>;
    return <>
        <p>Saved sets keep project numbers only. Open a set to see current details.</p>
        {sets.map(({ id, projectIds }) => <div key={id} className="pc-saved">
            <button type="button" className="pc-open-set" onClick={() => onOpen(projectIds)}>
                <strong>{projectIds.length} projects</strong>
                <span>{projectIds.map(key => cards.get(key)?.title || 'Project #' + key).join(' · ')}</span>
            </button>
            {confirmId === id ? <div>Remove this saved set?
                <button type="button" onClick={() => remove(id)}>Yes, remove</button>
                <button type="button" onClick={() => setConfirmId(null)}>Cancel</button>
            </div> : <button type="button" onClick={() => setConfirmId(id)}>Remove</button>}
        </div>)}
    </>;
}

function Picker({ cards, email, ids, onSelect, onOpen, onDone, loading, failed, onRetry }) {
    const [saved, setSaved] = useState(false);
    const byId = new Map(cards.map(card => [Number(card.cardID), card]));
    const full = ids.length === 4;
    const deselect = id => onSelect(ids.filter(value => value !== id));
    return <section className="pc-picker" aria-label="Choose projects to compare" data-onboarding-target="card-list-area">
        <div className="pc-bar">
            <strong>{saved ? 'Saved comparisons' : 'Select 2–4 projects'}</strong>
            {email && <button type="button" onClick={() => setSaved(!saved)}>
                <FontAwesomeIcon icon={saved ? faColumns : faBookmark} /> {saved ? 'Choose projects' : 'Saved'}
            </button>}
            <button type="button" onClick={onDone} aria-label="Exit comparison mode" title="Exit comparison mode"><FontAwesomeIcon icon={faTimes} /></button>
        </div>
        {!saved && ids.length > 0 && <div className="pc-chips">
            {ids.map((id, index) => {
                const title = byId.get(id)?.title || 'Project #' + id;
                return <button type="button" key={id} onClick={() => deselect(id)} aria-label={'Remove ' + title} title={title}>
                    {index + 1}<span>{title}</span><FontAwesomeIcon icon={faTimes} />
                </button>;
            })}
        </div>}
        <div className="pc-choices">
            {saved ? <SavedSets email={email} cards={byId} onOpen={onOpen} />
                : failed ? <p role="alert">Could not load projects. <button type="button" onClick={onRetry}>Try again</button></p>
                : loading ? <p role="status">Loading projects…</p>
                : !cards.length ? <p>No matching projects. Change the search or filters above to see more.</p>
                : cards.map(card => {
                    const id = Number(card.cardID);
                    const selected = ids.includes(id);
                    const info = [card.research?.study_area, formatResearchPeriod(card.research), card.org]
                        .filter(text => text && !/^(none|n\/a)$/i.test(text)).join(' · ');
                    return <label key={id} className={'pc-option' + (selected ? ' is-selected' : '')}>
                        <input type="checkbox" aria-label={card.title || 'Project #' + id} checked={selected}
                            disabled={!selected && full} onChange={() => selected ? deselect(id) : onSelect([...ids, id])} />
                        <span><strong>{card.title || 'Project #' + id}</strong>{info && <small>{info}</small>}</span>
                    </label>;
                })}
        </div>
        {!saved && <div className="pc-bottom">
            <span role="status">{full ? '4 selected · limit reached' : ids.length + ' of 4 selected'}</span>
            <button type="button" className="pc-primary" disabled={ids.length < 2} onClick={() => onOpen(ids)}>
                <FontAwesomeIcon icon={faColumns} /> Compare{ids.length >= 2 ? ' ' + ids.length : ''}
            </button>
        </div>}
    </section>;
}

export default function ProjectComparison({ cards, email, loading, failed, onRetry, onDone, mapOpen, onMapChange }) {
    const [ids, setIds] = useState([]);
    const [result, setResult] = useState(null);
    const [differences, setDifferences] = useState(false);
    const [busy, setBusy] = useState(false);
    const request = useRef(null);

    // Content2 unmounts this component whenever the viewer or role changes.
    // Cancel pending reads before any old response can open the map or download a file.
    useLayoutEffect(() => () => request.current?.abort(), []);
    useEffect(() => {
        if (!mapOpen && result?.map) setResult(null);
    }, [mapOpen, result]);
    function edit() {
        request.current?.abort();
        setResult(null);
        setBusy(false);
        if (mapOpen) onMapChange(false);
    }

    async function run(action, selection = ids) {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setBusy(true);
        if (mapOpen) onMapChange(false);
        if (action === 'open') {
            setIds(selection);
            setDifferences(false);
        }
        if (action === 'open' || action === 'return') setResult({ loading: true });
        try {
            const fresh = await fetchComparison(selection, signal);
            if (signal.aborted) return;
            if (fresh.unavailableIds.length || fresh.cards.length !== selection.length) {
                setIds(fresh.cards.map(card => Number(card.cardID)));
                setResult({ missing: true });
                onRetry();
                return;
            }
            const next = { cards: fresh.cards };
            if (action === 'map') {
                next.map = true;
                onMapChange(true);
            } else if (action === 'export') {
                downloadComparison(fresh.cards, differences);
                next.message = 'CSV downloaded';
            } else if (action === 'save') {
                await saveComparison(email, selection);
                next.message = 'Saved to your account';
            }
            if (!signal.aborted) setResult(next);
        } catch {
            if (!signal.aborted) setResult({ error: action === 'save' ? 'Could not save this comparison.'
                : action === 'export' ? 'Could not export this comparison.' : 'Could not open this comparison.' });
        } finally {
            if (!signal.aborted) setBusy(false);
        }
    }

    return <>
        <Picker {...{ cards, email, ids, onSelect: setIds, onDone, loading, failed, onRetry }}
            onOpen={selection => run('open', selection)} />
        {mapOpen && result?.map && <ComparisonMap cards={result.cards} onBack={() => run('return')} onExit={edit} />}
        {result && !result.map && <Modal isOpen contentLabel="Project comparison" onRequestClose={edit}
            className="pc-dialog" overlayClassName="pc-overlay">
            <header className="pc-heading">
                <h2>Project comparison</h2>
                <button type="button" title="Edit selection" aria-label="Close comparison" onClick={edit}><FontAwesomeIcon icon={faTimes} /></button>
            </header>
            {result.cards ? <>
                <div className="pc-actions">
                    <label><input type="checkbox" checked={differences} onChange={event => setDifferences(event.target.checked)} />
                        Differences only</label>
                    <button type="button" onClick={() => run('map')} disabled={busy}><FontAwesomeIcon icon={faMap} /> View on map</button>
                    {email && <button type="button" onClick={() => run('save')} disabled={busy}><FontAwesomeIcon icon={faBookmark} /> Save</button>}
                    <button type="button" className="pc-primary" onClick={() => run('export')} disabled={busy}>
                        <FontAwesomeIcon icon={faDownload} /> Export CSV
                    </button>
                </div>
                <ComparisonTable cards={result.cards} differencesOnly={differences} />
                <footer className="pc-summary">
                    {busy ? <span role="status">Checking project access…</span>
                        : result.message ? <span role="status"><FontAwesomeIcon icon={faCheck} /> {result.message}</span>
                        : <span>{email ? 'Only you can open your saved sets.' : 'Sign in to save a comparison.'}</span>}
                    <button type="button" onClick={edit}>Edit selection</button>
                </footer>
            </> : <div className="pc-notice">
                {result.loading ? <p role="status">Checking project access…</p> : <>
                    <p role="alert">{result.missing
                        ? 'One or more projects are no longer available. They have been removed from this selection.'
                        : result.error}</p>
                    <button type="button" onClick={edit}>Edit selection</button>
                    {result.error && <button type="button" onClick={() => run('return')}>Reload projects</button>}
                </>}
            </div>}
        </Modal>}
    </>;
}
