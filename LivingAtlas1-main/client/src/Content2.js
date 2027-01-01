import { showAppAlert } from './appDialogs';
import React, { useEffect, useLayoutEffect, useState, useRef, useMemo, useCallback } from 'react';
import ReactDOM from 'react-dom';
import './Content2.css';
import './Sidebars.css';
import Card from './Card.js';
import FormModal from './FormModal';
import FilterDropdown from './FilterDropdown';
import SaveSearchButton from './SaveSearchButton';
import { loadSearches } from './workspaceSearch';
import SortDropdown from './SortDropdown';
import CardPanelOnboarding from './OnboardingCardPanel';
import useProjectResults from './useProjectResults';
import { projectInView } from './projectInView';
import { researchMatcher } from './projectFilters';
import { spatialMatcher } from './spatialSearch';
import ProjectFilterChips, { activeFilters } from './ProjectFilterChips';
import { formatResearchPeriod, overlapsPeriod } from './projectResearch';
import { groupLabel, matchesGroup, projectCounts, timelineLabel, yearSeries } from './researchAnalytics';
import ResearchTimeline from './ResearchTimeline';
import ResearchAnalytics from './ResearchAnalyticsPanel';
import ProjectComparison, { CompareButton } from './ProjectComparison';
import { parseTags } from './CardTags';
import { curLocationCoordinates, searchLocationCoordinates } from './Content1.js';
import api from './api.js';
import { getSessionToken } from './authSession';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faDrawPolygon, faExpand, faAngleDoubleLeft, faAngleDoubleRight, faHeart, faSearch, faTimes, faPlus, faMapMarkerAlt, faList, faGrip, faRightLeft, faThumbtack, faEllipsisV, faQuestion, faPlay } from '@fortawesome/free-solid-svg-icons';

const EMPTY_PROJECT_IDS = new Set();
const EMPTY_RESULTS = [];

