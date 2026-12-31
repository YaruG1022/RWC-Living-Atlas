import React, { useEffect, useReducer, useState } from 'react';
import { Link, useHistory, useLocation } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
    faBell, faBookmark, faCheck, faClockRotateLeft, faComments, faEnvelope,
    faFolderOpen, faLayerGroup, faLock, faMagnifyingGlass, faPenToSquare,
    faPlus, faRotateRight, faRss, faUsers,
} from '@fortawesome/free-solid-svg-icons';
import api from './api';
import { showAppConfirm } from './appDialogs';
import { projectPath } from './projectCitation';
import WorkspaceDrafts, { fetchDraftList } from './WorkspaceDrafts';
import { teamRoles } from './teamRoles';
import { loadSearches, removeSearch } from './workspaceSearch';
import './Workspace.css';

const sections = {
    projects: ['My projects', faFolderOpen, 'Create a project to share your research on the map.'],
    drafts: ['Drafts', faPenToSquare],
    collaborations: ['Collaborations', faUsers, 'Projects you join as a viewer or editor will appear here.'],
    saved: ['Saved projects', faBookmark, 'Select the heart on a project to save it here.'],
    following: ['Following', faRss, 'Open a public project and choose Follow to receive updates.'],
    notifications: ['Notifications', faBell, 'No notifications yet. Follow a project to get updates.'],
    invitations: ['Invitations', faEnvelope, 'You have no pending invitations.'],
    comments: ['My comments', faComments, 'Open Comments on a project to join the discussion.'],
    recent: ['Recently viewed', faClockRotateLeft, 'Open a project to add it to your recent history.'],
    searches: ['Saved searches', faMagnifyingGlass, 'Search in the Projects panel and save your search to run it again.'],
};
const activity = {
    comment: 'commented on', update: 'updated', invitation: 'invited you to collaborate on',
    accepted: 'accepted your invitation to', declined: 'declined your invitation to',
};
const sectionUrl = id => id === 'projects' ? '/workspace' : '/workspace?tab=' + id;

function Timestamp({ value, prefix = '' }) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return null;
    return <time dateTime={value}>{prefix}{date.toLocaleDateString(undefined, {
        month: 'short', day: 'numeric', year: 'numeric',
    })}</time>;
}

function WorkspaceMenu({ tab, lists, unread }) {
    const history = useHistory();
    const count = id => id === 'notifications' ? unread : lists[id].length;
    return <>
        <nav aria-label="Workspace sections" className="ws-menu">
            {Object.entries(sections).map(([id, [name, icon]]) => (
                <Link key={id} to={sectionUrl(id)} aria-current={id === tab ? 'page' : undefined}>
                    <FontAwesomeIcon icon={icon} fixedWidth />
                    {name}
                    <span className={count(id) > 0 && ['notifications', 'invitations'].includes(id) ? 'ws-badge' : ''}>
                        {count(id)}{id === 'notifications' && ' unread'}
                    </span>
                </Link>
            ))}
        </nav>
        {(unread > 0 || lists.invitations.length > 0) && <div className="ws-shortcuts">
            {unread > 0 && <Link to={sectionUrl('notifications')}>{unread} unread</Link>}
            {lists.invitations.length > 0 && <Link to={sectionUrl('invitations')}>Review invitations ({lists.invitations.length})</Link>}
        </div>}
        <select className="ws-picker" aria-label="Workspace section" value={tab}
            onChange={event => history.push(sectionUrl(event.target.value))}>
            {Object.entries(sections).map(([id, [name]]) => (
                <option key={id} value={id}>{name} ({count(id)}{id === 'notifications' && ' unread'})</option>
            ))}
        </select>
    </>;
}

