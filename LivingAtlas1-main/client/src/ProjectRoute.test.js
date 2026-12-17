import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Route, Router, useParams } from 'react-router-dom';
import Modal from 'react-modal';
import ProjectRoute, { useOpenProject } from './ProjectRoute';
import api from './api';
import { projectPath, citationFor, projectMetadata, doiLink } from './projectCitation';

jest.mock('./api', () => ({ get: jest.fn() }));
jest.mock('./Card', () => ({ formData, onCloseProject }) =>
    <button onClick={onCloseProject}>{formData.title}</button>);

function MapView() {
    const open = useOpenProject();
    const { projectId } = useParams();
    return <>
        <button onClick={() => open(42)}>Open entry</button>
        {projectId && <ProjectRoute key={projectId} id={projectId} isLoggedIn={false} />}
    </>;
}

function mount(path = '/') {
    const history = createMemoryHistory({ initialEntries: [path] });
    const container = document.createElement('div');
    document.body.appendChild(container);
    Modal.setAppElement(container);
    render(<Router history={history}>
        <Route path={['/', '/projects/:projectId']} exact><MapView /></Route>
        <Route path="/login">Sign in here</Route>
    </Router>, { container });
    return history;
}

const record = {
    cardID: 42, name: 'River Lab', email: 'account@example.invalid', title: 'Streams & fish',
    date: '2026-12-15', research: { start_year: 2011, end_year: 2012, variables: 'Oxygen' },
    comments: ['not for export'], thumbnail_link: '/uploads/test', files: [{ filename: 'site.csv' }],
};

beforeEach(() => api.get.mockReset());

test('a map selection writes only an id and navigation flags and supports back and forward', async () => {
    api.get.mockResolvedValue({ data: record });
    const history = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Open entry' }));
    const project = await screen.findByRole('button', { name: record.title });
    expect(history.location).toMatchObject({ pathname: '/projects/42', state: { fromMap: true, editLocation: false } });
    expect(JSON.stringify(history.location)).not.toContain(record.title);
    expect(api.get).toHaveBeenCalledWith('/card/42', expect.objectContaining({ signal: expect.anything() }));
    fireEvent.click(project);
    expect(history.location.pathname).toBe('/');
    act(() => history.goForward());
    expect(await screen.findByText(record.title)).toBeVisible();
    expect(api.get).toHaveBeenCalledTimes(2);
});

test('a direct link without a prior Atlas page closes to the map', async () => {
    api.get.mockResolvedValue({ data: record });
    const history = mount('/projects/42');
    fireEvent.click(await screen.findByText(record.title));
    expect(history.location.pathname).toBe('/');
    expect(history.length).toBe(1);
});

test.each([403, 404])('an unavailable project shares the same message for status %s', async status => {
    api.get.mockRejectedValue({ response: { status, data: record } });
    const history = mount('/projects/42');
    expect(await screen.findByRole('heading', { name: 'Project unavailable' })).toBeVisible();
    expect(screen.queryByText(record.title)).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(history.location.state).toEqual({ projectPath: '/projects/42' });
});

test('retry keeps the project ID and ignores a late response after navigation', async () => {
    let resolveOld;
    api.get.mockRejectedValueOnce({ response: { status: 503 } })
        .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
        .mockResolvedValueOnce({ data: { ...record, cardID: 43, title: 'Other study' } });
    const history = mount('/projects/42');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    act(() => history.push('/projects/43'));
    await act(async () => resolveOld({ data: record }));
    expect(await screen.findByText('Other study')).toBeVisible();
    expect(screen.queryByText(record.title)).toBeNull();
});

test('non-numeric links are rejected before fetching', async () => {
    mount('/projects/bad-id');
    expect(await screen.findByRole('heading', { name: 'Project unavailable' })).toBeVisible();
    expect(api.get).not.toHaveBeenCalled();
    expect(projectPath(0)).toBe('');
    expect(projectPath('42?user=someone')).toBe('');
});

test('citations and exports identify the entry independently of the research years and account', () => {
    const citation = citationFor(record, 'APA');
    expect(citation).toContain('River Lab. (2026). Streams & fish');
    expect(citation).toContain('/projects/42');
    expect(citationFor(record, 'BibTeX')).toContain('Streams \\& fish');
    expect(citationFor({ ...record, date: null }, 'APA')).toContain('(n.d.)');
    expect(doiLink('https://doi.org/10.1234/site#a')).toBe('https://doi.org/10.1234/site%23a');
    expect(doiLink('javascript:void(0)')).toBe('');
    const metadata = projectMetadata(record);
    expect(metadata.research).toEqual(record.research);
    expect(JSON.stringify(metadata)).not.toMatch(/account@example|site.csv|not for export|uploads/);
});
