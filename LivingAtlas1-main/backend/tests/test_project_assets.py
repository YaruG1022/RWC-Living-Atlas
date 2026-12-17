"""Project media permissions with no network or real database."""
import importlib.util
import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi import FastAPI, HTTPException


class ProjectAssetTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        folder = Path(__file__).resolve().parents[1] / "endpoint_files"
        package = types.ModuleType("endpoint_files")
        package.__path__ = [str(folder)]
        cls.db = MagicMock()
        cls.app = FastAPI()
        with patch.dict(sys.modules, {"database": cls.db, "endpoint_files": package}):
            for name in ("images", "card"):
                spec = importlib.util.spec_from_file_location("endpoint_files." + name, folder / (name + ".py"))
                module = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(module)
                setattr(cls, name, module)
                cls.app.include_router(getattr(module, name + "_router"))

    async def asyncSetUp(self):
        self.db.reset_mock()
        self.connection = MagicMock()
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.db.get_request_connection.return_value = self.connection
        self.admin = (17, "admin@example.invalid", True)
        self.private = (23, False, "owner@example.invalid")
        self.headers = {"Authorization": "Bearer " + "p" * 43}
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)
        self.db.cur.execute.assert_not_called()

    async def test_image_and_attachment_changes_require_login_and_respect_private_ownership(self):
        upload = ("image.png", b"unused", "image/png")
        cases = [
            ("POST", "/uploadCardImage", [], {"data":{"cardID":8}, "files":{"image":upload}}),
            ("POST", "/uploadCardImages", [], {"data":{"cardID":8}, "files":{"images":upload}}),
            ("PUT", "/reorderCardImages?cardID=8", [], {"json":[11]}),
            ("DELETE", "/deleteCardImage/11", [("image.png", 8, None)], {}),
            ("DELETE", "/deleteFile?fileID=9", [(8,)], {}),
        ]
        with patch.object(self.images, 'save_image_asset') as save, patch.object(self.images.azure_storage, 'delete_from_url') as delete:
            for method, path, rows, body in cases:
                with self.subTest(path=path):
                    guest = await self.client.request(method, path, **body)
                    self.assertEqual(guest.status_code, 401)
                    self.cursor.fetchone.side_effect = [self.admin, (1,), *rows, self.private]
                    response = await self.client.request(method, path, headers=self.headers, **body)
                    self.assertEqual(response.status_code, 404)
                    self.assertNotIn(self.private[2], response.text)
            save.assert_not_called()
            delete.assert_not_called()
            self.connection.commit.assert_not_called()

    async def test_storage_is_never_read_without_a_matching_visible_record(self):
        self.cursor.fetchone.return_value = None
        with patch.object(self.images, "_image_response") as read:
            for path in ("/uploads/local_test/images/card_images/example.webp",
                         "/imageUrlProxy?url=/uploads/local_test/images/card_images/example.webp",
                         "/cardImageProxy/2", "/cardImages/2", "/downloadFile?fileID=2"):
                result = await self.client.get(path)
                self.assertEqual(result.status_code, 404, path)
                sql, params = self.cursor.execute.call_args.args
                self.assertIn("is_public", sql)
                self.assertIn("UserID", sql)
                self.assertIn(None, params.values() if isinstance(params, dict) else params)
                self.assertFalse(params["viewer_admin"])
                self.assertIn("OR %(viewer_admin)s", sql)
            read.assert_not_called()

    async def test_admin_media_reads_use_the_current_account(self):
        for path in ("/uploads/local_test/images/card_images/example.webp",
                     "/imageUrlProxy?url=/uploads/local_test/images/card_images/example.webp",
                     "/cardImageProxy/2", "/cardImages/2", "/downloadFile?fileID=2"):
            self.cursor.fetchone.side_effect = [self.admin, None]
            result = await self.client.get(path, headers=self.headers)
            self.assertEqual(result.status_code, 404, path)
            sql, params = self.cursor.execute.call_args.args
            self.assertIn("OR %(viewer_admin)s", sql)
            self.assertTrue(params["viewer_admin"])
            self.assertEqual(params["viewer_id"], 17)

    def test_private_cloud_upload_requires_verified_private_container(self):
        store = self.images.azure_storage
        with patch.dict(os.environ, {"LOCAL_TEST_MODE":"0", "AZURE_PRIVATE_CONTAINER":"test-private"}), \
             patch.object(store, "_container_client") as client:
            props = client.return_value.get_container_properties
            for settings in ({"public_access":"blob"}, {"public_access":"container"}, {}):
                props.return_value = settings
                with self.assertRaises(HTTPException) as error:
                    store.project_container(True)
                self.assertEqual(error.exception.status_code, 503)
            props.return_value = {"public_access":None}
            self.assertEqual(store.project_container(True), "test-private")
            props.side_effect = RuntimeError("unavailable")
            with self.assertRaises(HTTPException):
                store.project_container(True)
            client.return_value.upload_blob.assert_not_called()

    def test_visibility_change_requires_all_prior_assets_to_be_private(self):
        store = self.card.azure_storage
        with patch.object(store, 'project_container', return_value='private') as verify:
            store.require_private_assets([])
            verify.assert_not_called()
            secured = store.build_url('files/data.zip', 'private')
            store.require_private_assets([secured, store.build_url('card_images/site.png', 'private')])
            verify.assert_called_once_with(True)
            for url in (store.build_url('files/data.zip', 'public'), secured + '?query',
                        store.build_url('files/%2e%2e/../public/file', 'private'), 'https://example.org/files/data.zip'):
                with self.assertRaises(HTTPException) as error:
                    store.require_private_assets([secured, url])
                self.assertEqual(error.exception.status_code, 409)
