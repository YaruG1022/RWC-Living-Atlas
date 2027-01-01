import React from 'react';
import { render, screen, within } from '@testing-library/react';
import Modal from 'react-modal';
import ChangelogModal from './ChangelogModal';
import ChangelogHistory from './ChangelogHistory';
import { guiReleases } from './latestGuiUpdates';

test('dialog and history display the same categorized release with earlier history preserved', () => {
    const appRoot = document.createElement('div');
    document.body.appendChild(appRoot);
    Modal.setAppElement(appRoot);
    const { unmount } = render(<ChangelogModal isOpen onClose={() => {}} />, { container: appRoot });
    const sections = screen.getAllByRole('group');
    const releaseSection = date => sections.find(section => within(section).queryByText(`Update Date: ${date}`));
    expect(guiReleases.slice(0, 14).map(release => release.date)).toEqual(['12/31/2026', '12/25/2026', '12/16/2026', '12/15/2026', '12/12/2026', '12/4/2026', '11/25/2026', '11/24/2026', '11/21/2026', '11/14/2026', '11/6/2026', '10/26/2026', '10/24/2026', '10/18/2026']);
    const onlineStatusDates = guiReleases.filter(release =>
        release.groups.some(group => group.items.some(item => item.startsWith('Use Online status in More filters')))
    ).map(release => release.date);
    expect(onlineStatusDates).toEqual(['11/21/2026']);
    const december12 = releaseSection('12/12/2026');
    const december15 = releaseSection('12/15/2026');
    const december16 = releaseSection('12/16/2026');
    for (const date of ['12/15/2026', '12/16/2026']) {
        expect(guiReleases.filter(entry => entry.date === date)).toHaveLength(1);
    }
    expect(within(december15).getByText(/15 optional fields/)).toBeInTheDocument();
    expect(within(december16).getByText(/On that project, choose Following/)).toBeInTheDocument();
    const migration = within(december16).getByRole('heading', { name: 'Azure to AWS Migration Preparation' });
    expect(migration.nextElementSibling.children).toHaveLength(1);
    expect(migration.nextElementSibling).toHaveTextContent(/No live data moved/);
    const december31 = releaseSection('12/31/2026');
    expect(december31.open).toBe(true);
    const december25 = releaseSection('12/25/2026');
    expect(december25.open).toBe(false);
    const decemberGroups = [
        ['12/31/2026', ['Project Comparison', 'Research Timeline', 'Research Analytics and Heatmap']],
        ['12/25/2026', ['Project Search by Area', 'Map Marker Clusters', 'Drafts in My Workspace', 'Project Team Roles', 'Team-only Projects']],
    ];
    for (const [date, names] of decemberGroups) {
        for (const name of names) {
            expect(within(releaseSection(date)).getByRole('heading', { name })).toBeInTheDocument();
        }
    }
    expect(december16.open).toBe(false);
    for (const name of ['My Workspace', 'Project Updates and Notifications', 'Research Collaboration', 'Project Gallery']) {
        expect(within(december16).getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(december15.open).toBe(false);
    expect(december12.open).toBe(false);
    for (const name of ['Advanced Project Search', 'Research Details', 'Project Links and Citations', 'Administrator Access to Private Projects']) {
        expect(within(december15).getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(within(december12).getByText(/Owner access to all nine Living Atlas resources in Azure/)).toBeInTheDocument();
    expect(screen.getByText('Update Date: 12/16/2026')).toBeInTheDocument();
    const currentGroups = [
        'Private Projects', 'Project Drafts', 'Project Search and Previews',
        'Project Comments', 'Account Suspension', 'Profile and Favorites Privacy', 'Project Form and Tags',
        'Azure Resource Management',
    ];
    for (const name of currentGroups) {
        expect(within(december12).getByRole('heading', { name })).toBeInTheDocument();
    }
    const november21 = releaseSection('11/21/2026');
    expect(within(november21).getByRole('heading', { name: 'Email Two-Factor Authentication' })).toBeInTheDocument();
    expect(within(november21).getByRole('heading', { name: 'Project Deletion' })).toBeInTheDocument();
    expect(within(november21).getByRole('heading', { name: 'AI Description Drafts' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'AI Description Drafts', exact: true })).toHaveLength(1);
    expect(screen.queryByText('Update Date: 11/16/2026')).not.toBeInTheDocument();
    expect(releaseSection('9/27/2026').open).toBe(false);
    for (const [index, release] of guiReleases.entries()) {
        const section = releaseSection(release.date);
        expect(section.open).toBe(index === 0);
        for (const group of release.groups) {
            expect(within(section).getByText(group.title)).toBeInTheDocument();
            for (const item of group.items) expect(within(section).getByText(item)).toBeInTheDocument();
        }
    }
    expect(screen.queryByText('Update Date: 11/11/2026')).not.toBeInTheDocument();
    expect(screen.queryByText('Update Date: 10/25/2026')).not.toBeInTheDocument();
    const modalDates = screen.getAllByRole('heading', { name: /^Update Date:/ }).slice(0, guiReleases.length).map(heading => heading.textContent);
    unmount();
    appRoot.remove();
    render(<ChangelogHistory />);
    expect(screen.getAllByRole('heading', { name: 'Azure to AWS Migration Preparation' })).toHaveLength(1);
    expect(screen.getByText(/No live data moved/)).toBeVisible();
    const historyHeadings = screen.getAllByRole('heading');
    for (const [date, names] of decemberGroups) {
        for (const name of names) {
            const index = historyHeadings.findIndex(item => item.textContent === name);
            expect(index).toBeGreaterThan(0);
            expect(historyHeadings.slice(0, index).findLast(item => item.textContent.startsWith('Update Date:')))
                .toHaveTextContent('Update Date: ' + date);
        }
    }
    expect(screen.getByText('Update Date: 12/16/2026')).toBeInTheDocument();
    for (const name of currentGroups) {
        expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    for (const title of ['Email Two-Factor Authentication', 'User Management Online Status', 'Project Deletion', 'AI Description Drafts']) {
        const heading = screen.getByRole('heading', { name: title, exact: true });
        const releaseHeading = historyHeadings.slice(0, historyHeadings.indexOf(heading))
            .findLast(item => item.textContent.startsWith('Update Date:'));
        expect(releaseHeading).toHaveTextContent('Update Date: 11/21/2026');
    }
    expect(screen.queryByText('Update Date: 11/16/2026')).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: /^Update Date:/ }).slice(0, guiReleases.length).map(heading => heading.textContent)).toEqual(modalDates);
    expect(screen.getByText('Update Date: 9/27/2026')).toBeTruthy();
    for (const release of guiReleases) {
        for (const group of release.groups) {
            for (const item of group.items) expect(screen.getByText(item)).toBeTruthy();
        }
    }
    expect(screen.queryByText('Update Date: 11/11/2026')).not.toBeInTheDocument();
    expect(screen.queryByText('Update Date: 10/25/2026')).not.toBeInTheDocument();
});