function ProjectRow({ tab, item, pending, busy, respond, markRead, leave }) {
    const notice = tab === 'notifications';
    const comment = tab === 'comments' || (notice && item.kind === 'comment');
    const needsResponse = notice && item.kind === 'invitation' && pending;
    const invitation = tab === 'invitations' || (notice && item.kind === 'invitation');
    const locked = invitation && (item.team_only || item.is_public === false);
    const role = (invitation || tab === 'collaborations') && teamRoles[item.role];
    const destination = {
        pathname: projectPath(item.cardID),
        search: comment ? '?comments=1' : '',
        state: { fromWorkspace: true },
    };

    return <li className={notice && !item.read ? 'ws-unread' : ''}>
        <div className="ws-body">
            {notice && <div className="ws-event">
                {!item.read && <strong>Unread</strong>}
                {item.actor} {activity[item.kind]}
            </div>}
            {locked ? <span className="ws-title">{item.title}</span>
                : <Link className="ws-title" to={destination}>{item.title}</Link>}
            {tab === 'comments' && <p className="ws-comment">{item.body}</p>}
            <div className="ws-meta">
                {item.team_only ? <span><FontAwesomeIcon icon={faUsers} /> Team only</span>
                    : item.is_public === false && <span><FontAwesomeIcon icon={faLock} /> Private</span>}
                {role && <strong>{role.name}</strong>}
                {notice || comment ? <Timestamp value={item.created_at} /> : <>
                    {item.username && <span>{tab === 'invitations' ? 'Invited by ' : 'By '}{item.username}</span>}
                    {!locked && item.org && <span>{item.org}</span>}
                    {!locked && item.category && item.category !== 'None' && <span>{item.category}</span>}
                    {!locked && <Timestamp value={item.updated_at} prefix="Updated " />}
                </>}
            </div>
            {!notice && role && <p className="ws-permission">{role.summary}</p>}
        </div>
        {tab === 'collaborations' && <button type="button" disabled={busy}
            onClick={() => leave(item)}>Leave team</button>}
        {tab === 'invitations' && <div className="ws-actions">
            <button type="button" disabled={busy} className="ws-primary" onClick={() => respond(item.cardID, true)}>Accept</button>
            <button type="button" disabled={busy} onClick={() => respond(item.cardID, false)}>Decline</button>
        </div>}
        {notice && (needsResponse || !item.read) && <div className="ws-actions">
            {needsResponse && <Link className="ws-button" to={sectionUrl('invitations')}>Review invitation</Link>}
            {!item.read && <button type="button" disabled={busy} onClick={() => markRead(item.id)}>Mark as read</button>}
        </div>}
    </li>;
}

function WorkspaceList({ tab, lists, unread, busy, markRead, remove, respond, leave }) {
    const [query, setQuery] = useState('');
    const [name, icon, hint] = sections[tab];
    const items = lists[tab];
    const terms = query.trim().toLowerCase().split(/\s+/);
    const results = items.filter(row => {
        const text = [row.title, row.username, row.actor, row.org, row.category, row.body, row.label,
            teamRoles[row.role]?.name, row.team_only && 'Team only'].filter(Boolean).join(' ').toLowerCase();
        return terms.every(term => text.includes(term));
    });
    return <section className="ws-list" aria-label={name}>
        <div className="ws-heading">
            <h2>{name}</h2>
            {tab === 'notifications' && unread > 0 && (
                <button type="button" disabled={busy} onClick={() => markRead()}>
                    <FontAwesomeIcon icon={faCheck} /> Mark all as read
                </button>
            )}
        </div>
        {tab === 'invitations' && items.length > 0 && (
            <p>Accept an invitation to join the team. Team-only projects open after you accept.</p>
        )}
        {tab === 'notifications' && items.length === 100 && <p>Showing the latest 100 notifications. Mark all as read includes older notifications.</p>}
        {items.length > 0 && <div className="ws-filter">
            <input type="search" value={query} placeholder={'Search ' + name.toLowerCase()}
                aria-label={'Search ' + name.toLowerCase()} onChange={event => setQuery(event.target.value)} />
            <span role="status">{results.length} of {items.length}</span>
        </div>}
        {results.length ? <ul>
            {results.map(item => tab === 'searches' ? (
                <li key={item.id}>
                    <Link className="ws-title" to={'/?searchId=' + encodeURIComponent(item.id)}>{item.label}</Link>
                    <button type="button" disabled={busy} onClick={() => remove(item)}>Remove</button>
                </li>
            ) : (
                <ProjectRow key={item.id ?? item.cardID} tab={tab} item={item} busy={busy}
                    pending={item.kind === 'invitation' && lists.invitations.some(invite => invite.cardID === item.cardID)}
                    markRead={markRead} respond={respond} leave={leave} />
            ))}
        </ul> : <div className="ws-empty">
            <FontAwesomeIcon icon={items.length ? faMagnifyingGlass : icon} />
            <p>{items.length ? 'No matches in this section.' : hint}</p>
            {!!items.length && <button type="button" onClick={() => setQuery('')}>Clear search</button>}
        </div>}
    </section>;
}

