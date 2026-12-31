"""
card
    delete card
    download file      
    upload form         

"""

from contextlib import contextmanager
from fastapi import APIRouter, Depends, File, Form, UploadFile, HTTPException, Query, Response
from typing import Optional
import logging
import psycopg2
import os
import uuid
import json
import re
import tempfile
from endpoint_files.description_attachments import parse_attachment_tokens, resolve_attachment_token
from database import get_request_connection, release_request_connection
from project_reads import VISIBLE_PROJECT, list_projects, project_viewer
from project_research import merge_research, record_project_edit
from sessions import bearer_token, optional_bearer_token, require_account, require_write_account, require_project_editor
from .file_utils import compress_file #importing my function that handles compressing files for use in /uploadForm


card_router = APIRouter()
logger = logging.getLogger(__name__)

from . import azure_storage
DEFAULT_THUMBNAIL_URL = azure_storage.build_url("thumbnails/default_cereo_thumbnail.png")


# Function to upload a local file to Azure Blob Storage (images container)
def upload_to_bucket(destination_path, local_path, file_type, bucket_name):
    try:
        with open(local_path, "rb") as f:
            data = f.read()
        url = azure_storage.upload_bytes(destination_path, data, file_type, bucket_name)

        return url
    except Exception as e:

        return False

# Function to upload a thumbnail image to Azure Blob Storage and return its URL
def upload_image(file: Optional[UploadFile], *, private=False) -> str:
    if not file:
        return DEFAULT_THUMBNAIL_URL

    allowed_extensions = {"png", "jpg", "jpeg", "gif", "webp", "bmp"}
    if '.' not in file.filename or file.filename.rsplit('.', 1)[1].lower() not in allowed_extensions:
        raise HTTPException(status_code=400, detail="Invalid thumbnail file type. Allowed: PNG, JPG, JPEG, GIF, WebP")

    from .image_processing import prepare_image
    _, display, _, _ = prepare_image(file)
    options = {'container': azure_storage.project_container(True)} if private else {}
    try:
        return azure_storage.upload_bytes(f"thumbnails/{uuid.uuid4()}.webp", display, 'image/webp', **options)
    except Exception:
        raise HTTPException(status_code=503, detail="Image storage is unavailable. Please retry.")


# The obsolete /create-card route omitted the creator. All creation uses /uploadForm.
@card_router.delete("/deleteCard")
async def deleteCard(username: str, title: str, card_id: Optional[int] = Query(None, gt=0),
                     token=Depends(bearer_token)):
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(status_code=503, detail="Database connection unavailable")
    try:
        with connection, connection.cursor() as cursor:
            requester_id, _, requester_is_admin = require_write_account(cursor, token)

            # Keep the saved owner and title as a guard against stale views.
            lookup = """
                SELECT c.CardID, c.Thumbnail_Link, c.UserID
                FROM Cards c
                JOIN Users u ON c.UserID = u.UserID
                WHERE u.Username = %s AND c.Title = %s AND (COALESCE(c.is_public, TRUE) OR c.UserID = %s)
            """
            params = (username, title, requester_id)
            if card_id is not None:
                lookup += " AND c.CardID = %s"
                params += (card_id,)
            cursor.execute(lookup + " LIMIT 2 FOR UPDATE OF c", params)
            matches = cursor.fetchall()
            if not matches:
                raise HTTPException(status_code=404, detail="Card not found")
            target_id, thumbnail_url, owner_id = matches[0]
            if not requester_is_admin and requester_id != owner_id:
                raise HTTPException(status_code=403, detail="You do not have permission to delete this card")
            if len(matches) > 1:
                raise HTTPException(status_code=409, detail="More than one card matches. Refresh the card list and try again.")

            cursor.execute("DELETE FROM Favorites WHERE CardID = %s", (target_id,))
            cursor.execute("DELETE FROM CardTags WHERE CardID = %s", (target_id,))
            cursor.execute("DELETE FROM Files WHERE CardID = %s RETURNING File_Link", (target_id,))
            assets = {url for (url,) in cursor.fetchall()}
            cursor.execute("DELETE FROM CardImages WHERE CardID = %s RETURNING ImageURL, OriginalURL", (target_id,))
            assets.update(url for image in cursor.fetchall() for url in image)
            assets.add(thumbnail_url)
            cursor.execute("DELETE FROM Cards WHERE CardID = %s", (target_id,))

            # Older uploads can reference the same backing file from several cards.
            assets = {
                url for url in assets
                if url and url not in {'/CEREO-logo.png', 'CEREO-logo.png'}
                and not url.endswith('/thumbnails/default_cereo_thumbnail.png')
            }
            if assets:
                urls = list(assets)
                cursor.execute("""
                    SELECT Thumbnail_Link FROM Cards WHERE Thumbnail_Link = ANY(%s)
                    UNION
                    SELECT File_Link FROM Files WHERE File_Link = ANY(%s)
                    UNION
                    SELECT ImageURL FROM CardImages WHERE ImageURL = ANY(%s)
                    UNION
                    SELECT OriginalURL FROM CardImages WHERE OriginalURL = ANY(%s)
                """, (urls, urls, urls, urls))
                assets.difference_update(url for (url,) in cursor.fetchall())
    except HTTPException:
        raise
    except Exception:
        logger.exception("Failed to delete card")
        raise HTTPException(status_code=500, detail="Failed to delete card. Please try again.")
    finally:
        release_request_connection(connection)

    # Only remove assets after their card transaction has committed.
    for url in assets:
        try:
            azure_storage.delete_from_url(url)
        except Exception:
            logger.warning("Could not remove an asset for deleted card %s", target_id)
    return {"Success": "The card is deleted"}

