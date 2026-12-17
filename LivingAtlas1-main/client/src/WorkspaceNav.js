import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faFolderOpen } from '@fortawesome/free-solid-svg-icons';
import api from './api';

export default function WorkspaceNav({ active, onNavigate }) {
    const [count, setCount] = useState(0);
    useEffect(() => {
        let pending;
        let previous;
        async function refresh() {
            if (document.hidden) return;
            pending?.abort();
            const request = new AbortController();
            pending = request;
            try {
                const { data } = await api.get('/workspace/unread', { signal: request.signal, skipRetry: true });
                if (request.signal.aborted || !Number.isInteger(data?.unread)) return;
                setCount(data.unread);
                if (previous !== undefined && previous !== data.unread) {
                    window.dispatchEvent(new Event('atlas:workspace-unread'));
                }
                previous = data.unread;
            } catch {
                // The workspace itself provides a retry action when offline.
            }
        }
        refresh();
        const interval = window.setInterval(refresh, 60000);
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('atlas:workspace-changed', refresh);
        return () => {
            pending?.abort();
            window.clearInterval(interval);
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('atlas:workspace-changed', refresh);
        };
    }, []);
    const label = count ? 'Notifications, ' + count + ' unread' : 'Notifications';
    return <>
        <li><Link to="/workspace" className={'workspace-nav-link' + (active ? ' active' : '')}
            title="My Workspace" aria-label="My Workspace" data-onboarding-target="workspace-link" onClick={onNavigate}>
            <FontAwesomeIcon icon={faFolderOpen} /><span>Workspace</span>
        </Link></li>
        <li><Link to="/workspace?tab=notifications" className="workspace-nav-link workspace-inbox-link"
            onClick={onNavigate} title={label} aria-label={label} data-onboarding-target="workspace-inbox">
            <FontAwesomeIcon icon={faBell} />
            {count > 0 && <span className="workspace-unread">{count > 99 ? '99+' : count}</span>}
        </Link></li>
    </>;
}
