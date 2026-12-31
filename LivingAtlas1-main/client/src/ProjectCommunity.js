import React, { useEffect, useId, useRef, useState } from 'react';
import { Prompt } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faCheck, faFlask, faPenToSquare, faUserGroup, faUserPlus } from '@fortawesome/free-solid-svg-icons';
import api from './api';
import { showAppConfirm } from './appDialogs';
import ResearchFields from './ResearchFields';
import RichTextEditor from './RichTextEditor';
import { teamRoles, projectDetails } from './teamRoles';
import { normalizeResearch, researchDraft, validateResearch } from './projectResearch';
import './ProjectCommunity.css';

const changed = () => window.dispatchEvent(new Event('atlas:workspace-changed'));
const unavailable = err => [401, 403, 404].includes(err.response?.status);

const canEdit = ({ member, role }, section) => member &&
    (role === 'project_editor' || (role === 'editor' && section === 'research'));
const projectFields = [
    ['title', 'Title', true],
    ['name', 'Author name', true],
    ['contact_email', 'Contact email', true],
    ['org', 'Organization'],
    ['funding', 'Funding'],
];

function ProjectFields({ draft, setDraft, saving }) {
    const description = useId();
    return <div className="community-fields">
        {projectFields.map(([key, label, required]) => (
            <label key={key}>
                {label}
                <input type={key === 'contact_email' ? 'email' : 'text'} value={draft[key]}
                    required={required} maxLength={255} disabled={saving}
                    onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
            </label>
        ))}
        <div>
            <div id={description}>Description</div>
            <RichTextEditor value={draft.description} labelledBy={description}
                onChange={html => setDraft(prev => ({ ...prev, description: html }))} />
        </div>
    </div>;
}

function TeamEditor({ section, path, project, state, onSaved, onClose, onRefresh }) {
    const details = section === 'details';
    const label = details ? 'project details' : 'research';
    const discard = `Discard your unsaved ${details ? 'project' : 'research'} changes?`;
    const initialDraft = data => details ? projectDetails(data.details) : researchDraft(data.research);
    const dialog = useRef(null);
    const fields = useRef(null);
    const heading = useId();
    const [draft, setDraft] = useState(() => initialDraft(state));
    const [saving, setSaving] = useState(false);
    const [conflict, setConflict] = useState(false);
    const [accessLost, setAccessLost] = useState(false);
    const [error, setError] = useState('');
    const dirty = details ? JSON.stringify(draft) !== JSON.stringify(projectDetails(state.details))
        : JSON.stringify(normalizeResearch(draft)) !== JSON.stringify(normalizeResearch(state.research));

    useEffect(() => {
        const element = dialog.current;
        if (!details) element.querySelector('details').open = true;
        element.showModal();
        return () => element.close();
    }, [details]);

    useEffect(() => {
        if (!dirty) return;
        const warn = event => {
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);

    async function close() {
        if (saving || (dirty && !await showAppConfirm(discard))) return;
        dialog.current.close();
        onClose();
        if (accessLost || conflict) onRefresh();
    }

    async function reload() {
        if (!await showAppConfirm(`Discard your changes and load the latest ${label}?`)) return;
        setSaving(true);
        try {
            const { data } = await api.get(path, { skipRetry: true });
            if (!canEdit(data, section)) {
                setAccessLost(true);
                setError('You can no longer edit this project.');
                return;
            }
            setDraft(initialDraft(data));
            onRefresh(data);
            setConflict(false);
            setError('');
        } catch (err) {
            setAccessLost(unavailable(err));
            setError(unavailable(err) ? 'You can no longer edit this project.' : `Could not reload the ${label}.`);
        } finally {
            setSaving(false);
        }
    }

    async function save(event) {
        event.preventDefault();
        if (saving || conflict || accessLost || !dirty) return;
        if (!details && validateResearch(draft)) {
            fields.current.focusError();
            return;
        }
        if (details && (!draft.title.trim() || !draft.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.contact_email.trim()))) {
            setError('Enter a title, author name and valid contact email.');
            return;
        }
        if (details && Array.from(draft.description).length > 2000) {
            setError('Shorten the description to 2,000 characters, including formatting.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const { data } = await api.put(path + '/' + section, {
                ...(details ? draft : { research: normalizeResearch(draft, { includeEmpty: true }) }),
                updated_at: state.updated_at,
            }, { skipRetry: true });
            changed();
            dialog.current?.close();
            onSaved({ [section]: data[section], updated_at: data.updated_at });
        } catch (err) {
            const stale = err.response?.status === 409;
            setConflict(stale);
            setAccessLost(unavailable(err));
            setError(stale ? 'Someone updated this project. Copy any edits you want to keep before reloading.'
                : unavailable(err) ? 'Your editing access has changed. Copy any edits you want to keep before closing.'
                : 'Could not save your changes. Check your connection and try again.');
            setSaving(false);
        }
    }

    return <dialog ref={dialog} className="project-research-editor" aria-labelledby={heading}
        onKeyDown={event => event.stopPropagation()}
        onCancel={event => { event.preventDefault(); close(); }}>
        <Prompt when={dirty || saving} message={() => saving ? false : discard} />
        <form onSubmit={save}>
            <h3 id={heading}>Edit {label}</h3>
            <div>{project.title}</div>
            <div className="project-research-scroll" inert={saving ? '' : undefined}>
                {details ? <ProjectFields draft={draft} setDraft={setDraft} saving={saving} />
                    : <ResearchFields ref={fields} value={draft} onChange={setDraft} disabled={saving} />}
            </div>
            {error && <div role="alert">{error}</div>}
            <div className="project-actions-row">
                <button type="button" disabled={saving} onClick={close}>{accessLost ? 'Close' : 'Cancel'}</button>
                {conflict && !accessLost && <button type="button" className="community-primary" disabled={saving}
                    onClick={reload}>Reload latest</button>}
                {!conflict && !accessLost && <button type="submit" className="community-primary" disabled={!dirty || saving}>
                    {saving ? 'Saving…' : 'Save ' + label}
                </button>}
            </div>
        </form>
    </dialog>;
}

