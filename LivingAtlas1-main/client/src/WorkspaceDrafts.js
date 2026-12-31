import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLock, faPenToSquare } from '@fortawesome/free-solid-svg-icons';
import api from './api';
import { showAppConfirm } from './appDialogs';
import { clearProjectDraft, tabDrafts, validDraftId } from './projectDraft';

const editorPath = id => '/?workspace=create' + (id ? '&draftId=' + id : '');

function withRecoveryCopies(email, saved) {
    const local = tabDrafts(email);
    const result = saved.map(draft => ({ ...draft }));
    for (const copy of local) {
        const savedDraft = result.find(item => item.id === copy.id);
        const recovery = { id: copy.id, title: copy.formData.title, needsFiles: copy.needsFiles, local: true };
        if (savedDraft) Object.assign(savedDraft, recovery);
        else result.unshift(recovery);
    }
    return result;
}

export async function fetchDraftList(email) {
    const { data } = await api.get('/workspace/drafts', { skipRetry: true });
    if (!Array.isArray(data?.drafts) || !data.drafts.every(item =>
        validDraftId(item.id) && typeof item.title === 'string' && Number.isSafeInteger(item.version) && item.version > 0)) {
        throw new Error('Draft list unavailable');
    }
    return withRecoveryCopies(email, data.drafts);
}

export default function WorkspaceDrafts({ email, drafts, failed, onRefresh }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [query, setQuery] = useState('');
    const items = failed ? withRecoveryCopies(email, []) : drafts;
    const matches = items.filter(item => (item.title.trim() || 'Untitled project').toLowerCase().includes(query.trim().toLowerCase()));

    const remove = async item => {
        const discard = !item.version;
        const message = discard ? 'Discard this tab’s unsaved changes? Any saved workspace copy will be kept.'
            : 'Delete this draft from your account on all devices?' + (item.local ? ' This also removes the unsaved changes in this tab.' : '');
        if (!await showAppConfirm(message, {
            title: item.title.trim() || 'Untitled project', confirmLabel: discard ? 'Discard changes' : 'Delete draft',
        })) return;
        setBusy(true);
        setError('');
        try {
            if (!discard) {
                await api.delete('/workspace/drafts/' + item.id, { params: { version: item.version }, skipRetry: true });
            }
            if (item.local && !clearProjectDraft(email, item.id)) {
                setError('Could not clear the recovery copy in this tab. Check your browser storage settings.');
            }
            onRefresh();
        } catch (err) {
            setError(err.response?.status === 409
                ? 'This draft changed or was removed. Refresh before trying again.'
                : 'Unable to delete this draft. Check your connection and try again.');
        } finally {
            setBusy(false);
        }
    };

    return <section className="ws-list" aria-label="Project drafts">
        <h2>Drafts</h2>
        <p><FontAwesomeIcon icon={faLock} /> Only you can see your drafts. Choose <strong>Save draft</strong> in a new project to continue on any device.</p>
        {failed && <p className="ws-error" role="alert">Saved drafts are unavailable. Refresh to try again.</p>}
        {error && <p className="ws-error" role="alert">{error}</p>}
        {!failed && !items.length && <div className="ws-empty">
            <FontAwesomeIcon icon={faPenToSquare} />
            <p>No drafts yet.</p>
            <Link className="ws-button" to={editorPath()}>Start a project</Link>
        </div>}
        {items.length > 0 && <div className="ws-filter">
            <input type="search" aria-label="Search drafts" placeholder="Search drafts"
                value={query} onChange={event => setQuery(event.target.value)} />
            <span role="status">{matches.length} of {items.length}</span>
        </div>}
        {items.length > 0 && !matches.length && <div className="ws-empty">
            <p>No matching drafts.</p>
            <button type="button" onClick={() => setQuery('')}>Clear search</button>
        </div>}
        {matches.length > 0 && <ul>{matches.map(item => {
            const title = item.title.trim() || 'Untitled project';
            return <li key={item.id || 'local'}>
                <div className="ws-body">
                    <Link className="ws-title" to={editorPath(item.id)}>{title}</Link>
                    <div className="ws-meta">
                        {item.local && <strong>Unsaved changes in this tab</strong>}
                        {item.updated_at && <time dateTime={item.updated_at}>Saved {new Date(item.updated_at).toLocaleString()}</time>}
                        {item.needsFiles && <span>Reselect files and images when you resume.</span>}
                    </div>
                </div>
                <div className="ws-actions">
                    <Link className="ws-button ws-primary" to={editorPath(item.id)}>Continue</Link>
                    <button type="button" disabled={busy} onClick={() => remove(item)}>
                        {item.version ? 'Delete' : 'Discard changes'}
                    </button>
                </div>
            </li>;
        })}</ul>}
    </section>;
}
