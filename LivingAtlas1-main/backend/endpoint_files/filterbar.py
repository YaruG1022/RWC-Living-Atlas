"""Project filter and search routes."""

from fastapi import APIRouter, Depends, Query, Response

from project_reads import VISIBLE_PROJECT, list_projects, project_reader
from sessions import optional_bearer_token

filterbar_router = APIRouter()


@filterbar_router.get("/tagList")
def tagList(response: Response, token=Depends(optional_bearer_token)):
    # A private-only tag can itself reveal a research topic or a location.
    with project_reader(response, token) as (cursor, viewer_id):
        cursor.execute(f"""
            SELECT DISTINCT t.TagLabel
            FROM Tags t
            JOIN CardTags ct ON ct.TagID = t.TagID
            JOIN Cards c ON c.CardID = ct.CardID
            WHERE {VISIBLE_PROJECT}
            ORDER BY t.TagLabel
        """, {"viewer_id": viewer_id})
        return {"tagList": cursor.fetchall()}


@filterbar_router.get("/allCardsByTag")
def allCardsByTag(response: Response, categoryString: str = None, tagString: str = None,
                  sortString: str = None, viewer_email: str = None, titleSearch: str = None,
                  token=Depends(optional_bearer_token)):
    # Preserve the legacy email parameter only for client compatibility.
    return list_projects(response, token, title=titleSearch, category=categoryString,
                         tags=tagString, sort=sortString)


@filterbar_router.get("/searchBar")
def searchBar(response: Response, titleSearch: str, categoryString: str = None,
              tagString: str = None, sortString: str = None,
              limit: int | None = Query(None, ge=1, le=500),
              offset: int = Query(0, ge=0), token=Depends(optional_bearer_token)):
    return list_projects(response, token, title=titleSearch, category=categoryString,
                         tags=tagString, sort=sortString, limit=limit, offset=offset)
