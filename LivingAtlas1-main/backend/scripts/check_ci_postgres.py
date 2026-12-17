"""Exercise real API/database contracts against a disposable, empty local database.

Run with the environment in .github/workflows/ci.yml. This refuses a populated
database, DATABASE_URL, remote hosts and databases other than livingatlas_test.
It never sends email or uploads to Azure. Synthetic fixtures remain until the
disposable database is removed; do not run against a developer's populated DB.
"""

import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import httpx
import psycopg2


BACKEND = Path(__file__).resolve().parents[1]
FIXTURE_PASSWORD = "synthetic-ci-user-password"
sys.path.insert(0, str(BACKEND))


def initialize_empty_database():
    if os.environ.get("CI_POSTGRES_TEST") != "1" or os.environ.get("LOCAL_TEST_MODE") != "1":
        raise RuntimeError("Set CI_POSTGRES_TEST=1 and LOCAL_TEST_MODE=1 for a disposable database")

    from local_config import load_local_config

    load_local_config()  # Rejects remote hosts, DATABASE_URL and non-test DB names.
    connection = psycopg2.connect(
        host=os.environ["DB_HOST"], port=os.environ.get("DB_PORT", "5432"),
        dbname=os.environ["DB_NAME"], user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"], sslmode="disable", connect_timeout=10,
    )
    try:
        with connection, connection.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public'")
            if cursor.fetchone()[0]:
                raise RuntimeError("Refusing to initialize a populated database; use a fresh disposable instance")
            project = BACKEND.parent
            for path in (
                project / "database/database_schema/livingAtlasTables.sql",
                BACKEND / "scripts/local_test_schema.sql",
                project / "database/migrations/001_create_card_images_table.sql",
                project / "database/migrations/002_create_user_layer_selections.sql",
                BACKEND / "create_arcgis_services_table.sql",
            ):
                cursor.execute(path.read_text(encoding="utf-8"))
    finally:
        connection.close()


class PostgreSQLContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Fail unexpected outbound email/HTTP calls; API requests stay in-process.
        cls.external_http = patch("requests.sessions.Session.request", side_effect=AssertionError("External HTTP is forbidden in CI"))
        cls.external_http.start()
        cls.addClassCleanup(cls.external_http.stop)

        import database
        from main import app

        cls.database = database
        cls.app = app
        cls.addClassCleanup(cls.close_database)
        if database.conn is None:
            raise RuntimeError("Application did not connect to the isolated PostgreSQL service")
        cls.seed_users([(1, "ci_owner", "ci_owner@example.invalid", False)])
        with database.conn, database.conn.cursor() as cursor:
            cursor.execute("INSERT INTO Categories (CategoryID, CategoryLabel) VALUES (1, 'CI fixture')")
            cursor.execute("""
                INSERT INTO Cards (CardID, UserID, Title, Latitude, Longitude, CategoryID, is_public)
                VALUES (1, 1, 'Public CI fixture', 46, -117, 1, TRUE),
                       (2, 1, 'Private CI fixture', 46, -117, 1, FALSE);
                INSERT INTO Tags (TagID, TagLabel) VALUES (2, 'Private stream');
                INSERT INTO CardTags (CardID, TagID) VALUES (2, 2);
                INSERT INTO CardPolygonVertices (CardID, VertexOrder, Latitude, Longitude)
                VALUES (2, 0, 46, -117);
                INSERT INTO Files (FileID, CardID, FileName, FileExtension, file_link)
                VALUES (2, 2, 'survey.csv', 'csv', 'local://private/survey.csv');
                INSERT INTO CardImages (ImageID, CardID, ImageURL)
                VALUES (2, 2, '/uploads/local_test/ci-private/card_images/survey.png');
                INSERT INTO user_custom_layers (id, user_email, service_key, label, url, type, geojson)
                VALUES (2, 'ci_owner@example.invalid', 'survey', 'Survey', 'local://survey', 'uploaded',
                        '{"type":"FeatureCollection","features":[]}');
                INSERT INTO CardArcGISLinks (id, card_id, service_key, display_name, item_type,
                                            state_code, folder_name, custom_layer_id)
                VALUES (2, 2, 'survey', 'Survey', 'uploaded_custom', 'WA', 'Root', 2)
            """)

    @classmethod
    def close_database(cls):
        if cls.database._request_pool is not None:
            cls.database._request_pool.closeall()
        if cls.database.cur is not None:
            cls.database.cur.close()
        if cls.database.conn is not None:
            cls.database.conn.close()

    def request(self, method, path, **kwargs):
        async def send():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://testserver") as client:
                return await client.request(method, path, **kwargs)
        return asyncio.run(send())

    def test_gis_conversion_saves_and_restores_uploaded_geometry(self):
        import io
        import json
        from tempfile import TemporaryDirectory
        from zipfile import ZipFile, ZIP_DEFLATED
        import fiona
        with TemporaryDirectory() as directory:
            root = Path(directory)
            with fiona.open(root / "fixture.gdb", "w", driver="OpenFileGDB", layer="Areas", crs="EPSG:3857", schema={"geometry": "Point", "properties": {"name": "str"}}) as output:
                output.write({"geometry": {"type": "Point", "coordinates": [-13600000, 5900000]}, "properties": {"name": "Synthetic GIS fixture"}})
            zipped = io.BytesIO()
            with ZipFile(zipped, "w", ZIP_DEFLATED) as archive:
                for file in root.rglob("*"):
                    if file.is_file():
                        archive.write(file, file.relative_to(root).as_posix())
            response = self.request("POST", "/arcgis/custom-layers/import-gis", files={"file": ("fixture.zip", zipped.getvalue(), "application/zip")})
        self.assertEqual(response.status_code, 200, response.text)
        geojson = response.json()["layers"][0]["geojson"]
        self.assertTrue(-123 < geojson["features"][0]["geometry"]["coordinates"][0] < -122)
        owner = self.sign_in("ci_owner@example.invalid")
        response = self.request("POST", "/arcgis/custom-layers/save", headers=owner, json={
            "user_email": "ci_owner@example.invalid", "service_key": "gis-roundtrip", "label": "GIS fixture", "url": "local://gis-roundtrip",
            "type": "uploaded", "geojson": json.dumps(geojson),
        })
        self.assertEqual(response.status_code, 200, response.text)
        try:
            params = {"user_email": "ci_owner@example.invalid", "service_key": "gis-roundtrip"}
            response = self.request("GET", "/arcgis/custom-layers/geojson", headers=owner, params=params)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["geojson"], geojson)
            response = self.request("GET", "/arcgis/custom-layers", headers=owner, params={"user_email": "ci_owner@example.invalid"})
            self.assertTrue(any(row["key"] == "gis-roundtrip" and row["type"] == "uploaded" for row in response.json()))
        finally:
            self.request("DELETE", "/arcgis/custom-layers", headers=owner, json=params)

    @classmethod
    def seed_users(cls, users):
        from sessions import hash_password

        salt = b"synthetic-ci-salt"
        hashed = hash_password(FIXTURE_PASSWORD, salt)
        with cls.database.conn, cls.database.conn.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO users (userid, username, email, is_admin, hashedpassword, salt) VALUES (%s, %s, %s, %s, %s, %s)",
                [(*user, hashed, salt) for user in users],
            )

    def sign_in(self, email, password=FIXTURE_PASSWORD):
        response = self.request("POST", "/profileAccount", json={"email": email, "password": password})
        self.assertEqual(response.status_code, 200)
        return {"Authorization": f"Bearer {response.json()['session_token']}"}

    def test_card_comment_visibility_moderation_and_card_deletion(self):
        member_email, admin_email = "commenter@example.invalid", "moderator@example.invalid"
        self.seed_users([(501, "Commenter", member_email, False), (502, "Moderator", admin_email, True)])
        public, private = "/cards/1/comments", "/cards/2/comments"
        try:
            owner = self.sign_in("ci_owner@example.invalid")
            member = self.sign_in(member_email)
            admin = self.sign_in(admin_email)

            def post(path, body):
                response = self.request("POST", path, headers=member, json={"body": body})
                self.assertEqual(response.status_code, 201, response.text)
                self.assertEqual(response.json()["username"], "Commenter")
                return response.json()

            self.assertEqual(self.request("POST", public, json={"body": "Guest"}).status_code, 401)
            self.assertTrue(self.request("GET", private, headers=owner).json()["can_delete"])
            note = self.request("POST", private, headers=owner, json={"body": "Survey note"})
            self.assertEqual(note.status_code, 201)
            private_note = f"{private}/{note.json()['id']}"
            admin_view = self.request("GET", private, headers=admin).json()
            self.assertFalse(admin_view["can_post"])
            self.assertFalse(admin_view["can_delete"])
            self.assertIn(note.json(), admin_view["comments"])
            self.assertEqual(self.request("DELETE", private_note, headers=admin).status_code, 404)
            self.assertIn(note.json(), self.request("GET", private, headers=owner).json()["comments"])
            self.assertEqual(self.request("DELETE", private_note, headers=owner).status_code, 200)
            for other in (member, admin):
                self.assertEqual(self.request("POST", private, headers=other, json={"body": "Denied"}).status_code, 404)

            first = post(public, "Question about the river 🌊")
            second = post(public, "One more question")
            self.database._ensure_schema()
            guest_page = self.request("GET", public).json()
            self.assertEqual(guest_page["comments"], [second, first])
            self.assertFalse(guest_page["can_post"])
            page = self.request("GET", public, params={"before_id": second["id"]}, headers=member).json()
            self.assertEqual(page["comments"], [first])
            self.assertTrue(page["can_post"])
            self.assertFalse(page["can_delete"])
            target = f"{public}/{first['id']}"
            self.assertEqual(self.request("DELETE", target, headers=member).status_code, 403)
            self.assertEqual(self.request("DELETE", f"{private}/{first['id']}", headers=owner).status_code, 404)
            self.assertEqual(self.request("DELETE", target, headers=owner).status_code, 200)
            self.assertEqual(self.request("DELETE", f"{public}/{second['id']}", headers=admin).status_code, 200)
            self.assertEqual(self.request("GET", public).json()["comments"], [])

            # Use a separate card so deleting it never affects the shared visibility fixtures.
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("""
                    INSERT INTO Cards (CardID, UserID, Title, Latitude, Longitude, CategoryID, is_public)
                    VALUES (501, 1, 'CI discussion', 46, -117, 1, TRUE)
                """)
            post("/cards/501/comments", "Removed with this card")
            deleted = self.request("DELETE", "/deleteCard", headers=owner, params={
                "card_id": 501, "title": "CI discussion", "username": "ci_owner",
            })
            self.assertEqual(deleted.status_code, 200, deleted.text)
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("SELECT COUNT(*) FROM card_comments WHERE card_id = 501")
                self.assertEqual(cursor.fetchone()[0], 0)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM Cards WHERE CardID = 501")
                cursor.execute("DELETE FROM Users WHERE UserID IN (501, 502)")

    def test_suspension_preserves_comments_and_requires_a_fresh_session(self):
        admin_email, target_email = "active-admin@example.invalid", "other-admin@example.invalid"
        self.seed_users([(601, "Active admin", admin_email, True), (602, "Other admin", target_email, True)])
        path = "/cards/1/comments"
        try:
            admin = self.sign_in(admin_email)
            original = self.sign_in(target_email)
            second_device = self.sign_in(target_email)
            message = {"body": "Visible before suspension"}
            posted = self.request("POST", path, headers=original, json=message)
            self.assertEqual(posted.status_code, 201)
            suspend = {"email": target_email, "is_suspended": True}
            self.assertEqual(self.request("POST", "/set_user_suspension", headers=original, json=suspend).status_code, 409)
            self.assertEqual(self.request("POST", "/set_user_suspension", headers=admin, json=suspend).status_code, 200)
            self.assertEqual(self.request("POST", "/edit_user_role", headers=admin, json={
                "email": admin_email, "is_admin": False,
            }).status_code, 409)
            self.assertEqual(self.request("POST", "/profileAccount", json={
                "email": target_email, "password": FIXTURE_PASSWORD,
            }).status_code, 403)
            for device in (original, second_device):
                self.assertEqual(self.request("POST", path, headers=device, json=message).status_code, 401)
            self.assertEqual(self.request("GET", path).json()["comments"], [posted.json()])
            self.assertEqual(self.request("POST", "/set_user_suspension", headers=admin, json={
                "email": target_email, "is_suspended": False,
            }).status_code, 200)
            for device in (original, second_device):
                self.assertEqual(self.request("POST", path, headers=device, json=message).status_code, 401)
            fresh = self.sign_in(target_email)
            self.assertEqual(self.request("POST", path, headers=fresh, json={"body": "Back"}).status_code, 201)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM Users WHERE UserID IN (601, 602)")
        self.assertEqual(self.request("GET", path).json()["comments"], [])

    def test_profile_preferences_and_bookmarks_belong_to_the_signed_in_account(self):
        email, admin_email = "profile@example.invalid", "profile-admin@example.invalid"
        self.seed_users([(701, "Reader", email, False), (702, "ProfileAdmin", admin_email, True)])
        try:
            member, admin = self.sign_in(email), self.sign_in(admin_email)
            preferences = {"ui": {"cardViewMode": "list"}}

            def post(path, status=200, **kwargs):
                response = self.request("POST", path, headers=member, **kwargs)
                self.assertEqual(response.status_code, status, path)

            # Legacy clients still send a username. A rename must not move the bookmark.
            post("/bookmarkCard", data={"username": "Reader", "cardID": 1})
            post("/updateUsername", json={"email": email, "new_username": "Renamed"})
            post("/bookmarkCard", data={"cardID": 1})  # A repeated save is idempotent.
            post("/bookmarkCard", 404, data={"cardID": 2})  # Another user's private card.
            post("/updateBio", json={"bio": "Researcher"})
            post("/user_preferences", json={"email": email, "preferences": preferences})

            def check_denied(headers, status):
                bookmark = {"username": "Renamed", "cardID": 1}
                for method, path, payload in [
                    ("POST", "/updateUsername", {"json": {"email": email, "new_username": "Rejected"}}),
                    ("POST", "/updateBio", {"json": {"email": email, "bio": "Rejected"}}),
                    ("POST", "/uploadProfileImage", {
                        "data": {"email": email}, "files": {"image": ("avatar.png", b"unused", "image/png")},
                    }),
                    ("POST", "/user_preferences", {"json": {"email": email, "preferences": {"ui": {}}}}),
                    ("GET", "/user_preferences", {"params": {"email": email}}),
                    ("POST", "/bookmarkCard", {"data": bookmark}),
                    ("POST", "/unbookmarkCard", {"data": bookmark}),
                    ("GET", "/getBookmarkedCards", {"params": {"username": "Renamed"}}),
                ]:
                    result = self.request(method, path, headers=headers, **payload)
                    self.assertEqual(result.status_code, status, f"{method} {path}")

            with patch("endpoint_files.images.save_image_asset") as upload:
                check_denied({}, 401)
                check_denied(admin, 403)  # Administration does not grant access to another user's data.
                for suspended in (True, False):
                    response = self.request("POST", "/set_user_suspension", headers=admin, json={
                        "email": email, "is_suspended": suspended,
                    })
                    self.assertEqual(response.status_code, 200)
                    check_denied(member, 401)  # Resuming cannot restore revoked sessions.
                upload.assert_not_called()

            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("SELECT username, bio, profile_image FROM Users WHERE UserID IN (701, 702) ORDER BY UserID")
                self.assertEqual(cursor.fetchall(), [("Renamed", "Researcher", ""), ("ProfileAdmin", "", "")])
                cursor.execute("SELECT UserID, CardID FROM Favorites WHERE UserID IN (701, 702)")
                self.assertEqual(cursor.fetchall(), [(701, 1)])

            fresh = self.sign_in(email)
            saved = self.request("GET", "/user_preferences", headers=fresh, params={"email": email})
            self.assertEqual(saved.json()["preferences"], preferences)
            bookmarks = self.request("GET", "/getBookmarkedCards", headers=fresh)
            self.assertEqual(bookmarks.json()["bookmarkedCards"], [{"cardID": 1}])
            self.assertEqual(self.request("POST", "/unbookmarkCard", headers=fresh, data={"cardID": 1}).status_code, 200)
            self.assertEqual(self.request("GET", "/getBookmarkedCards", headers=fresh).json()["bookmarkedCards"], [])
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM Users WHERE UserID IN (701, 702)")

    def test_parallel_role_changes_keep_at_least_one_admin(self):
        admins = ("first-admin@example.invalid", "second-admin@example.invalid")
        self.seed_users([(201, "First admin", admins[0], True), (202, "Second admin", admins[1], True)])
        try:
            credentials = {email: self.sign_in(email) for email in admins}

            def demote(email):
                return self.request(
                    "POST", "/edit_user_role", json={"email": email, "is_admin": False}, headers=credentials[email],
                ).status_code

            with ThreadPoolExecutor(max_workers=2) as executor:
                statuses = list(executor.map(demote, admins))
            self.assertEqual(sorted(statuses), [200, 409])
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("SELECT COUNT(*) FROM users WHERE is_admin = TRUE")
                self.assertEqual(cursor.fetchone()[0], 1)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM users WHERE userid IN (201, 202)")

    def test_user_management_persists_roles_and_recovers_after_delete_conflict(self):
        admin_email = "admin@example.invalid"
        member_email = "member+test#1@example.invalid"
        self.seed_users([(101, "Admin", admin_email, True), (102, "Member", member_email, False)])
        try:
            promote = {"email": member_email, "is_admin": True}
            self.assertEqual(self.request("POST", "/edit_user_role", json=promote).status_code, 401)
            admin_headers = self.sign_in(admin_email)
            member_headers = self.sign_in(member_email)
            self.assertEqual(self.request("POST", "/edit_user_role", json=promote, headers=member_headers).status_code, 403)

            def admin_post(path, **kwargs):
                return self.request("POST", path, headers=admin_headers, **kwargs)

            response = admin_post("/edit_user_role", json=promote)
            self.assertEqual(response.status_code, 200, response.text)
            rows = admin_post("/list_database").json()["users"]
            self.assertTrue(next(row for row in rows if row["email"] == member_email)["is_admin"])
            self.assertEqual(admin_post("/delete_user/member%2Btest%231@example.invalid").status_code, 409)
            response = admin_post("/edit_user_role", json={"email": member_email, "is_admin": False})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(admin_post("/edit_user_role", json={"email": admin_email, "is_admin": False}).status_code, 409)
            # Existing owner has Cards references. Keep that content and recover the transaction.
            self.assertEqual(admin_post("/delete_user/ci_owner@example.invalid").status_code, 409)
            self.assertEqual(admin_post("/delete_user/member%2Btest%231@example.invalid").status_code, 200)
            self.assertEqual(admin_post("/delete_user/member%2Btest%231@example.invalid").status_code, 404)
            self.assertEqual(admin_post("/list_database").status_code, 200)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM users WHERE userid IN (101, 102)")

    def test_presence_tracks_heartbeats_expiry_and_logout_per_session(self):
        admin_email = "presence-admin@example.invalid"
        member_email = "presence-member@example.invalid"
        self.seed_users([(401, "Presence admin", admin_email, True), (402, "Presence member", member_email, False)])
        try:
            admin = self.sign_in(admin_email)
            first_device = self.sign_in(member_email)
            second_device = self.sign_in(member_email)

            def member():
                response = self.request("POST", "/list_database", headers=admin)
                self.assertEqual(response.status_code, 200)
                return next(row for row in response.json()["users"] if row["email"] == member_email)

            def heartbeat(headers):
                return self.request("POST", "/session/heartbeat", headers=headers)

            initial = member()
            self.assertEqual(initial["presence_status"], "unknown")
            self.assertIsNotNone(initial["last_online_at"])
            self.assertEqual(heartbeat(first_device).status_code, 204)
            self.assertEqual(member()["presence_status"], "online")

            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("""
                    UPDATE AccountTokens SET LastSeenAt = statement_timestamp() - INTERVAL '121 seconds'
                    WHERE UserID = 402 AND LastSeenAt IS NOT NULL
                """)
            self.assertEqual(member()["presence_status"], "offline")
            self.assertEqual(heartbeat(first_device).status_code, 204)
            self.assertEqual(heartbeat(second_device).status_code, 204)
            self.assertEqual(member()["last_online_at"], initial["last_online_at"])

            # A recently observed token must stop contributing once it expires.
            first_token = first_device["Authorization"].removeprefix("Bearer ")
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("""
                    UPDATE AccountTokens SET ExpiresAt = statement_timestamp() - INTERVAL '1 second'
                    WHERE TokenHash = %s
                """, (hashlib.sha256(first_token.encode()).hexdigest(),))
            self.assertEqual(heartbeat(first_device).status_code, 401)
            self.assertEqual(member()["presence_status"], "online")
            self.assertEqual(self.request("DELETE", "/session", headers=second_device).status_code, 204)
            self.assertEqual(heartbeat(second_device).status_code, 401)
            self.assertEqual(member()["presence_status"], "offline")
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM Users WHERE UserID IN (401, 402)")

    def test_password_recovery_token_is_single_use_and_revokes_existing_sessions(self):
        email = "recovery@example.invalid"
        self.seed_users([(301, "Recovery fixture", email, False)])
        try:
            old_session = self.sign_in(email)
            with patch("account.send_recovery_email") as mail:
                response = self.request("POST", "/forgot-password", json={"email": email})
            self.assertEqual(response.status_code, 200)
            mail.assert_called_once()
            reset_token = mail.call_args.args[1]
            reset_headers = {
                "Authorization": f"Bearer {reset_token}",
            }
            self.assertEqual(self.request("POST", "/list_database", headers=reset_headers).status_code, 401)
            self.assertEqual(self.request("POST", "/session/heartbeat", headers=reset_headers).status_code, 401)

            new_password = "synthetic-ci-recovery-password"
            reset = {"new_password": new_password, "reset_token": reset_token}
            self.assertEqual(self.request("POST", "/reset-password", json=reset).status_code, 200)
            self.assertEqual(self.request("POST", "/reset-password", json=reset).status_code, 401)
            self.assertEqual(self.request("POST", "/list_database", headers=old_session).status_code, 401)
            self.assertEqual(self.request("POST", "/profileAccount", json={
                "email": email, "password": FIXTURE_PASSWORD,
            }).status_code, 401)
            self.sign_in(email, new_password)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM users WHERE userid = 301")

    def signup(self, email):
        response = self.request("POST", "/uploadSignup", data={
            "username": "CI signup", "email": email, "password": "synthetic-ci-password",
        })
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_database_reads_apply_visibility_and_include_migrated_fields(self):
        response = self.request("GET", "/allCards")
        self.assertEqual(response.status_code, 200, response.text)
        cards = response.json()["data"]
        self.assertEqual([card["title"] for card in cards], ["Public CI fixture"])
        self.assertEqual(cards[0]["gallery_layout"], "featured")
        self.assertEqual(cards[0]["polygon_vertices"], [])
        self.assertEqual(cards[0]["images"], [])
        self.assertEqual(cards[0]["research"], {})
        self.assertIsNone(cards[0]["updated_at"])

        for path in ("/cards/summary", "/atlas/summary/taxonomy", "/atlas/summary"):
            response = self.request("GET", path, params={"q": "list projects", "force": True})
            self.assertEqual(response.status_code, 200, path)
            self.assertNotIn("Private", response.text)
            if path == "/cards/summary":
                self.assertIn("Total public cards: 1", response.json()["context"])

    def test_private_project_access_follows_the_session_across_all_views(self):
        owner_email = "ci_owner@example.invalid"
        member_email, admin_email = "viewer@example.invalid", "project-admin@example.invalid"
        self.seed_users([(801, "Viewer", member_email, False), (802, "ProjectAdmin", admin_email, True)])
        try:
            viewers = (
                ("guest", {}), ("member", self.sign_in(member_email)),
                ("admin", self.sign_in(admin_email)), ("owner", self.sign_in(owner_email)),
            )
            # Run the real authorization and database queries. Replace only the storage reads.
            with patch("endpoint_files.attachment_download.attachment_response", return_value={}) as file_read, \
                 patch("endpoint_files.images._image_response", return_value={}) as image_read:
                for role, headers in viewers:
                    with self.subTest(viewer=role):
                        self.check_project_views(headers, role, owner_email)
                        if role not in {"owner", "admin"}:
                            file_read.assert_not_called()
                            image_read.assert_not_called()
                self.assertEqual(file_read.call_count, 2)
                self.assertTrue(image_read.called)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM Users WHERE UserID IN (801, 802)")

    def test_research_search_edit_and_permalink_lifecycle(self):
        # The legacy fixtures inserted explicit IDs, as a database import would.
        self.database._ensure_schema()
        owner = self.sign_in("ci_owner@example.invalid")
        fields = {
            "name": "Morgan", "username": "ci_owner", "email": "ci_owner@example.invalid",
            "title": "Telemetry study", "org": "Watershed lab", "latitude": 46, "longitude": -117,
            "description": "<p>Salmon survey</p>", "defer_images": "true",
            "research": '{"start_year":2019,"end_year":2024,"study_area":"Yakima","variables":"10%"}',
        }
        ids = []

        def create():
            response = self.request("POST", "/uploadForm", headers=owner, data=fields)
            self.assertEqual(response.status_code, 200, response.text)
            ids.append(response.json()["card_id"])
            return ids[-1]

        try:
            first = create()
            detail = f"/card/{first}"
            original = self.request("GET", detail).json()
            self.assertEqual(original["research"]["start_year"], 2019)
            self.assertIsNotNone(original["updated_at"])
            for words, expected in [("10% YAKIMA morgan salmon watershed", [first]),
                                    ("10% 20%", []), ("salmon survey missing", [])]:
                cards = self.request("GET", "/searchBar", params={"titleSearch": words}).json()["data"]
                self.assertEqual([c["cardID"] for c in cards], expected)

            update = {**fields, "cardID": first, "update": "true", "original_username": "ci_owner",
                      "original_email": fields["email"], "original_title": fields["title"],
                      "title": "New study title", "research": '{"start_year":2025}'}
            self.assertEqual(self.request("POST", "/uploadForm", headers=owner, data=update).status_code, 422)
            update["research"] = '{"end_year":null,"status":"Ongoing"}'
            self.assertEqual(self.request("POST", "/uploadForm", headers=owner, data=update).status_code, 200)
            edited = self.request("GET", detail).json()
            self.assertEqual(edited["title"], update["title"])
            self.assertEqual(edited["date"], original["date"])
            self.assertGreater(edited["updated_at"], original["updated_at"])
            self.assertEqual(edited["research"], {
                "start_year": 2019, "study_area": "Yakima", "variables": "10%", "status": "Ongoing",
            })
            deleted = self.request("DELETE", "/deleteCard", headers=owner, params={
                "username": "ci_owner", "title": update["title"], "card_id": first,
            })
            self.assertEqual(deleted.status_code, 200)
            self.database._ensure_schema()
            self.assertGreater(create(), first)
            self.assertEqual(self.request("GET", detail).status_code, 404)
        finally:
            with self.database.conn, self.database.conn.cursor() as cursor:
                cursor.execute("DELETE FROM Cards WHERE CardID = ANY(%s)", (ids,))

    def check_project_views(self, headers, role, owner_email):
        def get(path, expected=200, **params):
            result = self.request("GET", path, headers=headers, params=params)
            self.assertEqual(result.status_code, expected, path)
            return result.json()

        # Legacy identity hints never select the viewer. Only an owner or
        # administrator can read the private project through this link.
        is_owner = role == "owner"
        visible = is_owner or role == "admin"
        hint = "viewer@example.invalid" if visible else owner_email
        for path, params in (
            ("/allCards", {"viewer_email": hint}),
            ("/allCardsByTag", {"categoryString": "CI fixture", "viewer_email": hint}),
            ("/searchBar", {"titleSearch": "CI fixture"}),
            ("/profileCards", {"username": "ci_owner"}),
            ("/getMarkers", {}),
        ):
            cards = get(path, **params)["data"]
            self.assertEqual([card["cardID"] for card in cards], [2, 1] if visible else [1], path)
            if visible:
                project = cards[0]
                self.assertFalse(project["is_public"], path)
                self.assertEqual(project["can_edit"], is_owner, path)
                self.assertEqual(project["polygon_vertices"][0]["lat"], 46)
                self.assertEqual(project["files"][0]["filename"], "survey.csv")
                self.assertNotIn("file_link", project["files"][0])

        self.assertEqual(get("/tagList")["tagList"], [["Private stream"]] if visible else [])
        filtered = get("/searchBar", titleSearch="fixture", tagString="Private stream", sortString="ClosestToPin,46,-117")
        self.assertEqual([card["cardID"] for card in filtered["data"]], [2] if visible else [])
        detail = get("/card/2", 200 if visible else 404, is_admin=True)
        if visible:
            self.assertEqual(detail["can_edit"], is_owner)
            self.assertEqual(detail["cardID"], 2)
        for path in ("/cardImages/2", "/cards/2/comments", "/cardArcGISLinks/public-custom-layer/2",
                     "/cardImageProxy/2", "/uploads/local_test/ci-private/card_images/survey.png"):
            get(path, 200 if visible else 404)
        get("/downloadFile", 200 if visible else 404, fileID=2)
        links = get("/cardArcGISLinks", card_id=2, user_email=hint)
        self.assertEqual([row["id"] for row in links["data"]], [2] if visible else [])
        if visible:
            self.assertEqual(links["data"][0]["can_manage"], is_owner)
        # Inspecting a linked project never opens the uploader's library.
        get("/arcgis/custom-layers/geojson", 200 if is_owner else (403 if headers else 401),
            user_email=owner_email, service_key="survey")

    def test_parallel_signups_allocate_unique_ids_and_reject_duplicate_email(self):
        emails = [f"signup-{index}@example.invalid" for index in range(8)]
        with ThreadPoolExecutor(max_workers=8) as executor:
            results = list(executor.map(self.signup, emails))
        self.assertTrue(all(result["success"] for result in results), results)

        with ThreadPoolExecutor(max_workers=4) as executor:
            duplicates = list(executor.map(self.signup, ["duplicate@example.invalid"] * 4))
        self.assertEqual(sum(result["success"] for result in duplicates), 1, duplicates)
        self.assertTrue(all(result["message"] == "Email must be unique" for result in duplicates if not result["success"]))

        with self.database.conn, self.database.conn.cursor() as cursor:
            cursor.execute("SELECT COUNT(*), COUNT(DISTINCT SignupID), COUNT(DISTINCT Email) FROM SignupData")
            self.assertEqual(cursor.fetchone(), (9, 9, 9))

    def test_startup_schema_can_be_applied_again_without_losing_data(self):
        self.database._ensure_schema()
        response = self.request("GET", "/allCards")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["data"]), 1)


if __name__ == "__main__":
    initialize_empty_database()
    unittest.main(verbosity=2)
