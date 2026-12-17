"""Optional research fields shared by create and edit requests."""

import json
import re

from fastapi import HTTPException


_CHOICES = {
    "status": {"Planned", "Ongoing", "Completed"},
    "data_availability": {"Open data", "On request", "Restricted", "Not available"},
}
_YEARS = {"start_year", "end_year"}
_FIELDS = _YEARS | _CHOICES.keys() | {
    "principal_investigator", "team", "questions", "methodology", "variables",
    "sampling_frequency", "publications", "data_license", "study_area", "datasets", "doi",
}
_DOI = re.compile(r"(?:https?://(?:dx\.)?doi\.org/)?10\.[0-9]{4,9}/\S+", re.IGNORECASE)


def record_project_edit(cursor, card_id):
    """Count attachment and linked-layer changes, never viewer preferences."""
    cursor.execute("UPDATE Cards SET updated_at = statement_timestamp() WHERE CardID = %s", (card_id,))


def merge_research(raw, previous=None):
    """Omissions preserve saved values. Explicit blanks or null remove them."""
    result = dict(previous or {})
    if raw is None:
        return result
    try:
        fields = json.loads(raw)
    except (ValueError, RecursionError):
        raise HTTPException(422, "Research details must be a JSON object.") from None
    if not isinstance(fields, dict) or fields.keys() - _FIELDS:
        raise HTTPException(422, "Unrecognized research fields.")

    for key, value in fields.items():
        if isinstance(value, str):
            value = value.strip()
        if value is None or value == "":
            result.pop(key, None)
            continue
        if key in _YEARS:
            if type(value) not in (int, str) or not re.fullmatch(r"[1-9][0-9]{3}", str(value)):
                raise HTTPException(422, "Enter a four-digit study year.")
            result[key] = int(value)
            continue
        label = key.replace("_", " ").capitalize()
        if not isinstance(value, str) or re.search(r"[\x00\ud800-\udfff]", value):
            raise HTTPException(422, f"{label} must be plain text.")
        limit = 512 if key == "doi" else 4000
        if len(value) > limit:
            raise HTTPException(422, f"{label} cannot exceed {limit} characters.")
        if key in _CHOICES and value not in _CHOICES[key]:
            raise HTTPException(422, f"Choose a valid {label.lower()}.")
        if key == "doi" and not _DOI.fullmatch(value):
            raise HTTPException(422, "Enter a valid DOI or doi.org link.")
        result[key] = value

    if result.get("start_year", 0) > result.get("end_year", 9999):
        raise HTTPException(422, "The study end year cannot precede the start year.")
    return result
