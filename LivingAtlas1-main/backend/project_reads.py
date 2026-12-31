"""Read models for project lists, searches, profiles and maps."""

from contextlib import contextmanager
import logging

from fastapi import HTTPException

from database import get_request_connection, release_request_connection
from project_visibility import team_access_sql
from sessions import require_account


logger = logging.getLogger(__name__)

# Apply this before aggregating, sorting or paging. Administrators can
# inspect private projects, but only their creators have full editing rights.
VISIBLE_PROJECT = f"""(COALESCE(c.is_public, TRUE) OR c.UserID = %(viewer_id)s OR %(viewer_admin)s
    OR {team_access_sql('c', '%(viewer_id)s')})"""
EDITABLE_PROJECT = """(COALESCE(c.UserID = %(viewer_id)s, FALSE)
    OR (%(viewer_admin)s AND COALESCE(c.is_public, TRUE)))"""


def project_viewer(cursor, token):
    """Bind both decisions to the active account, never client identity hints."""
    if not token:
        return {"viewer_id": None, "viewer_admin": False}
    user_id, _, is_admin = require_account(cursor, token)
    return {"viewer_id": user_id, "viewer_admin": is_admin}


@contextmanager
def read_cursor():
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(503, "Database connection unavailable")
    try:
        with connection, connection.cursor() as cursor:
            yield cursor
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Project read failed (%s)", type(exc).__name__)
        raise HTTPException(500, "Could not load projects.") from None
    finally:
        release_request_connection(connection)


@contextmanager
def project_reader(response, token):
    response.headers["Cache-Control"] = "private, no-store"
    with read_cursor() as cursor:
        yield cursor, project_viewer(cursor, token)


# Use the same projection for filtered and unfiltered cards. An owner editing
# search results must retain the original visibility, gallery and geometry.
_PROJECTS = f"""
    SELECT
        u.Username,
        u.Email,
        COALESCE(c.ContactEmail, u.Email) AS contact_email,
        COALESCE(c.Name, '') AS Name,
        c.Title,
        c.CardID,
        cat.CategoryLabel,
        c.DatePosted,
        c.Description,
        c.Organization,
        c.Funding,
        c.Link,
        COALESCE(c.LinkText, '') AS LinkText,
        STRING_AGG(DISTINCT t.TagLabel, ', ') AS TagLabels,
        c.Latitude,
        c.Longitude,
        c.Thumbnail_Link,
        COALESCE(c.LocationType, 'point') AS LocationType,
        COALESCE(c.PolygonFillColor, '#0077c0') AS PolygonFillColor,
        COALESCE(c.PolygonLineStyle, 'solid') AS PolygonLineStyle,
        COALESCE(
            (
                SELECT json_agg(
                    jsonb_build_object(
                        'imageID', ci.ImageID,
                        'url', ci.ImageURL,
                        'original_url', COALESCE(ci.OriginalURL, ci.ImageURL),
                        'width', ci.ImageWidth, 'height', ci.ImageHeight,
                        'presentation', ci.Presentation,
                        'displayOrder', ci.DisplayOrder,
                        'alt', ci.AltText
                    )
                    ORDER BY ci.DisplayOrder ASC, ci.ImageID ASC
                )
                FROM CardImages ci
                WHERE ci.CardID = c.CardID
            ),
            '[]'
        ) AS images,
        COALESCE(
            json_agg(
                DISTINCT jsonb_build_object(
                    'fileid', f.fileid,
                    'filename', f.filename,
                    'fileextension', f.fileextension
                )
            ) FILTER (WHERE f.fileid IS NOT NULL),
            '[]'
        ) AS files,
        COALESCE(
            (
                SELECT json_agg(
                    jsonb_build_object(
                        'lat', pv.Latitude,
                        'lng', pv.Longitude,
                        'ring', COALESCE(pv.RingIndex, 0),
                        'fillColor', COALESCE(pv.FillColor, c.PolygonFillColor, '#0077c0'),
                        'fillOpacity', COALESCE(pv.FillOpacity, 0.2),
                        'lineStyle', COALESCE(pv.LineStyle, c.PolygonLineStyle, 'solid'),
                        'icon', pv.Icon,
                        'markerColor', pv.FillColor,
                        'markerOpacity', pv.FillOpacity
                    )
                    ORDER BY COALESCE(pv.RingIndex, 0) ASC, pv.VertexOrder ASC
                )
                FROM CardPolygonVertices pv
                WHERE pv.CardID = c.CardID
            ),
            '[]'
        ) AS polygon_vertices,
        COALESCE(c.is_public, TRUE) AS is_public,
        COALESCE(c.GalleryLayout, 'featured') AS gallery_layout,
        c.GalleryImageIDs AS gallery_image_ids,
        c.research, c.updated_at, {EDITABLE_PROJECT} AS can_edit, c.team_only
    FROM Cards c
    LEFT JOIN Categories cat ON c.CategoryID = cat.CategoryID
    LEFT JOIN Files f ON c.CardID = f.CardID
    LEFT JOIN CardTags ct ON c.CardID = ct.CardID
    LEFT JOIN Tags t ON ct.TagID = t.TagID
    INNER JOIN Users u ON c.UserID = u.UserID
"""
_COLUMNS = (
    "username", "email", "contact_email", "name", "title", "cardID", "category", "date", "description",
    "org", "funding", "link", "link_text", "tags", "latitude", "longitude", "thumbnail_link",
    "location_type", "polygon_fill_color", "polygon_line_style", "images", "files", "polygon_vertices",
    "is_public", "gallery_layout", "gallery_image_ids", "research", "updated_at", "can_edit", "team_only",
)


