import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import UserManual from './UserManual';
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

test('the advanced search example changes only sample filters and explains how access and dates work', () => {
  window.history.replaceState({}, '', '/user-manual?section=toolbar');
  const read = jest.spyOn(api, 'get');
  const save = jest.spyOn(api, 'post');
  render(<UserManual />);
  expect(screen.getByText(/overlap the selected years/)).toBeVisible();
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
  expect(screen.getByText(/limit viewing to yourself and Atlas administrators/)).toBeVisible();
  expect(screen.getByText(/actual study period/)).toBeVisible();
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
    const image = adjust.closest('.lm-gallery-cell').querySelector('img');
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
    expect(screen.getByRole('button', { name: 'Adjust framing for image 2' }).closest('.lm-gallery-cell').querySelector('img'))
      .toHaveStyle({ objectFit: 'cover' });
    expect(save).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    root.remove();
  }
});