function Content2(props) {
    const { spatialArea, onAreaChange, onSpatialResults } = props;
    const { analysis } = props;
    const [timeline, setTimeline] = useState(null);
    const [group, setGroup] = useState(null);
    const insideArea = useMemo(() => spatialMatcher(spatialArea || null), [spatialArea]);
    const { setCardPanelWidth, cardPanelSide, setCardPanelSide, onCardListViewChange, onOpenProject } = props;
    const isOnLeft = cardPanelSide === 'left';
    const bothOnLeft = isOnLeft && !props.isCollapsed && props.isUploadPanelOpen;
    const [isModalOpen, setIsModalOpen] = useState(props.workspaceEntry?.action === 'create');
    const [draftId, setDraftId] = useState(props.workspaceEntry?.action === 'create' ? props.workspaceEntry?.draftId : null);
    const [pendingPolygonData, setPendingPolygonData] = useState(null);
    const [pendingImageOverlayData, setPendingImageOverlayData] = useState(null);
    const [pendingPointToolSignal, setPendingPointToolSignal] = useState(null);
    const [prefersListView, setIsListView] = useState((props.initialCardViewMode || 'grid') === 'list');
    const isListView = bothOnLeft || prefersListView;
    const containerWidth = isListView ? 310 : (props.cardPanelWidth ?? 300);
    const containerRef = useRef(null);
    const [isDragging, setIsDragging] = useState(false);
    const startX = useRef(0);
    const startWidth = useRef(500);
    const cardContainerRef = useRef(null);
    const lastHandledSidebarSearchRequestRef = useRef(0);
    const [openMenuCardID, setOpenMenuCardID] = useState(null);
    const menuRef = useRef(null);
    const previewTimerRef = useRef(null);
    const [listPreview, setListPreview] = useState(null);
    const dismissListPreview = useCallback(() => {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
        setListPreview(null);
    }, []);
    const scheduleListPreview = (event, cardID) => {
        dismissListPreview();
        if (openMenuCardID !== null) return;
        const row = event.currentTarget;
        previewTimerRef.current = setTimeout(() => {
            if (!row.isConnected) return;
            const panel = containerRef.current.getBoundingClientRect();
            const availableWidth = isOnLeft ? window.innerWidth - panel.right - 16 : panel.left - 16;
            const width = Math.min(240, availableWidth);
            if (width < 140) return;
            const top = Math.max(60, Math.min(row.getBoundingClientRect().top, window.innerHeight - 320));
            setListPreview({ cardID, width, top, left: isOnLeft ? panel.right + 8 : panel.left - width - 8 });
        }, 500);
    };
    useEffect(() => {
        dismissListPreview();
        window.addEventListener('resize', dismissListPreview);
        window.addEventListener('blur', dismissListPreview);
        return () => {
            clearTimeout(previewTimerRef.current);
            window.removeEventListener('resize', dismissListPreview);
            window.removeEventListener('blur', dismissListPreview);
        };
    }, [isListView, isOnLeft, props.isCollapsed, openMenuCardID, dismissListPreview]);

    const [showLoginPrompt, setShowLoginPrompt] = useState(false);
    const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);

    const openModal = () => setIsModalOpen(true);
    const closeModal = () => {
        setIsModalOpen(false);
        setDraftId(null);
        setPendingPolygonData(null);
        setPendingImageOverlayData(null);
        setPendingPointToolSignal(null);
    };


    // Listen for polygon-tool-save from Content1's Polygon Tool
    useEffect(() => {
        const handler = (e) => {
            setPendingPolygonData(e.detail);
            setIsModalOpen(true);
        };
        window.addEventListener('polygon-tool-save', handler);
        return () => window.removeEventListener('polygon-tool-save', handler);
    }, []);

    useEffect(() => {
        const handler = (e) => {
            setPendingImageOverlayData(e.detail);
            setIsModalOpen(true);
        };
        window.addEventListener('map-image-tool-save', handler);
        return () => window.removeEventListener('map-image-tool-save', handler);
    }, []);

    useEffect(() => {
        const handler = () => {
            setPendingPointToolSignal(Date.now());
        };
        window.addEventListener('map-point-tool-start', handler);
        return () => window.removeEventListener('map-point-tool-start', handler);
    }, []);

    useEffect(() => {
        const handler = () => {
            if (!props.isLoggedIn) {
                setShowLoginPrompt(true);
                return;
            }
            openModal();
        };
        window.addEventListener('atlas:open-create-card-modal', handler);
        return () => window.removeEventListener('atlas:open-create-card-modal', handler);
    }, [props.isLoggedIn]);

    // Fired by Content1's polygon/image tool buttons when the user is not logged in
    useEffect(() => {
        const handler = () => setShowLoginPrompt(true);
        window.addEventListener('atlas:login-required', handler);
        return () => window.removeEventListener('atlas:login-required', handler);
    }, []);

    const toggleCollapse = () => {
        props.setIsCollapsed?.(!props.isCollapsed);
    };

    // Drag handlers for resizing
    const onMouseDown = (e) => {
        if (isListView) return;
        e.preventDefault(); // Prevent text selection
        setIsDragging(true);
        startX.current = e.clientX;
        startWidth.current = containerWidth;
        document.body.style.cursor = 'ew-resize';
        document.body.style.userSelect = 'none';
    };

    useEffect(() => {
        if (!isDragging) return;
        const onMouseMove = (e) => {
            const dx = isOnLeft
                ? e.clientX - startX.current
                : startX.current - e.clientX;
            let newWidth = startWidth.current + dx;
            // Keep two responsive columns: derive width limits from desired
            // per-card min/max sizes under a fixed 2-column grid.
            const COLUMNS = 2;
            const CARD_MIN = 170;
            const CARD_MAX = 360;
            const GRID_GAP = 16;
            const GRID_PADDING = 32;
            const SCROLLBAR_GUTTER = 20;
            const minWidth = Math.max(300, Math.floor(COLUMNS * CARD_MIN + (COLUMNS - 1) * GRID_GAP + GRID_PADDING + SCROLLBAR_GUTTER));
            const maxWidth = Math.ceil(COLUMNS * CARD_MAX + (COLUMNS - 1) * GRID_GAP + GRID_PADDING + SCROLLBAR_GUTTER);
            newWidth = Math.max(minWidth, Math.min(newWidth, maxWidth));
            setCardPanelWidth?.(newWidth);
        };
        const onMouseUp = () => {
            setIsDragging(false);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };
    }, [isDragging, setCardPanelWidth, isOnLeft]);

    // Close card action menu when clicking outside
    useEffect(() => {
        if (!openMenuCardID) return;
        const handleClickOutside = (e) => {
            if (menuRef.current && !menuRef.current.contains(e.target)) {
                setOpenMenuCardID(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [openMenuCardID]);

    useEffect(() => {
        if (props.isCollapsed && isOnboardingOpen) {
            setIsOnboardingOpen(false);
        }
    }, [props.isCollapsed, isOnboardingOpen]);

    const resolvedUsername = props.isLoggedIn ? props.username || '' : '';
    const viewerEmail = props.isLoggedIn ? props.email || '' : '';
    const viewer = useMemo(() => ({ username: resolvedUsername, email: viewerEmail, isAdmin: props.isAdmin }),
        [resolvedUsername, viewerEmail, props.isAdmin]);
    const activeViewer = useRef(viewer);
    const [comparisonViewer, setComparisonViewer] = useState(null);
    const comparing = comparisonViewer === viewer;

    const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
    const [cardSearchKeyword, setCardSearchKeyword] = useState(props.searchCondition || '');
    const activeTagFilters = useMemo(() => parseTags(props.filterCondition), [props.filterCondition]);
    const [sortMode, setSortMode] = useState((props.sortCondition || '').split(',')[0] || '');
    const [showOnlyInView, setShowOnlyInView] = useState(false);
    const [researchFilters, setResearchFilters] = useState({});
    const [restoring, setRestoring] = useState(Boolean(props.workspaceEntry?.searchId));
    const { setFilterCondition, setCategoryConditionCondition, setSearchCondition } = props;
    const restoreId = props.workspaceEntry?.searchId;
    useEffect(() => {
        if (!restoreId || !viewerEmail) return;
        let current = true;
        loadSearches(viewerEmail).then(entries => {
            if (!current) return;
            const entry = entries.find(row => row.id === restoreId);
            if (!entry) {
                showAppAlert('This saved search is no longer available.');
                return;
            }
            setFilterCondition(entry.tags.join(','));
            setCategoryConditionCondition(entry.category);
            setSearchCondition(entry.query);
            setResearchFilters(entry.research);
            setTimeline(entry.timeline || null);
            setGroup(entry.group || null);
            setShowFavoritesOnly(entry.favorites);
            setShowOnlyInView(entry.inView && !entry.area);
            if (entry.area) onAreaChange?.(entry.area);
        }).catch(() => {
            if (current) showAppAlert('Could not load your saved search. Try again from My Workspace.');
        }).finally(() => { if (current) setRestoring(false); });
        return () => { current = false; };
    }, [restoreId, viewerEmail, setFilterCondition, setCategoryConditionCondition, setSearchCondition, onAreaChange]);
    useEffect(() => {
        if (spatialArea) setShowOnlyInView(false);
    }, [spatialArea]);
    const matchesResearch = useMemo(() => researchMatcher(researchFilters), [researchFilters]);
    const { cards, failed, loading, reload } = useProjectResults(viewer, props);
    const PINNED_CARDS_STORAGE_KEY = 'pinned_card_ids';
    const [pinnedCardIDs, setPinnedCardIDs] = useState(() => {
        try {
            const raw = localStorage.getItem(PINNED_CARDS_STORAGE_KEY);
            return raw ? new Set(JSON.parse(raw)) : new Set();
        } catch {
            return new Set();
        }
    });
    const togglePin = (cardID) => {
        setPinnedCardIDs(prev => {
            const next = new Set(prev);
            if (next.has(cardID)) next.delete(cardID);
            else next.add(cardID);
            try {
                localStorage.setItem(PINNED_CARDS_STORAGE_KEY, JSON.stringify([...next]));
            } catch {}
            return next;
        });
    };
    // Report layout mode without modifying the saved grid width.
    useEffect(() => {
        onCardListViewChange?.(isListView);
    }, [isListView, onCardListViewChange]);

    useEffect(() => {
        if (!props.initialCardViewMode) return;
        setIsListView(props.initialCardViewMode === 'list');
    }, [props.initialCardViewMode]);
    const selectedCardIdFromMap = props.selectedCardIdFromMap != null
        ? String(props.selectedCardIdFromMap)
        : null;

    const handleFavoritesChange = (enabled) => {
        if (enabled && !props.isLoggedIn) {
            setShowLoginPrompt(true);
            return;
        }
        setShowFavoritesOnly(enabled);
    };

    const toggleViewScope = () => {
        setShowOnlyInView(prev => !prev);
    };

    const handleCardSearch = () => {
        props.setSearchTriggerSource?.('container-panel');
        const query = cardSearchKeyword.trim();
        setCardSearchKeyword(query);
        props.setSearchCondition?.(query);
        reload();
    };

    const handleCardSearchClear = () => {
        props.setSearchTriggerSource?.('');
        setCardSearchKeyword('');
        props.setSearchCondition?.('');
    };

    const clearAllFilters = () => {
        if (spatialArea) onAreaChange(null);
        setTimeline(null);
        setGroup(null);
        handleCardSearchClear();
        props.setCategoryConditionCondition?.('');
        props.setFilterCondition?.('');
        setResearchFilters({});
        setShowOnlyInView(false);
        setShowFavoritesOnly(false);
    };

    const handleSortModeChange = (nextSortMode) => {

        if (!nextSortMode) {
            setSortMode('');
            props.setSortCondition?.('');
            return;
        }

        if (nextSortMode === 'ClosestToMe') {
            const { lat, lng } = curLocationCoordinates;
            if (!lat && !lng) {
                showAppAlert('Please turn on your current location to use this sorting method.');
                return;
            }
            setSortMode(nextSortMode);
            props.setSortCondition?.(`${nextSortMode},${lat},${lng}`);
            return;
        }

        if (nextSortMode === 'ClosestToPin') {
            const { lat, lng } = searchLocationCoordinates;
            if (!lat && !lng) {
                showAppAlert('Please search a location on the map first to use this sorting method.');
                return;
            }
            setSortMode(nextSortMode);
            props.setSortCondition?.(`${nextSortMode},${lat},${lng}`);
            return;
        }

        setSortMode(nextSortMode);
        props.setSortCondition?.(nextSortMode);
    };

    const [bookmarkedCardIDs, setBookmarkedCardIDs] = useState(new Set());
    const [bookmarksLoaded, setBookmarksLoaded] = useState(false);
    const [bookmarksFailed, setBookmarksFailed] = useState(false);
    const [bookmarkRetry, setBookmarkRetry] = useState(0);
    useEffect(() => {
        if (activeViewer.current !== viewer) {
            setComparisonViewer(null);
            setResearchFilters({});
            setTimeline(null);
            setGroup(null);
            setOpenMenuCardID(null);
            setShowFavoritesOnly(false);
        }
        activeViewer.current = viewer;
        setBookmarksFailed(false);
        setBookmarkedCardIDs(new Set());
        if (!viewer.email && !viewer.username) {
            setBookmarksLoaded(true);
            setShowFavoritesOnly(false);
            return;
        }

        setBookmarksLoaded(false);
        const controller = new AbortController();
        api.get('/getBookmarkedCards', { signal: controller.signal, skipRetry: true })
            .then(({ data }) => {
                if (controller.signal.aborted) return;
                setBookmarkedCardIDs(new Set(data.bookmarkedCards.map(card => card.cardID)));
            })
            .catch(() => {
                if (!controller.signal.aborted) setBookmarksFailed(true);
            })
            .finally(() => {
                if (!controller.signal.aborted) setBookmarksLoaded(true);
            });
        return () => controller.abort();
    }, [viewer, bookmarkRetry]);

    useEffect(() => {
        setCardSearchKeyword(props.searchCondition || '');
    }, [props.searchCondition]);

    useEffect(() => {
        setSortMode((props.sortCondition || '').split(',')[0] || '');
    }, [props.sortCondition]);

    // Both card layouts use the signed-in account, even after a username change.
    const toggleBookmark = async cardID => {
        const token = getSessionToken();
        if (!props.isLoggedIn || !token) {
            setShowLoginPrompt(true);
            return;
        }
        if (bookmarksFailed) {
            showAppAlert('Reload favorites before updating them.');
            return;
        }
        if (!cardID) {
            showAppAlert('Refresh the project list before updating favorites.');
            return;
        }
        const adding = !bookmarkedCardIDs.has(cardID);
        const body = new FormData();
        body.append('cardID', cardID);
        try {
            await api.post(adding ? '/bookmarkCard' : '/unbookmarkCard', body, { skipRetry: true });
            if (activeViewer.current !== viewer || token !== getSessionToken()) return;
            setBookmarkedCardIDs(previous => {
                const next = new Set(previous);
                if (adding) next.add(cardID);
                else next.delete(cardID);
                return next;
            });
        } catch (error) {
            if (activeViewer.current !== viewer) return;
            if (error.response?.status === 401) {
                if (!getSessionToken()) setShowLoginPrompt(true);
            } else {
                showAppAlert('Could not update favorites. Refresh the page and try again.');
            }
        }
    };

    const { onCardClick, searchTriggerSource, sidebarSearchRequestId, setSearchTriggerSource } = props;
    const handleCardClick = useCallback(card => {
        const latitude = Number(card.latitude);
        const longitude = Number(card.longitude);
        if (card.latitude != null && card.longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude)) {
            onCardClick?.({ latitude, longitude });
        }
    }, [onCardClick]);

    const filterControls = {
        researchFilters, onResearchChange: setResearchFilters,
        favoritesOnly: showFavoritesOnly, onFavoritesChange: handleFavoritesChange,
        canUseFavorites: props.isLoggedIn,
        categoryValue: props.CategoryCondition || '',
        onCategoryChange: category => props.setCategoryConditionCondition?.(category),
        activeTagFilters, onTagFiltersChange: tags => props.setFilterCondition?.(tags.join(',')),
    };
    const chips = [
        spatialArea && { key: 'area', label: 'Area · ' + spatialArea.label, remove: () => onAreaChange(null) },
        timeline && { key: 'timeline', label: timelineLabel(timeline), remove: () => setTimeline(null) },
        group && { key: 'distribution', label: groupLabel(group), remove: () => setGroup(null) },
        props.searchCondition && { key: 'search', label: '“' + props.searchCondition + '”', remove: handleCardSearchClear },
        ...activeFilters(filterControls),
        !spatialArea && showOnlyInView && { key: 'scope', label: 'In view', remove: toggleViewScope },
    ].filter(Boolean);
    const hasCriteria = chips.length > 0;
    const matches = useMemo(() => cards.filter(card => {
        if (props.CategoryCondition && card.category?.toLowerCase() !== props.CategoryCondition.toLowerCase()) return false;
        if (showFavoritesOnly && !bookmarkedCardIDs.has(card.cardID)) return false;
        if (!matchesResearch(card)) return false;
        if (spatialArea && !insideArea(card)) return false;
        if (!activeTagFilters.length) return true;
        const tags = parseTags(card.tags).map(tag => tag.toLowerCase());
        return activeTagFilters.every(tag => tags.includes(tag.toLowerCase()));
    }), [cards, activeTagFilters, props.CategoryCondition, showFavoritesOnly, bookmarkedCardIDs, matchesResearch, spatialArea, insideArea]);
    const scopedCards = useMemo(() => showOnlyInView && !spatialArea
        ? matches.filter(card => projectInView(card, props.boundCondition)) : matches,
    [matches, showOnlyInView, props.boundCondition, spatialArea]);
    const loadingProjects = loading || (!failed && props.isLoggedIn && !bookmarksLoaded);
    const cannotLoad = failed || (bookmarksFailed && showFavoritesOnly);
    const ready = !loadingProjects && !cannotLoad && !restoring;
    // Keep the playback axis stable while the selected years move. Never
    // retain a previous account's totals while a fresh request is pending.
    const cohort = useMemo(() => !ready ? EMPTY_RESULTS : group
        ? scopedCards.filter(card => matchesGroup(card, group)) : scopedCards, [ready, scopedCards, group]);
    const series = useMemo(() => yearSeries(cohort), [cohort]);
    const domain = useMemo(() => !series.domain || !timeline ? series.domain : {
        min: Math.min(series.domain.min, timeline.from), max: Math.max(series.domain.max, timeline.to),
    }, [series.domain, timeline]);
    const displayedCards = useMemo(() => timeline ? cohort.filter(card =>
        overlapsPeriod(card.research, timeline.from, timeline.to, timeline.includeUndated)) : cohort, [cohort, timeline]);
    const counts = useMemo(() => projectCounts(displayedCards), [displayedCards]);
    const syncMap = Boolean(spatialArea || timeline || group || analysis?.open || analysis?.heatmap || analysis?.timelineExpanded);
    useLayoutEffect(() => {
        onSpatialResults?.(!syncMap ? null : !displayedCards.length
            ? EMPTY_PROJECT_IDS : new Set(displayedCards.map(card => String(card.cardID))));
    }, [syncMap, onSpatialResults, displayedCards]);
    const resultCount = displayedCards.length;
    const outsideView = showOnlyInView && matches.length > 0 && !scopedCards.length;
    const onlyFavorites = showFavoritesOnly && !bookmarkedCardIDs.size;
    const scopeSubtitle = spatialArea ? 'in area' : showOnlyInView ? 'in view' : hasCriteria ? (resultCount === 1 ? 'match' : 'matches') : 'total';
    const scopeButtonLabel = showOnlyInView ? 'In View' : 'All Projects';
    const scopeButtonTitle = showOnlyInView
        ? 'Showing projects in the current map area. Search everywhere instead.'
        : 'Showing projects everywhere. Limit results to the current map area.';

    useEffect(() => {
        if (loadingProjects || !searchTriggerSource) return;
        if (searchTriggerSource === 'sidebar-mini' && sidebarSearchRequestId > lastHandledSidebarSearchRequestRef.current) {
            const first = displayedCards.find(card => card.latitude != null && card.longitude != null);
            if (first) handleCardClick(first);
            lastHandledSidebarSearchRequestRef.current = sidebarSearchRequestId;
        }
        setSearchTriggerSource?.('');
    }, [loadingProjects, displayedCards, searchTriggerSource, sidebarSearchRequestId, handleCardClick, setSearchTriggerSource]);

    const prioritizedDisplayedCards = (() => {
        // Set iteration follows pin time, including the order restored from storage.
        // Dataset sorting/filtering must not reorder the pinned group.
        const displayedByID = new Map(displayedCards.map(card => [card.cardID, card]));
        const pinned = [...pinnedCardIDs].map(id => displayedByID.get(id)).filter(Boolean);
        const unpinned = displayedCards.filter(card => !pinnedCardIDs.has(card.cardID));

        let orderedUnpinned = unpinned;
        if (selectedCardIdFromMap && !props.isCollapsed) {
            const sel = unpinned.filter(card => String(card.cardID) === selectedCardIdFromMap);
            if (sel.length > 0) {
                orderedUnpinned = [...sel, ...unpinned.filter(card => String(card.cardID) !== selectedCardIdFromMap)];
            }
        }

        return [...pinned, ...orderedUnpinned];
    })();
    const previewCardsKey = prioritizedDisplayedCards.map(card => card.cardID).join(',');
    useEffect(() => {
        dismissListPreview();
    }, [previewCardsKey, dismissListPreview]);

    const firstVisibleCardID = prioritizedDisplayedCards.length > 0
        ? String(prioritizedDisplayedCards[0].cardID)
        : null;
    const previewCard = listPreview && prioritizedDisplayedCards.find(card => card.cardID === listPreview.cardID);

    useEffect(() => {
        if (!props.isCollapsed && selectedCardIdFromMap && cardContainerRef.current) {
            cardContainerRef.current.scrollTop = 0;
        }
    }, [props.isCollapsed, selectedCardIdFromMap]);

    useEffect(() => {
        if (cardContainerRef.current) {
            cardContainerRef.current.scrollTop = 0;
        }
    }, [props.searchCondition, researchFilters, showFavoritesOnly, showOnlyInView, spatialArea, timeline, group]);

    useEffect(() => {
        // Map markers and layer popups can refer to projects outside the list.
        const openFromMap = ({ detail }) => {
            if (detail?.cardID != null) onOpenProject?.(detail.cardID, Boolean(detail.editLocation));
        };
        window.addEventListener('atlas:open-card-learn-more', openFromMap);
        return () => window.removeEventListener('atlas:open-card-learn-more', openFromMap);
    }, [onOpenProject]);

    return (
        <>
            {analysis && <>
                <ResearchTimeline domain={domain} value={timeline} onChange={setTimeline} counts={counts}
                    expanded={analysis.timelineExpanded} onExpandedChange={analysis.onToggleTimeline}
                    hidden={analysis.hidden || isModalOpen || !ready} />
                {analysis.open && <ResearchAnalytics key={viewerEmail}
                    cards={displayedCards} counts={counts} years={series.years}
                    timeline={timeline} onTimeline={setTimeline} group={group} onGroup={setGroup}
                    chips={chips} onClear={clearAllFilters} onArea={onAreaChange}
                    loading={loadingProjects || restoring} failed={cannotLoad}
                    onRetry={bookmarksFailed && showFavoritesOnly ? () => setBookmarkRetry(n => n + 1) : reload}
                    {...analysis} />}
            </>}

            {/* Sidebar collapse toggle */}
            <div id="right-sidebar">
                {/* Temporarily hidden; retain the toggle implementation for later use. */}
                <div hidden style={{ display: 'none' }} className={`collapse-toggle ${isOnLeft ? 'collapse-toggle--left' : ''}`} onClick={toggleCollapse}>
                    <FontAwesomeIcon icon={
                        isOnLeft
                            ? (props.isCollapsed ? faAngleDoubleRight : faAngleDoubleLeft)
                            : (props.isCollapsed ? faAngleDoubleLeft : faAngleDoubleRight)
                    } />
                </div>
            </div>

            <FormModal 
                username={resolvedUsername} 
                email={viewerEmail}
                draftId={draftId}
                isOpen={isModalOpen} 
                onRequestClose={closeModal}
                onPointLocationSelected={openModal}
                initialPolygonData={pendingPolygonData}
                initialImageOverlayData={pendingImageOverlayData}
                initialPointToolSignal={pendingPointToolSignal}
                onStartOnboarding={() => setIsOnboardingOpen(true)}
            />
    
            <section
                id="content-2"
                className={`${props.isCollapsed ? 'collapsed' : ''} ${isOnLeft ? 'content-2--left' : ''} ${bothOnLeft ? 'content-2--split-top' : ''} ${isListView ? 'content-2--list' : ''}`}
                ref={containerRef}
                style={{ width: containerWidth }}
            >
                {/* Draggable edge handle */}
                {!isListView && <div
                    className="card-panel-resize-handle"
                    style={{
                        position: 'absolute',
                        [isOnLeft ? 'right' : 'left']: 0,
                        top: 0,
                        width: '6px',
                        height: '100%',
                        cursor: 'ew-resize',
                        zIndex: 1002,
                        background: 'transparent',
                    }}
                    onMouseDown={onMouseDown}
                />}

                <div className="card-panel-top">
                    <div className="card-panel-titlebar" data-onboarding-target="card-titlebar">
                        <div className="card-panel-titlebar-text-group">
                            <span className="card-panel-titlebar-text">Projects</span>
                            <span className="card-panel-titlebar-subtitle" aria-live="polite" aria-atomic="true">
                                {loadingProjects ? 'Loading…' : cannotLoad ? 'Unavailable' : `${resultCount} ${scopeSubtitle}`}
                            </span>
                        </div>
                        <div className="card-panel-titlebar-actions">
                            <CompareButton active={comparing} onClick={() => {
                                dismissListPreview();
                                setOpenMenuCardID(null);
                                setComparisonViewer(comparing ? null : viewer);
                            }} />
                            <button
                                className="card-panel-titlebar-btn"
                                title="Help"
                                data-onboarding-target="card-help-button"
                                onClick={() => window.open('/user-manual?section=card-container', '_blank')}
                            >
                                <FontAwesomeIcon icon={faQuestion} />
                            </button>
                            <button
                                className="card-panel-titlebar-btn card-panel-titlebar-btn--onboarding"
                                title="Start onboarding"
                                data-onboarding-target="card-onboarding-button"
                                onClick={() => setIsOnboardingOpen(true)}
                            >
                                <FontAwesomeIcon icon={faPlay} />
                            </button>
                            <button
                                className="card-panel-titlebar-btn"
                                title="Close panel"
                                onClick={() => props.setIsCollapsed?.(true)}
                            >
                                <FontAwesomeIcon icon={faTimes} />
                            </button>
                        </div>
                    </div>
                    <div className="card-panel-toolbar" data-onboarding-target="card-toolbar">
                            <button
                                type="button"
                                className="card-toolbar-button"
                                aria-label="Add Project"
                                title={props.isLoggedIn ? 'Add Project' : 'Log in to add a project'}
                                onClick={() => {
                                    if (!props.isLoggedIn) {
                                        setShowLoginPrompt(true);
                                        return;
                                    }
                                    openModal();
                                }}
                            >
                                <FontAwesomeIcon icon={faPlus} />
                                <span>Add</span>
                            </button>

                            <SortDropdown
                                value={sortMode}
                                onChange={handleSortModeChange}
                            />

                            <FilterDropdown {...filterControls}
                                onApply={() => {
                                    if (cardSearchKeyword.trim() !== (props.searchCondition || '')) handleCardSearch();
                                }}
                            />

                            <button type="button" className="card-toolbar-button card-search-area"
                                data-onboarding-target="card-search-area" aria-pressed={Boolean(spatialArea)}
                                title="Search projects by area" aria-label="Search projects by area"
                                onClick={() => {
                                    if (cardSearchKeyword.trim() !== (props.searchCondition || '')) handleCardSearch();
                                    props.onStartAreaSearch?.();
                                }}>
                                <FontAwesomeIcon icon={faDrawPolygon} /> Area
                            </button>
                            {spatialArea ? <button type="button" className="card-toolbar-button"
                                onClick={props.onFitArea} title="Zoom to the search area">
                                <FontAwesomeIcon icon={faExpand} /> Fit area
                            </button> : <button
                                type="button"
                                className={`card-toolbar-button card-toolbar-button--scope ${showOnlyInView ? 'in-view' : 'all-cards'}`}
                                aria-pressed={showOnlyInView}
                                onClick={toggleViewScope}
                                title={scopeButtonTitle}
                                aria-label={scopeButtonLabel}
                            >
                                {showOnlyInView ? 'In View' : 'All'}
                            </button>}

                            <button
                                type="button"
                                className={`card-toolbar-button card-toolbar-button--icon ${isListView ? 'active' : ''}`}
                                disabled={bothOnLeft}
                                onClick={() => {
                                    const goingToList = !isListView;
                                    setIsListView(goingToList);
                                    props.onCardViewModeChange?.(goingToList ? 'list' : 'grid');
                                }}
                                title={isListView ? 'Grid View' : 'List View'}
                            >
                                <FontAwesomeIcon icon={isListView ? faGrip : faList} />
                            </button>

                            <button
                                type="button"
                                className="card-toolbar-button card-toolbar-button--icon"
                                onClick={() => setCardPanelSide?.(isOnLeft ? 'right' : 'left')}
                                title={isOnLeft ? 'Move panel to right' : 'Move panel to left'}
                            >
                                <FontAwesomeIcon icon={faRightLeft} />
                            </button>
                    </div>

                    <div className="card-panel-searchbar" data-onboarding-target="card-searchbar">
                        <input
                            type="text"
                            value={cardSearchKeyword}
                            onChange={(e) => setCardSearchKeyword(e.target.value)}
                            aria-label="Search projects, researchers, topics"
                            placeholder="Search projects, researchers, topics…"
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                    handleCardSearch();
                                }
                            }}
                        />

                        <button
                            className="card-panel-searchbar-btn search"
                            title="Search"
                            onClick={handleCardSearch}
                        >
                            <FontAwesomeIcon icon={faSearch} />
                        </button>

                        <button
                            className="card-panel-searchbar-btn clear"
                            title="Clear Search"
                            onClick={handleCardSearchClear}
                        >
                            <FontAwesomeIcon icon={faTimes} />
                        </button>
                    </div>
                    {restoring && <div role="status">Restoring saved search…</div>}
                    {hasCriteria && <>
                        <ProjectFilterChips chips={chips} />
                        <div className="card-panel-scope-note">
                            <span>{syncMap ? 'Map shows matching projects.' : 'Map markers stay unchanged.'}</span>
                            {viewerEmail && <SaveSearchButton email={viewerEmail} key={JSON.stringify(chips.map(item => item.label))}
                                criteria={{ query: props.searchCondition, category: props.CategoryCondition, tags: activeTagFilters,
                                    favorites: showFavoritesOnly, inView: showOnlyInView && !spatialArea, research: researchFilters,
                                    area: spatialArea, timeline, group }} />}
                            <button type="button" onClick={clearAllFilters}>Clear all</button>
                        </div>
                    </>}
                    {bookmarksFailed && !showFavoritesOnly && <div className="card-panel-scope-note" role="alert">
                        <span>Favorites could not be loaded.</span>
                        <button type="button" onClick={() => setBookmarkRetry(value => value + 1)}>Reload favorites</button>
                    </div>}
                </div>

                {comparing ? (
                    <ProjectComparison email={viewerEmail} cards={prioritizedDisplayedCards}
                        loading={!ready && !cannotLoad} failed={cannotLoad}
                        onRetry={bookmarksFailed && showFavoritesOnly ? () => setBookmarkRetry(n => n + 1) : reload}
                        mapOpen={props.comparingOnMap} onMapChange={props.onComparisonMapChange}
                        onDone={() => setComparisonViewer(null)} />
                ) : (!loadingProjects && !cannotLoad && resultCount > 0) ? (
                    <div
                        className={`card-container ${isListView ? 'card-container--list' : ''}`}
                        role="list" aria-label="Project results"
                        data-onboarding-target="card-list-area"
                        ref={cardContainerRef}
                        onScroll={dismissListPreview}
                        style={{ display: props.isCollapsed ? 'none' : (isListView ? 'flex' : 'grid') }}
                    >
                        {prioritizedDisplayedCards.map((card, index) => {
                                const cardKey = `card-${card.cardID}`;
                                if (isListView) {
                                    const summary = [card.team_only ? 'Team only' : card.is_public === false && 'Private', formatResearchPeriod(card.research),
                                        card.research?.status, card.org]
                                        .filter(value => value && !/^(none|n\/a)$/i.test(value)).join(' · ');
                                    return (
                                        <div
                                            key={cardKey}
                                            className={`card-list-item${openMenuCardID === card.cardID ? ' menu-open' : ''}${pinnedCardIDs.has(card.cardID) ? ' pinned' : ''}`}
                                            role="listitem"
                                            data-onboarding-target={index === 0 ? 'onboarding-single-card' : undefined}
                                            onMouseEnter={(event) => scheduleListPreview(event, card.cardID)}
                                            onMouseLeave={dismissListPreview}
                                            onClickCapture={dismissListPreview}
                                        >
                                            <button type="button" className="card-list-open"
                                                onClick={() => onOpenProject?.(card.cardID)}>
                                                <span className="card-list-item-title" title={card.title}>{card.title}</span>
                                                {summary && <span className="card-list-study" title={summary}>{summary}</span>}
                                            </button>
                                            <div
                                                className="card-list-item-actions"
                                                data-onboarding-target={index === 0 ? 'onboarding-single-card-actions' : undefined}
                                                ref={openMenuCardID === card.cardID ? menuRef : null}
                                            >
                                                <button
                                                    className="card-list-more-btn"
                                                    title="More options"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setOpenMenuCardID(prev => prev === card.cardID ? null : card.cardID);
                                                    }}
                                                >
                                                    <FontAwesomeIcon icon={faEllipsisV} />
                                                </button>
                                                {openMenuCardID === card.cardID && (
                                                    <div className="card-list-menu">
                                                        <button
                                                            className={`card-list-menu-item${pinnedCardIDs.has(card.cardID) ? ' active-pin' : ''}`}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (!props.isLoggedIn) { setShowLoginPrompt(true); setOpenMenuCardID(null); return; }
                                                                togglePin(card.cardID);
                                                                setOpenMenuCardID(null);
                                                            }}
                                                        >
                                                            <FontAwesomeIcon icon={faThumbtack} />
                                                            <span>{pinnedCardIDs.has(card.cardID) ? 'Unpin' : 'Pin to top'}</span>
                                                        </button>
                                                        <button
                                                            className={`card-list-menu-item${bookmarkedCardIDs.has(card.cardID) ? ' active-fav' : ''}`}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                toggleBookmark(card.cardID);
                                                                setOpenMenuCardID(null);
                                                            }}
                                                        >
                                                            <FontAwesomeIcon icon={faHeart} />
                                                            <span>{bookmarkedCardIDs.has(card.cardID) ? 'Unfavorite' : 'Favorite'}</span>
                                                        </button>
                                                        <button
                                                            className="card-list-menu-item"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleCardClick(card);
                                                                setOpenMenuCardID(null);
                                                            }}
                                                        >
                                                            <FontAwesomeIcon icon={faMapMarkerAlt} />
                                                            <span>Locate on map</span>
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                }

                                return (
                                    <div
                                        key={cardKey}
                                        className={`card-grid-wrapper${pinnedCardIDs.has(card.cardID) ? ' pinned' : ''}`}
                                        role="listitem"
                                        data-onboarding-target={index === 0 ? 'onboarding-single-card' : undefined}
                                        onClick={() => handleCardClick(card)}
                                        onContextMenu={(e) => e.preventDefault()}
                                    >
                                        <Card
                                            formData={card}
                                            onOpenProject={onOpenProject}
                                            isSelectedFromMap={!!selectedCardIdFromMap && String(card.cardID) === selectedCardIdFromMap}
                                            isFavorited={bookmarkedCardIDs.has(card.cardID)}
                                            onBookmarkChange={toggleBookmark}
                                            isLoggedIn={props.isLoggedIn}
                                            onZoom={() => handleCardClick(card)}
                                            onboardingTargetPrefix={index === 0 ? 'onboarding-single-card' : undefined}
                                        />
                                        <button
                                            className={`card-grid-pin-btn ${pinnedCardIDs.has(card.cardID) ? 'active' : ''}`}
                                            data-onboarding-target={index === 0 ? 'onboarding-single-card-actions' : undefined}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (!props.isLoggedIn) { setShowLoginPrompt(true); return; }
                                                togglePin(card.cardID);
                                            }}
                                            title={pinnedCardIDs.has(card.cardID) ? 'Unpin project' : 'Pin to top'}
                                        >
                                            <FontAwesomeIcon icon={faThumbtack} />
                                        </button>
                                    </div>
                                );
                        })}
                        {/* List rows open details by ID. Only load a tile and its media for the hovered row. */}
                        {isListView && ReactDOM.createPortal(
                            <div className="card-list-hover-preview" data-testid="project-hover-preview" aria-hidden="true" inert=""
                                style={previewCard ? {
                                    width: listPreview.width,
                                    top: listPreview.top,
                                    left: listPreview.left,
                                    maxHeight: `calc(100vh - ${listPreview.top + 12}px)`,
                                } : { display: 'none' }}>
                                {previewCard && <>
                                    <Card key={previewCard.cardID} formData={previewCard}
                                        onOpenProject={onOpenProject}
                                        isFavorited={bookmarkedCardIDs.has(previewCard.cardID)}
                                        isLoggedIn={props.isLoggedIn} />
                                    <span className={`card-grid-pin-btn ${pinnedCardIDs.has(previewCard.cardID) ? 'active' : ''}`}>
                                        <FontAwesomeIcon icon={faThumbtack} />
                                    </span>
                                </>}
                            </div>, document.body
                        )}
                    </div>
                ) : (
                    <div className="project-result-state" data-onboarding-target="card-list-area" role={cannotLoad ? 'alert' : 'status'}>
                        {loadingProjects ? (
                            <p>Loading projects…</p>
                        ) : cannotLoad ? (
                            <>
                                <h3>{failed ? 'Could not load projects' : 'Could not load favorites'}</h3>
                                <p>Check your connection and try again. Your search is still here.</p>
                                <button type="button" onClick={failed ? reload : () => setBookmarkRetry(value => value + 1)}>Try again</button>
                            </>
                        ) : (timeline || group) && !onlyFavorites && !outsideView ? (
                            <>
                                <FontAwesomeIcon icon={faSearch} />
                                <h3>No projects match this selection</h3>
                                <p>Remove a filter or adjust the research years to see more projects.</p>
                                {timeline && <button type="button" onClick={() => setTimeline(null)}>Reset years</button>}
                                {group && <button type="button" onClick={() => setGroup(null)}>Remove group</button>}
                            </>
                        ) : spatialArea && !onlyFavorites ? (
                            <>
                                <FontAwesomeIcon icon={faDrawPolygon} />
                                <h3>No matching projects in this area</h3>
                                <p>Try a different area or remove the area to keep your other filters.</p>
                                <button type="button" onClick={props.onStartAreaSearch}>Change area</button>
                                <button type="button" onClick={() => onAreaChange(null)}>Remove area</button>
                            </>
                        ) : outsideView ? (
                            <>
                                <FontAwesomeIcon icon={faMapMarkerAlt} />
                                <h3>No projects in this area</h3>
                                <p>Move the map or search everywhere to see {matches.length === 1 ? 'the matching project' : `all ${matches.length} matches`}.</p>
                                <button type="button" onClick={toggleViewScope}>Search everywhere</button>
                            </>
                        ) : hasCriteria ? (
                            <>
                                <FontAwesomeIcon icon={onlyFavorites ? faHeart : faSearch} />
                                <h3>{onlyFavorites ? 'No favorites yet' : 'No matching projects'}</h3>
                                <p>{onlyFavorites ? 'Select the heart on a project to save it here.'
                                    : props.searchCondition ? `Try fewer words than “${props.searchCondition}” or remove a filter.`
                                    : 'Remove a filter to see more projects.'}</p>
                                <button type="button" onClick={clearAllFilters}>Show all projects</button>
                            </>
                        ) : (
                            <>
                                <FontAwesomeIcon icon={faMapMarkerAlt} />
                                <h3>No projects yet</h3>
                                <p>{props.isLoggedIn ? 'Add a project to share your research on the map.' : 'Sign in to add a research project.'}</p>
                                {props.isLoggedIn ? <button type="button" onClick={openModal}>Create a project</button>
                                    : <a href="/login">Sign in</a>}
                            </>
                        )}
                    </div>
                )}
            </section>

            <CardPanelOnboarding
                isOpen={isOnboardingOpen}
                onClose={() => setIsOnboardingOpen(false)}
                isPanelCollapsed={props.isCollapsed}
                firstCardId={firstVisibleCardID}
            />

            {/* Login Required Prompt */}
            {showLoginPrompt && ReactDOM.createPortal(
                <div
                    className="login-prompt-overlay"
                    onClick={() => setShowLoginPrompt(false)}
                >
                    <div
                        className="login-prompt-modal"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <p>Please log in to use this feature.</p>
                        <div className="login-prompt-actions">
                            <a href="/login" className="login-prompt-btn login-prompt-btn--primary">Log In</a>
                            <button
                                className="login-prompt-btn login-prompt-btn--secondary"
                                onClick={() => setShowLoginPrompt(false)}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}

export default Content2;
