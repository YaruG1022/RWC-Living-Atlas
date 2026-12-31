import React, { useState } from 'react';
import { saveSearch } from './workspaceSearch';

export default function SaveSearchButton({ email, criteria }) {
    const [last, setLast] = useState(null);
    // Different shapes may have the same display name.
    const status = last?.area === criteria.area ? last?.status : '';
    const setStatus = value => setLast({ area: criteria.area, status: value });
    async function save() {
        setStatus('saving');
        try {
            await saveSearch(email, criteria);
            setStatus('saved');
        } catch {
            setStatus('failed');
        }
    }
    return <button type="button" onClick={save} aria-live="polite"
        title={criteria.area ? 'Save this boundary and filters to My Workspace. Results reflect your current access when reopened.'
            : 'Save the applied filters and keywords to My Workspace. In View follows the current map.'}
        disabled={status === 'saving' || status === 'saved'}>
        {{ saving: 'Saving…', saved: 'Saved to workspace', failed: 'Save failed · Retry' }[status] || 'Save search'}
    </button>;
}
