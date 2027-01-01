import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import UserManual from './UserManual';
import GeneralOnboarding from './OnboardingGeneral';
import LearnMoreOnboarding, { LEARN_MORE_EDIT_MODE_STEP } from './OnboardingLearnMore';
import Modal from 'react-modal';
import api from './api';

beforeEach(() => {
  window.history.replaceState({}, '', '/user-manual');
  jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

test('manual navigation renders each guide without broken gallery callbacks', () => {
  render(<UserManual />);
  const sections = ['Navigation & Preferences', 'Login, Registration & Passwords', 'Profile & Administration', 'Tutorials & Updates', 'Feature Search Panel', 'Atlas Helper', 'Projects', 'Project Panel Toolbar', 'Project Detail View', 'Project Creation Form', 'ArcGIS Picker Modal', 'ArcGIS Upload Panel', 'Custom Layers Panel', 'Service / Layer Info Modal', 'Basemap Panel', 'Watershed Panel', 'Map Controls', 'Add Points / Coordinates', 'Polygon Tools', 'Add PNG'];
  for (const name of sections) {
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name, exact: true }));
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(0);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Project Detail View', exact: true }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Open image 1' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Move image 1 later' }));
});

test.each([
  ['navigation', 'Navigation & Preferences'],
  ['accounts', 'Login, Registration & Passwords'],
  ['profile-admin', 'Profile & Administration'],
  ['tutorials-updates', 'Tutorials & Updates'],
])('opens the supplemental chapter from its shareable URL: %s', (id, heading) => {
  window.history.replaceState({}, '', `/user-manual?section=${id}`);
  render(<UserManual />);
  expect(screen.getByRole('heading', { level: 2, name: heading })).toBeInTheDocument();
  expect(within(screen.getByRole('navigation')).getByRole('button', { name: heading }))
    .toHaveClass('active');
  expect(screen.queryByRole('heading', { name: 'Welcome to the User Manual' })).not.toBeInTheDocument();
});

test('unknown chapter URLs fall back to the overview and keep navigation usable', () => {
  window.history.replaceState({}, '', '/user-manual?section=unknown-chapter');
  render(<UserManual />);
  expect(screen.getByRole('heading', { name: 'Welcome to the User Manual' })).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Navigation & Preferences' }));
  expect(screen.getByRole('link', { name: 'Project Creation Form' }))
    .toHaveAttribute('href', '/user-manual?section=add-card');
});

