import React, { useEffect, useMemo, useState, useCallback } from 'react';
import ReactDOM from 'react-dom';
import './OnboardingCardPanel.css';

const ONBOARDING_STEPS = [
    {
        selector: '#content-2',
        title: 'Projects',
        description: 'Browse projects as tiles or rows. Team only includes accepted members, the creator and administrators. Private includes the creator and administrators.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="compare-projects"]',
        title: 'Compare projects',
        description: 'Choose two to four projects. Compare research fields side by side, highlight differences, map sites together or export a CSV. Sign in to save and reopen a set under Compare → Saved.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-help-button"]',
        title: 'Help Button',
        description: 'Click here to open the project browsing guide in the user manual.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-toolbar"]',
        title: 'Toolbar',
        description: 'Choose Add to start a project. Continue saved drafts in My Workspace → Drafts. Open Filter for advanced search by topic, study area, researcher, years, data availability and more. Choose Apply.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-search-area"]',
        title: 'Search by area',
        description: 'Draw a rectangle or polygon, enter a radius, or use a watershed or saved layer. Choose Search projects to filter the map and list together. Fit area returns to the boundary. Remove the Area chip to keep your other filters.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-searchbar"]',
        title: 'Keyword search',
        description: 'Try “Yakima temperature” and press Enter. Each word can match a different field. In View limits results to the map area. Use Research timeline at the bottom of the map to step through years. Remove a filter with × or choose Clear all.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-searchbar"]',
        title: 'Save a search',
        description: 'Sign in and apply a search or filter to see Save search beside Clear all. Open the folder in the top bar for My Workspace, then select Saved searches to run it again.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-list-area"]',
        title: 'Project Results Area',
        description: 'If matches are outside the map, select Search everywhere. For no matches, choose Show all projects. If loading fails, select Try again.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="onboarding-single-card"]',
        title: 'Single Project',
        description: 'Check the research years and status when available. Hover over a row for a preview. Projects without a photo show a sketch of the study area or sampling sites.',
        placement: 'left',
        requiresCard: true,
    },
    {
        selector: '[data-onboarding-target="onboarding-single-card-actions"]',
        title: 'Project Actions',
        description: 'Sign in to save a favorite with the heart or pin a project with the thumbtack. In list view, open More options for Favorite or Pin to top. Favorites follow your account. Pins stay in this browser.',
        placement: 'left',
        requiresCard: true,
    },
    {
        selector: '[data-onboarding-target="onboarding-single-card"]',
        title: 'Learn More Modal',
        description: 'Choose a title to open the study or copy its link. Sharing a link keeps the same access rules. Sign in to revisit your last 12 projects under Recently viewed in My Workspace.',
        placement: 'left',
        requiresCard: true,
    },
];

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function getTooltipLayout(targetRect, preferredPlacement = 'left') {
    const width = 320;
    const height = 190;
    const gap = 16;
    const edge = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (!targetRect) {
        return {
            top: Math.round(vh / 2 - height / 2),
            left: Math.round(vw / 2 - width / 2),
            placement: 'top',
        };
    }

    const centerX = targetRect.left + targetRect.width / 2;
    const centerY = targetRect.top + targetRect.height / 2;
    const placements = [preferredPlacement, 'left', 'bottom', 'top', 'right'];

    for (const placement of placements) {
        if (placement === 'left') {
            const left = targetRect.left - width - gap;
            const top = clamp(centerY - height / 2, edge, vh - height - edge);
            if (left >= edge) return { top, left, placement };
        }
        if (placement === 'right') {
            const left = targetRect.right + gap;
            const top = clamp(centerY - height / 2, edge, vh - height - edge);
            if (left + width <= vw - edge) return { top, left, placement };
        }
        if (placement === 'top') {
            const top = targetRect.top - height - gap;
            const left = clamp(centerX - width / 2, edge, vw - width - edge);
            if (top >= edge) return { top, left, placement };
        }
        if (placement === 'bottom') {
            const top = targetRect.bottom + gap;
            const left = clamp(centerX - width / 2, edge, vw - width - edge);
            if (top + height <= vh - edge) return { top, left, placement };
        }
    }

    return {
        top: clamp(centerY - height / 2, edge, vh - height - edge),
        left: clamp(centerX - width / 2, edge, vw - width - edge),
        placement: 'top',
    };
}

