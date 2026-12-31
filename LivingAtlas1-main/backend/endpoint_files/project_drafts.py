"""Private, versioned drafts for the create-project form."""

import json
import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import StrictBool, StrictFloat, StrictInt, StrictStr, conint, validator

from endpoint_files.workspace import Action, _private_response, _workspace
from project_research import _FIELDS, _YEARS
from sessions import bearer_token


router = APIRouter(prefix="/workspace/drafts", dependencies=[Depends(_private_response)])
_CONFLICT = "This draft has changed or was removed. Reopen it from My Workspace or save a new copy."


# Drafts permit unfinished input (for example a partial year or latitude).
# Only admit the editor's portable fields, never identity, file objects or layer data.
class ProjectFields(Action):
    name: StrictStr = ""
    contact_email: StrictStr = ""
    title: StrictStr = ""
    category: StrictStr = ""
    description: StrictStr = ""
    funding: StrictStr = ""
    org: StrictStr = ""
    link: StrictStr = ""
    tags: StrictStr = ""
    latitude: StrictStr = ""
    longitude: StrictStr = ""
    is_public: StrictBool = True
    team_only: StrictBool = False

    @validator("team_only")
    def visibility(cls, value, values):
        if value and values.get("is_public"):
            raise ValueError("Team projects cannot be public.")
        return value

    @validator("description")
    def portable_description(cls, value):
        if re.search(r"""(?:href|src)\s*=\s*["']?\s*(?:#pending-file-|blob:|data:|file:)""", value, re.I):
            raise ValueError("Remove temporary file references from your description.")
        return value


class Link(Action):
    url: StrictStr = ""
    text: StrictStr = ""

    @validator("url")
    def portable_link(cls, value):
        if re.match(r"\s*(?:#pending-file-|blob:|data:|file:)", value, re.I):
            raise ValueError("Remove temporary file links.")
        return value


class Coordinate(Action):
    lat: StrictFloat | StrictInt
    lng: StrictFloat | StrictInt


class Marker(Coordinate):
    icon: StrictStr | None = None
    color: StrictStr | None = None
    opacity: StrictFloat | StrictInt | None = None


class Vertex(Coordinate):
    ring: StrictInt | None = None
    fillColor: StrictStr | None = None
    fillOpacity: StrictFloat | StrictInt | None = None
    lineStyle: StrictStr | None = None


class Layer(Action):
    service_key: StrictStr
    display_name: StrictStr
    layer_id: StrictInt | StrictStr | None = None
    sublayer_index: StrictInt | None = None
    item_type: StrictStr | None = None
    state_code: StrictStr | None = None
    folder_name: StrictStr | None = None


class DraftPayload(Action):
    formData: ProjectFields
    research: dict[StrictStr, StrictStr | StrictInt] = {}
    tagInput: StrictStr = ""
    links: list[Link] = [Link()]
    locationType: Literal["point", "polygon", "image"] = "point"
    polygonFillColor: StrictStr = "#0077c0"
    polygonLineStyle: StrictStr = "solid"
    multiPoints: list[Marker] = []
    polygonVertices: list[Vertex] = []
    arcgis: list[Layer] = []
    custom: list[Layer] = []
    needsFiles: StrictBool = False

    @validator("research")
    def valid_fields(cls, value):
        if value.keys() - _FIELDS or any(k not in _YEARS and type(v) is int for k, v in value.items()):
            raise ValueError("Invalid draft research details.")
        return value

    @validator("links")
    def nonempty_links(cls, value):
        return value or [Link()]


class SaveDraft(Action):
    version: conint(strict=True, ge=0, lt=2**31 - 1)
    payload: DraftPayload

    @validator("payload", pre=True)
    def check_size(cls, value):
        # Reject non-finite numbers, invalid Unicode and NUL before writing JSONB.
        data = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        if len(data) > 1_000_000 or b"\\u0000" in data:
            raise ValueError("Invalid draft or draft larger than 1 MB.")
        return value


def _details(row):
    draft_id, version, updated, payload = row
    return {"id": draft_id, "version": version, "updated_at": updated, "payload": payload,
            "title": payload["formData"]["title"], "needsFiles": payload["needsFiles"]}


@router.get("")
def list_drafts(token: str = Depends(bearer_token)):
    with _workspace(token) as (cursor, account):
        cursor.execute("""
            SELECT id, version, updated_at, payload #>> '{formData,title}', payload -> 'needsFiles'
            FROM project_drafts WHERE user_id = %s ORDER BY updated_at DESC, id
        """, (account[0],))
        return {"drafts": [
            {"id": draft_id, "version": version, "updated_at": updated, "title": title, "needsFiles": files}
            for draft_id, version, updated, title, files in cursor.fetchall()
        ]}


@router.get("/{draft_id}")
def load_draft(draft_id: UUID, token: str = Depends(bearer_token)):
    with _workspace(token) as (cursor, account):
        cursor.execute("""
            SELECT id, version, updated_at, payload FROM project_drafts
            WHERE user_id = %s AND id = %s
        """, (account[0], str(draft_id)))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(404, "Draft unavailable.")
        return {"draft": _details(row)}


@router.put("/{draft_id}")
def save_draft(draft_id: UUID, body: SaveDraft, token: str = Depends(bearer_token)):
    with _workspace(token, write=True) as (cursor, account):
        payload = body.payload.json(exclude_none=True)
        if body.version == 0:
            cursor.execute("""
                INSERT INTO project_drafts (user_id, id, payload) VALUES (%s, %s, %s)
                ON CONFLICT (user_id, id) DO NOTHING
                RETURNING id, version, updated_at, payload
            """, (account[0], str(draft_id), payload))
        else:
            cursor.execute("""
                UPDATE project_drafts
                SET payload = %s, version = version + 1, updated_at = statement_timestamp()
                WHERE user_id = %s AND id = %s AND version = %s
                RETURNING id, version, updated_at, payload
            """, (payload, account[0], str(draft_id), body.version))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(409, _CONFLICT)
        return {"draft": _details(row)}


def consume_draft(cursor, user_id, draft_id, draft_version):
    """Also called inside the card creation transaction so failed uploads roll back."""
    cursor.execute("""
        DELETE FROM project_drafts WHERE user_id = %s AND id = %s AND version = %s
        RETURNING id
    """, (user_id, str(draft_id), draft_version))
    if not cursor.fetchone():
        raise HTTPException(409, _CONFLICT)


@router.delete("/{draft_id}")
def delete_draft(draft_id: UUID, version: int = Query(..., ge=1, lt=2**31), token: str = Depends(bearer_token)):
    with _workspace(token, write=True) as (cursor, account):
        consume_draft(cursor, account[0], draft_id, version)
        return {"deleted": True}