@card_router.delete("/deleteFile")
def delete_file(fileID: int, token=Depends(bearer_token)):
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(503, "Database temporarily unavailable.")
    try:
        with connection, connection.cursor() as cursor:
            account = require_write_account(cursor, token)
            cursor.execute("SELECT CardID FROM Files WHERE FileID = %s", (fileID,))
            row = cursor.fetchone()
            if not row:
                raise HTTPException(404, "File not found.")
            require_project_editor(cursor, row[0], account)
            cursor.execute("DELETE FROM Files WHERE FileID = %s AND CardID = %s RETURNING File_Link", (fileID, row[0]))
            asset = cursor.fetchone()
            if not asset:
                raise HTTPException(404, "File not found.")
            record_project_edit(cursor, row[0])
    finally:
        release_request_connection(connection)
    try:
        azure_storage.delete_from_url(asset[0])
    except Exception:
        logger.warning("Could not remove detached project attachment.")
    return {"success": True, "message": "File deleted successfully."}


@contextmanager
def _bookmark_account(token, username, *, writing=False):
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(503, "Favorites are temporarily unavailable.")
    try:
        with connection, connection.cursor() as cursor:
            authenticate = require_write_account if writing else require_account
            user_id, _, is_admin = authenticate(cursor, token)
            if username is not None:
                # Older clients supply a name. Only use it to reject a stale or mismatched request.
                cursor.execute("SELECT 1 FROM Users WHERE UserID = %s AND Username = %s", (user_id, username))
                if cursor.fetchone() is None:
                    raise HTTPException(403, "Favorites belong to the signed-in account.")
            yield cursor, {"viewer_id": user_id, "viewer_admin": is_admin}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Favorites request failed (%s)", type(exc).__name__)
        raise HTTPException(500, "Could not complete the favorites request.") from None
    finally:
        release_request_connection(connection)


@card_router.post("/bookmarkCard")
def bookmark_card(cardID: int = Form(..., gt=0), username: Optional[str] = Form(None), token=Depends(bearer_token)):
    with _bookmark_account(token, username, writing=True) as (cursor, viewer):
        # Match /allCards visibility and keep it stable through the insertion.
        cursor.execute(f"""
            SELECT 1 FROM Cards c
            WHERE c.CardID = %(card_id)s AND {VISIBLE_PROJECT}
            FOR SHARE
        """, {**viewer, "card_id": cardID})
        if cursor.fetchone() is None:
            raise HTTPException(404, "Project not found.")
        cursor.execute("""
            INSERT INTO Favorites (UserID, CardID) VALUES (%s, %s)
            ON CONFLICT DO NOTHING
        """, (viewer["viewer_id"], cardID))
    return {"message": "Card bookmarked successfully"}


@card_router.post("/unbookmarkCard")
def unbookmark_card(cardID: int = Form(..., gt=0), username: Optional[str] = Form(None), token=Depends(bearer_token)):
    with _bookmark_account(token, username, writing=True) as (cursor, viewer):
        # Users can still remove their own favorite after its project becomes private.
        cursor.execute("DELETE FROM Favorites WHERE UserID = %s AND CardID = %s", (viewer["viewer_id"], cardID))
    return {"message": "Card removed from bookmarks"}


@card_router.get("/getBookmarkedCards")
def get_bookmarked_cards(response: Response, username: Optional[str] = None, token=Depends(bearer_token)):
    response.headers["Cache-Control"] = "private, no-store"
    with _bookmark_account(token, username) as (cursor, viewer):
        cursor.execute(f"""
            SELECT c.CardID
            FROM Favorites f
            JOIN Cards c ON f.CardID = c.CardID
            WHERE f.UserID = %(viewer_id)s AND {VISIBLE_PROJECT}
        """, viewer)
        return {"bookmarkedCards": [{"cardID": row[0]} for row in cursor.fetchall()]}


@card_router.get("/downloadFile")
def downloadFile(fileID: int, token=Depends(optional_bearer_token)):
    """Return attachment bytes; headers on redirects do not force downloads."""
    connection = get_request_connection()
    if connection is None:
        raise HTTPException(status_code=503, detail="Database temporarily unavailable")
    try:
        with connection, connection.cursor() as cursor:
            viewer = project_viewer(cursor, token)
            cursor.execute(f"""
                SELECT f.filename, f.file_link, f.fileextension
                FROM Files f JOIN Cards c ON c.CardID = f.CardID
                WHERE f.FileID = %(file_id)s AND {VISIBLE_PROJECT}
            """, {**viewer, "file_id": fileID})
            result = cursor.fetchone()
    finally:
        release_request_connection(connection)
    if result is None:
        raise HTTPException(status_code=404, detail="File not found in the database")
    from .attachment_download import attachment_response
    return attachment_response(*result)

