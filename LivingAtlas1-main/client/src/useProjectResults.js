import { useEffect, useMemo, useState } from 'react';
import api from './api';

// One request carries the entire committed search. Map bounds and favorites
// narrow the same result locally, without interrupting typing or map movement.
export default function useProjectResults(viewer, { searchCondition, CategoryCondition, filterCondition, sortCondition, sidebarSearchRequestId }) {
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState(null);
    const reload = () => setRevision(value => value + 1);
    const query = useMemo(() => {
        const params = {};
        if (searchCondition) params.titleSearch = searchCondition;
        if (CategoryCondition) params.categoryString = CategoryCondition;
        if (filterCondition) params.tagString = filterCondition;
        if (sortCondition) params.sortString = sortCondition;
        const url = searchCondition ? '/searchBar' : Object.keys(params).length ? '/allCardsByTag' : '/allCards';
        return { url, params };
    }, [searchCondition, CategoryCondition, filterCondition, sortCondition]);

    useEffect(() => {
        let controller;
        const load = async () => {
            controller?.abort();
            controller = new AbortController();
            const { signal } = controller;
            try {
                const { data } = await api.get(query.url, { params: query.params, signal });
                if (signal.aborted) return;
                if (!Array.isArray(data?.data)) throw new Error('Missing projects');
                const seen = new Set();
                const cards = data.data.filter(({ cardID }) => {
                    if (seen.has(cardID)) return false;
                    seen.add(cardID);
                    return true;
                });
                setResult({ viewer, query, revision, cards });
                window.dispatchEvent(new CustomEvent('atlas:cards-loaded', { detail: { cardCount: cards.length } }));
            } catch {
                if (!signal.aborted) setResult({ viewer, query, revision, cards: [], failed: true });
            }
        };
        load();
        // Refresh in place on save so an open detail view is not unmounted.
        window.addEventListener('atlas:card-uploaded', load);
        return () => {
            controller.abort();
            window.removeEventListener('atlas:card-uploaded', load);
        };
    }, [viewer, query, revision, sidebarSearchRequestId]);

    // An account or query can change before the previous effect is cleaned up.
    const current = result?.viewer === viewer && result.query === query && result.revision === revision;
    return {
        cards: current ? result.cards : [],
        failed: current && result.failed,
        loading: !current,
        reload,
    };
}
