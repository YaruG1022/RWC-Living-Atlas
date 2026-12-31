import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import ResearchTimeline from './ResearchTimeline';

const domain = { min: 2019, max: 2022 };
const counts = { total: 5, ongoing: 2, completed: 1, undated: 2 };
const year = n => ({ from: n, to: n, includeUndated: false });
const button = name => screen.getByRole('button', { name });
const input = name => screen.getByRole('spinbutton', { name });
const slider = name => screen.getByRole('slider', { name });
const tick = (ms = 1100) => act(() => { jest.advanceTimersByTime(ms); });

function Harness({ report, initial = null, ...overrides }) {
    const [expanded, setExpanded] = useState(true);
    const [selection, setSelection] = useState(initial);
    return <ResearchTimeline domain={domain} counts={counts}
        expanded={expanded} onExpandedChange={setExpanded} value={selection}
        onChange={next => { report(next); setSelection(next); }} {...overrides} />;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete window.atlasMapInstance;
});

test('mounts in the map, shows status totals and preserves the selected years on collapse', () => {
    render(<div className="AtlasMap" data-testid="atlas-host" />);
    const host = screen.getByTestId('atlas-host');
    window.atlasMapInstance = { getContainer: () => host };
    render(<Harness initial={{ ...year(2020), to: 2021 }} report={jest.fn()} />);
    const toggle = within(host).getByRole('button', { name: 'Research timeline' });
    expect(toggle).toHaveAttribute('data-onboarding-target', 'map-research-timeline');
    expect(screen.getByRole('status')).toHaveTextContent('5 projects 2 ongoing 1 completed');
    fireEvent.keyDown(input('From'), { key: 'Escape' });
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('2020–2021');
    fireEvent.click(toggle);
    expect(input('From')).toHaveValue(2020);
    expect(input('To')).toHaveValue(2021);
});

test('sliders and exact years stay inclusive and ordered, undated studies can be added back, Reset clears the filter', () => {
    const report = jest.fn();
    render(<Harness report={report} />);
    fireEvent.change(slider('Start year'), { target: { value: '2020' } });
    expect(report).toHaveBeenLastCalledWith({ ...year(2020), to: 2022 });
    fireEvent.change(input('To'), { target: { value: '2021' } });
    expect(slider('End year')).toHaveValue('2021');
    fireEvent.change(input('From'), { target: { value: '2022' } });
    fireEvent.blur(input('From'));
    expect(input('From')).toHaveValue(2020);
    fireEvent.change(slider('End year'), { target: { value: '2019' } });
    expect(report).toHaveBeenLastCalledWith(year(2020));
    fireEvent.click(screen.getByRole('checkbox', { name: /Include undated/ }));
    expect(report).toHaveBeenLastCalledWith({ ...year(2020), includeUndated: true });
    fireEvent.click(button('Reset timeline'));
    expect(report).toHaveBeenLastCalledWith(null);
    expect(input('From')).toHaveValue(domain.min);
    expect(input('To')).toHaveValue(domain.max);
});

test('a drag can separate coincident handles in either direction', () => {
    const report = jest.fn();
    render(<Harness initial={year(2020)} report={report} />);
    const track = screen.getByRole('group', { name: 'Research year range' });
    track.setPointerCapture = jest.fn();
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 10, width: 300 });
    function pointer(type, clientX) {
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
        Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
        fireEvent(track, event);
    }
    pointer('pointerdown', 110);
    pointer('pointermove', -10);
    expect(report).toHaveBeenLastCalledWith({ ...year(2019), to: 2020 });
    pointer('pointermove', 110);
    pointer('lostpointercapture', 110);
    pointer('pointerdown', 110);
    pointer('pointermove', 330);
    expect(report).toHaveBeenLastCalledWith({ ...year(2020), to: 2022 });
    pointer('lostpointercapture', 330);
    pointer('pointermove', 20);
    expect(report).toHaveBeenCalledTimes(3);
});

test('play starts at the selected year, pauses and stops on the last year, replay starts from the full domain', () => {
    const report = jest.fn();
    render(<Harness initial={{ ...year(2020), to: 2022 }} report={report} />);
    fireEvent.click(button('Play'));
    expect(report).toHaveBeenLastCalledWith(year(2020));
    tick();
    expect(report).toHaveBeenLastCalledWith(year(2021));
    fireEvent.click(button('Pause'));
    tick(5000);
    expect(report).toHaveBeenCalledTimes(2);
    fireEvent.click(button('Play'));
    tick();
    expect(report).toHaveBeenLastCalledWith(year(2022));
    expect(button('Replay')).toBeEnabled();
    fireEvent.click(button('Replay'));
    expect(report).toHaveBeenLastCalledWith(year(2019));
});

test.each([{ hidden: true }, { expanded: false }, { value: null }, { domain: null }])(
    'an external change stops playback without a late frame (%j)', change => {
        const report = jest.fn();
        const { rerender } = render(<Harness report={report} />);
        fireEvent.click(button('Play'));
        expect(report).toHaveBeenLastCalledWith(year(2019));
        rerender(<Harness report={report} {...change} />);
        tick(5000);
        expect(report).toHaveBeenCalledTimes(1);
    }
);

test('one year and no research dates do not start timers or use posting years', () => {
    const report = jest.fn();
    const { rerender } = render(<Harness report={report} domain={{ min: 2020, max: 2020 }} />);
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(report).toHaveBeenCalledWith(year(2020));
    rerender(<Harness report={report} domain={null} />);
    expect(screen.getByText(/No research years recorded/)).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(report).toHaveBeenLastCalledWith({ ...year(2020), includeUndated: true });
    fireEvent.click(button('Reset timeline'));
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(report).toHaveBeenLastCalledWith(null);
});
