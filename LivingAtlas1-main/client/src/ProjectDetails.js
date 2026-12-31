import React, { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCalendarDays, faCheck, faDatabase, faFileArrowDown, faFlask, faLink, faLocationDot, faLock, faQuoteLeft, faUsers } from '@fortawesome/free-solid-svg-icons';
import { CardTags, parseTags } from './CardTags';
import { citationFor, doiLink, projectMetadata, projectUrl } from './projectCitation';
import { formatResearchPeriod } from './projectResearch';
import { descriptionToHtml, htmlToPlainText } from './richTextUtils';
import { downloadAttachment } from './projectMedia';
import ProjectCommunity from './ProjectCommunity';
import './ProjectDetails.css';

const present = value => value && !/^(none|n\/a)$/i.test(String(value).trim());

function ProjectActions({ project, onLocate, isLoggedIn, onResearchSaved }) {
    const [panel, setPanel] = useState('');
    const [format, setFormat] = useState('APA');
    const [copied, setCopied] = useState('');
    const output = useRef(null);
    const url = projectUrl(project.cardID);
    const citation = citationFor(project, format);
    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(''), 2400);
        return () => clearTimeout(timer);
    }, [copied]);
    async function copy(kind) {
        try {
            await navigator.clipboard.writeText(kind === 'link' ? url : citation);
            setCopied(kind);
            if (kind === 'link') setPanel('');
        } catch {
            setPanel(kind);
            requestAnimationFrame(() => output.current?.select());
        }
    }
    function exportRecord() {
        const link = document.createElement('a');
        const data = JSON.stringify(projectMetadata(project), null, 2);
        link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
        link.download = 'living-atlas-project-' + project.cardID + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }
    return <div className="project-actions" data-onboarding-target="project-sharing">
        <div className="project-actions-row">
            <button type="button" onClick={() => copy('link')} aria-live="polite">
                <FontAwesomeIcon icon={copied === 'link' ? faCheck : faLink} />{copied === 'link' ? 'Link copied' : 'Copy link'}
            </button>
            <button type="button" aria-expanded={panel === 'cite'} onClick={() => setPanel(panel === 'cite' ? '' : 'cite')}>
                <FontAwesomeIcon icon={faQuoteLeft} />Cite
            </button>
            <button type="button" onClick={exportRecord} title="Download project metadata as JSON">
                <FontAwesomeIcon icon={faFileArrowDown} />Export metadata
            </button>
            {onLocate && <button type="button" onClick={onLocate}>
                <FontAwesomeIcon icon={faLocationDot} />View on map
            </button>}
            {isLoggedIn && (project.is_public !== false || project.team_only) && <ProjectCommunity key={project.cardID}
                project={project} panel={panel} setPanel={setPanel} onResearchSaved={onResearchSaved} />}
        </div>
        {(panel === 'cite' || panel === 'link') && <div className="project-citation">
            {panel === 'cite' ? <div className="project-actions-row">
                <label>Citation format
                    <select value={format} onChange={e => { setFormat(e.target.value); setCopied(''); }}>
                        <option>APA</option><option>BibTeX</option>
                    </select>
                </label>
                <button type="button" onClick={() => copy('cite')} aria-live="polite">
                    {copied === 'cite' ? 'Citation copied' : 'Copy citation'}
                </button>
            </div> : <label htmlFor="project-reference">Select and copy this project link</label>}
            <textarea id="project-reference" ref={output} readOnly rows={panel === 'link' ? 2 : format === 'APA' ? 3 : 8}
                aria-label={panel === 'link' ? 'Project link' : 'Project citation'} onFocus={event => event.target.select()}
                value={panel === 'link' ? url : citation} />
            {panel === 'cite' && <small>Check the author’s name before use. The year is the posting year on Living Atlas.</small>}
        </div>}
    </div>;
}

