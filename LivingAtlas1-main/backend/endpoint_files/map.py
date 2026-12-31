"""Project markers and bounds. Both routes apply the same visibility policy."""

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel

from project_reads import EDITABLE_PROJECT, VISIBLE_PROJECT, project_reader
from sessions import optional_bearer_token

map_router = APIRouter()


class Point(BaseModel):
    lat: float
    long: float


def _markers(response, token, *, limit=None, offset=0, ne=None, sw=None):
    boundary = ""
    params = {"limit": limit, "offset": offset}
    if ne is not None and sw is not None:
        boundary = """
            AND c.Latitude BETWEEN %(south)s AND %(north)s
            AND c.Longitude BETWEEN %(west)s AND %(east)s
        """
        params.update(south=sw.lat, north=ne.lat, west=sw.long, east=ne.long)
    with project_reader(response, token) as (cursor, viewer):
        cursor.execute(f"""
        SELECT
            c.CardID,
            c.Title,
            c.Latitude,
            c.Longitude,
            cat.CategoryLabel AS Category,
            COALESCE(c.Name, '') AS Name,
            u.Username,
            u.Email,
            COALESCE(c.ContactEmail, u.Email) AS contact_email,
            c.Description,
            c.Organization,
            c.Funding,
            c.Link,
            COALESCE(
                (
                    SELECT ci2.ImageURL
                    FROM CardImages ci2
                    WHERE ci2.CardID = c.CardID
                    ORDER BY ci2.DisplayOrder ASC, ci2.ImageID ASC
                    LIMIT 1
                ),
                c.Thumbnail_Link
            ) AS Thumbnail_Link,
            STRING_AGG(DISTINCT t.TagLabel, ', ') AS Tags,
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
            COALESCE(c.LocationType, 'point') AS LocationType,
            COALESCE(c.PolygonFillColor, '#0077c0') AS PolygonFillColor,
            COALESCE(c.PolygonLineStyle, 'solid') AS PolygonLineStyle,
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
            c.DatePosted, c.research, c.updated_at, {EDITABLE_PROJECT} AS can_edit, c.team_only
        FROM Cards c
        LEFT JOIN Categories cat ON c.CategoryID = cat.CategoryID
        LEFT JOIN CardTags ct ON c.CardID = ct.CardID
        LEFT JOIN Tags t ON ct.TagID = t.TagID
        LEFT JOIN Users u ON c.UserID = u.UserID
        LEFT JOIN Files f ON c.CardID = f.CardID
        WHERE {VISIBLE_PROJECT} {boundary}
        GROUP BY
            c.CardID,
            c.Title,
            c.Latitude,
            c.Longitude,
            c.LocationType,
            c.PolygonFillColor,
            c.PolygonLineStyle,
            cat.CategoryLabel,
            c.Name,
            u.Username,
            u.Email,
            c.Description,
            c.Organization,
            c.Funding,
            c.Link,
            c.Thumbnail_Link
        ORDER BY c.CardID DESC
        LIMIT %(limit)s OFFSET %(offset)s
        """, {**params, **viewer})
        rows = cursor.fetchall()

    columns = [
        "cardID", "title", "latitude", "longitude", "category", "name", "username", "email", "contact_email",
        "description", "org", "funding", "link", "thumbnail_link", "tags", "files",
        "location_type", "polygon_fill_color", "polygon_line_style", "polygon_vertices", "is_public", "date",
        "research", "updated_at", "can_edit", "team_only",
    ]
    return {"data": [dict(zip(columns, row)) for row in rows]}


@map_router.get("/getMarkers")
def getMarkers(response: Response, limit: int | None = Query(None, ge=1, le=500),
               offset: int = Query(0, ge=0), token=Depends(optional_bearer_token)):
    return _markers(response, token, limit=limit, offset=offset)


@map_router.post("/updateBoundry")
def updateBoundry(NEpoint: Point, SWpoint: Point, response: Response, token=Depends(optional_bearer_token)):
    return _markers(response, token, ne=NEpoint, sw=SWpoint)