function WorkspaceContent({ email }) {
    const location = useLocation();
    const section = new URLSearchParams(location.search).get('tab');
    const tab = Object.prototype.hasOwnProperty.call(sections, section) ? section : 'projects';
    const [revision, refresh] = useReducer(n => n + 1, 0);
    const [lists, setLists] = useState(null);
    const [loading, setLoading] = useState(true);
    const [writing, setWriting] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const busy = loading || writing;

    useEffect(() => {
        window.addEventListener('atlas:workspace-unread', refresh);
        return () => window.removeEventListener('atlas:workspace-unread', refresh);
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setLoading(true);
        setError('');
        Promise.all([
            api.get('/workspace', { signal, skipRetry: true }),
            loadSearches(email).catch(() => null),
            fetchDraftList(email).catch(() => null),
        ]).then(([{ data }, searches, drafts]) => {
            if (signal.aborted) return;
            const next = { ...data, collaborations: data.collaborating, searches: searches || [],
                drafts: drafts || [], draftError: drafts === null };
            if (!Object.keys(sections).every(id => Array.isArray(next[id]))) throw new Error('Incomplete workspace');
            setLists(next);
            if (!searches) setError('Saved searches are unavailable. Refresh to try again.');
        }).catch(() => {
            if (signal.aborted) return;
            setLists(null);
            setError('Could not load your workspace. Refresh to try again.');
        }).finally(() => {
            if (!signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [email, revision]);

    useEffect(() => { setNotice(''); }, [tab]);

    async function change(action, message, notify = true) {
        if (busy) return;
        setError('');
        setNotice('');
        setWriting(true);
        try {
            await action();
            setNotice(message);
            refresh();
            if (notify) window.dispatchEvent(new Event('atlas:workspace-changed'));
        } catch {
            setError('Could not confirm that change. Refresh your workspace to check before trying again.');
        } finally {
            setWriting(false);
        }
    }
    const respond = (id, accept) => change(
        () => api.post('/workspace/projects/' + id + '/respond', { accept }, { skipRetry: true }),
        accept ? <>Invitation accepted. <Link to={sectionUrl('collaborations')}>View collaborations</Link></> : 'Invitation declined.'
    );
    const leave = async item => {
        const warning = item.team_only
            ? 'You will lose access to this project unless you have administrator access.'
            : 'You can still view the public project.';
        if (await showAppConfirm(`Leave the team for “${item.title}”? ${warning} You will need a new invitation to rejoin.`,
            { title: 'Leave team?', confirmLabel: 'Leave team' })) {
            change(() => api.post('/workspace/projects/' + item.cardID + '/leave', {}, { skipRetry: true }),
                'You left the team.');
        }
    };
    const markRead = id => change(
        () => api.post('/workspace/read', id ? { id } : {}, { skipRetry: true }),
        id ? 'Notification marked as read.' : 'All notifications marked as read.'
    );
    const remove = async item => {
        if (await showAppConfirm(item.label, { title: 'Remove saved search?', confirmLabel: 'Remove' })) {
            change(() => removeSearch(email, item.id), 'Saved search removed.', false);
        }
    };

    return <main className="atlas-workspace">
        <div className="ws-heading">
            <h1>My Workspace</h1>
            <div className="ws-actions">
                <button type="button" disabled={busy} onClick={refresh}>
                    <FontAwesomeIcon icon={faRotateRight} /> Refresh
                </button>
                <Link className="ws-button" to="/?workspace=layers"><FontAwesomeIcon icon={faLayerGroup} /> My layers</Link>
                <Link className="ws-button ws-primary" to="/?workspace=create">
                    <FontAwesomeIcon icon={faPlus} /> New project
                </Link>
            </div>
        </div>
        {notice && <p role="status" className="ws-note">{notice}</p>}
        {error && <p role="alert" className="ws-error">{error}</p>}
        {loading && !lists && <p role="status">Loading your workspace…</p>}
        {lists && <div className="ws-layout" aria-busy={busy}>
            <WorkspaceMenu tab={tab} lists={lists} unread={lists.unread} />
            {tab === 'drafts'
                ? <WorkspaceDrafts email={email} drafts={lists.drafts} failed={lists.draftError} onRefresh={refresh} />
                : <WorkspaceList key={tab} tab={tab} lists={lists} unread={lists.unread} busy={busy}
                    respond={respond} markRead={markRead} remove={remove} leave={leave} />}
        </div>}
    </main>;
}

// Never show another account's previous list or draft while fetching a new session.
export default function Workspace({ email }) {
    return <WorkspaceContent key={email} email={email} />;
}