export function ProjectHeading({ project, onLocate, isLoggedIn, onResearchSaved }) {
    const research = project.research || {};
    const period = formatResearchPeriod(research);
    return <div className="project-heading">
        <div className="project-heading-meta">
            {project.team_only ? <span title="The creator, accepted team members and administrators can open this project">
                <FontAwesomeIcon icon={faUsers} /> Team only
            </span> : project.is_public === false && <span title="The creator and administrators can open this project">
                <FontAwesomeIcon icon={faLock} /> Private · {project.can_edit === false ? 'Read only' : 'Creator and administrators'}
            </span>}
            {present(project.category) && <span>{project.category}</span>}
            {research.status && <span className="project-heading-status">{research.status}</span>}
            {period && <span><FontAwesomeIcon icon={faCalendarDays} /> {period}</span>}
        </div>
        <h2>{project.title}</h2>
        {present(research.study_area) && <div className="project-heading-location">
            <FontAwesomeIcon icon={faLocationDot} /> {research.study_area}
        </div>}
        {!!parseTags(project.tags).length && <CardTags value={project.tags} />}
        {projectUrl(project.cardID) && <ProjectActions project={project} onLocate={onLocate}
            isLoggedIn={isLoggedIn} onResearchSaved={onResearchSaved} />}
    </div>;
}

function Section({ title, icon, fields, children }) {
    const visible = fields.filter(([,value]) => present(value));
    if (!visible.length && !children) return null;
    return <section className="project-detail-section">
        <h3><FontAwesomeIcon icon={icon} />{title}</h3>
        {children}
        {!!visible.length && <div className="learn-more-fields-grid">
            {visible.map(([label, value, wide]) => (
                <p key={label} className={wide ? 'project-detail-wide' : undefined}><strong>{label}:</strong> {value}</p>
            ))}
        </div>}
    </section>;
}

function linkedText(value) {
    if (!present(value)) return null;
    return String(value).split(/(https?:\/\/[^\s<>"']+)/i).map((piece, index) =>
        index % 2 ? <a key={index} href={piece} target="_blank" rel="noopener noreferrer">{piece}</a> : piece);
}

export function ProjectDetails({ project }) {
    const r = project.research || {};
    const doi = doiLink(r.doi);
    const description = htmlToPlainText(project.description || '').trim();
    return <>
        {present(description) && <div className="learn-more-modal-description" onClick={downloadAttachment}>
            <strong>Description:</strong><span dangerouslySetInnerHTML={{ __html: descriptionToHtml(project.description) }} />
        </div>}
        <Section title="Research team" icon={faUsers} fields={[
            ['Author', project.name], ['Organization', project.org],
            ['Principal investigator', r.principal_investigator], ['Collaborators', r.team],
            ['Contact Email', project.contact_email || project.email], ['Project Creator', project.username],
            ['Funding', project.funding, true],
        ]} />
        <Section title="Study design" icon={faFlask} fields={[
            ['Research questions', r.questions, true], ['Methodology', r.methodology, true],
            ['Study variables', r.variables], ['Sampling frequency', r.sampling_frequency],
        ]} />
        <Section title="Data and publications" icon={faDatabase} fields={[
            ['Data availability', r.data_availability], ['Data license', r.data_license],
            ['Datasets', linkedText(r.datasets), true], ['Publications', linkedText(r.publications), true],
            ['DOI', doi && <a href={doi} target="_blank" rel="noopener noreferrer">{r.doi}</a>, true],
        ]} />
    </>;
}

function dateLabel(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    // Keep date-only posting dates literal. Show edit instants in the same local time as My Workspace.
    const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : undefined;
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone });
}

export function ProjectDates({ project }) {
    const posted = dateLabel(project.date);
    const updated = dateLabel(project.updated_at);
    return <footer className="project-dates">
        <span>{project.team_only ? 'Team only · The creator, accepted members and administrators can open this link'
            : project.is_public === false ? 'Private · Only the creator and administrators can open this link' : 'Public project'}</span>
        {posted && <span>Posted {posted}</span>}
        {updated && <span>Last updated {updated}</span>}
    </footer>;
}
