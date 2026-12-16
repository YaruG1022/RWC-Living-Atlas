import React, { useEffect, useState } from 'react';
import api from './api';
import { getSessionToken } from './authSession';
import { showAppAlert } from './appDialogs';

// Keep bearer credentials out of image URLs, download links and browser history.
export function storagePath(url) {
    const base = (api.defaults?.baseURL || '').replace(/\/$/, '');
    return base && url?.startsWith(base + '/uploads/') ? url.slice(base.length) : url;
}

function viaAtlas(url) {
    const path = storagePath(url);
    return path?.startsWith('/uploads/') ||
        /^https:\/\/[^/]+\.blob\.core\.windows\.net\/[^/]+\/(card_images|thumbnails)\//i.test(path || '');
}

async function fetchImage(url, signal) {
    const before = getSessionToken();
    const response = await api.get('/imageUrlProxy', {
        params: { url: storagePath(url) }, responseType: 'blob', signal, skipRetry: true,
    });
    if (before !== getSessionToken() || signal?.aborted) throw new Error('Image request cancelled');
    return response.data;
}

export function useProjectImage(src) {
    const [loaded, setLoaded] = useState(null);
    useEffect(() => {
        if (!viaAtlas(src)) return;
        let objectUrl;
        const controller = new AbortController();
        fetchImage(src, controller.signal).then(blob => {
            if (controller.signal.aborted) return;
            objectUrl = URL.createObjectURL(blob);
            setLoaded({ src, url: objectUrl });
        }).catch(() => {
            if (!controller.signal.aborted) setLoaded({ src, url: null });
        });
        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [src]);
    if (!viaAtlas(src)) return src;
    return loaded?.src === src ? loaded.url : undefined;
}

export function ProjectImage({ src, alt, fallback = null, ...props }) {
    const url = useProjectImage(src);
    if (url === null) return fallback || <span role="img" aria-label={alt}>Image unavailable</span>;
    return <img {...props} alt={alt} src={url} />;
}

// Map popups are DOM nodes outside React. A later selection supersedes older reads.
const selections = new WeakMap();
export function setPopupImage(image, url) {
    selections.set(image, url);
    if (!viaAtlas(url)) {
        image.src = url;
        return;
    }
    const fallback = () => {
        if (selections.get(image) === url) image.src = '/CEREO-logo.png';
    };
    fetchImage(url).then(blob => {
        if (selections.get(image) !== url) return;
        const reader = new FileReader();
        reader.onload = () => {
            if (selections.get(image) === url) image.src = reader.result;
        };
        reader.onerror = fallback;
        reader.readAsDataURL(blob);
    }).catch(fallback);
}

function saveBlob(blob, name) {
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 60000);
}

export async function openOriginal(event, url) {
    event.stopPropagation();
    if (!viaAtlas(url)) return;
    event.preventDefault();
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
        const blob = await fetchImage(url);
        if (!tab) {
            saveBlob(blob, url.split('/').pop());
            return;
        }
        const address = URL.createObjectURL(blob);
        tab.location.replace(address);
        setTimeout(() => URL.revokeObjectURL(address), 60000);
    } catch {
        tab?.close();
        showAppAlert('Could not open this image. Refresh the project and try again.');
    }
}

export async function downloadAttachment(event) {
    const anchor = event.target.closest('a[href]');
    if (!anchor) return;
    const base = (api.defaults?.baseURL || '').replace(/\/$/, '');
    if (!anchor.href.startsWith(base + '/downloadFile?fileID=')) return;
    const fileID = new URL(anchor.href).searchParams.get('fileID');
    if (!/^\d+$/.test(fileID)) return;
    event.preventDefault();
    event.stopPropagation();
    const before = getSessionToken();
    try {
        const response = await api.get('/downloadFile', { params: { fileID }, responseType: 'blob', skipRetry: true });
        if (before !== getSessionToken()) return;
        const header = response.headers?.['content-disposition'] || '';
        const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const name = encoded ? decodeURIComponent(encoded) : header.match(/filename="([^"]+)"/i)?.[1];
        saveBlob(response.data, name || 'attachment.zip');
    } catch {
        showAppAlert('Could not download this attachment. Refresh the project and check your access.');
    }
}
