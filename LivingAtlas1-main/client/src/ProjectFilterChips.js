import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTimes } from '@fortawesome/free-solid-svg-icons';
import { researchChips } from './projectFilters';

// Used by the project panel and the manual's isolated example.
export function activeFilters({
    categoryValue, onCategoryChange, activeTagFilters, onTagFiltersChange,
    researchFilters, onResearchChange, favoritesOnly, onFavoritesChange,
}) {
    const removeResearch = key => {
        const next = { ...researchFilters };
        if (key === 'period') {
            delete next.start_year;
            delete next.end_year;
        } else {
            delete next[key];
        }
        onResearchChange(next);
    };

    return [
        categoryValue && { key: 'category', label: 'Category · ' + categoryValue, remove: () => onCategoryChange('') },
        ...activeTagFilters.map((tag, index) => ({
            key: 'tag-' + index, label: 'Tag · ' + tag,
            remove: () => onTagFiltersChange(activeTagFilters.filter((_, i) => i !== index)),
        })),
        ...researchChips(researchFilters).map(chip => ({ ...chip, remove: () => removeResearch(chip.key) })),
        favoritesOnly && { key: 'favorites', label: 'Favorites', remove: () => onFavoritesChange(false) },
    ].filter(Boolean);
}

export default function ProjectFilterChips({ chips }) {
    if (!chips.length) return null;
    return (
        <div className="project-filter-chips" role="group" aria-label="Active filters">
            {chips.map(({ key, label, remove }) => (
                <button key={key} type="button" onClick={remove} title={label}
                    aria-label={'Remove ' + label}>
                    <span>{label}</span>
                    <FontAwesomeIcon icon={faTimes} aria-hidden="true" />
                </button>
            ))}
        </div>
    );
}
