"""Exercise the real favorites routes with isolated database and storage doubles."""

import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi import FastAPI


class BookmarkTests(unittest.IsolatedAsyncioTestCase):
    headers = {"Authorization": "Bearer " + "f" * 43}
    member = (17, "reader@example.invalid", False)
    paths = ("/bookmarkCard", "/unbookmarkCard", "/getBookmarkedCards")

    @classmethod
    def setUpClass(cls):
        folder = Path(__file__).resolve().parents[1] / "endpoint_files"
        package = types.ModuleType("endpoint_files")
        package.__path__ = [str(folder)]
        package.azure_storage = MagicMock()
        cls.db = MagicMock()
        spec = importlib.util.spec_from_file_location("endpoint_files.bookmark_routes", folder / "card.py")
        routes = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"database": cls.db, "endpoint_files": package}):
            spec.loader.exec_module(routes)
        cls.app = FastAPI()
        cls.app.include_router(routes.card_router)

    async def asyncSetUp(self):
        self.db.reset_mock()
        self.connection = MagicMock()
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.db.get_request_connection.return_value = self.connection
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        self.db.cur.execute.assert_not_called()
        if self.db.get_request_connection.return_value is not None:
            self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)

    async def request(self, path, *, headers=None, **fields):
        if path == "/getBookmarkedCards":
            return await self.client.get(path, headers=headers, params=fields)
        return await self.client.post(path, headers=headers, data={"cardID": 42, **fields})

    async def test_no_credentials_cannot_read_or_write_even_with_a_username(self):
        for path in self.paths:
            response = await self.request(path, username="Reader")
            self.assertEqual(response.status_code, 401)
        self.db.get_request_connection.assert_not_called()

    async def test_revoked_or_suspended_session_cannot_read_or_write(self):
        self.cursor.fetchone.return_value = None
        for path in self.paths:
            response = await self.request(path, headers=self.headers)
            self.assertEqual(response.status_code, 401)
            self.assertIn("NOT u.Is_Suspended", self.cursor.execute.call_args.args[0])

    async def test_revocation_while_waiting_for_user_lock_prevents_mutation(self):
        for path in self.paths[:2]:
            self.cursor.fetchone.side_effect = [self.member, None]
            response = await self.request(path, headers=self.headers)
            self.assertEqual(response.status_code, 401)
            self.assertIn("FROM AccountTokens", self.cursor.execute.call_args.args[0])

    async def test_legacy_username_must_match_session_even_for_an_administrator(self):
        admin = (3, "admin@example.invalid", True)
        for path in self.paths:
            self.cursor.fetchone.side_effect = [admin, None] if path == self.paths[2] else [admin, (1,), None]
            response = await self.request(path, headers=self.headers, username="Other")
            self.assertEqual(response.status_code, 403)
            self.assertEqual(self.cursor.execute.call_args.args[1], (3, "Other"))
        self.assertFalse(any("Favorites" in call.args[0] for call in self.cursor.execute.call_args_list))

    async def test_bookmark_uses_session_id_and_checks_visibility(self):
        self.cursor.fetchone.side_effect = [self.member, (1,), (1,)]
        response = await self.request("/bookmarkCard", headers=self.headers, user_id="888")
        self.assertEqual(response.status_code, 200)
        visible, insert = self.cursor.execute.call_args_list[-2:]
        self.assertIn("COALESCE(c.is_public, TRUE) OR c.UserID = %(viewer_id)s OR %(viewer_admin)s", visible.args[0])
        self.assertEqual(visible.args[1], {"card_id": 42, "viewer_id": 17, "viewer_admin": False})
        self.assertIn("INSERT INTO Favorites", insert.args[0])
        self.assertIn("ON CONFLICT DO NOTHING", insert.args[0])
        self.assertEqual(insert.args[1], (17, 42))
        self.connection.__exit__.assert_called_once_with(None, None, None)

    async def test_private_or_missing_project_is_not_added(self):
        self.cursor.fetchone.side_effect = [self.member, (1,), None]
        response = await self.request("/bookmarkCard", headers=self.headers)
        self.assertEqual(response.status_code, 404)
        self.assertFalse(any("INSERT INTO Favorites" in call.args[0] for call in self.cursor.execute.call_args_list))

    async def test_remove_with_matching_legacy_name_only_affects_the_viewer(self):
        self.cursor.fetchone.side_effect = [self.member, (1,), (1,)]
        response = await self.request("/unbookmarkCard", headers=self.headers, username="Reader")
        self.assertEqual(response.status_code, 200)
        delete, params = self.cursor.execute.call_args.args
        self.assertIn("DELETE FROM Favorites WHERE UserID = %s AND CardID = %s", delete)
        self.assertEqual(params, (17, 42))

    async def test_list_is_private_and_uses_the_same_account_after_a_rename(self):
        self.cursor.fetchone.return_value = self.member
        self.cursor.fetchall.return_value = [(42,), (91,)]
        response = await self.request("/getBookmarkedCards", headers=self.headers)
        self.assertEqual(response.json(), {"bookmarkedCards": [{"cardID": 42}, {"cardID": 91}]})
        self.assertIn("no-store", response.headers["cache-control"])
        sql, params = self.cursor.execute.call_args.args
        self.assertIn("f.UserID = %(viewer_id)s AND (COALESCE(c.is_public, TRUE) OR c.UserID = %(viewer_id)s OR %(viewer_admin)s", sql)
        self.assertIn("OR (c.team_only AND", sql)
        self.assertIn("pc.user_id = %(viewer_id)s", sql)
        self.assertEqual(params, {"viewer_id": 17, "viewer_admin": False})

    async def test_pool_exhaustion_and_database_errors_hide_internal_details(self):
        self.db.get_request_connection.return_value = None
        response = await self.request("/bookmarkCard", headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.db.release_request_connection.assert_not_called()
        self.db.get_request_connection.reset_mock()
        self.db.get_request_connection.return_value = self.connection
        self.cursor.execute.side_effect = RuntimeError("internal detail")
        with self.assertLogs("endpoint_files.bookmark_routes", level="ERROR") as logs:
            response = await self.request("/bookmarkCard", headers=self.headers)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("internal detail", response.text + str(logs.output))
        self.assertIs(self.connection.__exit__.call_args.args[0], RuntimeError)
