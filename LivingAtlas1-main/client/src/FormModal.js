import { showAppAlert, showAppConfirm } from './appDialogs';
import { appendDescriptionFileTokens } from './descriptionAttachments';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import ReactDOM from 'react-dom';
import Modal from 'react-modal';
import './FormModal.css';
import api from './api.js';
import ImageFramingModal from './ImageFramingModal';
import { IMAGE_ACCEPT, defaultPresentation, galleryFrameAspect, framingStyle, imageUploadError, prepareImagePreview, uploadPercent, uploadToken, validateImage } from './imageUploads';
import CardDescriptionEditor from './CardDescriptionEditor';
import { appendTags, CardTagEditor } from './CardTags';
import { htmlToPlainText, sanitizeHtml } from './richTextUtils';
import { emptyProject, readProjectDraft, makeProjectDraft, saveProjectDraft, clearProjectDraft, restoreDraft, validDraftId } from './projectDraft';
import ResearchFields from './ResearchFields';
import { normalizeResearch, validateResearch } from './projectResearch';
import PolygonDrawingModal from './PolygonDrawingModal';
import CoordinatesPanel from './CoordinatesPanel';
import ArcGISPickerModal from './ArcGISPickerModal';
import CustomLayerPickerModal from './CustomLayerPickerModal';
import CreateCardModalOnboarding from './OnboardingCreateCardModal';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestion, faPlay, faPen, faLocationDot, faDrawPolygon, faPaperclip, faLayerGroup, faLink, faLock, faGlobe, faUsers } from '@fortawesome/free-solid-svg-icons';
import { faCircleCheck, faImage, faImages, faMap } from '@fortawesome/free-regular-svg-icons';

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

function serializeLinks(links) {
    const filtered = links.filter(l => l.url.trim() !== '');
    if (filtered.length === 0) return '';
    return JSON.stringify(filtered);
}

function PlacementSummary({ children }) {
    return (
        <div className="form-modal-polygon-summary" role="status">
            <FontAwesomeIcon icon={faCircleCheck} className="form-modal-polygon-check" aria-hidden="true" />
            {children}
        </div>
    );
}

// Only mount an editor for an active flow. The map point tool starts before
// the form opens, and must survive the transition to the form.
function FormModal(props) {
    const { email, onRequestClose } = props;
    const previousOwner = useRef(email);
    const switchedAccount = Boolean(previousOwner.current && previousOwner.current !== email);
    const active = props.isOpen || props.initialPointToolSignal;
    useEffect(() => {
        previousOwner.current = email;
        if (active && switchedAccount) onRequestClose?.();
    }, [active, switchedAccount, email, onRequestClose]);
    if (!active || switchedAccount) return null;
    if (props.draftId) return <OpenSavedDraft key={props.draftId} {...props} />;
    return <ProjectEditor {...props} />;
}

