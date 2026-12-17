import React, { useCallback, useEffect, useState } from 'react';
import { Link, useHistory, useLocation } from 'react-router-dom';
import Modal from 'react-modal';
import api from './api';
import Card from './Card';
import { projectPath } from './projectCitation';
import { rememberProject } from './workspaceSearch';

// Browser history contains just the stable ID. Never cache a private record
// there, including when the user opens a project from a populated list.
export function useOpenProject() {
    const history = useHistory();
    return useCallback((id, editLocation = false) => {
        const path = projectPath(id);
        if (path && history.location.pathname === '/') {
            history.push(path, { fromMap: true, editLocation });
        }
    }, [history]);
}

export default function ProjectRoute({ id, isLoggedIn, email, onLocate }) {
    const history = useHistory();
    const location = useLocation();
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    const path = projectPath(id);
    useEffect(() => {
        if (!path) return;
        const controller = new AbortController();
        const { signal } = controller;
        api.get('/card/' + id, { signal, skipRetry: true }).then(({ data }) => {
            if (!signal.aborted) {
                setResult(String(data?.cardID) === id ? { card: data } : { missing: true });
            }
        }).catch(error => {
            if (!signal.aborted) setResult({ missing: [401, 403, 404].includes(error.response?.status) });
        });
        return () => controller.abort();
    }, [id, path, attempt]);

    const cardId = result?.card?.cardID;
    useEffect(() => {
        if (isLoggedIn && email && cardId) rememberProject(email, cardId);
    }, [isLoggedIn, email, cardId]);

    const close = (locate = false) => {
        if (location.state?.fromMap || (location.state?.fromWorkspace && locate !== true)) history.goBack();
        else history.replace('/');
    };
    if (result?.card) {
        const card = result.card;
        return <Card detailOnly formData={card} isLoggedIn={isLoggedIn}
            openComments={new URLSearchParams(location.search).get('comments') === '1'}
            forceOpenLearnMoreSignal={id} forceEditLocation={location.state?.editLocation === true && card.can_edit}
            onCloseProject={close}
            onCardDelete={() => {
                window.dispatchEvent(new CustomEvent('atlas:card-uploaded'));
                history.replace('/');
            }}
            onZoom={current => {
                const { latitude, longitude } = current;
                if (latitude != null && longitude != null && Number.isFinite(+latitude) && Number.isFinite(+longitude)) {
                    onLocate({ latitude: +latitude, longitude: +longitude });
                }
            }}
        />;
    }
    const missing = !path || result?.missing;
    const loading = path && !result;
    return <Modal isOpen onRequestClose={close} contentLabel="Project" className="project-route-message" overlayClassName="ModalOverlay--learn-more">
        {loading ? <p role="status">Opening project…</p> : <>
            <h2>{missing ? 'Project unavailable' : 'Could not open project'}</h2>
            <p role="alert">{missing ? 'This link may be out of date or you may not have access.' : 'Check your connection and try again.'}</p>
        </>}
        <div>
            <button type="button" onClick={close}>{location.state?.fromWorkspace ? 'Back to workspace' : 'Back to map'}</button>
            {missing && path && !isLoggedIn && <Link to={{ pathname: '/login', state: { projectPath: path } }}>Sign in</Link>}
            {result && !missing && <button type="button" onClick={() => { setResult(null); setAttempt(n => n + 1); }}>Try again</button>}
        </div>
    </Modal>;
}
