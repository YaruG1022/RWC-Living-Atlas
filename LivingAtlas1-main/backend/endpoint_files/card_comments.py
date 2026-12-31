"""Read, post, and moderate comments within a card's visibility boundary."""

import logging
from contextlib import contextmanager

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, PositiveInt, constr, validator

from database import get_request_connection, release_request_connection
from project_visibility import team_role_sql
from sessions import bearer_token, invalid_session, optional_bearer_token, require_account


card_comments_router = APIRouter(prefix="/cards/{card_id}/comments")
PAGE_SIZE = 50


class NewComment(BaseModel):
    body: constr(strict=True, strip_whitespace=True, min_length=1, max_length=2000)

    @validator("body")
    def valid_text(cls, value):
        if "\0" in value:
            raise ValueError("Comments cannot contain null characters.")
        return value

    class Config:
        extra = "forbid"


@contextmanager
def _discussion(card_id, token, *, writing=False):
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(503, "Comments are temporarily unavailable. Please try again.")
    try:
        with connection, connection.cursor() as cursor:
            user_id, username, is_admin = None, None, False
            if token:
                user_id, _, is_admin = require_account(cursor, token)
                if writing:
                    # A suspension or role change may have won the race for this account.
                    cursor.execute("SELECT Username FROM Users WHERE UserID = %s FOR SHARE", (user_id,))
                    author = cursor.fetchone()
                    if not author:
                        raise invalid_session()
                    username = author[0]
                    user_id, _, is_admin = require_account(cursor, token)

            # Hold visibility and ownership stable through the comment query or mutation.
            cursor.execute(
                "SELECT UserID, COALESCE(is_public, TRUE), team_only FROM Cards WHERE CardID = %s FOR SHARE",
                (card_id,),
            )
            card = cursor.fetchone()
            if not card:
                raise HTTPException(404, "Project not found.")
            owner_id, public, team = card
            owner = user_id == owner_id
            role = None
            if team and user_id is not None and not owner:
                # Recheck after acquiring the same card lock used for membership changes.
                cursor.execute(
                    f"SELECT {team_role_sql('c', '%s')} FROM Cards c WHERE c.CardID = %s",
                    (user_id, card_id),
                )
                role = cursor.fetchone()[0]
            can_post = user_id is not None and (public or owner or role in ('editor', 'project_editor'))
            if not public and not owner and not role and (not is_admin or writing):
                raise HTTPException(404, "Project not found.")
            if writing and not can_post:
                raise HTTPException(403, "This discussion is read-only for your role.")
            can_delete = owner or (public and is_admin)
            yield cursor, user_id, username, can_post, can_delete, team
    except HTTPException:
        raise
    except Exception as exc:
        logging.getLogger(__name__).error("Card comment request failed (%s)", type(exc).__name__)
        raise HTTPException(500, "Could not complete the comment request. Please try again.") from None
    finally:
        release_request_connection(connection)


@card_comments_router.get("")
def list_comments(
    card_id: PositiveInt,
    request: Request,
    response: Response,
    before_id: int | None = Query(None, gt=0),
    token: str | None = Depends(optional_bearer_token),
):
    if "authorization" in request.headers and not token:
        raise invalid_session()
    response.headers["Cache-Control"] = "private, no-store"
    with _discussion(card_id, token) as (cursor, _, _, can_post, can_delete, team):
        cursor.execute(
            """
            SELECT c.id, u.Username, c.body, c.created_at
            FROM card_comments c JOIN Users u ON u.UserID = c.user_id
            WHERE c.card_id = %s AND (%s IS NULL OR c.id < %s)
            ORDER BY c.id DESC LIMIT %s
            """,
            (card_id, before_id, before_id, PAGE_SIZE + 1),
        )
        rows = cursor.fetchall()
        return {
            "comments": [
                {"id": id_, "username": name, "body": body, "created_at": created_at}
                for id_, name, body, created_at in rows[:PAGE_SIZE]
            ],
            "can_delete": can_delete,
            "can_post": can_post,
            **({"team_only": True} if team else {}),
            "has_more": len(rows) > PAGE_SIZE,
        }


@card_comments_router.post("", status_code=201)
def post_comment(card_id: PositiveInt, comment: NewComment, token: str = Depends(bearer_token)):
    with _discussion(card_id, token, writing=True) as (cursor, user_id, username, _, _, _):
        cursor.execute(
            """
            INSERT INTO card_comments (card_id, user_id, body)
            VALUES (%s, %s, %s) RETURNING id, created_at
            """,
            (card_id, user_id, comment.body),
        )
        comment_id, created_at = cursor.fetchone()
        return {"id": comment_id, "username": username, "body": comment.body, "created_at": created_at}


@card_comments_router.delete("/{comment_id}")
def delete_comment(card_id: PositiveInt, comment_id: PositiveInt, token: str = Depends(bearer_token)):
    with _discussion(card_id, token, writing=True) as (cursor, _, _, _, can_delete, _):
        if not can_delete:
            raise HTTPException(403, "Only the project creator or an administrator can delete comments.")
        cursor.execute(
            "DELETE FROM card_comments WHERE card_id = %s AND id = %s RETURNING id",
            (card_id, comment_id),
        )
        if cursor.fetchone() is None:
            raise HTTPException(404, "Comment not found.")
        return {"success": True}
