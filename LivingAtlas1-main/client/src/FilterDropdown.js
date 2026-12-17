import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useId } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFilter, faPlus, faTimes } from '@fortawesome/free-solid-svg-icons';
import { appendTags, CardTags, parseTags } from './CardTags';
import { DATA_AVAILABILITY, PROJECT_STATUSES, researchErrors } from './projectResearch';
import { RESEARCH_SEARCH_FIELDS, researchChips } from './projectFilters';
import './FilterDropdown.css';

const CATEGORIES = ['River', 'Watershed', 'Places', 'Other'];
const YEAR_LABELS = { start_year: 'From', end_year: 'To' };

function Choice({ label, options, value, onChange }) {
  return (
    <label className="filter-dropdown-field">
      {label}
      <select value={value || ''} onChange={event => onChange(event.target.value)}>
        <option value="">Any</option>
        {options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function FilterDropdown({
  categoryValue,
  onCategoryChange,
  activeTagFilters,
  onTagFiltersChange,
  favoritesOnly = false,
  onFavoritesChange,
  canUseFavorites = false,
  researchFilters = {},
  onResearchChange,
  onApply,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [pendingCategory, setPendingCategory] = useState('');
  const [pendingTags, setPendingTags] = useState([]);
  const [pendingFavorites, setPendingFavorites] = useState(false);
  const [pendingResearch, setPendingResearch] = useState({});
  const [yearErrors, setYearErrors] = useState({});
  const [tagInput, setTagInput] = useState('');
  const dropdownRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  const openMenu = () => {
    setPendingCategory(categoryValue || '');
    setPendingTags(activeTagFilters || []);
    setPendingFavorites(favoritesOnly);
    setPendingResearch(researchFilters);
    setTagInput('');
    setYearErrors({});
    setIsOpen(true);
  };

  const closeMenu = () => {
    setIsOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const anchor = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight;
    const edge = 8;
    const gap = 6;
    const availableHeight = Math.max(0, viewportHeight - edge * 2);
    const width = Math.min(menuRect.width, Math.max(0, viewportWidth - edge * 2));
    const height = Math.max(menu.scrollHeight + menu.offsetHeight - menu.clientHeight, menuRect.height);
    const below = Math.min(availableHeight, Math.max(0, viewportHeight - edge - anchor.bottom - gap));
    const above = Math.min(availableHeight, Math.max(0, anchor.top - gap - edge));
    const openBelow = height <= below || below >= above;
    const maxHeight = openBelow ? below : above;
    const visibleHeight = Math.min(height, maxHeight);
    const left = Math.max(edge, Math.min(anchor.right - width, viewportWidth - edge - width));
    const top = Math.max(edge, Math.min(
      openBelow ? anchor.bottom + gap : anchor.top - gap - visibleHeight,
      viewportHeight - edge - visibleHeight,
    ));

    // A collapsed panel can move the still-mounted trigger outside the viewport.
    if (anchor.width > 0 && anchor.height > 0 && (
      anchor.right <= 0 || anchor.left >= viewportWidth || anchor.bottom <= 0 || anchor.top >= viewportHeight
    )) {
      setIsOpen(false);
      return;
    }

    Object.assign(menu.style, {
      left: `${left}px`,
      top: `${top}px`,
      maxHeight: `${maxHeight}px`,
      visibility: 'visible',
    });
  }, []);

  // Remeasure on parent renders too, including panel side/view-mode changes.
  useLayoutEffect(() => {
    if (isOpen) updateMenuPosition();
  });

  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    menuRef.current?.querySelector('input')?.focus({ preventScroll: true });
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateMenuPosition) : null;
    [triggerRef.current, menuRef.current, dropdownRef.current?.closest('#content-2')].forEach(element => {
      if (element) observer?.observe(element);
    });
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
      observer?.disconnect();
    };
  }, [isOpen, updateMenuPosition]);

  // The menu lives outside the panel, so both surfaces count as inside.
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleClickOutside = (event) => {
      if (!dropdownRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('focusin', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('focusin', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const changeResearch = (field, value) => {
    setPendingResearch(previous => ({ ...previous, [field]: value }));
    if (field in YEAR_LABELS) setYearErrors({});
  };

  const allTags = () => parseTags(appendTags(pendingTags.join(','), tagInput));
  const addTag = () => {
    setPendingTags(allTags());
    setTagInput('');
  };

  const handleApply = event => {
    event.preventDefault();
    const { start_year, end_year } = pendingResearch;
    const errors = researchErrors({ start_year, end_year });
    const invalid = Object.keys(errors)[0];
    if (invalid) {
      setYearErrors(errors);
      event.currentTarget.elements.namedItem(invalid)?.focus();
      return;
    }
    const research = Object.fromEntries(Object.entries(pendingResearch)
      .map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    onResearchChange?.(research);
    onCategoryChange(pendingCategory);
    onTagFiltersChange(allTags());
    onFavoritesChange?.(canUseFavorites && pendingFavorites);
    onApply?.();
    closeMenu();
  };

  const handleClear = () => {
    onResearchChange?.({});
    onCategoryChange('');
    onTagFiltersChange([]);
    onFavoritesChange?.(false);
    closeMenu();
  };

  const activeCount =
    (categoryValue ? 1 : 0) + (activeTagFilters?.length || 0) + (favoritesOnly ? 1 : 0)
    + researchChips(researchFilters).length;

  return (
    <div className="filter-dropdown" ref={dropdownRef}>
      <button
        type="button"
        ref={triggerRef}
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-haspopup="dialog"
        className={`filter-dropdown-trigger${activeCount > 0 ? ' active' : ''}`}
        onClick={isOpen ? closeMenu : openMenu}
        title="Filter projects"
        aria-label="Filter projects"
      >
        <FontAwesomeIcon icon={faFilter} />
        <span>Filter</span>
        {activeCount > 0 && <span className="filter-dropdown-badge">{activeCount}</span>}
      </button>

      {isOpen && createPortal(
        <div className="filter-dropdown-menu" ref={menuRef} id={menuId}
          role="dialog" aria-label="Filter projects">
          <form onSubmit={handleApply}>
            <div className="filter-dropdown-heading">
              <h3>Advanced search</h3>
              <button type="button" aria-label="Close filters" onClick={closeMenu}>
                <FontAwesomeIcon icon={faTimes} />
              </button>
            </div>
            <div className="filter-dropdown-grid">
              {RESEARCH_SEARCH_FIELDS.map(({ key, label, example }) => (
                <label className="filter-dropdown-field" key={key}>
                  {label}
                  <input type="text" placeholder={example} value={pendingResearch[key] || ''}
                    onChange={event => changeResearch(key, event.target.value)} />
                </label>
              ))}
              <Choice label="Category" value={pendingCategory} options={CATEGORIES} onChange={setPendingCategory} />
            </div>

            <fieldset className="filter-dropdown-period">
              <legend>Research period</legend>
              <p id={menuId + '-hint'}>Include studies that overlap these years. Either year can be blank.</p>
              <div className="filter-dropdown-grid">
                {Object.entries(YEAR_LABELS).map(([key, label]) => (
                  <label key={key} className="filter-dropdown-year">
                    {label}
                    <input type="text" inputMode="numeric" placeholder="YYYY" name={key}
                      value={pendingResearch[key] || ''}
                      aria-invalid={Boolean(yearErrors[key])}
                      aria-describedby={menuId + (yearErrors[key] ? '-error' : '-hint')}
                      onChange={event => changeResearch(key, event.target.value)} />
                  </label>
                ))}
              </div>
              {Object.keys(yearErrors).length > 0 && (
                <p role="alert" id={menuId + '-error'}>{yearErrors.start_year || yearErrors.end_year}</p>
              )}
            </fieldset>

            <div className="filter-dropdown-grid">
              <Choice label="Project status" value={pendingResearch.status} options={PROJECT_STATUSES}
                onChange={value => changeResearch('status', value)} />
              <Choice label="Data availability" value={pendingResearch.data_availability} options={DATA_AVAILABILITY}
                onChange={value => changeResearch('data_availability', value)} />
            </div>

            <div className="filter-dropdown-tags">
              <label htmlFor={menuId + '-tags'}>Tags <span>Match all</span></label>
              <div className="filter-dropdown-tag-input">
                <input type="text" id={menuId + '-tags'} value={tagInput}
                  onChange={event => setTagInput(event.target.value)}
                  placeholder="Enter tag..."
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                      event.preventDefault();
                      addTag();
                    }
                  }} />
                <button type="button" onClick={addTag} title="Add Tag">
                  <FontAwesomeIcon icon={faPlus} />
                </button>
              </div>
              <CardTags value={pendingTags.join(',')}
                onRemove={index => setPendingTags(previous => previous.filter((_, i) => index !== i))} />
            </div>

            <div className="filter-dropdown-favorites">
              <label>
                <input type="checkbox"
                  checked={pendingFavorites} disabled={!canUseFavorites}
                  onChange={event => setPendingFavorites(event.target.checked)} />
                Show only favorited projects
              </label>
              {!canUseFavorites && <p>Log in to use favorites filter.</p>}
            </div>

            <div className="filter-dropdown-footer">
              <button type="button" className="clear" onClick={handleClear}>Clear</button>
              <button type="submit" className="apply">Apply</button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
}

export default FilterDropdown;
