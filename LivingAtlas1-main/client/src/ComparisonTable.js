import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare } from '@fortawesome/free-solid-svg-icons';
import { projectUrl } from './projectCitation';
import { comparisonRows } from './comparisonExport';
import './ComparisonTable.css';

const colors = ['#126961', '#315a9a', '#a05221', '#7254a0'];

export default function ComparisonTable({ cards, differencesOnly }) {
    const rows = comparisonRows(cards, differencesOnly);
    const differences = rows.filter(row => row.differs).length;
    return <div className="comparison-scroll" role="region" tabIndex={0} aria-label="Scroll comparison table">
        <table className="comparison-table" aria-label="Research fields by project" style={{ '--project-columns': cards.length }}>
            <thead>
                <tr>
                    <th scope="col">Research field
                        <small>{differences} {differences === 1 ? 'difference' : 'differences'}</small>
                    </th>
                    {cards.map((card, index) => {
                        const title = card.title?.trim() || 'Untitled project';
                        return <th key={card.cardID} scope="col" style={{ '--column-accent': colors[index] }}>
                            <div className="comparison-heading">
                                <span aria-hidden="true">{index + 1}</span>
                                <a href={projectUrl(card.cardID)} target="_blank" rel="noopener noreferrer" title={title}>
                                    {title} <FontAwesomeIcon icon={faArrowUpRightFromSquare} aria-hidden="true" />
                                </a>
                            </div>
                        </th>;
                    })}
                </tr>
            </thead>
            <tbody>
                {rows.map(({ label, values, differs }) =>
                    <tr key={label} className={differs ? 'comparison-different' : undefined}>
                        <th scope="row">
                            {label}
                            {differs && <span className="comparison-diff" role="img" aria-label="Different values" title="Different values">≠</span>}
                            {label === 'Publication count' && <small>One entry per line</small>}
                        </th>
                        {values.map((value, index) =>
                            <td key={cards[index].cardID}>{value || <span className="comparison-missing">Not reported</span>}</td>
                        )}
                    </tr>
                )}
                {!rows.length && <tr>
                    <td colSpan={cards.length + 1}><p role="status">No differences in the recorded research fields.</p></td>
                </tr>}
            </tbody>
        </table>
    </div>;
}