function RoleSelect({ label, value, disabled, onChange }) {
    return <select aria-label={label} value={value} disabled={disabled}
        onChange={event => onChange(event.target.value)}>
        {Object.entries(teamRoles).map(([id, role]) => <option value={id} key={id}>{role.name}</option>)}
    </select>;
}

function Team({ members, busy, write }) {
    const [username, setUsername] = useState('');
    const [role, setRole] = useState('viewer');
    const inputId = useId();
    async function invite(event) {
        event.preventDefault();
        if (!username.trim() || busy) return;
        if (await write('invite', { username: username.trim(), role })) {
            setUsername('');
            setRole('viewer');
        }
    }
    async function changeRole(member, next) {
        const { name, summary } = teamRoles[next];
        const confirmed = await showAppConfirm(`Give ${member.username} the ${name} role? ${summary}`,
            { title: 'Change team role?', confirmLabel: 'Change role' });
        if (confirmed) await write('role', { username: member.username, role: next });
    }
    async function remove(member) {
        const pending = member.status === 'invited';
        const confirmed = await showAppConfirm(pending
            ? `Withdraw the invitation for ${member.username}?`
            : `Remove ${member.username} from the project team?`, {
            title: pending ? 'Withdraw invitation?' : 'Remove member?',
            confirmLabel: pending ? 'Withdraw' : 'Remove',
        });
        if (confirmed) await write('remove', { username: member.username });
    }
    return <>
        <h3>Project team</h3>
        <div>Invite an Atlas member by username. They can accept in My Workspace → Invitations.</div>
        <form className="community-invite" onSubmit={invite}>
            <label htmlFor={inputId}>Username
                <input id={inputId} type="text" placeholder="Atlas username" autoComplete="off" maxLength={255}
                    value={username} disabled={busy} onChange={e => setUsername(e.target.value)} />
            </label>
            <label>Role<RoleSelect label="Role" value={role} disabled={busy} onChange={setRole} /></label>
            <button type="submit" className="community-primary" disabled={busy || !username.trim()}>Invite</button>
        </form>
        <div className="community-role-help" aria-live="polite">
            <strong>{teamRoles[role].name}</strong> · {teamRoles[role].summary}
        </div>
        <div>Only the creator can manage the team. Making a project private ends team access and cancels invitations.</div>
        {!!members.length && <ul aria-label="Project team">
            {members.map(member => {
                const invited = member.status === 'invited';
                const action = invited ? 'Withdraw' : 'Remove';
                return <li key={member.username}>
                    <span><strong>{member.username}</strong> · {invited ? 'Invited' : 'Member'}</span>
                    <RoleSelect label={'Role for ' + member.username} value={member.role || 'editor'}
                        disabled={busy} onChange={next => changeRole(member, next)} />
                    <button type="button" disabled={busy} onClick={() => remove(member)}
                        aria-label={action + (invited ? ' invitation for ' : ' member ') + member.username}>{action}</button>
                </li>;
            })}
        </ul>}
    </>;
}

