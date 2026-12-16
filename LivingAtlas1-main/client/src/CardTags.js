import React, { useId, useRef } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import './CardTags.css';

// The API and project filters use comma-separated strings.
export function parseTags(value) {
    return String(value || '').split(',').map(tag => tag.trim()).filter(Boolean);
}

export function appendTags(value, input) {
    const tags = parseTags(value);
    const seen = new Set(tags.map(tag => tag.toLowerCase()));
    for (const tag of parseTags(input.replace(/，/g, ','))) {
        const key = tag.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push(tag);
    }
    return tags.join(', ');
}

export function CardTags({ value, onRemove, disabled }) {
    const tags = parseTags(value);
    if (!tags.length) return onRemove ? null : ' N/A';
    return (
        <span className="learn-more-tags-chips" role="list" aria-label="Project tags">
            {tags.map((tag, index) => (
                <span key={`${tag}-${index}`} role="listitem"
                    className={`learn-more-tag-chip${onRemove ? '' : ' learn-more-tag-chip-readonly'}`}>
                    <span>{tag}</span>
                    {onRemove && (
                        <button type="button" className="learn-more-tag-chip-remove"
                            aria-label={`Remove tag ${tag}`} disabled={disabled}
                            onClick={() => onRemove(index)}>
                            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
                        </button>
                    )}
                </span>
            ))}
        </span>
    );
}

// Keep the unfinished input in the parent so it survives map editing and can
// be submitted even when the user saves without pressing Enter.
export function CardTagEditor({ value, onChange, draft, onDraftChange, optional, disabled }) {
    const inputId = useId();
    const inputRef = useRef(null);
    const composing = useRef(false);

    const add = input => {
        const next = appendTags(value, input);
        if (next !== parseTags(value).join(', ')) onChange(next);
    };

    const remove = index => {
        onChange(parseTags(value).filter((_, i) => i !== index).join(', '));
        inputRef.current.focus();
    };

    const update = (text, pasted = false) => {
        const separator = Math.max(text.lastIndexOf(','), text.lastIndexOf('，'));
        if (separator < 0) {
            onDraftChange(text);
        } else {
            add(pasted ? text : text.slice(0, separator));
            onDraftChange(pasted ? '' : text.slice(separator + 1).trimStart());
        }
    };

    const handleKeyDown = event => {
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (['Enter', ',', '，'].includes(event.key)) {
            event.preventDefault();
            add(draft);
            onDraftChange('');
        } else if (event.key === 'Backspace' && !draft && value) {
            event.preventDefault();
            remove(parseTags(value).length - 1);
        }
    };

    return (
        <div className="learn-more-tags-editor">
            <label htmlFor={inputId}>Tags{optional ? ' (optional)' : ''}:</label>
            <input id={inputId} ref={inputRef} className="learn-more-tag-input"
                type="text" name="tags" value={draft} disabled={disabled}
                autoComplete="off" enterKeyHint="enter" placeholder="Press Enter or comma to add a tag"
                onKeyDown={handleKeyDown}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={event => {
                    composing.current = false;
                    update(event.currentTarget.value);
                }}
                onChange={event => {
                    const text = event.target.value;
                    if (composing.current || event.nativeEvent.isComposing) onDraftChange(text);
                    else update(text, event.nativeEvent.inputType === 'insertFromPaste');
                }}
            />
            <div aria-live="polite" aria-relevant="additions removals">
                <CardTags value={value} onRemove={remove} disabled={disabled} />
            </div>
        </div>
    );
}