test('the app tour skips hidden links and keeps the current workspace step across screen sizes', () => {
  const { container } = render(<nav className="navbar">
    <a href="/update-history" data-onboarding-target="navbar-updates-link">Updates</a>
    <a href="/workspace" data-onboarding-target="workspace-link">Workspace</a>
    <a href="/workspace?tab=notifications" data-onboarding-target="workspace-inbox">Notifications</a>
  </nav>);
  const links = container.querySelectorAll('a');
  let compact = true;
  links.forEach((link, i) => {
    link.scrollIntoView = jest.fn();
    link.getClientRects = () => compact && i === 0 ? [] : [link.getBoundingClientRect()];
  });
  render(<GeneralOnboarding isOpen />);
  expect(screen.getByRole('heading', { name: 'My Workspace' })).toBeVisible();
  expect(screen.getByText('Step 1 of 2')).toBeVisible();
  compact = false;
  fireEvent.resize(window);
  expect(screen.getByText('Step 2 of 3')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Project Notifications' })).toBeVisible();
  expect(screen.getByText(/sidebar bell for app updates/)).toBeVisible();
});

test.each([320, 670, 1180])('tour controls fit a %i px viewport', width => {
  const original = window.innerWidth;
  try {
    window.innerWidth = width;
    render(<nav className="navbar" data-onboarding-target="navbar-root" />);
    const navbar = screen.getByRole('navigation');
    navbar.scrollIntoView = jest.fn();
    navbar.getBoundingClientRect = () => ({ top: 0, left: 0, right: width, bottom: 48, width, height: 48 });
    navbar.getClientRects = () => [navbar.getBoundingClientRect()];
    render(<GeneralOnboarding isOpen />);
    const { style } = screen.getByRole('heading', { name: 'Top Navbar' }).parentElement;
    expect(parseFloat(style.left)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(style.left) + parseFloat(style.width)).toBeLessThanOrEqual(width - 12);
  } finally {
    window.innerWidth = original;
  }
});

test('the project tour offers collaboration guidance only when its controls are present', () => {
  const props = { isOpen: true, isModalOpen: true, canEdit: false };
  const { rerender } = render(<LearnMoreOnboarding {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Text and Data Area' })).toBeVisible();
  rerender(<LearnMoreOnboarding {...props} isOpen={false} />);
  render(<button data-onboarding-target="project-community">Follow</button>);
  screen.getByRole('button', { name: 'Follow' }).scrollIntoView = jest.fn();
  rerender(<LearnMoreOnboarding {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Follow or collaborate' })).toBeVisible();
  for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('button', { name: 'Finish' })).toBeEnabled();
});

test('skipping the team step on a private project keeps the edit preview in sync', () => {
  const step = jest.fn();
  render(<LearnMoreOnboarding isOpen isModalOpen canEdit onStepChange={step} />);
  for (let i = 0; i < 4; i += 1) fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Edit Mode - Enter' })).toBeVisible();
  expect(step).toHaveBeenLastCalledWith(LEARN_MORE_EDIT_MODE_STEP - 1);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(step).toHaveBeenLastCalledWith(LEARN_MORE_EDIT_MODE_STEP);
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(step).toHaveBeenLastCalledWith(LEARN_MORE_EDIT_MODE_STEP - 1);
});

test('workspace and project guides explain activity, research access and visibility changes', () => {
  window.history.replaceState({}, '', '/user-manual?section=navigation');
  render(<UserManual />);
  expect(screen.getByRole('heading', { name: 'My Workspace' })).toBeVisible();
  expect(screen.getByText(/last 12 distinct projects/)).toBeVisible();
  expect(screen.getByText(/100 notifications/)).toBeVisible();
  expect(screen.getByText(/Updates and User Manual in the avatar menu/)).toBeVisible();
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Project Detail View' }));
  expect(screen.getByText(/choose Unfollow/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Manage team' })).toBeDisabled();
  expect(screen.getByText(/15 research fields/)).toBeVisible();
  expect(screen.getByText(/A Project editor can also choose Edit project details/)).toBeVisible();
  expect(screen.getByText(/Reload latest/)).toBeVisible();
  expect(screen.getByText(/Saving as Private ends all follows/)).toBeVisible();
});

test('project comparison guide explains selection, export and access checks', () => {
  window.history.replaceState({}, '', '/user-manual?section=card-container');
  render(<UserManual />);
  expect(screen.getByText(/check two to four studies/)).toBeVisible();
  expect(screen.getByText(/Export CSV downloads the displayed fields/)).toBeVisible();
  expect(screen.getByText(/Sets store project numbers only/)).toBeVisible();
});

test('map guide explains the timeline, density and access-limited statistics', () => {
  window.history.replaceState({}, '', '/user-manual?section=map-controls');
  render(<UserManual />);
  expect(screen.getByText(/Card posting dates are never used/)).toBeVisible();
  expect(screen.getByText(/Totals cover only projects you can access/)).toBeVisible();
  expect(screen.getByText(/counts once in each/)).toBeVisible();
  expect(screen.getByText(/one unit of weight/)).toBeVisible();
});

test('the advanced search example changes only sample filters and explains how access and dates work', () => {
  window.history.replaceState({}, '', '/user-manual?section=toolbar');
  const read = jest.spyOn(api, 'get');
  const save = jest.spyOn(api, 'post');
  render(<UserManual />);
  expect(screen.getByText(/overlap the selected years/)).toBeVisible();
  expect(screen.getByText(/In View uses your current map area/)).toBeVisible();
  expect(screen.getByText(/two opposite corners/)).toBeVisible();
  expect(screen.getByText(/Fit area returns/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save search' }));
  expect(screen.getByRole('button', { name: 'Saved in this example' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Years · 2019–2024' }));
  fireEvent.click(screen.getByRole('button', { name: 'Filter projects' }));
  expect(screen.getByLabelText('From')).toHaveValue('');
  expect(screen.getByLabelText('Study area')).toHaveValue('Yakima');
  fireEvent.change(screen.getByLabelText('Project status'), { target: { value: 'Ongoing' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(screen.getByRole('button', { name: 'Remove Status · Ongoing' })).toBeVisible();
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Projects' }));
  expect(screen.getByText(/Only the creator and Atlas administrators can view private projects/)).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

test('creation guide lets researchers try study years without changing a project or draft', () => {
  window.history.replaceState({}, '', '/user-manual?section=add-card');
  const save = jest.spyOn(api, 'post');
  const draft = jest.spyOn(Storage.prototype, 'setItem');
  render(<UserManual />);
  expect(screen.getByText(/Choose Private to limit viewing to yourself and administrators/)).toBeVisible();
  expect(screen.getByText(/Choose Team only to include accepted team members/)).toBeVisible();
  expect(screen.getByText(/actual study period/)).toBeVisible();
  expect(screen.getByText(/Open My Workspace → Drafts and select Continue/)).toBeVisible();
  fireEvent.click(screen.getByText('Research details'));
  expect(screen.getByLabelText('Project status')).toHaveValue('Completed');
  const startYear = screen.getByLabelText('Start year');
  expect(startYear).toHaveValue('2019');
  fireEvent.change(startYear, { target: { value: '2020' } });
  expect(startYear).toHaveValue('2020');
  expect(save).not.toHaveBeenCalled();
  expect(draft).not.toHaveBeenCalledWith('livingAtlasProjectDraft.v1', expect.anything());
});

test('manual gallery demonstrates slideshow controls with isolated sample state', () => {
  window.history.replaceState({}, '', '/user-manual?section=detail-view');
  render(<UserManual />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Image layout' }), { target: { value: 'slideshow' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next gallery image' }));
  expect(screen.getByRole('button', { name: 'Show gallery image 2' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByRole('combobox', { name: 'Image layout' }), { target: { value: 'multi' } });
  expect(screen.queryByRole('button', { name: 'Next gallery image' })).not.toBeInTheDocument();
});

test('manual framing can be canceled or applied to one sample without saving real projects', () => {
  window.history.replaceState({}, '', '/user-manual?section=detail-view');
  const root = document.createElement('div');
  document.body.appendChild(root);
  Modal.setAppElement(root);
  const save = jest.spyOn(api, 'post');
  const view = render(<UserManual />, { container: root });
  try {
    const adjust = screen.getByRole('button', { name: 'Adjust framing for image 1' });
    const gallery = screen.getAllByRole('region', { name: 'Project image gallery' })
      .find(area => within(area).queryByRole('combobox', { name: 'Image layout' }));
    const image = within(gallery).getByRole('img', { name: 'Project image 1' });
    fireEvent.click(adjust);
    let dialog = within(screen.getByRole('dialog', { name: 'Adjust image framing' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Show full image' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel', exact: true }));
    expect(image).toHaveStyle({ objectFit: 'cover' });
    fireEvent.click(adjust);
    dialog = within(screen.getByRole('dialog', { name: 'Adjust image framing' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Show full image' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Use framing' }));
    expect(image).toHaveStyle({ objectFit: 'contain' });
    expect(within(gallery).getByRole('img', { name: 'Project image 2' }))
      .toHaveStyle({ objectFit: 'cover' });
    expect(save).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    root.remove();
  }
});
