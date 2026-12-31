"""Account draft routes with a synthetic database and no external requests."""

import importlib
import json
import sys
import unittest
from unittest.mock import MagicMock, patch

import httpx
from fastapi import FastAPI, HTTPException


class DraftTests(unittest.IsolatedAsyncioTestCase):
    headers = {"Authorization": "Bearer " + "a" * 43}
    owner = (51, "draft-owner@example.invalid", True)
    path = "/workspace/drafts"
    draft_id = "bbbbbbbb-44bb-4bbb-abbb-bbbbbbbbbbbb"
    url = path + "/" + draft_id
    payload = {
        "formData": {"title": "Water temperature", "team_only": True, "is_public": False},
        "needsFiles": True, "research": {"start_year": "20", "study_area": "River"},
        "multiPoints": [{"lat": 46.5, "lng": -117, "icon": "fish"}],
    }

    @classmethod
    def setUpClass(cls):
        cls.db = MagicMock()
        with patch.dict(sys.modules, {"database": cls.db}):
            cls.module = importlib.import_module("endpoint_files.project_drafts")
        cls.app = FastAPI()
        cls.app.include_router(cls.module.router)

    async def asyncSetUp(self):
        self.db.reset_mock()
        connection = MagicMock()
        self.db.get_request_connection.return_value = connection
        self.cursor = connection.cursor.return_value.__enter__.return_value
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)

    async def test_no_guest_access(self):
        for method, path, body in [
            ("get", self.path, None), ("get", self.url, None),
            ("put", self.url, {"version": 0, "payload": self.payload}), ("delete", self.url + "?version=1", None),
        ]:
            result = await self.client.request(method, path, json=body)
            self.assertEqual(result.status_code, 401)
        self.db.get_request_connection.assert_not_called()

    async def test_invalid_versions_identity_attachments_and_unknown_data_are_rejected(self):
        invalid = [
            {"owner": "other@example.invalid"}, {"id": self.draft_id}, {"files": ["fake.txt"]},
            {"formData": {"title": "\x00"}}, {"formData": {"title": "x" * 1_000_001}},
            {"formData": {"description": '<a href="#pending-file-abc">file</a>'}},
            {"links": [{"url": "blob:temporary"}]},
            {"formData": {"team_only": True, "is_public": True}}, {"research": {"unknown": "yes"}},
            {"multiPoints": [{"lat": "no", "lng": 22}]},
            {"arcgis": [{"service_key": "places", "display_name": "Map", "token": "bogus"}]},
        ]
        bodies = [{"version": 0, "payload": {**self.payload, **extra}} for extra in invalid]
        bodies.extend({"version": v, "payload": self.payload} for v in (-1, True, None, "0"))
        for body in bodies:
            result = await self.client.put(self.url, headers=self.headers, json=body)
            self.assertEqual(result.status_code, 422)
        result = await self.client.delete(self.url, headers=self.headers)
        self.assertEqual(result.status_code, 422)
        self.db.get_request_connection.assert_not_called()

    async def test_even_admin_can_only_list_and_read_own_drafts(self):
        self.cursor.fetchone.side_effect = [self.owner, self.owner, None]
        self.cursor.fetchall.return_value = [(self.draft_id, 3, None, "Water temperature", True)]
        result = await self.client.get(self.path, headers=self.headers)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.headers["cache-control"], "private, no-store")
        self.assertNotIn("payload", result.json()["drafts"][0])
        self.assertEqual(self.cursor.execute.call_args.args[1], (51,))
        missing = await self.client.get(self.url, headers=self.headers)
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(self.cursor.execute.call_args.args[1], (51, self.draft_id))

    async def test_save_preserves_unfinished_work_and_rejects_stale_changes(self):
        self.cursor.fetchone.side_effect = [
            self.owner, (51,), (self.draft_id, 1, None, self.payload),
            self.owner, (51,), None,
            self.owner, (51,), None,
        ]
        result = await self.client.put(self.url, headers=self.headers, json={"version": 0, "payload": self.payload})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["draft"]["version"], 1)
        sql, args = self.cursor.execute.call_args.args
        self.assertIn("ON CONFLICT", sql)
        self.assertEqual(args[:2], (51, self.draft_id))
        self.assertEqual(json.loads(args[2])["research"]["start_year"], "20")
        stale = await self.client.put(self.url, headers=self.headers, json={"version": 1, "payload": self.payload})
        self.assertEqual(stale.status_code, 409)
        sql, args = self.cursor.execute.call_args.args
        self.assertIn("AND version = %s", sql)
        self.assertEqual(args[1:], (51, self.draft_id, 1))
        stale = await self.client.delete(self.url + "?version=1", headers=self.headers)
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(self.cursor.execute.call_args.args[1], (51, self.draft_id, 1))

    def test_publishing_uses_callers_transaction_and_requires_exact_owner_and_version(self):
        self.cursor.fetchone.return_value = None
        with self.assertRaises(HTTPException) as failure:
            self.module.consume_draft(self.cursor, 51, self.draft_id, 5)
        self.assertEqual(failure.exception.status_code, 409)
        sql, args = self.cursor.execute.call_args.args
        self.assertIn("user_id = %s AND id = %s AND version = %s", sql)
        self.assertEqual(args, (51, self.draft_id, 5))
        self.db.get_request_connection.assert_not_called()