function CardPanelOnboarding({
    isOpen,
    onClose,
    isPanelCollapsed,
    firstCardId,
}) {
    const [stepIndex, setStepIndex] = useState(0);
    const [targetRect, setTargetRect] = useState(null);

    const activeStep = useMemo(() => {
        const step = ONBOARDING_STEPS[stepIndex] || ONBOARDING_STEPS[0];
        if (step.requiresCard && !firstCardId) {
            return {
                ...step,
                description: 'No visible projects are available right now. Clear filters or search to show projects, then run onboarding again for this step.',
            };
        }
        return step;
    }, [stepIndex, firstCardId]);

    const updateTargetRect = useCallback(() => {
        if (!isOpen) return;
        const target = document.querySelector(activeStep.selector);
        if (!target) {
            setTargetRect(null);
            return;
        }
        setTargetRect(target.getBoundingClientRect());
    }, [isOpen, activeStep]);

    const goPrev = useCallback(() => setStepIndex((prev) => Math.max(0, prev - 1)), []);
    const goNext = useCallback(() => {
        if (stepIndex >= ONBOARDING_STEPS.length - 1) {
            onClose?.();
            return;
        }
        setStepIndex((prev) => Math.min(ONBOARDING_STEPS.length - 1, prev + 1));
    }, [stepIndex, onClose]);

    useEffect(() => {
        if (!isOpen) return;
        setStepIndex(0);
        setTargetRect(null);
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        if (isPanelCollapsed) onClose?.();
    }, [isOpen, isPanelCollapsed, onClose]);

    useEffect(() => {
        if (!isOpen) return;
        updateTargetRect();
        window.addEventListener('resize', updateTargetRect);
        window.addEventListener('scroll', updateTargetRect, true);
        return () => {
            window.removeEventListener('resize', updateTargetRect);
            window.removeEventListener('scroll', updateTargetRect, true);
        };
    }, [isOpen, stepIndex, updateTargetRect]);

    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (event) => {
            if (event.key === 'ArrowLeft') {
                event.preventDefault();
                goPrev();
            } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                goNext();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                onClose?.();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, stepIndex, goPrev, goNext, onClose]);

    if (!isOpen) return null;

    const tooltipLayout = getTooltipLayout(targetRect, activeStep.placement);

    return ReactDOM.createPortal(
        <div className="card-onboarding-overlay" role="dialog" aria-modal="true">
            <div className="card-onboarding-dim" />

            {targetRect && (
                <div
                    className="card-onboarding-highlight"
                    style={{
                        top: targetRect.top - 6,
                        left: targetRect.left - 6,
                        width: targetRect.width + 12,
                        height: targetRect.height + 12,
                    }}
                />
            )}

            <div
                className={`card-onboarding-tooltip placement-${tooltipLayout.placement}`}
                style={{ top: tooltipLayout.top, left: tooltipLayout.left }}
            >
                <div className="card-onboarding-progress">
                    Step {stepIndex + 1} of {ONBOARDING_STEPS.length}
                </div>
                <h4>{activeStep.title}</h4>
                <p>{activeStep.description}</p>
                <div className="card-onboarding-actions">
                    <button type="button" onClick={goPrev} disabled={stepIndex === 0}>
                        Previous
                    </button>
                    <button type="button" onClick={onClose}>Close</button>
                    <button type="button" className="primary" onClick={goNext}>
                        {stepIndex === ONBOARDING_STEPS.length - 1 ? 'Finish' : 'Next'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}

export default CardPanelOnboarding;