export default function ProjectCommunity({ project, panel, setPanel, onResearchSaved }) {
    const path = '/workspace/projects/' + project.cardID;
    const [state, setState] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [revision, setRevision] = useState(0);
    const [editing, setEditing] = useState(false);
    const toggle = name => {
        setPanel(panel === name ? '' : name);
        setError('');
        setNotice('');
    };

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setError('');
        setBusy(true);
        async function load() {
            try {
                const { data } = await api.get(path, { signal, skipRetry: true });
                if (!signal.aborted) setState(data);
            } catch (err) {
                if (signal.aborted) return;
                setState(null);
                setError(unavailable(err) ? 'Team and follow settings are unavailable.' : 'Could not load project settings.');
            } finally {
                if (!signal.aborted) setBusy(false);
            }
        }
        load();
        return () => controller.abort();
    }, [path, revision]);

    async function write(action, body) {
        if (busy) return false;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const method = action === 'follow' ? 'put' : 'post';
            await api[method](path + '/' + action, body, { skipRetry: true });
            changed();
            if (action === 'follow') {
                setState({ ...state, ...body });
                setPanel(body.following ? 'following' : '');
                setNotice(body.following ? '' : 'You unfollowed this project.');
            } else {
                if (action === 'respond') {
                    setPanel('');
                    setNotice(body.accept ? 'Invitation accepted. Find this project in My Workspace → Collaborations.' : 'Invitation declined.');
                } else if (action === 'role') {
                    setNotice(`Updated the role for ${body.username}.`);
                } else if (action === 'invite') {
                    setNotice(`Invited ${body.username} as a ${teamRoles[body.role].name}.`);
                }
                setRevision(value => value + 1);
            }
            return true;
        } catch (err) {
            const status = err.response?.status;
            if (action === 'invite' && [400, 404, 409, 422].includes(status)) {
                setError(status === 409 ? 'This member is already on the team or has an invitation.'
                    : 'Check the username and choose another active Atlas member.');
            } else if (unavailable(err) || status === 409) {
                setState(null);
                setError('Your access or the team has changed. Refresh project settings.');
            } else {
                setError('Could not confirm the change. Refresh project settings before trying again.');
            }
            return false;
        } finally {
            setBusy(false);
        }
    }

    const feedback = error ? <div role="alert" className="community-feedback">
        {error}
        <button type="button" onClick={() => setRevision(value => value + 1)} disabled={busy}>Refresh settings</button>
    </div> : notice && <div className="community-feedback" role="status">{notice}</div>;
    if (!state?.role) return feedback || null;

    const owner = state.role === 'owner';
    const editor = canEdit(state, 'research');
    const publicProject = !project.team_only && !state.team_only && project.is_public !== false;
    const invited = state.role === 'invited';
    const invitationRole = teamRoles[state.invitation_role] || teamRoles.editor;
    const follow = (following, comments) => write('follow', { following, notify_comments: comments });
    const controls = {
        team: owner && <Team members={state.members || []} busy={busy} write={write} />,
        invitation: invited && <>
            <h3>{invitationRole.name} invitation</h3>
            <div>{project.username} invited you to join this project. {invitationRole.summary}</div>
            <div className="project-actions-row">
                <button type="button" className="community-primary" disabled={busy}
                    onClick={() => write('respond', { accept: true })}>Accept</button>
                <button type="button" disabled={busy} onClick={() => write('respond', { accept: false })}>Decline</button>
            </div>
        </>,
        following: publicProject && !owner && state.following && <>
            <h3>Project notifications</h3>
            <div>Project updates appear in My Workspace.</div>
            <div className="project-actions-row">
                <label className="community-comments">
                    <input type="checkbox" disabled={busy} checked={state.notify_comments}
                        onChange={e => follow(true, e.target.checked)} /> New comments
                </label>
                <button type="button" disabled={busy} onClick={() => follow(false, false)}>Unfollow</button>
            </div>
        </>,
    }[panel];
    return <>
        {owner ? <button type="button" data-onboarding-target="project-community" aria-expanded={panel === 'team'}
            onClick={() => toggle('team')} disabled={busy}>
            <FontAwesomeIcon icon={faUserGroup} /> Manage team
        </button> : publicProject && <button type="button" data-onboarding-target="project-community" disabled={busy}
            aria-expanded={panel === 'following'} className={state.following ? 'community-following' : undefined}
            onClick={() => state.following ? toggle('following') : follow(true, true)}>
            <FontAwesomeIcon icon={state.following ? faCheck : faBell} /> {state.following ? 'Following' : 'Follow'}
        </button>}
        {invited && <button type="button" disabled={busy} aria-expanded={panel === 'invitation'}
            onClick={() => toggle('invitation')}><FontAwesomeIcon icon={faUserPlus} /> Review invitation</button>}
        {state.member && teamRoles[state.role] && <span className="community-role" title={teamRoles[state.role].summary}>
            <FontAwesomeIcon icon={faUserGroup} /> {teamRoles[state.role].name}
        </span>}
        {canEdit(state, 'details') && <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setEditing('details')}>
            <FontAwesomeIcon icon={faPenToSquare} /> Edit project details
        </button>}
        {editor && <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setEditing('research')}>
            <FontAwesomeIcon icon={faFlask} /> Edit research
        </button>}
        {controls && <section className="project-community-panel">{controls}</section>}
        {feedback}
        {editing && canEdit(state, editing) && <TeamEditor section={editing} project={project} state={state} path={path}
            onClose={() => setEditing(false)} onRefresh={data => {
                if (data) {
                    setState(data);
                    onResearchSaved?.({ research: data.research, details: data.details, updated_at: data.updated_at });
                } else setRevision(value => value + 1);
            }}
            onSaved={result => {
                setEditing(false);
                setState({ ...state, ...result });
                setNotice(editing === 'details' ? 'Project details saved.' : 'Research details saved.');
                onResearchSaved?.(result);
            }} />}
    </>;
}
