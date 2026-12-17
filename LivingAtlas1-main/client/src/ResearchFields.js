import React, { forwardRef, useId, useImperativeHandle, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faFlask } from '@fortawesome/free-solid-svg-icons';
import { DATA_AVAILABILITY, PROJECT_STATUSES, researchDraft, researchErrors } from './projectResearch';
import './ResearchFields.css';

const ResearchFields = forwardRef(function ResearchFields({ value, onChange, disabled, onboardingTarget }, ref) {
    const prefix = useId();
    const panel = useRef(null);
    const [touched, setTouched] = useState({});
    const errors = researchErrors(value);
    const count = Object.keys(researchDraft(value)).length;

    useImperativeHandle(ref, () => ({
        focusError() {
            const first = Object.keys(errors)[0];
            if (!first) return;
            setTouched(errors);
            panel.current.open = true;
            panel.current.querySelector('[name="research.' + first + '"]')?.focus();
        },
    }));

    function field(name, label, { options, placeholder, year, multiline, wide } = {}) {
        const id = prefix + '-' + name;
        const error = touched[name] && errors[name];
        const props = {
            id,
            name: 'research.' + name,
            value: value?.[name] ?? '',
            disabled,
            'aria-invalid': error ? true : undefined,
            'aria-describedby': error ? id + '-error' : undefined,
            onChange: event => onChange({ ...value, [name]: event.target.value }),
            onBlur: () => setTouched(prev => ({ ...prev, [name]: true })),
        };
        return (
            <div className={wide ? 'research-field research-field--wide' : 'research-field'}>
                <label htmlFor={id}>{label}</label>
                {options ? (
                    <select {...props}>
                        <option value="">Not specified</option>
                        {options.map(option => <option key={option} value={option}>{option}</option>)}
                    </select>
                ) : multiline ? (
                    <textarea {...props} rows={2} placeholder={placeholder} />
                ) : (
                    <input {...props} type="text" inputMode={year ? 'numeric' : undefined} placeholder={placeholder} />
                )}
                {error && <span className="research-field-error" id={id + '-error'} role="alert">{error}</span>}
            </div>
        );
    }

    return (
        <details className="research-fields" ref={panel} data-onboarding-target={onboardingTarget}>
            <summary>
                <FontAwesomeIcon icon={faFlask} aria-hidden="true" />
                <span>
                    <strong>Research details</strong>
                    <small>{count ? count + (count === 1 ? ' field added' : ' fields added') : 'Optional study period, team, methods and data'}</small>
                </span>
                <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" />
            </summary>
            <fieldset>
                <legend>Study period and team</legend>
                <div className="research-fields-hint">Use the years of the study. The project posting date is recorded separately.</div>
                <div className="research-grid">
                    {field('start_year', 'Start year', { year: true, placeholder: '2019' })}
                    {field('end_year', 'End year', { year: true, placeholder: 'Leave blank if ongoing' })}
                    {field('status', 'Project status', { options: PROJECT_STATUSES })}
                    {field('study_area', 'Study area', { placeholder: 'Yakima River Basin' })}
                    {field('principal_investigator', 'Principal investigator')}
                    {field('team', 'Research team', { placeholder: 'Names or collaborators' })}
                </div>
            </fieldset>
            <fieldset>
                <legend>Research design</legend>
                <div className="research-grid">
                    {field('questions', 'Research questions', { multiline: true, wide: true })}
                    {field('methodology', 'Methodology', { multiline: true, wide: true, placeholder: 'Field surveys, remote sensing or other methods' })}
                    {field('variables', 'Study variables', { placeholder: 'Water temperature, pH' })}
                    {field('sampling_frequency', 'Sampling frequency', { placeholder: 'Weekly' })}
                </div>
            </fieldset>
            <fieldset>
                <legend>Data and publications</legend>
                <div className="research-grid">
                    {field('data_availability', 'Data availability', { options: DATA_AVAILABILITY })}
                    {field('data_license', 'Data license', { placeholder: 'CC BY 4.0' })}
                    {field('datasets', 'Datasets', { multiline: true, wide: true, placeholder: 'Dataset names or links, one per line' })}
                    {field('publications', 'Publications', { multiline: true, wide: true, placeholder: 'Citations or links, one per line' })}
                    {field('doi', 'Digital object identifier (DOI)', { wide: true, placeholder: '10.1234/example or https://doi.org/10.1234/example' })}
                </div>
            </fieldset>
        </details>
    );
});

export default ResearchFields;
