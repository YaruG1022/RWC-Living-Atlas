import { ProjectImage } from './projectMedia';
import React, { useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faArrowRight, faGripVertical, faXmark, faPen } from '@fortawesome/free-solid-svg-icons';
import './LearnMoreGallery.css';
import { framingStyle } from './imageUploads';
import { MAX_GALLERY_IMAGES } from './gallerySelection';

export const MAX_CARD_IMAGES = 30;
export const GALLERY_LAYOUTS = ['multi', 'slideshow'];

export function GalleryLayoutSelector({ layout, busy, onChange }) {
    return <label className="lm-gallery-layout-label">Image layout
        <select aria-label="Image layout" value={layout === 'slideshow' ? 'slideshow' : 'multi'} disabled={busy} onChange={event => onChange(event.target.value)}>
            {GALLERY_LAYOUTS.map(option => <option key={option} value={option}>{option === 'slideshow' ? 'Slideshow' : 'Multiple images'}</option>)}
        </select>
    </label>;
}

export default function LearnMoreGallery({ images: allImages, totalImageCount = allImages.length, layout = 'multi', editing, busy, coverUrl, onReorder, onOpen, onAdd, onDelete, onLayoutChange, onSeeAll, onFrame }) {
    const images = allImages.slice(0, MAX_GALLERY_IMAGES);
    const [slide, setSlide] = useState(0);
    const [dragOver, setDragOver] = useState(null);
    const draggedIndex = useRef(null);
    const validLayout = layout === 'slideshow' ? 'slideshow' : 'multi';
    // A lone image always uses the whole region, regardless of the saved grid.
    const gridLayout = `grid-${Math.max(1, Math.min(6, images.length))}`;
    const activeSlide = Math.min(slide, Math.max(0, images.length - 1));
    const count = Number(gridLayout.slice(5));
    const canAdd = editing && !busy && totalImageCount < MAX_CARD_IMAGES;
    const slots = Array.from({ length: count }, (_, index) => images[index] || null);
    const reorder = (from, to) => {
        if (!editing || busy || from === to || from < 0 || to < 0 || from >= images.length || to >= images.length) return;
        onReorder(from, to);
    };
    const renderTile = (image, index) => {
        const isCover = editing && image && index === images.findIndex(item => item.url === coverUrl);
        return (
            <div key={image?.id ?? `empty-${index}`} className={`lm-gallery-cell${isCover ? ' is-cover' : ''}${dragOver === index ? ' is-drop-target' : ''}`}
                draggable={Boolean(editing && !busy && image)}
                onDragStart={(event) => {
                    draggedIndex.current = index;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                }}
                onDragOver={(event) => {
                    if (editing && !busy && image && draggedIndex.current !== null) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        setDragOver(index);
                    }
                }}
                onDrop={(event) => {
                    event.preventDefault();
                    if (draggedIndex.current !== null) reorder(draggedIndex.current, index);
                    draggedIndex.current = null;
                    setDragOver(null);
                }}
                onDragEnd={() => { draggedIndex.current = null; setDragOver(null); }}>
                <button type="button" data-gallery-control className="lm-gallery-image-button" disabled={!image && !canAdd}
                    onClick={(event) => image ? onOpen(event, index) : onAdd(event, index)}
                    aria-label={image ? `Open image ${index + 1}` : `Add image ${index + 1}`}>
                    {image ? <ProjectImage src={image.url} alt={image.alt || `Project image ${index + 1}`} style={framingStyle(image)} draggable={false} />
                        : <span className="lm-gallery-empty">{totalImageCount > 0 ? 'No images selected' : editing && canAdd ? '+ Add image' : 'No image'}</span>}
                </button>
                {isCover && <span className="lm-gallery-cover">Project cover</span>}
                {editing && image && <div className="lm-gallery-tile-tools">
                    {onFrame && <button type="button" data-gallery-control className="lm-gallery-frame-button" disabled={busy} onClick={event => {
                        const bounds = event.currentTarget.closest('.lm-gallery-cell').getBoundingClientRect();
                        onFrame(image, bounds.width / bounds.height || 4 / 3);
                    }} aria-label={`Adjust framing for image ${index + 1}`} title="Adjust framing"><FontAwesomeIcon icon={faPen} aria-hidden="true" /></button>}
                    <button type="button" data-gallery-control disabled={busy || index === 0} onClick={() => reorder(index, index - 1)} aria-label={`Move image ${index + 1} earlier`}><FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" /></button>
                    <span aria-hidden="true"><FontAwesomeIcon icon={faGripVertical} /></span>
                    <button type="button" data-gallery-control disabled={busy || index === images.length - 1} onClick={() => reorder(index, index + 1)} aria-label={`Move image ${index + 1} later`}><FontAwesomeIcon icon={faArrowRight} aria-hidden="true" /></button>
                    <button type="button" data-gallery-control disabled={busy} onClick={(event) => onDelete(event, image)} aria-label={`Delete image ${index + 1}`}><FontAwesomeIcon icon={faXmark} aria-hidden="true" /></button>
                </div>}
            </div>
        );
    };

    return <section className={`lm-gallery-section${onSeeAll ? ' lm-gallery-section--has-see-all' : ''}${!totalImageCount ? ' lm-gallery-section--empty' : ''}`} aria-label="Project image gallery">
        {editing && onLayoutChange && <div className="lm-gallery-layout-overlay">
            <GalleryLayoutSelector layout={layout} busy={busy} onChange={onLayoutChange} />
        </div>}
        {validLayout === 'slideshow' ? <>
            <div className="lm-gallery-slideshow" aria-roledescription="carousel">
                {renderTile(images[activeSlide] || null, activeSlide)}
                {images.length > 1 && <>
                    <button type="button" data-gallery-control className="lm-gallery-nav previous" aria-label="Previous gallery image" onClick={() => setSlide((activeSlide + images.length - 1) % images.length)}>‹</button>
                    <button type="button" data-gallery-control className="lm-gallery-nav next" aria-label="Next gallery image" onClick={() => setSlide((activeSlide + 1) % images.length)}>›</button>
                </>}
                {images.length > 0 && <div className="lm-gallery-pagination" aria-label="Choose gallery image">
                    {images.map((image, index) => <button type="button" data-gallery-control key={image.id ?? index} aria-label={`Show gallery image ${index + 1}`} aria-pressed={activeSlide === index} onClick={() => setSlide(index)}>{index + 1}</button>)}
                    <span aria-live="polite">{activeSlide + 1} / {images.length}</span>
                </div>}
            </div>
        </> : <>
            <div className={`lm-gallery-grid lm-gallery-layout-${gridLayout}`}>
                {slots.map(renderTile)}
            </div>
        </>}
        {onSeeAll && <button type="button" data-gallery-control className="learn-more-see-all-images-btn" onClick={event => {
            event.stopPropagation();
            onSeeAll();
        }}>
            {totalImageCount ? `See all ${totalImageCount} image${totalImageCount === 1 ? '' : 's'}` : 'Manage images'}
        </button>}
    </section>;
}
