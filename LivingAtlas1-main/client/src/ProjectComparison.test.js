import React, { useState } from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import Modal from 'react-modal';
import ProjectComparison from './ProjectComparison';
import { downloadComparison } from './comparisonExport';
import { fetchComparison, loadComparisons, saveComparison, removeComparison } from './comparisonStore';

jest.mock('./comparisonStore');
jest.mock('./comparisonExport', () => ({ ...jest.requireActual('./comparisonExport'), downloadComparison: jest.fn() }));
jest.mock('./ComparisonMap', () => ({ onBack }) => <button onClick={onBack}>Return to table</button>);

const cards = ['Salmon', 'Trout', 'Wetlands', 'Glaciers', 'Forest'].map((title, index) => ({
    title, org: 'River Lab', cardID: index + 1, research: { start_year: 2010 + index },
}));
const member = 'research@example.invalid';
const sets = [{ id: 'one', projectIds: [1, 2] }];
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const check = name => fireEvent.click(screen.getByRole('checkbox', { name }));
const open = () => screen.findByRole('table', { name: 'Research fields by project' });
function Picker(props) {
    const [map, setMap] = useState(false);
    return <ProjectComparison cards={cards} mapOpen={map} onMapChange={setMap} onDone={jest.fn()} {...props} />;
}

beforeEach(() => {
    jest.resetAllMocks();
    Modal.setAppElement(document.createElement('div'));
    fetchComparison.mockImplementation(async ids => ({ cards: ids.map(id => cards[id - 1]), unavailableIds: [] }));
    loadComparisons.mockResolvedValue(sets);
    saveComparison.mockResolvedValue(sets);
    removeComparison.mockResolvedValue([]);
});

test('keeps selected IDs across filters, caps at four and exports the current differences after a fresh read', async () => {
    const { rerender } = render(<Picker cards={cards.slice(0, 1)} />);
    check('Salmon');
    expect(screen.getByRole('button', { name: 'Compare' })).toBeDisabled();
    rerender(<Picker cards={cards.slice(1)} />);
    check('Trout');
    check('Wetlands');
    check('Glaciers');
    expect(screen.getByRole('checkbox', { name: 'Forest' })).toBeDisabled();
    click('Compare 4');
    const table = await open();
    expect(within(table).getAllByRole('columnheader')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(fetchComparison).toHaveBeenCalledWith([1, 2, 3, 4], expect.any(AbortSignal));
    check('Differences only');
    expect(within(table).queryByText('Organization')).toBeNull();
    const updated = [{ ...cards[0], org: 'Changed' }, ...cards.slice(1, 4)];
    fetchComparison.mockResolvedValueOnce({ cards: updated, unavailableIds: [] });
    click('Export CSV');
    await waitFor(() => expect(downloadComparison).toHaveBeenCalledWith(updated, true));
    expect(fetchComparison).toHaveBeenCalledTimes(2);
    click('View on map');
    fireEvent.click(await screen.findByRole('button', { name: 'Return to table' }));
    await open();
    expect(fetchComparison).toHaveBeenCalledTimes(4);
    expect(screen.getByRole('checkbox', { name: 'Differences only' })).toBeChecked();
});

test('save and reopen use IDs, removing a saved set needs confirmation', async () => {
    render(<Picker email={member} />);
    check('Salmon');
    check('Trout');
    click('Compare 2');
    await open();
    click('Save');
    expect(await screen.findByText('Saved to your account')).toBeVisible();
    expect(saveComparison).toHaveBeenCalledWith(member, [1, 2]);
    click('Edit selection');
    click('Saved');
    fireEvent.click(await screen.findByRole('button', { name: /2 projects/ }));
    await open();
    expect(fetchComparison).toHaveBeenCalledTimes(3);
    click('Edit selection');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(removeComparison).not.toHaveBeenCalled();
    click('Yes, remove');
    expect(await screen.findByText(/No saved comparisons/)).toBeVisible();
    expect(removeComparison).toHaveBeenCalledWith(member, 'one');
});

test.each(['Export CSV', 'View on map', 'Save'])('a revoked project stops %s and is dropped from the current selection', async action => {
    const reload = jest.fn();
    render(<Picker email={member} onRetry={reload} />);
    check('Salmon');
    check('Trout');
    click('Compare 2');
    await open();
    fetchComparison.mockResolvedValueOnce({ cards: [cards[0]], unavailableIds: [2] });
    click(action);
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer available');
    expect(screen.queryByRole('table')).toBeNull();
    expect(downloadComparison).not.toHaveBeenCalled();
    expect(saveComparison).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
    click('Edit selection');
    expect(screen.getByRole('checkbox', { name: 'Trout' })).not.toBeChecked();
});

test('a failed request offers a retry without reusing project details', async () => {
    fetchComparison.mockRejectedValueOnce(new Error('offline'));
    render(<Picker />);
    check('Salmon');
    check('Trout');
    click('Compare 2');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open');
    click('Reload projects');
    expect(await open()).toBeVisible();
});
