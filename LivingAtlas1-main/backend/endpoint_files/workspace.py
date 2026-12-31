"""Authenticated workspace, project subscriptions and research collaboration."""

import json
import logging
import re
from contextlib import contextmanager
from datetime import datetime
from typing import Literal, NamedTuple

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, PositiveInt, StrictBool, conint, constr, validator

from database import get_request_connection, release_request_connection
from project_reads import VISIBLE_PROJECT
from project_research import merge_research
from sessions import bearer_token, require_account, require_write_account


def _private_response(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


workspace_router = APIRouter(prefix="/workspace", dependencies=[Depends(_private_response)])

# Match the invitation form's JavaScript trim(), including tabs, full-width
# spaces and non-breaking spaces. PostgreSQL btrim defaults to ASCII space.
_NAME_PADDING = (" \t\r\n\f\v\u00a0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff"
                 + "".join(chr(code) for code in range(0x2000, 0x200B)))


class Action(BaseModel):
    class Config:
        extra = "forbid"


class Follow(Action):
    following: StrictBool
    notify_comments: StrictBool = False


class Member(Action):
    # Removal must use the exact username shown in the member list, including
    # any leading or trailing spaces on legacy accounts.
    username: constr(strict=True, min_length=1, max_length=255)

    @validator("username")
    def valid_name(cls, value):
        if "\0" in value:
            raise ValueError("Invalid username.")
        return value


TeamRole = Literal["viewer", "editor", "project_editor"]


class RoleChange(Member):
    role: TeamRole


class Invitation(RoleChange):
    role: TeamRole = "editor"


class Decision(Action):
    accept: StrictBool


class ResearchChange(Action):
    research: dict
    updated_at: datetime | None = Field(...)

    @validator("research", pre=True)
    def check_object(cls, value):
        if not isinstance(value, dict):
            raise ValueError("Research details must be an object.")
        return value


class DetailsChange(Action):
    updated_at: datetime | None = Field(...)
    title: constr(strict=True, strip_whitespace=True, min_length=1, max_length=255)
    name: constr(strict=True, strip_whitespace=True, min_length=1, max_length=255)
    contact_email: constr(strict=True, strip_whitespace=True, max_length=255)
    org: constr(strict=True, max_length=255)
    funding: constr(strict=True, max_length=255)
    description: constr(strict=True, max_length=2000)

    @validator("title", "name", "contact_email", "org", "funding", "description")
    def valid_text(cls, value):
        if "\0" in value:
            raise ValueError("Invalid project details.")
        return value

    @validator("contact_email")
    def valid_email(cls, value):
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid contact email.")
        return value


class Project(NamedTuple):
    creator: int
    research: dict
    updated_at: datetime | None
    suspended: bool
    team_only: bool
    details: dict


class ReadNotifications(Action):
    id: conint(strict=True, gt=0, le=2**63 - 1) | None = None

    @validator("id")
    def require_id_if_provided(cls, value):
        # Only an explicitly empty object means mark all.
        if value is None:
            raise ValueError("Invalid notification.")
        return value


@contextmanager
def _workspace(token, *, write=False):
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(503, "Workspace temporarily unavailable.")
    try:
        with connection, connection.cursor() as cursor:
            authenticate = require_write_account if write else require_account
            yield cursor, authenticate(cursor, token)
    except HTTPException:
        raise
    except Exception as exc:
        logging.getLogger(__name__).error("Workspace request failed (%s)", type(exc).__name__)
        raise HTTPException(500, "Could not complete the workspace request.") from None
    finally:
        release_request_connection(connection)


def _recent_ids(value):
    if not isinstance(value, list):
        return []
    result = []
    for item in value:
        if type(item) is int and 0 < item <= 2**31 - 1 and item not in result:
            result.append(item)
            if len(result) == 12:
                break
    return result


def _projects(cursor, account):
    viewer, email, admin = account
    cursor.execute("SELECT preferences->'workspaceRecent' FROM user_preferences WHERE user_email=%s", (email,))
    preference = cursor.fetchone()
    recent = _recent_ids(preference[0] if preference else None)
    # Recents are untrusted preference data. Resolve them through the same
    # visibility check as saved projects, never through a stored title or URL.
    cursor.execute(f"""
        SELECT c.CardID, c.Title, c.Organization, cat.CategoryLabel, COALESCE(c.is_public, TRUE),
               c.updated_at, owner.Username, c.UserID = %(viewer_id)s, fav.UserID IS NOT NULL,
               follower.user_id IS NOT NULL, member.role, c.team_only
        FROM Cards c
        JOIN Users owner ON owner.UserID = c.UserID
        LEFT JOIN Categories cat ON cat.CategoryID = c.CategoryID
        LEFT JOIN Favorites fav ON fav.CardID = c.CardID AND fav.UserID = %(viewer_id)s
        LEFT JOIN project_follows follower ON follower.card_id = c.CardID AND follower.user_id = %(viewer_id)s
        LEFT JOIN project_collaborators member
            ON member.card_id = c.CardID AND member.user_id = %(viewer_id)s AND NOT owner.Is_Suspended
            AND member.status = 'editor'
        WHERE {VISIBLE_PROJECT}
          AND (c.UserID = %(viewer_id)s OR fav.UserID IS NOT NULL OR follower.user_id IS NOT NULL
               OR member.user_id IS NOT NULL OR c.CardID = ANY(%(recent)s))
        ORDER BY c.updated_at DESC NULLS LAST, c.CardID DESC
    """, {"viewer_id": viewer, "viewer_admin": admin, "recent": recent})
    result = {"projects": [], "saved": [], "following": [], "collaborating": [], "invitations": []}
    by_id = {}
    for card_id, title, org, category, public, updated, creator, owned, saved, following, role, team in cursor.fetchall():
        project = {"cardID": card_id, "title": title, "org": org, "category": category,
                   "is_public": public, "team_only": team, "updated_at": updated, "username": creator,
                   "role": "owner" if owned else role or "viewer"}
        by_id[card_id] = project
        if owned:
            result["projects"].append(project)
        if saved:
            result["saved"].append(project)
        if public and following:
            result["following"].append(project)
        if (public or team) and role:
            result["collaborating"].append(project)
    result["recent"] = [by_id[i] for i in recent if i in by_id]
    # A pending invitation is not read access. Never add its card to the
    # recent/saved lookup or include details from the full project query.
    cursor.execute("""
        SELECT c.CardID, c.Title, owner.Username, c.team_only, m.role
        FROM project_collaborators m JOIN Cards c ON c.CardID = m.card_id
        JOIN Users owner ON owner.UserID = c.UserID AND NOT owner.Is_Suspended
        WHERE m.user_id = %s AND m.status = 'invited' AND (c.is_public IS NOT FALSE OR c.team_only)
        ORDER BY c.updated_at DESC NULLS LAST, c.CardID DESC
    """, (viewer,))
    result["invitations"] = [
        {"cardID": cid, "title": title, "username": creator, "team_only": team, "is_public": not team, "role": role}
        for cid, title, creator, team, role in cursor.fetchall()
    ]
    return result


_INBOX = """
    FROM workspace_notifications n
    JOIN Cards c ON c.CardID = n.card_id
    JOIN Users actor ON actor.UserID = n.actor_id AND NOT actor.Is_Suspended
    JOIN Users creator ON creator.UserID = c.UserID
    LEFT JOIN project_collaborators m ON m.card_id = c.CardID AND m.user_id = n.recipient_id
    WHERE n.recipient_id = %s
      AND (c.is_public IS NOT FALSE OR (c.team_only AND NOT creator.Is_Suspended
           AND (c.UserID = n.recipient_id OR m.status = 'editor'
                OR (n.kind = 'invitation' AND m.status = 'invited' AND n.actor_id = c.UserID))))
"""


def _unread(cursor, viewer):
    cursor.execute("SELECT COUNT(*) " + _INBOX + " AND n.read_at IS NULL", (viewer,))
    return {"unread": cursor.fetchone()[0]}


@workspace_router.get("")
def get_workspace(token: str = Depends(bearer_token)):
    with _workspace(token) as (cursor, account):
        viewer, _, admin = account
        result = _projects(cursor, account)
        cursor.execute(f"""
            SELECT m.id, c.CardID, c.Title, m.body, m.created_at, c.team_only, COALESCE(c.is_public, TRUE)
            FROM card_comments m JOIN Cards c ON c.CardID = m.card_id
            WHERE m.user_id = %(viewer_id)s AND {VISIBLE_PROJECT}
            ORDER BY m.id DESC
        """, {"viewer_id": viewer, "viewer_admin": admin})
        result["comments"] = [
            {"id": mid, "cardID": cid, "title": title, "body": body, "created_at": created,
             "team_only": team, "is_public": public}
            for mid, cid, title, body, created, team, public in cursor.fetchall()
        ]
        cursor.execute("""
            SELECT n.id, n.card_id, c.Title, n.kind, actor.Username, n.created_at, n.read_at IS NOT NULL,
                   c.team_only, m.role
        """ + _INBOX + " ORDER BY n.id DESC LIMIT 100", (viewer,))
        result["notifications"] = [
            {"id": nid, "cardID": cid, "title": title, "kind": kind,
             "actor": actor, "created_at": created, "read": read, "team_only": team, "role": role}
            for nid, cid, title, kind, actor, created, read, team, role in cursor.fetchall()
        ]
        return {**result, **_unread(cursor, viewer)}


@workspace_router.get("/unread")
def unread_count(token: str = Depends(bearer_token)):
    with _workspace(token) as (cursor, account):
        return _unread(cursor, account[0])


@workspace_router.post("/read")
def mark_read(action: ReadNotifications, token: str = Depends(bearer_token)):
    with _workspace(token, write=True) as (cursor, account):
        viewer = account[0]
        if action.id is None:
            cursor.execute("""
                UPDATE workspace_notifications SET read_at = statement_timestamp()
                WHERE recipient_id = %s AND read_at IS NULL
            """, (viewer,))
        else:
            cursor.execute("""
                UPDATE workspace_notifications SET read_at = COALESCE(read_at, statement_timestamp())
                WHERE recipient_id = %s AND id = %s RETURNING id
            """, (viewer, action.id))
            if cursor.fetchone() is None:
                raise HTTPException(404, "Notification not found.")
        return _unread(cursor, viewer)


@contextmanager
def _project(token, card_id, *, write=True, owner_only=False, follow=False):
    # Lock before looking up membership. A concurrent transfer, removal or
    # visibility change must take effect before a waiting write is authorized.
    with _workspace(token, write=write) as (cursor, account):
        cursor.execute("""
            SELECT c.UserID, c.research, c.updated_at, creator.Is_Suspended, c.team_only,
                   jsonb_build_object('title', c.Title, 'name', COALESCE(c.Name, ''),
                       'contact_email', COALESCE(c.ContactEmail, creator.Email),
                       'org', COALESCE(c.Organization, ''), 'funding', COALESCE(c.Funding, ''),
                       'description', COALESCE(c.Description, ''))
            FROM Cards c JOIN Users creator ON creator.UserID = c.UserID
            WHERE c.CardID = %s AND (c.is_public IS NOT FALSE OR c.team_only)
        """ + (" FOR UPDATE OF c" if write else " FOR SHARE OF c"), (card_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(404, "Project not found.")
        project = Project(*row)
        # Follows belong to the viewer. A suspended creator's public project
        # remains visible, but its team cannot issue or exercise editing rights.
        if (project.suspended and write and not follow) or (follow and project.team_only):
            raise HTTPException(404, "Project not found.")
        if owner_only and account[0] != project.creator:
            if project.team_only and not account[2]:
                raise HTTPException(404, "Project not found.")
            raise HTTPException(403, "Only the creator can manage the project team.")
        yield cursor, account, project


@workspace_router.get("/projects/{card_id}")
def project_status(card_id: PositiveInt, token: str = Depends(bearer_token)):
    with _project(token, card_id, write=False) as (cursor, account, project):
        viewer, _, admin = account
        owner = viewer == project.creator
        members = []
        role = "owner" if owner else "viewer"
        invitation_role = None
        member = False
        if owner:
            cursor.execute("""
                SELECT u.Username, m.status, m.role FROM project_collaborators m
                JOIN Users u ON u.UserID = m.user_id WHERE m.card_id = %s ORDER BY u.Username
            """, (card_id,))
            members = [{"username": name, "status": status, "role": assigned}
                       for name, status, assigned in cursor.fetchall()]
        elif not project.suspended:
            cursor.execute("""
                SELECT status, role FROM project_collaborators WHERE card_id = %s AND user_id = %s
            """, (card_id, viewer))
            membership = cursor.fetchone()
            if membership:
                status, assigned = membership
                member = status == "editor"
                role = assigned if member else "invited"
                invitation_role = None if member else assigned
        if project.team_only and not (owner or member or admin):
            raise HTTPException(404, "Project not found.")
        follow = None
        if not project.team_only:
            cursor.execute("""
                SELECT notify_comments FROM project_follows WHERE card_id = %s AND user_id = %s
            """, (card_id, viewer))
            follow = cursor.fetchone()
        return {"owner": owner, "following": bool(follow), "notify_comments": bool(follow and follow[0]),
                "role": role, "members": members, "member": member, "invitation_role": invitation_role,
                "team_only": project.team_only, "details": project.details,
                "research": project.research, "updated_at": project.updated_at}


@workspace_router.put("/projects/{card_id}/follow")
def set_follow(card_id: PositiveInt, action: Follow, token: str = Depends(bearer_token)):
    with _project(token, card_id, follow=True) as (cursor, account, project):
        viewer = account[0]
        if viewer == project.creator:
            raise HTTPException(403, "Creators already receive notifications for their projects.")
        if action.following:
            cursor.execute("""
                INSERT INTO project_follows (card_id, user_id, notify_comments) VALUES (%s, %s, %s)
                ON CONFLICT (card_id, user_id) DO UPDATE SET notify_comments = EXCLUDED.notify_comments
            """, (card_id, viewer, action.notify_comments))
        else:
            cursor.execute("DELETE FROM project_follows WHERE card_id = %s AND user_id = %s", (card_id, viewer))
        return {"following": action.following, "notify_comments": action.following and action.notify_comments}


def _invitation_notice(cursor, card_id, target, actor, kind):
    cursor.execute("""
        INSERT INTO workspace_notifications (card_id, recipient_id, actor_id, kind)
        VALUES (%s, %s, %s, %s)
    """, (card_id, target, actor, kind))


def _dismiss_invitation(cursor, card_id, member):
    cursor.execute("""
        DELETE FROM workspace_notifications WHERE card_id = %s AND recipient_id = %s AND kind = 'invitation'
    """, (card_id, member))


@workspace_router.post("/projects/{card_id}/invite", status_code=201)
def invite(card_id: PositiveInt, action: Invitation, token: str = Depends(bearer_token)):
    with _project(token, card_id, owner_only=True) as (cursor, account, _):
        owner = account[0]
        name = action.username.strip(_NAME_PADDING)
        if not name:
            raise HTTPException(422, "Enter a username.")
        # Look for ambiguity before testing suspension. Removing a suspended
        # match first could silently address the invitation to another person.
        cursor.execute("""
            SELECT UserID, Is_Suspended FROM Users WHERE btrim(Username, %s) = %s
            LIMIT 2 FOR KEY SHARE
        """, (_NAME_PADDING, name))
        matches = cursor.fetchall()
        if len(matches) > 1:
            raise HTTPException(422, "More than one account matches that username.")
        if not matches or matches[0][1]:
            raise HTTPException(404, "No active account matches that username.")
        target = matches[0][0]
        if target == owner:
            raise HTTPException(422, "The creator already manages this project.")
        cursor.execute("""
            INSERT INTO project_collaborators (card_id, user_id, status, role)
            VALUES (%s, %s, 'invited', %s) ON CONFLICT DO NOTHING RETURNING user_id
        """, (card_id, target, action.role))
        if cursor.fetchone() is None:
            raise HTTPException(409, "This person has already been invited or joined.")
        _invitation_notice(cursor, card_id, target, owner, "invitation")
        return {"success": True}


@workspace_router.post("/projects/{card_id}/role")
def change_role(card_id: PositiveInt, action: RoleChange, token: str = Depends(bearer_token)):
    with _project(token, card_id, owner_only=True) as (cursor, _, _):
        cursor.execute("""
            UPDATE project_collaborators m SET role = %s FROM Users u
            WHERE m.card_id = %s AND m.user_id = u.UserID AND u.Username = %s AND NOT u.Is_Suspended
            RETURNING m.user_id
        """, (action.role, card_id, action.username))
        if cursor.fetchone() is None:
            raise HTTPException(404, "Active team member not found.")
        return {"success": True}


@workspace_router.post("/projects/{card_id}/respond")
def respond(card_id: PositiveInt, action: Decision, token: str = Depends(bearer_token)):
    with _project(token, card_id) as (cursor, account, project):
        viewer = account[0]
        if action.accept:
            cursor.execute("""
                UPDATE project_collaborators SET status = 'editor'
                WHERE card_id = %s AND user_id = %s AND status = 'invited' RETURNING user_id
            """, (card_id, viewer))
        else:
            cursor.execute("""
                DELETE FROM project_collaborators
                WHERE card_id = %s AND user_id = %s AND status = 'invited' RETURNING user_id
            """, (card_id, viewer))
        if cursor.fetchone() is None:
            raise HTTPException(404, "Project not found." if project.team_only else "Invitation not found.")
        _dismiss_invitation(cursor, card_id, viewer)
        _invitation_notice(cursor, card_id, project.creator, viewer, "accepted" if action.accept else "declined")
        return {"success": True}


@workspace_router.post("/projects/{card_id}/remove")
def remove_member(card_id: PositiveInt, action: Member, token: str = Depends(bearer_token)):
    with _project(token, card_id, owner_only=True) as (cursor, _, _):
        cursor.execute("""
            DELETE FROM project_collaborators m USING Users u
            WHERE m.card_id = %s AND m.user_id = u.UserID AND u.Username = %s RETURNING m.user_id
        """, (card_id, action.username))
        removed = cursor.fetchone()
        if removed is None:
            raise HTTPException(404, "Team member not found.")
        _dismiss_invitation(cursor, card_id, removed[0])
        return {"success": True}


@workspace_router.post("/projects/{card_id}/leave")
def leave(card_id: PositiveInt, action: Action, token: str = Depends(bearer_token)):
    with _project(token, card_id) as (cursor, account, _):
        cursor.execute("""
            DELETE FROM project_collaborators
            WHERE card_id = %s AND user_id = %s AND status = 'editor' RETURNING user_id
        """, (card_id, account[0]))
        if cursor.fetchone() is None:
            raise HTTPException(404, "Project not found.")
        return {"success": True}


@contextmanager
def _editor(token, card_id, version, *, details=False):
    with _project(token, card_id) as (cursor, account, project):
        cursor.execute("""
            SELECT role FROM project_collaborators
            WHERE card_id = %s AND user_id = %s AND status = 'editor'
        """, (card_id, account[0]))
        membership = cursor.fetchone()
        if not membership and project.team_only and account[0] != project.creator and not account[2]:
            raise HTTPException(404, "Project not found.")
        permitted = ("project_editor",) if details else ("editor", "project_editor")
        if not membership or membership[0] not in permitted:
            raise HTTPException(403, "Your current role does not allow this edit.")
        if version != project.updated_at:
            raise HTTPException(409, "Project details changed. Reload the project before saving.")
        yield cursor, project


@workspace_router.put("/projects/{card_id}/research")
def edit_research(card_id: PositiveInt, change: ResearchChange, token: str = Depends(bearer_token)):
    with _editor(token, card_id, change.updated_at) as (cursor, project):
        saved, updated = project.research, project.updated_at
        research = merge_research(json.dumps(change.research), saved)
        if research != saved:
            cursor.execute("""
                UPDATE Cards SET research = %s::jsonb, updated_at = statement_timestamp()
                WHERE CardID = %s RETURNING updated_at
            """, (json.dumps(research), card_id))
            updated = cursor.fetchone()[0]
        return {"research": research, "updated_at": updated}


@workspace_router.put("/projects/{card_id}/details")
def edit_details(card_id: PositiveInt, change: DetailsChange, token: str = Depends(bearer_token)):
    with _editor(token, card_id, change.updated_at, details=True) as (cursor, project):
        details = change.dict(exclude={"updated_at"})
        updated = project.updated_at
        if details != project.details:
            # Never reuse the owner upload route. Scope this statement to the
            # same fields accepted by DetailsChange, even for administrators.
            cursor.execute("""
                UPDATE Cards SET Title = %s, Name = %s, ContactEmail = %s, Organization = %s,
                    Funding = %s, Description = %s, updated_at = statement_timestamp()
                WHERE CardID = %s RETURNING updated_at
            """, (change.title, change.name, change.contact_email, change.org, change.funding,
                  change.description, card_id))
            updated = cursor.fetchone()[0]
        return {"details": details, "updated_at": updated}