function OpenSavedDraft(props) {
    const { draftId, email, onRequestClose } = props;
    const [local] = useState(() => readProjectDraft(email, draftId));
    const [initial, setInitial] = useState(local);
    const [failed, setFailed] = useState(!validDraftId(draftId));
    useEffect(() => {
        if (!email || !validDraftId(draftId) || local) return;
        const controller = new AbortController();
        const { signal } = controller;
        api.get('/workspace/drafts/' + draftId, { signal, skipRetry: true }).then(({ data }) => {
            if (signal.aborted) return;
            const { payload, id, version } = data.draft;
            const restored = restoreDraft({ ...payload, owner: email, id, version }, email, draftId);
            if (!restored) throw new Error('Invalid draft');
            setInitial(restored);
        }).catch(() => { if (!signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [draftId, email, local]);
    if (initial) return <ProjectEditor {...props} initialDraft={initial} recovered={Boolean(local)} />;
    return <Modal isOpen onRequestClose={onRequestClose} contentLabel="Open project draft"
        className="form-modal form-modal--resume" overlayClassName="form-modal-overlay" ariaHideApp={false}>
        <p role="status">{failed ? 'Could not open this draft. Refresh My Workspace and try again.' : 'Opening draft…'}</p>
        <button type="button" className="cancel_button" onClick={onRequestClose}>Close</button>
    </Modal>;
}

const ProjectEditor = (props) => {
    const initial = props.initialDraft;
    const [savedDraft, setSavedDraft] = useState(() => initial ? null : readProjectDraft(props.email));
    const [saveFailed, setSaveFailed] = useState(false);
    const [syncError, setSyncError] = useState('');
    const [conflict, setConflict] = useState(false);
    const newDraftId = useRef(null);
    const [needsFiles, setNeedsFiles] = useState(Boolean(initial?.needsFiles));
    const [showErrors, setShowErrors] = useState(false);
    const formRef = useRef(null);
    const choosingDraft = useRef(Boolean(savedDraft));
    useEffect(() => {
        // The previous focus target disappears when the draft chooser closes.
        if (choosingDraft.current && !savedDraft) {
            formRef.current?.querySelector('#project-visibility')?.focus({ preventScroll: true });
        }
        choosingDraft.current = Boolean(savedDraft);
    }, [savedDraft]);
    const active = useRef(true);
    const [isDrawingPolygon, setIsDrawingPolygon] = useState(false);
    const [isPlacingImageOverlay, setIsPlacingImageOverlay] = useState(false);
    const [isPlacingMultipoint, setIsPlacingMultipoint] = useState(false);
    const [isCreateCardOnboardingOpen, setIsCreateCardOnboardingOpen] = useState(false);
    const [locationType, setLocationType] = useState(initial?.locationType || 'point');
    const [multiPoints, setMultiPoints] = useState(initial?.multiPoints || []);
    const [polygonVertices, setPolygonVertices] = useState(initial?.polygonVertices || []);
    const [polygonFillColor, setPolygonFillColor] = useState(initial?.polygonFillColor || '#0077c0');
    const [polygonLineStyle, setPolygonLineStyle] = useState(initial?.polygonLineStyle || 'solid');
    const isModalOpen = props.isOpen;
    const lastPointToolSignalRef = useRef(null);
    const shouldCloseOnPointCancelRef = useRef(false);

    // Apply initial polygon data from Polygon Tool flow
    useEffect(() => {
        if (props.initialPolygonData) {
            const { vertices, centroid, fillColor, lineStyle } = props.initialPolygonData;
            setLocationType('polygon');
            setPolygonVertices(vertices);
            if (fillColor) setPolygonFillColor(fillColor);
            if (lineStyle) setPolygonLineStyle(lineStyle);
            setFormData(prev => ({
                ...prev,
                latitude: centroid.lat.toFixed(6),
                longitude: centroid.lng.toFixed(6),
            }));
        }
    }, [props.initialPolygonData]);

    useEffect(() => {
        if (props.initialImageOverlayData) {
            const { vertices, centroid, imageFile, previewUrl, imageSlots, style } = props.initialImageOverlayData;
            setLocationType('image');
            setPolygonVertices(vertices || []);
            setOverlayImageFile(imageFile || null);
            setOverlayImagePreview(previewUrl || '');
            setIsPlacingImageOverlay(false);
            setOverlayImageSlots(imageSlots || []);
            if (style?.imageOpacity !== undefined) setOverlayImageOpacity(style.imageOpacity);
            setFormData(prev => ({
                ...prev,
                latitude: centroid?.lat?.toFixed(6) || prev.latitude,
                longitude: centroid?.lng?.toFixed(6) || prev.longitude,
            }));
        }
    }, [props.initialImageOverlayData]);

    useEffect(() => {
        const handleImageToolCancel = () => {
            setIsPlacingImageOverlay(false);
        };

        window.addEventListener('map-image-tool-cancel', handleImageToolCancel);
        return () => window.removeEventListener('map-image-tool-cancel', handleImageToolCancel);
    }, []);

    // Fired by the map "Add card from map" button: close any placement panel
    // this modal launched (add points / draw polygon / place image) so the
    // options menu can take over.
    useEffect(() => {
        const handler = () => {
            if (isPlacingMultipoint) handleMultipointCancel();
            if (isDrawingPolygon) setIsDrawingPolygon(false);
            if (isPlacingImageOverlay) setIsPlacingImageOverlay(false);
        };
        window.addEventListener('map-add-tools-cancel-placement', handler);
        return () => window.removeEventListener('map-add-tools-cancel-placement', handler);
    });

    const handleOpenCreateCardHelp = () => {
        window.open('/user-manual?section=add-card', '_blank');
    };

    const handleStartCreateCardOnboarding = () => {
        setIsCreateCardOnboardingOpen(true);
    };

    const isCreateCardModalVisible = isModalOpen && !isDrawingPolygon && !isPlacingImageOverlay && !isPlacingMultipoint;

    useEffect(() => {
        if (!isCreateCardModalVisible && isCreateCardOnboardingOpen) {
            setIsCreateCardOnboardingOpen(false);
        }
    }, [isCreateCardModalVisible, isCreateCardOnboardingOpen]);

    const [formData, setFormData] = useState(() => initial
        ? { ...initial.formData, description: sanitizeHtml(initial.formData.description) }
        : emptyProject(props.email));
    const [research, setResearch] = useState(initial?.research || {});
    const researchRef = useRef(null);
    const [draftOwner, setDraftOwner] = useState(props.email);
    useEffect(() => {
        // Authentication can finish after the editor opens. Preserve a contact
        // already entered, and check for a prior draft before the first write.
        if (draftOwner || !props.email) return;
        setDraftOwner(props.email);
        setSavedDraft(readProjectDraft(props.email));
        setFormData(prev => ({ ...prev, contact_email: prev.contact_email || props.email }));
    }, [draftOwner, props.email]);

    const [links, setLinks] = useState(initial?.links || [{ url: '', text: '' }]);
    const [tagInput, setTagInput] = useState(initial?.tagInput || '');

    const [selectedFiles, setSelectedFiles] = useState([]);   // <-- multiple files
    const [imageJobs, setImageJobs] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const submitRunning = useRef(false);
    const [createdCardID, setCreatedCardID] = useState(null);
    const createdCardRef = useRef(null);
    const previewGeneration = useRef(0);
    const removedImageIDs = useRef(new Set());
    const [uploadMessage, setUploadMessage] = useState('');
    const [linkWarning, setLinkWarning] = useState('');
    const [framingJob, setFramingJob] = useState(null);
    const updateImageJob = (id, patch) => setImageJobs(prev => prev.map(job => job.id === id ? { ...job, ...patch } : job));
    const [overlayImageFile, setOverlayImageFile] = useState(null);
    const [overlayImagePreview, setOverlayImagePreview] = useState('');
    const [overlayImageSlots, setOverlayImageSlots] = useState([]);
    const [overlayImageOpacity, setOverlayImageOpacity] = useState(0.85);
    const [pendingArcgisItems, setPendingArcgisItems] = useState(initial?.arcgis || []);
    const [isArcgisPickerOpen, setIsArcgisPickerOpen] = useState(false);
    const [pendingCustomLayerItems, setPendingCustomLayerItems] = useState(initial?.custom || []);
    const [isCustomLayerPickerOpen, setIsCustomLayerPickerOpen] = useState(false);
    const imageInputRef = useRef(null);
    const fileInputRef = useRef(null);

    const latestJobs = useRef(imageJobs);
    latestJobs.current = imageJobs;
    useEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
            previewGeneration.current += 1;
            latestJobs.current.forEach(job => { if (job.url) URL.revokeObjectURL(job.url); });
        };
    }, []);

    const hasFiles = Boolean(selectedFiles.length || imageJobs.length || overlayImageFile || overlayImageSlots.length);
    const draft = useMemo(() => makeProjectDraft({
        id: initial?.id, version: initial?.version,
        email: props.email, formData, research, tagInput, links, locationType, multiPoints, polygonVertices,
        polygonFillColor, polygonLineStyle, pendingArcgisItems, pendingCustomLayerItems, needsFiles: needsFiles || hasFiles,
    }), [props.email, initial, formData, research, tagInput, links, locationType, multiPoints, polygonVertices,
        polygonFillColor, polygonLineStyle, pendingArcgisItems, pendingCustomLayerItems, needsFiles, hasFiles]);
    const openedDraft = useRef(draft);
    const unchanged = initial && !props.recovered && openedDraft.current === draft;

    // Save on edit, including the last change before a reload. Opening an
    // existing draft from the map must never replace it without a choice.
    useEffect(() => {
        if (!isModalOpen || !props.email || draftOwner !== props.email || savedDraft || createdCardID || unchanged) return;
        setSaveFailed(draft ? !saveProjectDraft(draft) : !clearProjectDraft(props.email));
    }, [isModalOpen, props.email, draftOwner, savedDraft, createdCardID, draft, unchanged]);

    useEffect(() => {
        if (!saveFailed && !hasFiles && !isSubmitting) return;
        const warnBeforeLeaving = event => {
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', warnBeforeLeaving);
        return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
    }, [saveFailed, hasFiles, isSubmitting]);

    const newLocation = Boolean(props.initialPolygonData || props.initialImageOverlayData || props.initialPointToolSignal);
    const resumeDraft = () => {
        const data = { ...savedDraft.formData, description: sanitizeHtml(savedDraft.formData.description) };
        if (newLocation) {
            data.latitude = formData.latitude;
            data.longitude = formData.longitude;
        } else {
            setLocationType(savedDraft.locationType);
            setMultiPoints(savedDraft.multiPoints);
            setPolygonVertices(savedDraft.polygonVertices);
            setPolygonFillColor(savedDraft.polygonFillColor);
            setPolygonLineStyle(savedDraft.polygonLineStyle);
        }
        setFormData(data);
        setResearch(savedDraft.research);
        setLinks(savedDraft.links);
        setTagInput(savedDraft.tagInput);
        setPendingArcgisItems(savedDraft.arcgis);
        setPendingCustomLayerItems(savedDraft.custom);
        setNeedsFiles(savedDraft.needsFiles);
        setSavedDraft(null);
    };

    const discardDraft = async () => {
        if (submitRunning.current) return;
        if (!unchanged && (savedDraft || draft)) {
            const discard = await showAppConfirm(initial
                ? 'Discard unsaved changes from this tab? The version in My Workspace will be kept.'
                : 'This removes the draft from this tab. You cannot undo this action.',
                { title: 'Discard project draft?', confirmLabel: initial ? 'Discard changes' : 'Discard draft' });
            if (!discard || !active.current) return;
            if (!clearProjectDraft(props.email, initial?.id)) {
                showAppAlert('Could not remove the draft. Check your browser storage settings and try again.');
                return;
            }
        }
        if (savedDraft) setSavedDraft(null);
        else props.onRequestClose?.();
    };

    const saveAndClose = async (askFirst = false) => {
        if (submitRunning.current || !draft || !props.email || draftOwner !== props.email) return;
        if (askFirst || hasFiles || (draft.needsFiles && !needsFiles)) {
            const message = 'Resume from My Workspace → Drafts on any device.' + (draft.needsFiles
                ? ' You will need to reselect files and images, place overlays again and recreate file links in the description.' : '');
            const save = await showAppConfirm(message, { title: 'Save draft and close?', confirmLabel: conflict ? 'Save a copy' : 'Save draft' });
            if (!save || !active.current) return;
        }
        if (submitRunning.current) return;
        submitRunning.current = true;
        setIsSubmitting(true);
        setSyncError('');
        setUploadMessage('Saving draft…');
        try {
            const { id, version, owner, ...payload } = draft;
            // Reuse the same ID if the response was lost after the server saved.
            if ((!id || conflict) && !newDraftId.current) newDraftId.current = crypto.randomUUID();
            const target = id && !conflict ? id : newDraftId.current;
            const { data } = await api.put('/workspace/drafts/' + target, {
                version: conflict ? 0 : version || 0, payload,
            }, { skipRetry: true });
            if (!active.current) return;
            if (data?.draft?.id !== target || !data.draft.version) throw new Error('Unexpected draft response');
            clearProjectDraft(owner, id);
            props.onRequestClose?.();
            showAppAlert('Draft saved. Continue in My Workspace → Drafts.');
        } catch (err) {
            if (!active.current) return;
            if (err.response?.status === 409) {
                newDraftId.current = null;
                setConflict(true);
                setSyncError('The saved draft changed or was removed. Save a copy to keep these edits separately.');
            } else {
                setSyncError([413, 422].includes(err.response?.status)
                    ? 'Could not save to My Workspace. Check your entries and keep the draft under 1 MB.'
                    : 'Could not save to My Workspace. Check your connection and try again.');
            }
        } finally {
            submitRunning.current = false;
            if (active.current) {
                setIsSubmitting(false);
                setUploadMessage('');
            }
        }
    };

    const handleCloseModal = async event => {
        // Don't let the same Escape key dismiss the new native confirmation.
        if (event?.key === 'Escape') event.preventDefault();
        if (submitRunning.current) return;
        if (createdCardID) {
            const leave = await showAppConfirm('The project exists. You can add the remaining images later by editing the project.',
                { title: 'Leave unfinished uploads?', confirmLabel: 'Close' });
            if (!leave || !active.current) return;
        } else if (!savedDraft && draft && !unchanged) {
            return saveAndClose(true);
        }
        props.onRequestClose?.();
    };

    const handleInputChange = (e) => {
        setFormData({
            ...formData,
            [e.target.name]: e.target.value
        });
    };

    const handleFileInput = (e) => {
        const files = Array.from(e.target.files);
        const validFiles = [];

        for (let file of files) {
            if (file.size > MAX_FILE_SIZE) {
                showAppAlert(`File "${file.name}" exceeds ${MAX_FILE_SIZE / 1024 / 1024} MB`);
                continue;
            }
            validFiles.push(file);
        }
        setSelectedFiles(prev => [...prev, ...validFiles]);
        e.target.value = '';
    };

    const removeFile = (index) => {
        setSelectedFiles(prev => prev.filter((_, i) => i !== index));
    };

    const prepareJob = async job => {
        const generation = previewGeneration.current;
        updateImageJob(job.id, { status: 'preparing', error: '' });
        try {
            const url = await prepareImagePreview(job.file);
            if (generation !== previewGeneration.current || removedImageIDs.current.has(job.id)) { URL.revokeObjectURL(url); return; }
            updateImageJob(job.id, { url, status: 'ready' });
        } catch (error) {
            if (generation === previewGeneration.current) updateImageJob(job.id, { status: 'preview-failed', error: imageUploadError(error) });
        }
    };

    const handleImageInput = async event => {
        const generation = previewGeneration.current;
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        if (imageJobs.length + files.length > 30) { showAppAlert('A project can have at most 30 images.'); return; }
        const jobs = [];
        for (const file of files) {
            try { validateImage(file); }
            catch (error) { showAppAlert(`${file.name}: ${error.message}`); continue; }
            jobs.push({ id: uploadToken(), file, url: '', status: 'queued', presentation: defaultPresentation() });
        }
        setImageJobs(prev => [...prev, ...jobs]);
        for (const job of jobs) {
            if (generation !== previewGeneration.current) break;
            if (!removedImageIDs.current.has(job.id)) await prepareJob(job);
        }
    };

    const removeImage = index => {
        const job = imageJobs[index];
        removedImageIDs.current.add(job.id);
        if (job.url) URL.revokeObjectURL(job.url);
        setImageJobs(prev => prev.filter(item => item.id !== job.id));
    };

    const validateForm = () => {
        const errors = {};
        if (!formData.name.trim() || formData.name.length > 255) errors.name = 'Enter an author name of up to 255 characters.';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.contact_email.trim()) || formData.contact_email.trim().length > 255) {
            errors.contact_email = 'Enter a valid contact email of up to 255 characters.';
        }
        if (!formData.title.trim() || formData.title.length > 255) errors.title = 'Enter a project title of up to 255 characters.';
        if (formData.description && htmlToPlainText(formData.description).length > 2000) errors.description = 'Shorten the description to 2,000 characters.';
        if (formData.funding.length > 255) errors.funding = 'Shorten the funding details to 255 characters.';
        if (formData.org.length > 255) errors.org = 'Shorten the organization name to 255 characters.';
        const researchError = validateResearch(research);
        if (researchError) errors.research = researchError;
        if (serializeLinks(links).length > 2000) errors.link = 'Shorten the links or remove a link.';
        if (locationType === 'polygon') {
            if (polygonVertices.length < 3) errors.location = 'Draw a polygon with at least 3 points.';
        } else if (locationType === 'image') {
            const placed = overlayImageSlots.some(slot => slot.vertices?.length >= 4);
            if (!placed && (polygonVertices.length < 4 || (!overlayImageFile && !overlayImagePreview))) {
                errors.location = 'Add an image and place it on the map.';
            }
        } else if (!multiPoints.length) {
            const validCoordinate = (value, limit) => /^-?\d+(\.\d{1,8})?$/.test(value) && Math.abs(Number(value)) <= limit;
            if (!validCoordinate(formData.latitude, 90)) errors.latitude = 'Enter −90 to 90 with up to 8 decimal places.';
            if (!validCoordinate(formData.longitude, 180)) errors.longitude = 'Enter −180 to 180 with up to 8 decimal places.';
        }
        return errors;
    };
    const errors = showErrors ? validateForm() : {};
    const fieldFeedback = name => errors[name] ? { 'aria-invalid': true, 'aria-describedby': 'project-error-' + name } : {};
    const fieldError = name => errors[name] && <p className="project-field-error" id={'project-error-' + name}>{errors[name]}</p>;

    const handleSubmit = (event) => {
        event.preventDefault();
        if (submitRunning.current || conflict || imageJobs.some(job => ['queued', 'preparing', 'preview-failed'].includes(job.status))) return;
        if (!props.username?.trim() || !props.email?.trim()) {
            showAppAlert('Your account information is missing. Please sign in again before uploading.');
            return;
        }
        const wasCreated = Boolean(createdCardRef.current);
        const firstError = Object.keys(validateForm())[0];
        if (firstError) {
            setShowErrors(true);
            if (firstError === 'research') {
                researchRef.current?.focusError();
                return;
            }
            const selector = {
                description: '.rich-text-editor-content',
                location: '.form-modal-location-content .location_button',
                link: '.form-modal-link-input',
            }[firstError] || '[name="' + firstError + '"]';
            formRef.current.querySelector(selector)?.focus();
            return;
        }

        // Always use current props.username to avoid stale state
        const payload = {
            ...formData,
            tags: appendTags(formData.tags, tagInput),
            username: props.username,
            email: props.email,
            contact_email: formData.contact_email.trim(),
            category: formData.category || 'None',
            is_public: formData.is_public !== false ? 'true' : 'false',
            team_only: formData.team_only ? 'true' : 'false',
            draft_id: initial?.id,
            draft_version: initial?.version,
        };

        const formData2 = new FormData();
        Object.entries(payload).forEach(([key, value]) => {
            if (key === 'link') return; // handled separately via links state
            if (value !== undefined && value !== null && value !== '') {
                formData2.append(key, value);
            }
        });
        const serializedLink = serializeLinks(links);
        formData2.append('link', serializedLink);
        formData2.append('link_text', '');
        const details = normalizeResearch(research);
        if (Object.keys(details).length) formData2.append('research', JSON.stringify(details));

        // Add location type and polygon data. A 'point' card whose coordinates were
        // placed via the Add Points panel is stored as a multi-point card.
        const effectiveLocationType = (locationType === 'point' && multiPoints.length >= 1) ? 'multipoint' : locationType;
        formData2.append('location_type', effectiveLocationType);
        if ((locationType === 'polygon' && polygonVertices.length >= 3) || (locationType === 'image' && polygonVertices.length >= 4)) {
            if (locationType === 'image') {
                // Image overlays use flat vertices (4 corners, no ring concept)
                formData2.append('polygon_coordinates', JSON.stringify({
                    vertices: polygonVertices,
                    fillColor: polygonFillColor,
                    lineStyle: polygonLineStyle,
                    imageOpacity: overlayImageOpacity
                }));
            } else {
                // Polygon cards: build rings from flat array with ring property
                const ringMap = new Map();
                for (const v of polygonVertices) {
                    const r = v.ring ?? 0;
                    if (!ringMap.has(r)) {
                        ringMap.set(r, {
                            vertices: [],
                            style: {
                                fillColor: undefined,
                                fillOpacity: undefined,
                                lineStyle: undefined,
                            }
                        });
                    }
                    const ringData = ringMap.get(r);
                    ringData.vertices.push({ lat: v.lat, lng: v.lng });
                    if (v.fillColor !== undefined && v.fillColor !== null && v.fillColor !== '') {
                        ringData.style.fillColor = v.fillColor;
                    }
                    if (v.fillOpacity !== undefined && v.fillOpacity !== null && v.fillOpacity !== '') {
                        ringData.style.fillOpacity = v.fillOpacity;
                    }
                    if (v.lineStyle !== undefined && v.lineStyle !== null && v.lineStyle !== '') {
                        ringData.style.lineStyle = v.lineStyle;
                    }
                }
                const ordered = [...ringMap.entries()].sort(([a], [b]) => a - b).map(([, data]) => data);
                const rings = ordered.map(data => data.vertices);
                const ringStyles = ordered.map(data => ({
                    fillColor: data.style.fillColor || polygonFillColor,
                    fillOpacity: data.style.fillOpacity ?? 0.2,
                    lineStyle: data.style.lineStyle || polygonLineStyle,
                }));
                formData2.append('polygon_coordinates', JSON.stringify({
                    rings,
                    ringStyles,
                    fillColor: polygonFillColor,
                    fillOpacity: 0.2,
                    lineStyle: polygonLineStyle,
                }));
            }
            formData2.append('polygon_fill_color', polygonFillColor);
            formData2.append('polygon_line_style', polygonLineStyle);
        }
        if (effectiveLocationType === 'multipoint' && multiPoints.length > 0) {
            formData2.append('multipoint_coordinates', JSON.stringify(
                multiPoints.map(p => ({ lat: p.lat, lng: p.lng, icon: p.icon, color: p.color, opacity: p.opacity }))
            ));
        }

        appendDescriptionFileTokens(formData2, selectedFiles);
        // append multiple files
        if (selectedFiles.length > 0) {
            selectedFiles.forEach((file) => {
                formData2.append('files', file);
            });
        }
        
        if (locationType === 'image') {
            if (overlayImageFile) formData2.append('thumbnail', overlayImageFile);
            overlayImageSlots.slice(1).filter(slot => slot.file).forEach(slot => formData2.append('images', slot.file));
        } else if (imageJobs.length) {
            formData2.append('defer_images', 'true');
        }

        submitRunning.current = true;
        setIsSubmitting(true);
        setUploadMessage(wasCreated ? 'Retrying remaining images…' : 'Creating project…');

        (createdCardRef.current ? Promise.resolve({ data: { card_id: createdCardRef.current } }) : api.post('/uploadForm', formData2, {
            headers: { 'Content-Type': 'multipart/form-data' }, skipRetry: true, timeout: 180000,
        }))
        .then(async response => {
            const newCardId = response.data?.card_id;
            if (!newCardId) throw new Error('The server did not return a project ID.');
            // Creation succeeded. A failed image upload may be retried, but must
            // never offer a second copy of the project on the next visit.
            clearProjectDraft(props.email, initial?.id);
            if (!active.current) return;
            createdCardRef.current = newCardId;
            setCreatedCardID(newCardId);
            let warning = linkWarning;
            if (!wasCreated) {
                let unlinked = 0;
                for (const item of [...pendingArcgisItems, ...pendingCustomLayerItems]) {
                    if (!active.current) return;
                    try {
                        await api.post('/cardArcGISLinks', {
                            card_id: newCardId,
                            requester_email: props.email,
                            service_key: item.service_key,
                            layer_id: item.layer_id ?? null,
                            sublayer_index: item.sublayer_index ?? null,
                            display_name: item.display_name,
                            item_type: item.item_type,
                            state_code: item.state_code,
                            folder_name: item.folder_name,
                        }, { skipRetry: true });
                    } catch {
                        unlinked += 1;
                    }
                }
                if (unlinked) {
                    warning = `${unlinked} ${unlinked === 1 ? 'item was' : 'items were'} not linked. Edit the project to review its linked services and layers.`;
                    setLinkWarning(warning);
                }
            }
            let failed = false;
            for (const job of imageJobs.filter(item => item.status !== 'done')) {
                if (!active.current) return;
                updateImageJob(job.id, { status: 'uploading', progress: 0, error: '' });
                setUploadMessage(`Uploading ${job.file.name}…`);
                try {
                    const body = new FormData();
                    body.append('cardID', newCardId);
                    body.append('image', job.file);
                    body.append('altText', job.file.name);
                    body.append('presentation', JSON.stringify(job.presentation));
                    body.append('upload_token', job.id);
                    await api.post('/uploadCardImage', body, { timeout: 180000, skipRetry: true,
                        onUploadProgress: event => updateImageJob(job.id, { progress: uploadPercent(event) }),
                    });
                    updateImageJob(job.id, { status: 'done', progress: 100 });
                } catch (error) {
                    failed = true;
                    updateImageJob(job.id, { status: 'failed', error: imageUploadError(error) });
                }
            }
            if (!active.current) return;
            if (failed) {
                setUploadMessage('Project created. Some images failed. Retry remaining images; completed uploads will be kept.');
                window.dispatchEvent(new CustomEvent('atlas:card-uploaded'));
                return;
            }
            props.onRequestClose?.();
            showAppAlert(warning ? `Project created. ${warning}` : 'Upload Successful');
            window.dispatchEvent(new CustomEvent('atlas:card-uploaded'));
        })
        .catch(error => {
            if (!active.current) return;
            const detail = error.response?.data?.detail;
            let message;
            if (error.response?.status === 401) {
                message = 'Please sign in again before creating this project.';
            } else if (initial && error.response?.status === 409) {
                setConflict(true);
                message = 'The saved draft changed or was removed. Save a copy to keep these edits separately.';
                setSyncError(message);
            } else if (typeof detail === 'string') {
                message = detail;
            } else if (Array.isArray(detail)) {
                message = detail.map(item => `${item.loc?.slice(1).join('.') || 'Form'}: ${item.msg || 'Invalid value'}`).join('\n');
            }
            message = message || (error.response
                ? 'Please try again. If the problem continues, contact support.'
                : 'Unable to reach the server. Check your connection and try again.');
            setUploadMessage(message);
            showAppAlert(`Upload failed: ${message}`);
        }).finally(() => { submitRunning.current = false; setIsSubmitting(false); });
    };

    const handleStartPolygonDraw = () => {
        setIsDrawingPolygon(true);
    };

    const handleStartImageOverlayPlacement = () => {
        setIsPlacingImageOverlay(true);
        window.dispatchEvent(new CustomEvent('map-image-tool-start'));
    };

    const handlePolygonSave = (allRings, centroid, style, ringStyles = []) => {
        // Flatten array-of-rings into a flat array with `ring` index property and
        // per-ring style fields so each polygon keeps its own color/opacity/line style.
        const flatVerts = allRings.flatMap((ring, ringIdx) => {
            const rs = ringStyles[ringIdx] || {};
            return ring.map(v => ({
                ...v,
                ring: ringIdx,
                fillColor: rs.fillColor,
                fillOpacity: rs.fillOpacity,
                lineStyle: rs.lineStyle,
            }));
        });
        setPolygonVertices(flatVerts);
        const primaryStyle = ringStyles[0] || style || {};
        if (primaryStyle.fillColor) setPolygonFillColor(primaryStyle.fillColor);
        if (primaryStyle.lineStyle) setPolygonLineStyle(primaryStyle.lineStyle);
        setFormData(prev => ({
            ...prev,
            latitude: centroid.lat.toFixed(6),
            longitude: centroid.lng.toFixed(6),
        }));
        setIsDrawingPolygon(false);
    };

    const handlePolygonCancel = () => {
        setIsDrawingPolygon(false);
    };

    const handleLocationTypeChange = (type) => {
        setLocationType(type);
        if (type === 'point') {
            setPolygonVertices([]);
        }
    };

    const handleStartMultipointPlacement = () => {
        if (!window.atlasMapInstance) {
            console.error('Map not found');
            return;
        }
        setIsPlacingMultipoint(true);
    };

    const handleMultipointSave = (points) => {
        setMultiPoints(points);
        setIsPlacingMultipoint(false);
        if (points.length > 0) {
            setFormData(prev => ({
                ...prev,
                latitude: Number(points[0].lat).toFixed(6),
                longitude: Number(points[0].lng).toFixed(6),
            }));
        }
        // Launched from the map "Coordinate" tool: notify parent the placement finished.
        if (shouldCloseOnPointCancelRef.current) {
            shouldCloseOnPointCancelRef.current = false;
            if (typeof props.onPointLocationSelected === 'function') {
                props.onPointLocationSelected();
            }
        }
    };

    const handleMultipointCancel = () => {
        setIsPlacingMultipoint(false);
        // Cancelling the map-tool launch with no points should close the whole flow.
        if (shouldCloseOnPointCancelRef.current) {
            shouldCloseOnPointCancelRef.current = false;
            props.onRequestClose?.();
        }
    };

    useEffect(() => {
        const signal = props.initialPointToolSignal;
        if (!signal || signal === lastPointToolSignalRef.current) return;
        if (isPlacingMultipoint || isDrawingPolygon) return;

        lastPointToolSignalRef.current = signal;
        shouldCloseOnPointCancelRef.current = true;
        setLocationType('point');
        setPolygonVertices([]);
        setMultiPoints([]);
        setIsPlacingMultipoint(true);
    }, [props.initialPointToolSignal, isPlacingMultipoint, isDrawingPolygon]);

    return (
        <div>
            {/* Polygon drawing flow */}
            {isDrawingPolygon && (
                <PolygonDrawingModal
                    onSave={handlePolygonSave}
                    onCancel={handlePolygonCancel}
                />
            )}

            {/* Coordinate placement flow (one or many points) */}
            {isPlacingMultipoint && (
                <CoordinatesPanel
                    initialPoints={
                        multiPoints.length > 0
                            ? multiPoints
                            : (() => {
                                const lat = parseFloat(formData.latitude);
                                const lng = parseFloat(formData.longitude);
                                return (!isNaN(lat) && !isNaN(lng)) ? [{ lat, lng }] : [];
                            })()
                    }
                    onSave={handleMultipointSave}
                    onCancel={handleMultipointCancel}
                />
            )}

            <Modal
                isOpen={isCreateCardModalVisible}
                onRequestClose={handleCloseModal}
                className={savedDraft ? 'form-modal form-modal--resume' : 'form-modal'}
                overlayClassName="form-modal-overlay"
                contentLabel={savedDraft ? 'Resume project draft' : 'Create Project'}
                ariaHideApp={false}
            >
                <button className="close-modal-button" aria-label="Close create project" disabled={isSubmitting} onClick={handleCloseModal}>
                    &times;
                </button>
                {savedDraft ? (
                    <div className="project-draft-choice">
                        <h2>Resume project draft?</h2>
                        <strong>{savedDraft.formData.title.trim() || 'Untitled project'}</strong>
                        <p>This draft is saved in this tab until you sign out or close the tab.</p>
                        {savedDraft.needsFiles && <p>Reselect files and images, place overlays again and recreate file links in the description.</p>}
                        {newLocation && <p>Resuming will replace the draft’s location with your new map selection.</p>}
                        <div className="project-form-actions">
                            <button type="button" className="cancel_button" onClick={discardDraft}>Start over</button>
                            <button type="button" className="cancel_button project-draft-primary" onClick={resumeDraft}>
                                {newLocation ? 'Resume with new location' : 'Resume draft'}
                            </button>
                        </div>
                    </div>
                ) : <>
                <div className="form-modal-top-actions" data-onboarding-target="create-card-top-actions">
                    <button
                        type="button"
                        className="form-modal-top-action-btn form-modal-top-action-btn--onboarding card-panel-titlebar-btn card-panel-titlebar-btn--onboarding"
                        title="Help"
                        onClick={handleOpenCreateCardHelp}
                    >
                        <FontAwesomeIcon icon={faQuestion} />
                    </button>
                    <button
                        type="button"
                        className="form-modal-top-action-btn form-modal-top-action-btn--onboarding card-panel-titlebar-btn card-panel-titlebar-btn--onboarding"
                        title="Start onboarding"
                        data-onboarding-target="create-card-onboarding-button"
                        onClick={handleStartCreateCardOnboarding}
                    >
                        <FontAwesomeIcon icon={faPlay} />
                    </button>
                </div>
                <div data-onboarding-target="create-card-modal-root">
                <h2 data-onboarding-target="create-card-title">{initial ? 'Continue Project' : 'Create Project'}</h2>
                <form ref={formRef} noValidate onSubmit={handleSubmit}>
                    {uploadMessage && <div className="image-upload-status" role="status">{uploadMessage}</div>}
                    {linkWarning && <p className="project-field-error" role="alert">{linkWarning}</p>}
                    {!createdCardID && (
                        <div className="project-draft-notice">
                            <div role="status">
                                {syncError && <span role="alert">{syncError}</span>}
                                {saveFailed ? <strong>Draft not saved. Keep this form open and check browser storage.</strong> :
                                    <><strong>{props.recovered ? 'Restored edits from this tab.' : 'Edits autosave in this tab until sign-out.'}</strong> Save to My Workspace → Drafts to continue on any device.</>}
                                {draft?.needsFiles && <span>Reselect images and files, place overlays again and recreate file links when resuming.</span>}
                            </div>
                            {syncError && !saveFailed && !hasFiles && <button type="button" className="cancel_button"
                                disabled={isSubmitting} onClick={props.onRequestClose}>Keep in this tab</button>}
                            <button type="button" className="cancel_button" disabled={!draft || !props.email || isSubmitting}
                                onClick={() => saveAndClose()} title="Save this draft and close the form">{conflict ? 'Save a copy' : 'Save draft'}</button>
                        </div>
                    )}
                    <fieldset className="create-project-fields" disabled={isSubmitting || Boolean(createdCardID)}>
                    <label htmlFor="project-visibility">Visibility:</label>
                    <select id="project-visibility" name="is_public" aria-describedby="project-visibility-note"
                        value={formData.team_only ? 'team' : formData.is_public ? 'true' : 'false'}
                        onChange={event => setFormData({ ...formData, is_public: event.target.value === 'true', team_only: event.target.value === 'team' })}>
                        <option value="true">Public (visible to everyone)</option>
                        <option value="team">Team only</option>
                        <option value="false">Private (creator and administrators)</option>
                    </select>
                    <p id="project-visibility-note">
                        {formData.is_public
                            ? 'Anyone can view the project, including its location, contact email and attachments.'
                            : formData.team_only ? 'You and administrators can view this project. Invite members through Manage team after creating it. Members get access when they accept.'
                            : 'Only you and administrators can view this project. Links to external sites keep their own access settings.'}
                    </p>
                    <label htmlFor="project-author">Author Name <span className="form-modal-required-star">*</span>:</label>
                    <input 
                        type="text" 
                        id="project-author" {...fieldFeedback('name')}
                        name="name" 
                        value={formData.name} 
                        onChange={handleInputChange} 
                        required 
                    />

                    {fieldError('name')}
                    <label htmlFor="project-contact-email">Contact Email <span className="form-modal-required-star">*</span>:</label>
                    <input id="project-contact-email" type="email" name="contact_email" value={formData.contact_email} onChange={handleInputChange} maxLength={255} required {...fieldFeedback('contact_email')} />
                    {fieldError('contact_email')}

                    <label htmlFor="project-title">Title <span className="form-modal-required-star">*</span>:</label>
                    <input id="project-title" type="text" name="title" value={formData.title} onChange={handleInputChange} required {...fieldFeedback('title')} />
                    {fieldError('title')}

                    <label htmlFor="project-category">Category (optional):</label>
                    <select id="project-category" name="category" value={formData.category} onChange={handleInputChange}>
                        <option value="">Select a Category</option>
                        <option value="River">River</option>
                        <option value="Watershed">Watershed</option>
                        <option value="Places">Places</option>
                        <option value="Other">Other</option>
                    </select>

                    <CardDescriptionEditor
                        key={props.email}
                        onboardingTarget="create-card-description"
                        optional
                        disabled={isSubmitting || Boolean(createdCardID)}
                        title={formData.title}
                        links={links}
                        images={[
                            ...imageJobs.map(job => ({ file: job.file, previewUrl: job.url })),
                            ...(locationType === 'image' ? [
                                ...overlayImageSlots.map(slot => ({ file: slot.file, previewUrl: slot.url })),
                                { file: overlayImageFile, previewUrl: overlayImagePreview },
                            ] : []),
                        ]}
                        files={selectedFiles}
                        onInsertFiles={files => setSelectedFiles(prev => [...prev, ...files])}
                        value={formData.description || ''}
                        onChange={(html) => setFormData(prev => ({ ...prev, description: html }))}
                        placeholder="Enter description..."
                        minHeight={110}
                    />

                    {fieldError('description')}
                    <label htmlFor="project-funding">Funding (optional):</label>
                    <input id="project-funding" type="text" name="funding" value={formData.funding} onChange={handleInputChange} {...fieldFeedback('funding')} />
                    {fieldError('funding')}

                    <label htmlFor="project-org">Organization (optional):</label>
                    <input id="project-org" type="text" name="org" value={formData.org} onChange={handleInputChange} {...fieldFeedback('org')} />
                    {fieldError('org')}

                    <ResearchFields ref={researchRef} value={research} onChange={setResearch} onboardingTarget="create-card-research" />

                    <div className="form-modal-links-section">
                        <label className="form-modal-links-label">Links (optional):</label>
                        {links.map((linkItem, idx) => (
                            <div key={idx} className="form-modal-link-row">
                                <input
                                    type="text"
                                    className="form-modal-link-input"
                                    placeholder="URL"
                                    aria-label={'Link address ' + (idx + 1)}
                                    {...fieldFeedback('link')}
                                    value={linkItem.url}
                                    onChange={e => setLinks(links.map((l, i) => i === idx ? { ...l, url: e.target.value } : l))}
                                />
                                <input
                                    type="text"
                                    className="form-modal-link-input form-modal-link-text-input"
                                    placeholder="Display text (optional)"
                                    aria-label={'Link display text ' + (idx + 1)}
                                    value={linkItem.text}
                                    onChange={e => setLinks(links.map((l, i) => i === idx ? { ...l, text: e.target.value } : l))}
                                />
                                {links.length > 1 && (
                                    <button
                                        type="button"
                                        className="form-modal-link-remove-btn"
                                        onClick={() => setLinks(links.filter((_, i) => i !== idx))}
                                    >&times;</button>
                                )}
                            </div>
                        ))}
                        {fieldError('link')}
                        <button
                            type="button"
                            className="form-modal-add-link-btn"
                            onClick={() => setLinks([...links, { url: '', text: '' }])}
                        >+ Add More Links</button>
                    </div>

                    <label>Location Type (choose map placement mode) <span className="form-modal-required-star">*</span>:</label>
                    <div className="form-modal-location-tabs" role="group" aria-label="Location type" data-onboarding-target="create-card-location-tabs">
                        <button
                            type="button"
                            className={`form-modal-location-tab ${locationType === 'point' ? 'active' : ''}`}
                            aria-pressed={locationType === 'point'}
                            onClick={() => handleLocationTypeChange('point')}
                        >
                            <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" />
                            Single Point
                        </button>
                        <button
                            type="button"
                            className={`form-modal-location-tab ${locationType === 'polygon' ? 'active' : ''}`}
                            aria-pressed={locationType === 'polygon'}
                            onClick={() => handleLocationTypeChange('polygon')}
                        >
                            <FontAwesomeIcon icon={faDrawPolygon} aria-hidden="true" />
                            Polygon Area
                        </button>
                        <button
                            type="button"
                            className={`form-modal-location-tab ${locationType === 'image' ? 'active' : ''}`}
                            aria-pressed={locationType === 'image'}
                            onClick={() => handleLocationTypeChange('image')}
                        >
                            <FontAwesomeIcon icon={faImage} aria-hidden="true" />
                            Image Overlay
                        </button>
                    </div>

                    {locationType === 'point' && (
                        <div className="form-modal-location-content form-modal-location-content--point">
                            <p className="form-modal-location-description">Pin this project at one or more coordinate points. Add points on the map, fine-tune each by latitude/longitude, and choose an icon per point.</p>
                            <button type="button" className="location_button" onClick={handleStartMultipointPlacement}>
                                <FontAwesomeIcon icon={faMap} aria-hidden="true" />
                                {multiPoints.length > 0 ? 'Edit Points on Map' : 'Add Points on Map'}
                            </button>

                            {multiPoints.length > 0 ? (
                                <PlacementSummary>
                                    {multiPoints.length} point{multiPoints.length > 1 ? 's' : ''} added
                                </PlacementSummary>
                            ) : (
                                <div className="form-modal-lat-lng-row">
                                    <div className="form-modal-lat-lng-field">
                                        <label htmlFor="project-latitude">Latitude <span className="form-modal-required-star">*</span>:</label>
                                        <input
                                            type="text"
                                            id="project-latitude"
                                            {...fieldFeedback('latitude')}
                                            name="latitude"
                                            value={formData.latitude}
                                            onChange={handleInputChange}
                                            required
                                        />
                                        {fieldError('latitude')}
                                    </div>
                                    <div className="form-modal-lat-lng-field">
                                        <label htmlFor="project-longitude">Longitude <span className="form-modal-required-star">*</span>:</label>
                                        <input
                                            type="text"
                                            id="project-longitude"
                                            {...fieldFeedback('longitude')}
                                            name="longitude"
                                            value={formData.longitude}
                                            onChange={handleInputChange}
                                            required
                                        />
                                        {fieldError('longitude')}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {locationType === 'polygon' && (
                        <div className="form-modal-location-content form-modal-polygon-section">
                            <p className="form-modal-location-description">Draw a polygon area on the map to represent a region instead of a single point.</p>
                            <button type="button" className="location_button" onClick={handleStartPolygonDraw} {...fieldFeedback('location')}>
                                <FontAwesomeIcon icon={faMap} aria-hidden="true" />
                                {polygonVertices.length >= 3 ? 'Redraw Polygon' : 'Draw Polygon on Map'}
                            </button>
                            {polygonVertices.length >= 3 && (
                                <PlacementSummary>
                                    Polygon saved: {polygonVertices.length} points
                                </PlacementSummary>
                            )}
                        </div>
                    )}

                    {locationType === 'image' && (
                        <div className="form-modal-location-content form-modal-polygon-section">
                            <p className="form-modal-location-description">Place a georeferenced image overlay (PNG, JPG/JPEG, GIF, WebP) onto the map using four corner points.</p>
                            <button type="button" className="location_button" onClick={handleStartImageOverlayPlacement} {...fieldFeedback('location')}>
                                <FontAwesomeIcon icon={faMap} aria-hidden="true" />
                                {overlayImageSlots.some(s => s.vertices && s.vertices.length >= 4) || polygonVertices.length >= 4
                                    ? 'Edit Image Placement'
                                    : 'Add Image to Map'}
                            </button>
                            {(() => {
                                const placedCount = overlayImageSlots.filter(s => s.vertices && s.vertices.length >= 4).length;
                                if (placedCount > 0) {
                                    return (
                                        <PlacementSummary>
                                            {placedCount} image{placedCount > 1 ? 's' : ''} placed
                                        </PlacementSummary>
                                    );
                                }
                                if (polygonVertices.length >= 4) {
                                    const cLat = polygonVertices.reduce((s, v) => s + v.lat, 0) / polygonVertices.length;
                                    const cLng = polygonVertices.reduce((s, v) => s + v.lng, 0) / polygonVertices.length;
                                    return (
                                        <PlacementSummary>
                                            Image placed (center: {cLat.toFixed(4)}, {cLng.toFixed(4)})
                                        </PlacementSummary>
                                    );
                                }
                                return null;
                            })()}
                        </div>
                    )}

                    {fieldError('location')}
                    <CardTagEditor
                        optional
                        value={formData.tags}
                        onChange={tags => setFormData(prev => ({ ...prev, tags }))}
                        draft={tagInput}
                        onDraftChange={setTagInput}
                    />

                    <label>Attach Images (optional):</label>
                    <div
                        className="form-modal-image-upload-area"
                        onDragOver={event => event.preventDefault()}
                        onDrop={event => {
                            event.preventDefault();
                            if (!isSubmitting && !createdCardID) handleImageInput({ target: { files: event.dataTransfer.files, value: '' } });
                        }}
                        data-onboarding-target="create-card-image-upload"
                        onClick={event => {
                            if (event.target !== imageInputRef.current) imageInputRef.current?.click();
                        }}
                    >
                        <p>{locationType === 'image' ? 'Click or drag to add optional gallery images for the project details view' : 'Click or drag to add images (PNG, JPG, GIF, WebP)'}</p>
                        <button type="button" className="form-modal-image-upload-btn">
                            <FontAwesomeIcon icon={faImages} aria-hidden="true" />
                            Choose Images
                        </button>
                        <input
                            ref={imageInputRef}
                            type="file"
                            aria-label="Project images"
                            accept={IMAGE_ACCEPT}
                            multiple
                            onChange={handleImageInput}
                        />
                    </div>
                    <p className="image-upload-hint">Up to 50 MiB / 160 megapixels per image. We keep originals and prepare smaller display images automatically.</p>
                    {imageJobs.length > 0 && <div className="form-modal-image-previews">
                        {imageJobs.map((job, i) => <div key={job.id} className="form-modal-image-preview-item">
                            {job.url && <img src={job.url} alt={job.file.name} style={framingStyle(job)} />}
                            <button type="button" className="form-modal-image-preview-remove" aria-label={`Remove ${job.file.name}`} onClick={() => removeImage(i)}>×</button>
                            {job.url && <button type="button" className="form-modal-frame" aria-label="Adjust framing" title="Adjust framing" onClick={() => setFramingJob(job)}><FontAwesomeIcon icon={faPen} aria-hidden="true" /></button>}
                        </div>)}
                    </div>}

                    <label>Upload Files (optional):</label>
                    <div
                        className="form-modal-file-upload-area"
                        data-onboarding-target="create-card-file-upload"
                        onClick={event => {
                            if (event.target !== fileInputRef.current) fileInputRef.current?.click();
                        }}
                    >
                        <p>Click to add files (max 5 MB each)</p>
                        <button type="button" className="form-modal-image-upload-btn">
                            <FontAwesomeIcon icon={faPaperclip} aria-hidden="true" />
                            Choose Files
                        </button>
                        <input
                            ref={fileInputRef}
                            type="file"
                            aria-label="Project files"
                            multiple
                            onChange={handleFileInput}
                        />
                    </div>
                    {selectedFiles.length > 0 && (
                        <div className="form-modal-file-list">
                            {selectedFiles.map((file, i) => (
                                <div key={i} className="form-modal-file-item">
                                    <span>{file.name}</span>
                                    <button type="button" onClick={() => removeFile(i)}>&times;</button>
                                </div>
                            ))}
                        </div>
                    )}

                    <label>Linked ArcGIS Services (optional):</label>
                    <button
                        type="button"
                        className="location_button"
                        onClick={() => setIsArcgisPickerOpen(true)}
                    >
                        <FontAwesomeIcon icon={faLink} aria-hidden="true" />
                        Link ArcGIS Service / Layer
                    </button>
                    {pendingArcgisItems.length > 0 && (
                        <div className="form-modal-file-list" style={{marginTop:'6px'}}>
                            {pendingArcgisItems.map((item, i) => (
                                <div key={i} className="form-modal-file-item">
                                    <span>{item.display_name}</span>
                                    <button
                                        type="button"
                                        onClick={() => setPendingArcgisItems(prev => prev.filter((_, j) => j !== i))}
                                    >&times;</button>
                                </div>
                            ))}
                        </div>
                    )}

                    <label style={{ marginTop: '10px' }}>Linked Custom Layers (optional):</label>
                    <button
                        type="button"
                        className="location_button"
                        onClick={() => setIsCustomLayerPickerOpen(true)}
                    >
                        <FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />
                        Link Custom Layer
                    </button>
                    {pendingCustomLayerItems.length > 0 && (
                        <div className="form-modal-file-list" style={{marginTop:'6px'}}>
                            {pendingCustomLayerItems.map((item, i) => (
                                <div key={i} className="form-modal-file-item">
                                    <span>{item.display_name}</span>
                                    <button
                                        type="button"
                                        onClick={() => setPendingCustomLayerItems(prev => prev.filter((_, j) => j !== i))}
                                    >&times;</button>
                                </div>
                            ))}
                        </div>
                    )}

                    </fieldset>
                    {imageJobs.map(job => <div className="image-upload-status" role="status" key={job.id}>
                        <strong>{job.file.name}</strong> — {job.status === 'preparing' ? 'Preparing preview…' : job.status === 'uploading' ? (job.progress === 100 ? 'Processing image…' : `Uploading ${job.progress ?? ''}%`) : job.status === 'done' ? 'Uploaded' : job.error || 'Ready'}
                        {job.status === 'uploading' && <progress max="100" value={job.progress ?? undefined} aria-label={`Uploading ${job.file.name}`} />}
                        {job.status === 'preview-failed' && <button type="button" disabled={isSubmitting} onClick={() => prepareJob(job)}>Retry preview</button>}
                        {['failed', 'preview-failed'].includes(job.status) && <button type="button" disabled={isSubmitting} onClick={() => removeImage(imageJobs.indexOf(job))}>Remove from upload queue</button>}
                    </div>)}
                    <div className="project-form-actions" data-onboarding-target="create-card-submit-actions">
                        {!createdCardID && <button type="button" className="project-visibility-summary" disabled={isSubmitting}
                            onClick={() => formRef.current.elements.is_public.focus()} title="Change visibility">
                            <FontAwesomeIcon icon={formData.is_public ? faGlobe : formData.team_only ? faUsers : faLock} aria-hidden="true" />
                            {formData.is_public ? 'Visible to everyone' : formData.team_only ? 'Visible to you, accepted members and administrators' : 'Visible to you and administrators'}
                        </button>}
                        <button type="button" className="cancel_button" disabled={isSubmitting} onClick={createdCardID ? handleCloseModal : discardDraft}>{createdCardID ? 'Close' : 'Cancel'}</button>
                        <button type="submit" disabled={isSubmitting || conflict || imageJobs.some(job => ['queued', 'preparing', 'preview-failed'].includes(job.status))}>{isSubmitting ? 'Please wait…' : createdCardID ? 'Retry remaining images' : 'Submit'}</button>
                    </div>
                </form>
                </div>
                </>}
            </Modal>

            {framingJob && <ImageFramingModal key={framingJob.id} image={{ url: framingJob.url, presentation: framingJob.presentation }} aspectRatio={galleryFrameAspect(imageJobs.length, imageJobs.findIndex(job => job.id === framingJob.id))}
                onClose={() => setFramingJob(null)} onSave={presentation => { updateImageJob(framingJob.id, { presentation }); setFramingJob(null); }} />}
            <CreateCardModalOnboarding
                isOpen={isCreateCardOnboardingOpen}
                onClose={() => setIsCreateCardOnboardingOpen(false)}
            />

            {isArcgisPickerOpen && ReactDOM.createPortal(
                <ArcGISPickerModal
                    onAdd={(items) => {
                        setPendingArcgisItems(prev => {
                            const existingKeys = new Set(prev.map(i => `${i.service_key}__${i.layer_id ?? ''}__${i.sublayer_index ?? ''}`));
                            const newItems = items.filter(i => !existingKeys.has(`${i.service_key}__${i.layer_id ?? ''}__${i.sublayer_index ?? ''}`));
                            return [...prev, ...newItems];
                        });
                        setIsArcgisPickerOpen(false);
                    }}
                    onClose={() => setIsArcgisPickerOpen(false)}
                />,
                document.body
            )}
            {isCustomLayerPickerOpen && ReactDOM.createPortal(
                <CustomLayerPickerModal
                    onAdd={(items) => {
                        setPendingCustomLayerItems(prev => {
                            const existingKeys = new Set(prev.map(i => i.service_key));
                            const newItems = items.filter(i => !existingKeys.has(i.service_key));
                            return [...prev, ...newItems];
                        });
                        setIsCustomLayerPickerOpen(false);
                    }}
                    onClose={() => setIsCustomLayerPickerOpen(false)}
                />,
                document.body
            )}
        </div>
    );
};

export default FormModal;