@card_router.get("/card/{card_id}")
def get_card_by_id(card_id: int, response: Response, token=Depends(optional_bearer_token)):
    cards = list_projects(response, token, card_id=card_id, limit=1)["data"]
    if not cards:
        raise HTTPException(404, "Card not found", headers={"Cache-Control": "private, no-store"})
    return cards[0]


@card_router.get("/allCards")
def allCards(response: Response, viewer_email: Optional[str] = None,
             limit: Optional[int] = Query(None, ge=1, le=500),
             offset: int = Query(0, ge=0), token=Depends(optional_bearer_token)):
    # Legacy clients can still send viewer_email, but it never grants access.
    return list_projects(response, token, limit=limit, offset=offset)
    
from .file_utils import compress_file
import tempfile

@card_router.post("/uploadForm")
async def upload_form(
    update: Optional[bool] = Form(False),
    title: str = Form(...),
    email: str = Form(...),
    contact_email: Optional[str] = Form(None),
    defer_images: bool = Form(False),
    image_presentations: Optional[str] = Form(None),
    username: str = Form(...),
    name: str = Form(...),
    original_username: Optional[str] = Form(None),
    original_email: Optional[str] = Form(None),
    original_title: Optional[str] = Form(None),
    session_token: str = Depends(bearer_token),
    cardID: Optional[int] = Form(None, gt=0),
    is_public: Optional[bool] = Form(None),
    team_only: Optional[bool] = Form(None),
    draft_id: Optional[uuid.UUID] = Form(None),
    draft_version: Optional[int] = Form(None, ge=1, lt=2**31),
    research: Optional[str] = Form(None),
    original_research: Optional[str] = Form(None),
    original_details: Optional[str] = Form(None),
    gallery_layout: Optional[str] = Form(None),
    gallery_image_ids: Optional[str] = Form(None),
    category: Optional[str] = Form("None"),
    latitude: Optional[str] = Form(None),
    longitude: Optional[str] = Form(None),
    location_type: Optional[str] = Form("point"),
    polygon_coordinates: Optional[str] = Form(None),
    polygon_fill_color: Optional[str] = Form(None),
    polygon_fill_opacity: Optional[str] = Form(None),
    polygon_line_style: Optional[str] = Form(None),
    multipoint_coordinates: Optional[str] = Form(None),
    description: Optional[str] = Form(None),
    description_file_tokens: Optional[str] = Form(None),
    funding: Optional[str] = Form(None),
    org: Optional[str] = Form(None),
    link: Optional[str] = Form(None),
    link_text: Optional[str] = Form(None),
    tags: Optional[str] = Form(None),
    files: Optional[list[UploadFile]] = File(None),
    thumbnail: Optional[UploadFile] = File(None),
    thumbnail_link: Optional[str] = Form(None),
    images: Optional[list[UploadFile]] = File(None)
):
    """
    Create or update a Card with metadata, thumbnail, and optional files.
    Ensures uploaded files are compressed, stored in Azure, and recorded in the database.
    email identifies the owning account; contact_email is independent project metadata.
    """
    from .image_presentation import parse_presentation
    presentations = {}
    if image_presentations is not None:
        try:
            parsed = json.loads(image_presentations)
            if not isinstance(parsed, dict) or len(parsed) > 30:
                raise ValueError()
            for key, value in parsed.items():
                if not key.isdecimal() or int(key) <= 0:
                    raise ValueError()
                presentations[int(key)] = parse_presentation(value)
        except (ValueError, TypeError):
            raise HTTPException(422, 'Invalid image framing selection.')
    if contact_email is not None:
        contact_email = contact_email.strip()
        if len(contact_email) > 255 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", contact_email):
            raise HTTPException(status_code=422, detail="Enter a valid contact email (up to 255 characters).")
    if gallery_layout is not None and gallery_layout not in {
        'multi', 'featured', 'grid-1', 'grid-2', 'grid-3', 'grid-4', 'grid-5', 'grid-6', 'grid-7', 'grid-8', 'slideshow'
    }:
        raise HTTPException(status_code=422, detail="Invalid gallery layout")
    selected_image_ids = None
    if gallery_image_ids is not None:
        try:
            selected_image_ids = json.loads(gallery_image_ids)
        except (ValueError, TypeError):
            raise HTTPException(status_code=422, detail="Invalid gallery image selection")
        if (not isinstance(selected_image_ids, list) or len(selected_image_ids) > 6
                or any(type(image_id) is not int or image_id <= 0 for image_id in selected_image_ids)
                or len(set(selected_image_ids)) != len(selected_image_ids)):
            raise HTTPException(status_code=422, detail="Select at most 6 distinct card images")
    from endpoint_files.images import MAX_CARD_IMAGES
    if images and len(images) > MAX_CARD_IMAGES:
        raise HTTPException(status_code=422, detail=f"A card can have at most {MAX_CARD_IMAGES} images")
    enable_commits = False
    thumbnail_asset = None
    metadata_committed = False
    try:
        attachment_tokens = parse_attachment_tokens(description_file_tokens, len(files or []), description)
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=422, detail=str(error))




    upload_conn = get_request_connection()
    if upload_conn is None:
        raise HTTPException(status_code=503, detail="Database connection unavailable")
    upload_cur = None
    try:
        upload_cur = upload_conn.cursor()
        requester_id, _, requester_is_admin = require_write_account(upload_cur, session_token)
        if (draft_id is None) != (draft_version is None) or (update and draft_id is not None):
            raise HTTPException(422, "A draft ID and version can only be used together to create a project.")
        if team_only and is_public:
            raise HTTPException(422, "A team-only project cannot be public.")
        if update:
            lookup = """
                SELECT c.CardID, c.UserID, u.Username, COALESCE(c.is_public, TRUE), c.team_only,
                       jsonb_build_object('title', c.Title, 'name', COALESCE(c.Name, ''),
                           'contact_email', COALESCE(c.ContactEmail, u.Email, ''),
                           'org', COALESCE(c.Organization, ''), 'funding', COALESCE(c.Funding, ''),
                           'description', COALESCE(c.Description, '')), c.research
                FROM Cards c JOIN Users u ON u.UserID = c.UserID
                WHERE u.Username = %s AND u.Email = %s AND c.Title = %s AND (COALESCE(c.is_public, TRUE) OR c.UserID = %s)
            """
            params = (original_username, original_email, original_title or title, requester_id)
            if cardID is not None:
                lookup += " AND c.CardID = %s"
                params += (cardID,)
            upload_cur.execute(lookup + " LIMIT 2 FOR UPDATE OF c", params)
            matches = upload_cur.fetchall()
            if not matches:
                raise HTTPException(
                    status_code=404,
                    detail="Card not found for update. Refresh the project list and try again.",
                )
            (nextcardid, userID, current_username, currently_public, currently_team,
             saved_details, saved_research) = matches[0]
            if team_only is None:
                if currently_team and is_public:
                    raise HTTPException(409, "Reload the project before changing team access.")
                team_only = currently_team
            if is_public is None:
                is_public = currently_public and not team_only
            if not is_public and requester_id != userID:
                raise HTTPException(403, "Only the creator can make this project private.")
            if not is_public and username != current_username:
                raise HTTPException(403, "A private project cannot be transferred.")
            if requester_id != userID and not requester_is_admin:
                raise HTTPException(status_code=403, detail="You do not have permission to edit this card")
            if len(matches) > 1:
                raise HTTPException(status_code=409, detail="More than one card matches. Refresh the project list and try again.")
            if username != current_username:
                if not requester_is_admin:
                    raise HTTPException(status_code=403, detail="Only an admin can change the project creator")
                upload_cur.execute("SELECT UserID FROM Users WHERE username = %s AND email = %s", (username, email))
                new_owner = upload_cur.fetchone()
                if not new_owner:
                    raise HTTPException(
                        status_code=404,
                        detail="Card Creator username does not exist. Please enter a valid existing username.",
                    )
                userID = new_owner[0]
        else:
            upload_cur.execute(
                "SELECT userID FROM Users WHERE username = %s AND email = %s",
                (username, email)
            )
            user_row = upload_cur.fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="No account matches this username and account email. Please sign in again before uploading.")
            if user_row[0] != requester_id:
                raise HTTPException(status_code=403, detail="Create the project with the account you are signed in to.")
            userID = requester_id
            team_only = bool(team_only)
            if is_public is None:
                is_public = not team_only
            if draft_id is not None:
                # Consume once in this transaction. A failed save leaves the draft intact.
                from endpoint_files.project_drafts import consume_draft
                consume_draft(upload_cur, requester_id, draft_id, draft_version)

        if update and original_details is not None:
            try:
                original = json.loads(original_details)
            except (ValueError, RecursionError):
                raise HTTPException(422, "Invalid project details snapshot.") from None
            if not isinstance(original, dict):
                raise HTTPException(422, "Invalid project details snapshot.")
            if original != saved_details:
                raise HTTPException(409, "Project details changed. Reload the project before saving.")

        # Compare the research snapshot under the card lock. Gallery edits
        # also move updated_at and shouldn't invalidate the owner's own form.
        if update and original_research is not None:
            try:
                original = json.loads(original_research)
            except (ValueError, RecursionError):
                raise HTTPException(422, "Invalid research snapshot.") from None
            if not isinstance(original, dict):
                raise HTTPException(422, "Invalid research snapshot.")
            if original != saved_research:
                raise HTTPException(409, "Research details changed. Reload the project before saving.")

        # The row lock on edits protects partial updates and date validation.
        research_json = json.dumps(merge_research(research, saved_research if update else None))

        # --------------------------------------------------
        # Map category name to ID
        # --------------------------------------------------
        category_map = {"River": 1, "Watershed": 2, "Places": 3, "None": 4, "Other": 5}
        if category not in category_map:
            raise HTTPException(status_code=400, detail="Invalid category")
        categoryID = category_map[category]

        # --------------------------------------------------
        # Validate inputs
        # --------------------------------------------------
        if len(title) > 255:
            raise HTTPException(status_code=400, detail="Title exceeds 255 characters")

        # For polygon/image overlays, compute centroid from vertices if lat/lng not provided
        if (location_type in ("polygon", "image")) and polygon_coordinates and (not latitude or not longitude):
            try:
                parsed_coords = json.loads(polygon_coordinates)
                # Handle envelope format: { vertices: [...], fillColor, lineStyle }
                if isinstance(parsed_coords, dict) and "vertices" in parsed_coords:
                    verts = parsed_coords["vertices"]
                else:
                    verts = parsed_coords
                if len(verts) >= 3:
                    latitude_val = sum(float(v["lat"]) for v in verts) / len(verts)
                    longitude_val = sum(float(v["lng"]) for v in verts) / len(verts)
                else:
                    raise HTTPException(status_code=400, detail="Polygon must have at least 3 vertices")
            except (json.JSONDecodeError, KeyError):
                raise HTTPException(status_code=400, detail="Invalid polygon_coordinates format")
        elif latitude and longitude:
            try:
                latitude_val = float(latitude)
                longitude_val = float(longitude)
            except ValueError:
                raise HTTPException(status_code=400, detail="Latitude/Longitude must be numeric")
            if not (-90 <= latitude_val <= 90):
                raise HTTPException(status_code=400, detail="Latitude must be between -90 and 90")
            if not (-180 <= longitude_val <= 180):
                raise HTTPException(status_code=400, detail="Longitude must be between -180 and 180")
        else:
            raise HTTPException(status_code=400, detail="Either lat/lng or polygon coordinates are required")


        # --------------------------------------------------
        # A formerly public cloud file cannot be made private by changing metadata.
        if update and currently_public and not is_public and os.getenv('LOCAL_TEST_MODE') != '1':
            upload_cur.execute("""
                SELECT url FROM (
                    SELECT Thumbnail_Link AS url FROM Cards WHERE CardID=%s
                    UNION ALL SELECT ImageURL FROM CardImages WHERE CardID=%s
                    UNION ALL SELECT OriginalURL FROM CardImages WHERE CardID=%s
                    UNION ALL SELECT File_Link FROM Files WHERE CardID=%s
                ) assets WHERE url IS NOT NULL AND url <> '' AND url <> %s
            """, (nextcardid, nextcardid, nextcardid, nextcardid, DEFAULT_THUMBNAIL_URL))
            azure_storage.require_private_assets([row[0] for row in upload_cur.fetchall()])

        if not is_public and (thumbnail or images or files):
            azure_storage.project_container(True)

        # Upload thumbnail (custom or default)
        # --------------------------------------------------
        if thumbnail is not None:
            # User uploaded a new file
            if location_type == 'image':
                thumbnail_url = upload_image(thumbnail, private=not is_public)
            else:
                from .images import save_image_asset
                thumbnail_asset = save_image_asset(thumbnail, private=not is_public)
                thumbnail_url = thumbnail_asset['url']
        elif update and thumbnail_link:
            # Never associate another project's file using a submitted address.
            upload_cur.execute("SELECT ImageURL FROM CardImages WHERE CardID=%s AND ImageURL=%s", (nextcardid, thumbnail_link))
            existing = upload_cur.fetchone()
            thumbnail_url = existing[0] if existing else None
        else:
            # No thumbnail provided at all — use default
            thumbnail_url = None if update else DEFAULT_THUMBNAIL_URL


        # --------------------------------------------------
        # Insert or update card metadata
        # --------------------------------------------------
        enable_commits = False
        if update:
            upload_cur.execute("""
                UPDATE Cards
                SET Name=%s, Title=%s, Latitude=%s, Longitude=%s, CategoryID=%s,
                    Description=%s, Organization=%s, Funding=%s, Link=%s, LinkText=%s,
                    Thumbnail_Link=COALESCE(%s, Thumbnail_Link), UserID=%s,
                    LocationType=%s, PolygonFillColor=%s, PolygonLineStyle=%s,
                    team_only=%s, research=%s::jsonb, updated_at=statement_timestamp(),
                    is_public=%s, ContactEmail=COALESCE(%s, ContactEmail), GalleryLayout=COALESCE(%s, GalleryLayout)
                WHERE CardID=%s
            """, (name, title, latitude_val, longitude_val, categoryID, description, org,
                  funding, link, link_text, thumbnail_url, userID, location_type or "point",
                  polygon_fill_color or '#0077c0', polygon_line_style or 'solid',
                  team_only, research_json, is_public, contact_email, gallery_layout, nextcardid))
            if thumbnail_asset:
                from .images import reserve_image_slots
                reserve_image_slots(nextcardid, 1, cursor=upload_cur)
                upload_cur.execute("""
                    INSERT INTO CardImages (CardID, ImageURL, DisplayOrder, AltText, OriginalURL, ImageWidth, ImageHeight)
                    VALUES (%s, %s, (SELECT COALESCE(MAX(DisplayOrder), -1)+1 FROM CardImages WHERE CardID=%s), '', %s, %s, %s)
                """, (nextcardid, thumbnail_url, nextcardid, thumbnail_asset['original_url'], thumbnail_asset['width'], thumbnail_asset['height']))
            upload_cur.execute("DELETE FROM CardTags WHERE CardID=%s", (nextcardid,))
            # Delete old polygon vertices on update
            upload_cur.execute("DELETE FROM CardPolygonVertices WHERE CardID=%s", (nextcardid,))
        else:
            upload_cur.execute("""
                INSERT INTO Cards
                    (CardID, UserID, Name, Title, Latitude, Longitude, CategoryID,
                     Description, Organization, Funding, Link, LinkText, Thumbnail_Link, LocationType,
                     PolygonFillColor, PolygonLineStyle, team_only, research, updated_at, is_public, ContactEmail, GalleryLayout)
                VALUES
                    (nextval('project_card_id_seq'), %s, %s, %s, %s, %s, %s,
                     %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, statement_timestamp(), %s, %s, %s)
                RETURNING CardID
            """, (userID, name, title, latitude_val, longitude_val,
                  categoryID, description, org, funding, link, link_text, thumbnail_url, location_type or "point",
                  polygon_fill_color or '#0077c0', polygon_line_style or 'solid',
                  team_only, research_json, is_public, contact_email if contact_email is not None else email, gallery_layout or 'featured'))
            nextcardid = upload_cur.fetchone()[0]

        # --------------------------------------------------
        # Handle overlay vertices (polygon/image)
        # --------------------------------------------------
        if presentations:
            upload_cur.execute("SELECT ImageID FROM CardImages WHERE CardID=%s", (nextcardid,))
            owned = {row[0] for row in upload_cur.fetchall()}
            if not set(presentations).issubset(owned):
                raise HTTPException(422, 'Framing can only be changed for this project’s images.')
            for image_id, presentation in presentations.items():
                upload_cur.execute("UPDATE CardImages SET Presentation=%s::jsonb WHERE CardID=%s AND ImageID=%s", (json.dumps(presentation), nextcardid, image_id))

        if selected_image_ids is not None:
            upload_cur.execute("SELECT ImageID FROM CardImages WHERE CardID=%s", (nextcardid,))
            owned_image_ids = {row[0] for row in upload_cur.fetchall()}
            if not set(selected_image_ids).issubset(owned_image_ids):
                raise HTTPException(status_code=422, detail="Selected images must belong to this card")
            upload_cur.execute("UPDATE Cards SET GalleryImageIDs=%s::jsonb WHERE CardID=%s", (json.dumps(selected_image_ids), nextcardid))
            from endpoint_files.images import sync_gallery_thumbnail
            sync_gallery_thumbnail(nextcardid, cursor=upload_cur)

        if location_type in ("polygon", "image") and polygon_coordinates:
            try:
                parsed = json.loads(polygon_coordinates)
                ring_styles = []
                # Support new envelope format: { vertices: [...], fillColor, lineStyle }
                # Extract style from JSON envelope when Form params are missing/default
                if isinstance(parsed, dict):
                    if not polygon_fill_color and parsed.get("fillColor"):
                        polygon_fill_color = parsed["fillColor"]
                    if not polygon_fill_opacity and parsed.get("fillOpacity") is not None:
                        polygon_fill_opacity = str(parsed["fillOpacity"])
                    if not polygon_line_style and parsed.get("lineStyle"):
                        polygon_line_style = parsed["lineStyle"]
                    if isinstance(parsed.get("ringStyles"), list):
                        ring_styles = parsed["ringStyles"]

                # Determine rings: new multi-ring format {rings: [[{lat,lng},...], ...]} or
                # legacy single-ring format {vertices: [{lat,lng},...]} or plain array
                if isinstance(parsed, dict) and "rings" in parsed:
                    rings = parsed["rings"]  # list of rings (each ring = list of vertices)
                elif isinstance(parsed, dict) and "vertices" in parsed:
                    rings = [parsed["vertices"]]  # single ring
                elif isinstance(parsed, list):
                    rings = [parsed]  # legacy plain array
                else:
                    rings = []

                if not polygon_fill_color and ring_styles and isinstance(ring_styles[0], dict):
                    polygon_fill_color = ring_styles[0].get("fillColor") or polygon_fill_color
                if not polygon_line_style and ring_styles and isinstance(ring_styles[0], dict):
                    polygon_line_style = ring_styles[0].get("lineStyle") or polygon_line_style

                minimum_vertices = 4 if location_type == "image" else 3
                # For polygon: require at least one ring with enough vertices
                all_vertices_flat = [v for ring in rings for v in ring]
                if not rings or len(all_vertices_flat) < minimum_vertices:
                    raise HTTPException(
                        status_code=400,
                        detail="Image overlay must have 4 vertices" if location_type == "image" else "Polygon must have at least 3 vertices"
                    )

                # Re-run UPDATE with the (possibly corrected) style values
                upload_cur.execute("""
                    UPDATE Cards SET PolygonFillColor=%s, PolygonLineStyle=%s WHERE CardID=%s
                """, (polygon_fill_color or '#0077c0', polygon_line_style or 'solid', nextcardid))

                total_inserted = 0
                for ring_idx, ring in enumerate(rings):
                    ring_style = ring_styles[ring_idx] if ring_idx < len(ring_styles) and isinstance(ring_styles[ring_idx], dict) else {}
                    ring_fill_color = ring_style.get("fillColor") or polygon_fill_color or '#0077c0'
                    ring_line_style = ring_style.get("lineStyle") or polygon_line_style or 'solid'
                    ring_fill_opacity_raw = ring_style.get("fillOpacity", polygon_fill_opacity)
                    try:
                        ring_fill_opacity = float(ring_fill_opacity_raw) if ring_fill_opacity_raw is not None else 0.2
                    except (TypeError, ValueError):
                        ring_fill_opacity = 0.2
                    for vertex_order, vertex in enumerate(ring):
                        v_lat = float(vertex["lat"])
                        v_lng = float(vertex["lng"])
                        if not (-90 <= v_lat <= 90) or not (-180 <= v_lng <= 180):
                            raise HTTPException(status_code=400, detail=f"Vertex {vertex_order} in ring {ring_idx} has invalid coordinates")
                        upload_cur.execute(
                            """
                            INSERT INTO CardPolygonVertices
                                (CardID, RingIndex, VertexOrder, Latitude, Longitude, FillColor, FillOpacity, LineStyle)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                            """,
                            (nextcardid, ring_idx, vertex_order, v_lat, v_lng, ring_fill_color, ring_fill_opacity, ring_line_style)
                        )
                        total_inserted += 1

            except json.JSONDecodeError:
                raise HTTPException(status_code=400, detail="Invalid polygon_coordinates JSON format")

        # --------------------------------------------------
        # Handle multi-point cards (multiple markers, optional per-point icon)
        # --------------------------------------------------
        if location_type == "multipoint" and multipoint_coordinates:
            try:
                parsed_points = json.loads(multipoint_coordinates)
            except json.JSONDecodeError:
                raise HTTPException(status_code=400, detail="Invalid multipoint_coordinates JSON format")

            if isinstance(parsed_points, dict) and isinstance(parsed_points.get("points"), list):
                parsed_points = parsed_points["points"]
            if not isinstance(parsed_points, list) or len(parsed_points) < 1:
                raise HTTPException(status_code=400, detail="Multi-point card must have at least one point")

            mp_inserted = 0
            for point_order, point in enumerate(parsed_points):
                p_lat = float(point["lat"])
                p_lng = float(point["lng"])
                if not (-90 <= p_lat <= 90) or not (-180 <= p_lng <= 180):
                    raise HTTPException(status_code=400, detail=f"Point {point_order} has invalid coordinates")
                p_icon = point.get("icon") if isinstance(point, dict) else None
                if isinstance(p_icon, str):
                    p_icon = p_icon[:60]
                p_color = point.get("color") if isinstance(point, dict) else None
                if isinstance(p_color, str):
                    p_color = p_color[:20]
                else:
                    p_color = None
                p_opacity = point.get("opacity") if isinstance(point, dict) else None
                try:
                    p_opacity = min(1.0, max(0.0, float(p_opacity))) if p_opacity is not None else None
                except (TypeError, ValueError):
                    p_opacity = None
                upload_cur.execute(
                    """
                    INSERT INTO CardPolygonVertices
                        (CardID, RingIndex, VertexOrder, Latitude, Longitude, Icon, FillColor, FillOpacity)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (nextcardid, 0, point_order, p_lat, p_lng, p_icon, p_color, p_opacity)
                )
                mp_inserted += 1


        enable_commits = True

        # --------------------------------------------------
        # Handle Tags
        # --------------------------------------------------
        if tags:
            user_tags = [tag.strip() for tag in tags.split(",") if tag.strip()]
            upload_cur.execute("SELECT TagLabel FROM Tags")
            all_tag_list = upload_cur.fetchall()
            master_tags = set(tag[0] for tag in all_tag_list)
            new_tags = list(set(user_tags) - master_tags)
            existing_tags = list(set(user_tags) & master_tags)

            if new_tags:
                upload_cur.execute("SELECT MAX(TagID) FROM Tags")
                maxtagid = upload_cur.fetchone()
                start_id = (maxtagid[0] or 0) + 1
                new_tag_ids = [start_id + i for i in range(len(new_tags))]
                upload_cur.executemany("INSERT INTO Tags (TagID, TagLabel) VALUES (%s, %s)",
                                list(zip(new_tag_ids, new_tags)))
                upload_cur.executemany("INSERT INTO CardTags (CardID, TagID) VALUES (%s, %s)",
                                [(nextcardid, tag_id) for tag_id in new_tag_ids])

            if existing_tags:
                upload_cur.execute("SELECT TagID FROM Tags WHERE TagLabel IN %s", (tuple(existing_tags),))
                results = upload_cur.fetchall()
                upload_cur.executemany("INSERT INTO CardTags (CardID, TagID) VALUES (%s, %s)",
                                [(nextcardid, tag_id[0]) for tag_id in results])


        # --------------------------------------------------
        # Handle file uploads (compress → upload → record)
        # --------------------------------------------------
        if files:
            for file_index, file in enumerate(files):
                tmp_path = zip_path = None
                try:
                    with tempfile.NamedTemporaryFile(delete=False) as tmp:
                        file.file.seek(0)
                        tmp.write(file.file.read())
                        tmp_path = tmp.name

                    zip_path = compress_file(tmp_path, original_name=file.filename)
                    filesizeNEW = os.path.getsize(zip_path)

                    upload_cur.execute("SELECT MAX(FileID) FROM Files")
                    maxFileid = upload_cur.fetchone()
                    nextfileid = (maxFileid[0] or 0) + 1

                    safe_filename = os.path.splitext(os.path.basename(file.filename))[0]
                    destination_path = f"files/{uuid.uuid4().hex}.zip"

                    public_url = upload_to_bucket(destination_path, zip_path, "application/zip", azure_storage.project_container(not is_public))
                    if not public_url:
                        raise Exception("Upload to Azure failed")


                    upload_cur.execute(
                        'INSERT INTO Files (fileid, CardID, filename, file_link, filesize, fileextension) '
                        'VALUES (%s, %s, %s, %s, %s, %s)',
                        (nextfileid, nextcardid, safe_filename, public_url, filesizeNEW, ".zip")
                    )

                    description = resolve_attachment_token(description, attachment_tokens[file_index], nextfileid)
                    enable_commits = True

                except Exception as e:
                    upload_conn.rollback()

                    raise HTTPException(status_code=500, detail="File upload failed.") from None
                finally:
                    for path in [tmp_path, zip_path]:
                        if path and os.path.exists(path):
                            os.remove(path)
            upload_cur.execute('UPDATE cards SET description = %s WHERE cardid = %s', (description, nextcardid))

        # --------------------------------------------------
        # Final commit
        # --------------------------------------------------
        if enable_commits:
            upload_conn.commit()
            metadata_committed = True

        # --------------------------------------------------
        # Populate CardImages for newly created cards
        # --------------------------------------------------
        if not update and not defer_images and location_type == "image":
            try:
                from endpoint_files.images import save_image_asset as _save_img
                if images:
                    for idx, img_file in enumerate(images):
                        try:
                            asset = _save_img(img_file, private=not is_public)
                            upload_cur.execute(
                                "INSERT INTO CardImages (CardID, ImageURL, DisplayOrder, AltText, OriginalURL, ImageWidth, ImageHeight) VALUES (%s, %s, %s, '', %s, %s, %s)",
                                (nextcardid, asset['url'], idx, asset['original_url'], asset['width'], asset['height'])
                            )
                        except Exception:
                            logger.warning("Could not store a project image.")
                upload_conn.commit()

            except Exception as img_err:

                try:
                    upload_conn.rollback()
                except Exception:
                    pass
        elif not update and not defer_images:
            try:
                from endpoint_files.images import save_image_asset as _save_img
                # Use the already-uploaded thumbnail as the first gallery image
                if thumbnail_asset:
                    upload_cur.execute(
                        "INSERT INTO CardImages (CardID, ImageURL, DisplayOrder, AltText, OriginalURL, ImageWidth, ImageHeight) VALUES (%s, %s, 0, '', %s, %s, %s)",
                        (nextcardid, thumbnail_url, thumbnail_asset['original_url'], thumbnail_asset['width'], thumbnail_asset['height'])
                    )
                else:
                    upload_cur.execute(
                        "INSERT INTO CardImages (CardID, ImageURL, DisplayOrder, AltText) VALUES (%s, %s, 0, '')",
                        (nextcardid, thumbnail_url)
                    )
                # Upload and insert any additional images (index 1+ since index 0 == thumbnail)
                if images and len(images) > 1:
                    for idx, img_file in enumerate(images[1:], start=1):
                        try:
                            asset = _save_img(img_file, private=not is_public)
                            upload_cur.execute(
                                "INSERT INTO CardImages (CardID, ImageURL, DisplayOrder, AltText, OriginalURL, ImageWidth, ImageHeight) VALUES (%s, %s, %s, '', %s, %s, %s)",
                                (nextcardid, asset['url'], idx, asset['original_url'], asset['width'], asset['height'])
                            )
                        except Exception:
                            logger.warning("Could not store a project image.")
                upload_conn.commit()

            except Exception as img_err:

                try:
                    upload_conn.rollback()
                except Exception:
                    pass

        return {"message": "Card uploaded successfully", "card_id": nextcardid}

    except HTTPException:
        upload_conn.rollback()
        if thumbnail_asset and not metadata_committed:
            for url in (thumbnail_asset['url'], thumbnail_asset['original_url']):
                try:
                    azure_storage.delete_from_url(url)
                except Exception:
                    pass
        raise
    except Exception as e:
        upload_conn.rollback()
        if thumbnail_asset and not metadata_committed:
            for url in (thumbnail_asset['url'], thumbnail_asset['original_url']):
                try:
                    azure_storage.delete_from_url(url)
                except Exception:
                    pass

        raise HTTPException(status_code=500, detail="Unable to save the project.") from None
    finally:
        try:
            if upload_cur is not None:
                upload_cur.close()
        finally:
            release_request_connection(upload_conn)
