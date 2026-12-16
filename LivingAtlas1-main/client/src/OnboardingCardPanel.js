import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import ReactDOM from 'react-dom';
import './OnboardingCardPanel.css';

const ONBOARDING_STEPS = [
    {
        selector: '#content-2',
        title: 'Projects',
        description: 'Browse, filter, and search projects, or switch between project tiles and compact list rows.',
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
        description: 'Use Add, Sort, and Filter. Filter opens a floating menu: choose a category or tags, or check Show only favorited projects, then Apply. Clear resets filters. Scroll it if needed. Other icons change views and docking side.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-searchbar"]',
        title: 'Search Area',
        description: 'Enter keywords to search projects. The buttons on the right run the search or clear the input.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="card-list-area"]',
        title: 'Project Results Area',
        description: 'Grid view allows resizing; list view uses a fixed 310-pixel panel. Its bordered results area joins the toolbar and keeps rows inside the panel. When Projects and GIS share the left side, list view is automatic.',
        placement: 'left',
    },
    {
        selector: '[data-onboarding-target="onboarding-single-card"]',
        title: 'Single Project',
        description: 'Hover a list row to preview its project tile beside the panel; move off the row to dismiss it. Projects without uploaded images show "No image". Click the title for details or the three-dot menu for actions.',
        placement: 'left',
        requiresCard: true,
    },
    {
        selector: '[data-onboarding-target="onboarding-single-card-actions"]',
        title: 'Project Actions',
        description: 'Sign in to save favorites with the heart icon. Use the map control to locate a project. Pinned projects appear first in the order you pinned them. Unpinning and pinning again moves a project to the end of the pinned group.',
        placement: 'left',
        requiresCard: true,
    },
    {
        selector: '[data-onboarding-target="onboarding-single-card"]',
        title: 'Learn More Modal',
        description: 'Clicking the project text area will open the Learn More modal with detailed information and management options.',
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
