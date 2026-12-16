"""Profile write authorization without external storage or a database."""
import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, call, patch

import httpx
import psycopg2
from fastapi import FastAPI


class ProfileWriteTests(unittest.IsolatedAsyncioTestCase):
    member = (23, "member@example.invalid", False)
    headers = {"Authorization": "Bearer " + "p" * 43}
    assets = {"url": "/uploads/new.webp", "original_url": "/uploads/new.png"}

    @classmethod
    def setUpClass(cls):
        cls.db = MagicMock()
        path = Path(__file__).resolve().parents[1] / "account.py"
        spec = importlib.util.spec_from_file_location("test_profile_routes", path)
        routes = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"database": cls.db}):
            spec.loader.exec_module(routes)
        cls.app = FastAPI()
        cls.app.include_router(routes.account_router)

    async def asyncSetUp(self):
        self.db.reset_mock()
        self.connection = MagicMock()
        self.db.get_request_connection.return_value = self.connection
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.images = MagicMock()
        self.images.save_image_asset.return_value = self.assets
        self.storage = self.images.azure_storage
        uploads = patch.dict(sys.modules, {"endpoint_files.images": self.images})
        uploads.start()
        self.addCleanup(uploads.stop)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)
        self.db.cur.execute.assert_not_called()

    def requests(self, **identity):
        return [
            ("/updateUsername", {"json": {**identity, "new_username": "Robin"}}),
            ("/updateBio", {"json": {**identity, "bio": "Rivers"}}),
            ("/uploadProfileImage", {"data": identity, "files": {"image": ("new.png", b"avatar", "image/png")}}),
        ]

    def assert_no_writes(self):
        self.assertFalse(any(q.args[0].lstrip().startswith("UPDATE ") for q in self.cursor.execute.call_args_list))
        self.images.save_image_asset.assert_not_called()

    async def test_missing_or_invalid_session_is_rejected_before_accessing_storage(self):
        for path, payload in self.requests(email=self.member[1]):
            response = await self.client.post(path, **payload)
            self.assertEqual(response.status_code, 401)
        self.db.get_request_connection.assert_not_called()
        for path, payload in self.requests(email=self.member[1]):
            for rows in ([None], [self.member, None]):
                self.cursor.fetchone.side_effect = rows
                response = await self.client.post(path, headers=self.headers, **payload)
                self.assertEqual(response.status_code, 401)
        self.assert_no_writes()

    async def test_an_admin_also_cannot_write_another_profile(self):
        for is_admin in (False, True):
            self.cursor.fetchone.return_value = (23, self.member[1], is_admin)
            for path, payload in self.requests(email="other@example.invalid"):
                response = await self.client.post(path, headers=self.headers, **payload)
                self.assertEqual(response.status_code, 403)
        self.assert_no_writes()

    async def test_identity_is_taken_from_session_with_or_without_legacy_email(self):
        for identity in ({}, {"email": self.member[1]}):
            for (path, payload), column, value in zip(
                self.requests(**identity),
                ("username", "bio", "profile_image"),
                ("Robin", "Rivers", self.assets["url"]),
            ):
                self.cursor.fetchone.side_effect = [self.member, (1,)] * 2
                response = await self.client.post(path, headers=self.headers, **payload)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()[column], value)
                self.assertEqual(self.cursor.execute.call_args.args, (
                    f"UPDATE Users SET {column} = %s WHERE UserID = %s", (value, self.member[0])
                ))
        self.assertEqual(self.images.save_image_asset.call_count, 2)
        self.storage.delete_from_url.assert_not_called()

    async def test_suspension_during_upload_cleans_only_the_new_assets(self):
        self.cursor.fetchone.side_effect = [self.member, (1,), None]
        path, payload = self.requests()[-1]
        response = await self.client.post(path, headers=self.headers, **payload)
        self.assertEqual(response.status_code, 401)
        self.assertFalse(any(q.args[0].startswith("UPDATE ") for q in self.cursor.execute.call_args_list))
        self.assertEqual(self.storage.delete_from_url.call_args_list, [call(url) for url in self.assets.values()])

    async def test_lost_commit_acknowledgement_does_not_delete_possibly_saved_avatar(self):
        self.cursor.fetchone.side_effect = [self.member, (1,)] * 2
        self.connection.__exit__.side_effect = [False, RuntimeError("internal details")]
        path, payload = self.requests()[-1]
        response = await self.client.post(path, headers=self.headers, **payload)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("internal details", response.text)
        self.storage.delete_from_url.assert_not_called()

    async def test_username_conflict_rolls_back_without_exposing_database_details(self):
        self.cursor.fetchone.side_effect = [self.member, (1,)]

        def execute(sql, *args):
            if sql.startswith("UPDATE Users SET username"):
                raise psycopg2.errors.UniqueViolation("internal details")

        self.cursor.execute.side_effect = execute
        response = await self.client.post("/updateUsername", headers=self.headers, json={"new_username": "taken"})
        self.assertEqual(response.status_code, 409)
        self.assertNotIn("internal details", response.text)
        self.assertIsNotNone(self.connection.__exit__.call_args.args[0])

    async def test_invalid_profile_content_cannot_mutate_the_account(self):
        for path, payload in [("/updateBio", {"bio": "x" * 301}), ("/updateUsername", {"new_username": " "})]:
            self.cursor.fetchone.side_effect = [self.member, (1,)]
            response = await self.client.post(path, headers=self.headers, json=payload)
            self.assertEqual(response.status_code, 400)
        self.assert_no_writes()
