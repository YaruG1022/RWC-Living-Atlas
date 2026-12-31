import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faPaperPlane, faTimes, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { faComments } from '@fortawesome/free-regular-svg-icons';
import api from './api';
import { showAppConfirm } from './appDialogs';
import './CardComments.css';

const limit = 2000;
const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function CardComments({ cardId, title, readOnly, draft, setDraft, posting, setPosting, onBack, onClose }) {
    const path = `/cards/${cardId}/comments`;
    const heading = useRef(null);
    const [page, setPage] = useState(null);
    const [loading, setLoading] = useState(true);
    const [deleting, setDeleting] = useState(null);
    const [error, setError] = useState('');
    const busy = posting || deleting !== null || loading;

    const load = useCallback(async (before, signal) => {
        setLoading(true);
        setError('');
        try {
            const { data } = await api.get(path, {
                params: before ? { before_id: before } : undefined, signal, skipRetry: true,
            });
            if (!signal?.aborted) {
                setPage(prev => before ? { ...data, comments: [...prev.comments, ...data.comments] } : data);
            }
        } catch (err) {
            if (signal?.aborted) return;
            const unavailable = [401, 403, 404].includes(err.response?.status);
            if (unavailable) setPage(null);
            setError(unavailable ? 'This project is unavailable to this account.' : 'Could not load comments. Please try again.');
        } finally {
            if (!signal?.aborted) setLoading(false);
        }
    }, [path]);

    useEffect(() => {
        heading.current?.focus();
        const controller = new AbortController();
        load(null, controller.signal);
        return () => controller.abort();
    }, [load]);

    const post = async event => {
        event.preventDefault();
        if (busy || !draft.trim()) return;
        setPosting(true);
        setError('');
        try {
            // A timeout may follow a successful insert. Never retry this write automatically.
            const { data } = await api.post(path, { body: draft.trim() }, { skipRetry: true });
            setPage(prev => ({ ...prev, comments: [data, ...prev.comments] }));
            setDraft('');
        } catch (err) {
            setError(err.response ? 'Could not post your comment. Check your access and try again.'
                : 'Posting could not be confirmed. Check the comments before trying again.');
        } finally {
            setPosting(false);
        }
    };

    const remove = async comment => {
        if (busy || !await showAppConfirm('This comment will be removed from the project.', {
            title: 'Delete comment?', confirmLabel: 'Delete comment',
        })) return;
        setDeleting(comment.id);
        setError('');
        try {
            await api.delete(`${path}/${comment.id}`, { skipRetry: true });
            setPage(prev => ({ ...prev, comments: prev.comments.filter(row => row.id !== comment.id) }));
        } catch {
            setError('Could not delete this comment. Reopen Comments to check for changes.');
        } finally {
            setDeleting(null);
        }
    };

    return <>
        <div className="learn-more-modal-toolbar">
            <button type="button" className="learn-more-all-images-back-link" onClick={onBack} disabled={posting}>
                <FontAwesomeIcon icon={faArrowLeft} /> Back to project
            </button>
            <button type="button" className="learn-more-modal-close learn-more-modal-icon-btn"
                aria-label="Close learn more modal" onClick={onClose} disabled={posting}>
                <FontAwesomeIcon icon={faTimes} />
            </button>
        </div>
        <section className="card-comments" aria-label="Project comments">
            <div className="card-comments-content">
                <div className="card-comments-title">
                    <h2 ref={heading} tabIndex={-1}>Comments</h2>
                    <p>{title}</p>
                </div>
                {page?.can_post && !readOnly && (
                    <form className="card-comments-form" onSubmit={post}>
                        <textarea aria-label="Add a comment" rows={3} placeholder="Add a comment…"
                            maxLength={limit} value={draft} disabled={posting}
                            onChange={event => setDraft(event.target.value)} />
                        <div>
                            <span>{draft.length} / {limit}</span>
                            <button type="submit" className="card-comment-action card-comments-post"
                                disabled={busy || !draft.trim()}>
                                <FontAwesomeIcon icon={faPaperPlane} /> {posting ? 'Posting…' : 'Post comment'}
                            </button>
                        </div>
                    </form>
                )}
                {page && (readOnly || !page.can_post) && <p className="card-comments-signin">
                    {readOnly ? 'Only the creator can manage this private discussion.'
                        : page.team_only ? 'This team discussion is read-only for your role.' : 'Sign in to leave a comment.'}
                </p>}
                {error && <p role="alert">{error}</p>}
                {!page && !loading && <button className="card-comment-action" type="button" onClick={() => load()}>Try again</button>}
                {page && (page.comments.length ? (
                    <ol aria-label="Comments, newest first">
                        {page.comments.map(comment => (
                            <li key={comment.id}>
                                <span className="card-comments-avatar" aria-hidden="true">
                                    {Array.from(comment.username || '?')[0].toUpperCase()}
                                </span>
                                <div className="card-comments-message">
                                    <div className="card-comments-meta">
                                        <strong>{comment.username}</strong>
                                        <time dateTime={comment.created_at}>{formatDate.format(new Date(comment.created_at))}</time>
                                    </div>
                                    <p>{comment.body}</p>
                                </div>
                                {page.can_delete && !readOnly && (
                                    <button type="button" className="card-comment-action card-comments-delete"
                                        title="Delete comment" aria-label={`Delete comment by ${comment.username}`}
                                        disabled={busy} onClick={() => remove(comment)}>
                                        <FontAwesomeIcon icon={faTrashCan} />
                                    </button>
                                )}
                            </li>
                        ))}
                    </ol>
                ) : !page.has_more && (
                    <div className="card-comments-empty">
                        <FontAwesomeIcon icon={faComments} />
                        <p>No comments yet.</p>
                    </div>
                ))}
                {loading && <p role="status">Loading comments…</p>}
                {page?.has_more && <button className="card-comment-action" type="button"
                    disabled={busy} onClick={() => load(page.comments.at(-1)?.id)}>Load older comments</button>}
            </div>
        </section>
    </>;
}
