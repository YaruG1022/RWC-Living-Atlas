import React, { useState } from 'react';
import { saveSearch } from './workspaceSearch';

export default function SaveSearchButton({ email, criteria }) {
    const [status, setStatus] = useState('');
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
        title="Save the applied filters and keywords to My Workspace. In View follows the current map."
        disabled={status === 'saving' || status === 'saved'}>
        {{ saving: 'Saving…', saved: 'Saved to workspace', failed: 'Save failed · Retry' }[status] || 'Save search'}
    </button>;
}
