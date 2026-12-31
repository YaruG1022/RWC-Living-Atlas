import { bareDoi, normalizeResearch } from './projectResearch';
import { htmlToPlainText } from './richTextUtils';

export function projectPath(id) {
    return /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id)) ? '/projects/' + id : '';
}

export function projectUrl(id) {
    const path = projectPath(id);
    return path ? new URL(path, window.location.origin).href : '';
}

export function doiLink(value) {
    const doi = bareDoi(value);
    return doi ? 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/') : '';
}

// Keep the author's supplied spelling (including group names). Do not infer
// surnames or use the study dates as the date the project was published.
export function citationFor(card, format) {
    const author = (card.name || card.org || card.username || '').trim();
    const year = String(card.date || '').match(/^\d{4}/)?.[0];
    const title = (card.title || 'Untitled project').trim();
    const url = projectUrl(card.cardID);
    if (format === 'BibTeX') {
        const escape = value => value.replace(/\s+/g, ' ').replace(/[\\{}&%$#_~^]/g, c =>
            ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }[c] || '\\' + c));
        return [
            '@misc{livingatlas' + card.cardID,
            author && '  author = {{' + escape(author) + '}}',
            '  title = {{' + escape(title) + '}}',
            year && '  year = {' + year + '}',
            '  publisher = {RWC Living Atlas}',
            '  url = {' + url + '}',
        ].filter(Boolean).join(',\n') + '\n}';
    }
    const date = '(' + (year || 'n.d.') + ').';
    const work = title + ' [Research project].';
    return [author ? author.replace(/\.?$/, '.') + ' ' + date + ' ' + work : work + ' ' + date,
        'RWC Living Atlas.', url].join(' ');
}

// Export only descriptive fields. Exclude account identifiers, the uploader's
// email, private storage paths, session state, and comment or attachment data.
export function projectMetadata(card) {
    const { title, name, org, category, tags, funding, date, updated_at, research, description } = card;
    return {
        url: projectUrl(card.cardID), title, author: name, organization: org, category, tags, funding,
        visibility: card.team_only ? 'Team only' : card.is_public === false ? 'Private' : 'Public',
        published: date, updated_at, description: htmlToPlainText(description || ''),
        research: normalizeResearch(research),
    };
}
