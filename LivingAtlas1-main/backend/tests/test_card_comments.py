"""Exercise comment routes without opening a database or contacting external services."""

import importlib.util
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi import FastAPI


class CardCommentTests(unittest.IsolatedAsyncioTestCase):
    url = "/cards/27/comments"
    headers = {"Authorization": "Bearer " + "c" * 43}
    owner = (7, "owner@example.invalid", False)
    member = (9, "member@example.invalid", False)
    admin = (3, "admin@example.invalid", True)
    public = (7, True, False)
    private = (7, False, False)
    posted = datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc)

    @classmethod
    def setUpClass(cls):
        cls.db = MagicMock()
        path = Path(__file__).resolve().parents[1] / "endpoint_files" / "card_comments.py"
        spec = importlib.util.spec_from_file_location("test_comment_routes", path)
        routes = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"database": cls.db}):
            spec.loader.exec_module(routes)
        cls.app = FastAPI()
        cls.app.include_router(routes.card_comments_router)

    async def asyncSetUp(self):
        self.connection = MagicMock()
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.db.reset_mock()
        self.db.get_request_connection.return_value = self.connection
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        if self.db.get_request_connection.return_value is not None:
            self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)

    async def test_public_listing_for_guest_is_bounded_and_cannot_claim_a_role(self):
        self.cursor.fetchone.return_value = self.public
        self.cursor.fetchall.return_value = [(i, "Neighbor", "Hello", self.posted) for i in range(69, 18, -1)]
        response = await self.client.get(self.url, params={"before_id": 70, "is_admin": True, "user_id": 7})
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["cache-control"])
        page = response.json()
        self.assertFalse(page["can_delete"])
        self.assertFalse(page["can_post"])
        self.assertTrue(page["has_more"])
        self.assertEqual(len(page["comments"]), 50)
        self.assertEqual(page["comments"][-1], {
            "id": 20, "username": "Neighbor", "body": "Hello", "created_at": self.posted.isoformat()
        })
        sql, params = self.cursor.execute.call_args.args
        self.assertIn("c.card_id = %s", sql)
        self.assertIn("c.id < %s", sql)
        self.assertIn("ORDER BY c.id DESC LIMIT %s", sql)
        self.assertEqual(params, (27, 70, 70, 51))

    async def test_private_discussion_is_read_only_for_non_owner_admins(self):
        for viewer in (None, self.member, self.owner, self.admin):
            with self.subTest(viewer=viewer):
                self.cursor.fetchone.side_effect = [viewer, self.private] if viewer else [self.private]
                self.cursor.fetchall.return_value = []
                response = await self.client.get(self.url, headers=self.headers if viewer else {})
                if viewer in (self.owner, self.admin):
                    self.assertEqual(response.json(), {
                        "comments": [], "can_post": viewer == self.owner,
                        "can_delete": viewer == self.owner, "has_more": False,
                    })
                else:
                    self.assertEqual(response.status_code, 404)
        self.assertEqual(self.cursor.fetchall.call_count, 2)
        for method, path, body in (("POST", self.url, {"body": "Hello"}), ("DELETE", self.url + "/1", None)):
            self.cursor.fetchone.side_effect = [self.admin, ("Admin",), self.admin, self.private]
            denied = await self.client.request(method, path, headers=self.headers, json=body)
            self.assertEqual(denied.status_code, 404)
        self.assertFalse(any("DELETE FROM" in c.args[0] or "INSERT INTO" in c.args[0]
                             for c in self.cursor.execute.call_args_list))

    async def test_team_discussion_distinguishes_viewers_editors_and_outsiders(self):
        team = (7, False, True)
        for role in (None, "viewer", "editor", "project_editor"):
            self.cursor.fetchone.side_effect = [self.member, team, (role,)]
            self.cursor.fetchall.return_value = []
            response = await self.client.get(self.url, headers=self.headers)
            self.assertEqual(response.status_code, 200 if role else 404)
            if role:
                self.assertEqual(response.json()["can_post"], role != "viewer")
                self.assertFalse(response.json()["can_delete"])
            self.cursor.fetchone.side_effect = [
                self.member, ("Neighbor",), self.member, team, (role,), (6, self.posted),
            ]
            post = await self.client.post(self.url, headers=self.headers, json={"body": "New"})
            self.assertEqual(post.status_code, {None: 404, "viewer": 403}.get(role, 201))

    async def test_guest_cannot_write_and_bad_credentials_do_not_fall_back_to_guest(self):
        self.assertEqual((await self.client.post(self.url, json={"body": "Hello"})).status_code, 401)
        self.assertEqual((await self.client.delete(self.url + "/1")).status_code, 401)
        self.db.get_request_connection.assert_not_called()
        self.cursor.fetchone.return_value = None
        for auth in ("Basic invalid", "Bearer short", self.headers["Authorization"]):
            response = await self.client.get(self.url, headers={"Authorization": auth})
            self.assertEqual(response.status_code, 401)
        self.cursor.fetchall.assert_not_called()

    async def test_post_uses_session_author_and_preserves_plain_text(self):
        body = "Where's the source?\n河流 🌊"
        self.cursor.fetchone.side_effect = [self.member, ("Neighbor",), self.member, self.public, (6, self.posted)]
        response = await self.client.post(self.url, headers=self.headers, json={"body": f"  {body}\n"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json(), {
            "id": 6, "username": "Neighbor", "body": body, "created_at": self.posted.isoformat(),
        })
        sql, params = self.cursor.execute.call_args.args
        self.assertIn("INSERT INTO card_comments", sql)
        self.assertEqual(params, (27, 9, body))
        self.connection.__exit__.assert_called_once_with(None, None, None)

    async def test_invalid_comments_and_forged_identity_never_reach_database(self):
        for payload in [
            {}, {"body": " \t\n"}, {"body": 19}, {"body": "bad\0text"}, {"body": "x" * 2001},
            {"body": "Hello", "user_id": 7}, {"body": "Hello", "username": "owner"},
        ]:
            response = await self.client.post(self.url, headers=self.headers, json=payload)
            self.assertEqual(response.status_code, 422)
        self.db.get_request_connection.assert_not_called()

    async def test_member_cannot_post_on_missing_or_private_card_or_delete_own_comment(self):
        for card in (None, self.private):
            self.cursor.fetchone.side_effect = [self.member, ("Neighbor",), self.member, card]
            response = await self.client.post(self.url, headers=self.headers, json={"body": "Hello"})
            self.assertEqual(response.status_code, 404)
        self.cursor.fetchone.side_effect = [self.member, ("Neighbor",), self.member, self.public]
        response = await self.client.delete(self.url + "/9?is_admin=true", headers=self.headers)
        self.assertEqual(response.status_code, 403)
        self.assertFalse(any("DELETE FROM" in call.args[0] or "INSERT INTO" in call.args[0]
                             for call in self.cursor.execute.call_args_list))

    async def test_moderation_is_scoped_to_one_card_and_comment(self):
        for viewer in (self.owner, self.admin):
            for matched in ((6,), None):
                self.cursor.fetchone.side_effect = [viewer, ("Moderator",), viewer, self.public, matched]
                response = await self.client.delete(self.url + "/6", headers=self.headers)
                self.assertEqual(response.status_code, 200 if matched else 404)
                sql, params = self.cursor.execute.call_args.args
                self.assertIn("DELETE FROM card_comments WHERE card_id = %s AND id = %s", sql)
                self.assertEqual(params, (27, 6))

    async def test_suspension_during_post_invalidates_session_before_write(self):
        self.cursor.fetchone.side_effect = [self.member, ("Neighbor",), None]
        response = await self.client.post(self.url, headers=self.headers, json={"body": "Hello"})
        self.assertEqual(response.status_code, 401)
        self.assertIn("FROM AccountTokens", self.cursor.execute.call_args.args[0])
        self.assertIsNotNone(self.connection.__exit__.call_args.args[0])

    async def test_database_failure_rolls_back_without_disclosing_details(self):
        self.cursor.execute.side_effect = RuntimeError("private details")
        response = await self.client.get(self.url)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("private details", response.text)
        self.assertIsNotNone(self.connection.__exit__.call_args.args[0])
        self.db.release_request_connection.assert_called_once_with(self.connection)
        self.db.get_request_connection.return_value = None
        self.assertEqual((await self.client.get(self.url)).status_code, 503)