def _ordering(sort, params):
    mode, *coords = (sort or "").split(",")
    if mode in ("ClosestToPin", "ClosestToMe"):
        try:
            lat, lng = map(float, coords)
            if not (-90 <= lat <= 90 and -180 <= lng <= 180):
                raise ValueError
        except ValueError:
            raise HTTPException(422, "Provide a valid latitude and longitude to sort by distance.") from None
        params.update(lat=lat, lng=lng)
        return "POWER(c.Latitude - %(lat)s, 2) + POWER(c.Longitude - %(lng)s, 2), c.CardID DESC"
    if mode in ("RecentlyAdded", "NewestFirst"):
        return "c.DatePosted DESC, c.CardID DESC"
    if mode == "OldestFirst":
        return "c.DatePosted ASC, c.CardID ASC"
    return "c.CardID DESC"


def list_projects(response, token, *, title=None, username=None, category=None, card_id=None,
                  tags=None, sort=None, limit=None, offset=0):
    conditions = [VISIBLE_PROJECT]
    params = {"limit": limit, "offset": offset}
    if card_id is not None:
        conditions.append("c.CardID = %(card_id)s")
        params["card_id"] = card_id
    if username is not None:
        conditions.append("u.Username = %(username)s")
        params["username"] = username
    words = (title or "").split()
    if words:
        # All terms must match, in any order. Search values, not JSON keys
        # or HTML tags. Keep tag aggregation independent of the tag filter.
        conditions.append("""
            CONCAT_WS(' ', c.Title, c.Name, u.Username, c.Organization, cat.CategoryLabel,
                regexp_replace(c.Description, '<[^>]*>', ' ', 'g'),
                (SELECT string_agg(value, ' ') FROM jsonb_each_text(c.research)),
                (SELECT string_agg(tag.TagLabel, ' ') FROM CardTags link
                 JOIN Tags tag ON tag.TagID = link.TagID WHERE link.CardID = c.CardID)
            ) ILIKE ALL (%(words)s)
        """)
        params["words"] = [
            "%" + word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
            for word in dict.fromkeys(words)
        ]
    if category:
        conditions.append("LOWER(cat.CategoryLabel) = LOWER(%(category)s)")
        params["category"] = category
    labels = sorted({tag.strip().lower() for tag in (tags or "").split(",") if tag.strip()})
    if labels:
        conditions.append("""
            (SELECT COUNT(DISTINCT LOWER(tag.TagLabel))
             FROM CardTags matched
             JOIN Tags tag ON tag.TagID = matched.TagID
             WHERE matched.CardID = c.CardID AND LOWER(tag.TagLabel) = ANY(%(tags)s)) = %(tag_count)s
        """)
        params.update(tags=labels, tag_count=len(labels))

    order = _ordering(sort, params)
    # Only fixed SQL fragments are interpolated. All user values are bound.
    query = _PROJECTS + f"""
        WHERE {" AND ".join(conditions)}
        GROUP BY c.CardID, cat.CategoryLabel, u.Username, u.Email, c.Name
        ORDER BY {order}
        LIMIT %(limit)s OFFSET %(offset)s
    """
    with project_reader(response, token) as (cursor, viewer):
        cursor.execute(query, {**params, **viewer})
        rows = cursor.fetchall()

    cards = [dict(zip(_COLUMNS, row)) for row in rows]
    for card in cards:
        for file in card.get("files") or []:
            if file.get("filename") and file["filename"].lower().endswith(".zip"):
                file["filename"] = file["filename"][:-4]
    return {"data": cards}
