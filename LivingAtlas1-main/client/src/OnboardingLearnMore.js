import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import './OnboardingCardPanel.css';

// Steps at this index and beyond require edit mode in Card.js
export const LEARN_MORE_EDIT_MODE_STEP = 6;

const LEARN_MORE_STEPS = [
    {
        selector: '[data-onboarding-target="project-sharing"]',
        title: 'Share and cite a project',
        description: 'Use Copy link to share this project with people who have access. Cite offers APA and BibTeX. Export metadata saves a JSON file. View on map takes you to the study area.',
        placement: 'bottom',
        scrollTo: '[data-onboarding-target="project-sharing"]',
    },
    {
        selector: '[data-onboarding-target="project-community"]',
        optional: true,
        title: 'Follow or collaborate',
        description: 'Use Manage team to invite a Viewer, Research editor or Project editor. Review invitations in My Workspace. Follow public projects for updates and comments.',
        placement: 'bottom',
    },
    {
        selector: '[data-onboarding-target="learn-more-text-area"]',
        title: 'Text and Data Area',
        description: 'Look for the research team, study design, data availability and publications. Research years appear with the title. Posted and Last updated refer to the Atlas record.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-text-area"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-image-area"], [data-onboarding-target="learn-more-text-area"]',
        title: 'Image Area',
        description: 'Projects without photos open at the title. When photos are available, select one to see the full image. Choose Open original image for the original file or See all images for the gallery.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-image-area"], [data-onboarding-target="learn-more-text-area"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-toolbar"]',
        title: 'Top Toolbar',
        description: 'Open Comments to read the discussion. Sign in to post on public projects. The creator and administrators can moderate public comments. On Team only projects, editors can also post. Only the creator moderates there.',
        placement: 'bottom',
        scrollTo: '[data-onboarding-target="learn-more-toolbar"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-toolbar"]',
        title: 'Edit Mode - Enter',
        description: 'The next steps demonstrate editing. Use Edit to update your own projects. Administrators can also edit other people’s public projects.',
        placement: 'bottom',
        scrollTo: '[data-onboarding-target="learn-more-toolbar"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-image-area"]',
        title: 'Edit Mode - Image Layout and Order',
        description: 'Choose Image layout at the top right. Drag images or use arrows to reorder; the first is the project cover. The pencil opens framing: drag, zoom, reset or Show full image. Use framing stages the adjustment; Save commits it.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-image-area"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-image-area"]',
        title: 'Edit Mode - See All Images',
        description: 'See all N images holds up to 30 images. Numbered checkboxes choose six main images; separate top-right circles select deletions. Add New Image accepts up to 50 MiB / 160 MP each (BMP: 40 MP), with progress and retry. The pencil adjusts framing; Save commits changes.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-image-area"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-text-area"]',
        title: 'Edit Mode - Fields Editing',
        description: 'Expand Research details to edit study information. Press Enter to add a tag. Team only keeps members and removes followers. Private removes members and invitations, leaving only you and administrators.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-text-area"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-description"]',
        title: 'Edit Mode - Draft a Description',
        description: 'Choose Generate with AI to draft a description from project links, images, and files. If you have a description, preview the suggestion and choose Use draft to replace it. Review your edits before saving.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-description"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-coordinates-polygon"]',
        title: 'Edit Mode - Map Location',
        description: 'Map location previews markers, polygons and image overlays. Change location type is available for all three; the current type is disabled. Choose another type to place a new location. The old location hides while you edit. Cancel restores it; the main Save commits your changes.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-coordinates-polygon"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-files-section"]',
        title: 'Edit Mode - Attachments',
        description: 'Choose files accepts multiple files at once, up to 5 MB each. Repeat to add another batch without replacing earlier choices. Review or remove queued files, then Save to upload. Saved links download the file, including text files.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-files-section"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-arcgis-section"]',
        title: 'Edit Mode - ArcGIS & Custom Layers',
        description: 'Anyone can open layers linked to a public project. Team only includes accepted members. Private limits access to the creator and administrators. Check a layer to show it on your map. Your choices affect only your view.',
        placement: 'left',
        scrollTo: '[data-onboarding-target="learn-more-arcgis-section"]',
    },
    {
        selector: '[data-onboarding-target="learn-more-toolbar"]',
        title: 'Edit Mode - Save or Cancel',
        description: 'Click Save to save changes. Cancel leaves edit mode; Close exits details. Closing with the Close button, outside click or Escape confirms unsaved changes. Cancel the confirmation to keep editing, or confirm to discard the draft and close.',
        placement: 'bottom',
        scrollTo: '[data-onboarding-target="learn-more-toolbar"]',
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

function LearnMoreOnboarding({ isOpen, onClose, isModalOpen, onStepChange, canEdit = true }) {
    // Only include visible controls when the tour opens. Team actions are
    // absent for guests and private projects, and disappear during editing.
    const steps = useMemo(() => LEARN_MORE_STEPS.filter((step, index) =>
        (canEdit || index < LEARN_MORE_EDIT_MODE_STEP - 1) &&
        (!step.optional || (isOpen && document.querySelector(step.selector)))
    ), [canEdit, isOpen]);
    const stepCount = steps.length;
    const [stepIndex, setStepIndex] = useState(0);
    const [targetRect, setTargetRect] = useState(null);

    const activeStep = steps[stepIndex] || steps[0];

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
        if (stepIndex >= stepCount - 1) {
            onClose?.();
            return;
        }
        setStepIndex((prev) => Math.min(stepCount - 1, prev + 1));
    }, [stepIndex, onClose, stepCount]);

    useEffect(() => {
        if (!isOpen) return;
        setStepIndex(0);
        setTargetRect(null);
    }, [isOpen]);

    // Notify parent of step changes
    useEffect(() => {
        if (!isOpen) return;
        // Card uses the original step index to enter and leave edit mode.
        onStepChange?.(LEARN_MORE_STEPS.indexOf(activeStep));
    }, [isOpen, activeStep, onStepChange]);

    useEffect(() => {
        if (!isOpen) return;
        if (!isModalOpen) onClose?.();
    }, [isOpen, isModalOpen, onClose]);

    // Scroll the target element into view, then re-measure its rect
    useEffect(() => {
        if (!isOpen) return;
        const scrollSelector = activeStep.scrollTo || activeStep.selector;
        const el = document.querySelector(scrollSelector);
        if (el) {
            el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        // Delay rect measurement to allow scroll to settle
        const timer = window.setTimeout(updateTargetRect, 350);
        return () => window.clearTimeout(timer);
    }, [isOpen, stepIndex, activeStep, updateTargetRect]);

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
            if (event.target?.closest?.('.app-dialog')) return;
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

        document.addEventListener('keydown', handleKeyDown, true);
        return () => document.removeEventListener('keydown', handleKeyDown, true);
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
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="card-onboarding-progress">
                    Step {stepIndex + 1} of {stepCount}
                </div>
                <h4>{activeStep.title}</h4>
                <p>{activeStep.description}</p>
                <div className="card-onboarding-actions">
                    <button type="button" onClick={goPrev} disabled={stepIndex === 0}>Previous</button>
                    <button type="button" onClick={onClose}>Close</button>
                    <button type="button" className="primary" onClick={goNext}>
                        {stepIndex === stepCount - 1 ? 'Finish' : 'Next'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}

export default LearnMoreOnboarding;
