"""Request and query checks for project reads, without a database or storage."""

import importlib
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi import FastAPI


class ProjectReadTests(unittest.IsolatedAsyncioTestCase):
    headers = {"Authorization": "Bearer " + "v" * 43}
    routes = (
        ("GET", "/allCards", {"params": {"viewer_email": "owner@example.invalid"}}),
        ("GET", "/allCardsByTag", {"params": {"categoryString": "River", "viewer_email": "owner@example.invalid"}}),
        ("GET", "/searchBar", {"params": {"titleSearch": "river"}}),
        ("GET", "/profileCards", {"params": {"username": "owner"}}),
        ("GET", "/getMarkers", {}),
        ("GET", "/tagList", {}),
        ("GET", "/card/91", {}),
        ("POST", "/updateBoundry", {"json": {"SWpoint": {"lat": 42, "long": -125},
                                             "NEpoint": {"lat": 49, "long": -117}}}),
    )

    @classmethod
    def setUpClass(cls):
        cls.db = MagicMock()
        package = types.ModuleType("endpoint_files")
        package.__path__ = [str(Path(__file__).resolve().parents[1] / "endpoint_files")]
        package.azure_storage = MagicMock()
        cls.app = FastAPI()
        with patch.dict(sys.modules, {"database": cls.db, "endpoint_files": package}):
            for module, router in (
                ("endpoint_files.card", "card_router"),
                ("endpoint_files.filterbar", "filterbar_router"),
                ("endpoint_files.map", "map_router"),
                ("account", "account_router"),
                ("endpoint_files.cards_summary", "cards_summary_router"),
                ("endpoint_files.atlas_summary", "atlas_summary_router"),
            ):
                sys.modules.pop(module, None)
                cls.app.include_router(getattr(importlib.import_module(module), router))

    async def asyncSetUp(self):
        self.db.reset_mock()
        self.connection = MagicMock()
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.cursor.fetchall.return_value = []
        self.db.get_request_connection.return_value = self.connection
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)

    async def test_reads_always_filter_by_session_id_before_paging(self):
        for actor in (None, (11, "owner@example.invalid", False), (57, "admin@example.invalid", True)):
            for method, path, options in self.routes:
                with self.subTest(path=path, actor=actor):
                    self.cursor.fetchone.side_effect = [actor] if actor else []
                    self.cursor.fetchall.return_value = [("owner",)] if path == "/card/91" else []
                    result = await self.client.request(method, path, headers=self.headers if actor else {}, **options)
                    self.assertEqual(result.status_code, 200, path)
                    self.assertIn("no-store", result.headers["cache-control"])
                    sql, params = self.cursor.execute.call_args.args
                    self.assertIn("WHERE (COALESCE(c.is_public, TRUE) OR c.UserID = %(viewer_id)s OR %(viewer_admin)s", sql)
                    self.assertIn("OR (c.team_only AND", sql)
                    self.assertIn("pc.card_id = c.CardID AND pc.user_id = %(viewer_id)s", sql)
                    self.assertIn("pc.status = 'editor' AND NOT team_creator.Is_Suspended", sql)
                    if path == "/card/91":
                        self.assertIn("AND c.CardID = %(card_id)s", sql)
                        self.assertEqual(params["card_id"], 91)
                    self.assertEqual(params["viewer_id"], actor[0] if actor else None)
                    self.assertEqual(params["viewer_admin"], actor[2] if actor else False)
                    self.assertNotIn("owner@example.invalid", params.values())
                    self.assertNotIn("file_link", sql.lower())
                    if "LIMIT %(limit)s" in sql:
                        self.assertLess(sql.index("%(viewer_id)s"), sql.index("LIMIT %(limit)s"))

    async def test_expired_sessions_do_not_run_a_project_query(self):
        self.cursor.fetchone.return_value = None
        for method, path, options in self.routes:
            with self.subTest(path=path):
                self.cursor.reset_mock()
                result = await self.client.request(method, path, headers=self.headers, **options)
                self.assertEqual(result.status_code, 401)
                self.assertEqual(self.cursor.execute.call_count, 1)
                self.assertIn("AccountTokens", self.cursor.execute.call_args.args[0])

    async def test_inaccessible_permalink_is_indistinguishable_from_missing(self):
        self.cursor.fetchone.return_value = None
        result = await self.client.get("/card/91")
        self.assertEqual(result.status_code, 404)
        self.assertIn("no-store", result.headers["cache-control"])

    async def test_search_and_filters_preserve_private_project_metadata(self):
        # The projection order is shared with the full list.
        row = ("owner", "owner@example.invalid", None, "Author", "Study", 91, "River", None, None, None, None,
               None, None, "Fish", 45, -120, "cover", "polygon", None, None, [], [], [{"lat": 45}], False, "multi", [],
               {"study_area": "Yakima", "start_year": 2019}, "2026-12-15T08:00:00Z", True)
        self.cursor.fetchall.return_value = [row]
        for path, params in (("/allCards", {}), ("/searchBar", {"titleSearch": "Study"}),
                             ("/allCardsByTag", {"tagString": "fish"}), ("/profileCards", {"username": "owner"}),
                             ("/card/91", {})):
            self.cursor.fetchone.return_value = (11, "owner@example.invalid", False)
            response = await self.client.get(path, params=params, headers=self.headers)
            card = response.json() if path == "/card/91" else response.json()["data"][0]
            self.assertIs(card["is_public"], False)
            self.assertEqual(card["polygon_vertices"], [{"lat": 45}])
            self.assertEqual(card["gallery_layout"], "multi")
            self.assertEqual(card["research"], {"study_area": "Yakima", "start_year": 2019})
            self.assertEqual(card["updated_at"], "2026-12-15T08:00:00Z")
            self.assertTrue(card["can_edit"])
            self.assertEqual(card["thumbnail_link"], "cover")

    async def test_search_and_filters_bind_values_and_validate_distances(self):
        fields = {"titleSearch": "Water", "categoryString": "River", "tagString": "Salmon, fish, FISH",
                  "sortString": "ClosestToMe,46,-117", "offset": 3, "limit": 8}
        response = await self.client.get("/searchBar", params=fields)
        self.assertEqual(response.status_code, 200)
        query, params = self.cursor.execute.call_args.args
        self.assertEqual(params, {"viewer_id": None, "viewer_admin": False, "words": ["%Water%"], "category": "River",
                                  "lat": 46, "lng": -117, "tags": ["fish", "salmon"],
                                  "tag_count": 2, "limit": 8, "offset": 3})
        self.assertIn("ANY(%(tags)s)", query)
        self.assertIn("ORDER BY POWER(c.Latitude - %(lat)s", query)
        for bad in ("ClosestToMe", "ClosestToPin,46,x", "ClosestToPin,92,0"):
            result = await self.client.get("/allCardsByTag", params={"sortString": bad})
            self.assertEqual(result.status_code, 422)

    async def test_keywords_are_literal_and_cover_multiple_fields(self):
        response = await self.client.get("/searchBar", params={
            "titleSearch": r"Salmon   Morgan 10% river_basin a\b Salmon",
            "viewer_admin": True,
        })
        self.assertEqual(response.status_code, 200)
        query, params = self.cursor.execute.call_args.args
        self.assertFalse(params["viewer_admin"])
        self.assertEqual(params["words"], ["%Salmon%", "%Morgan%", r"%10\%%", r"%river\_basin%", r"%a\\b%"])
        self.assertIn("ILIKE ALL (%(words)s)", query)
        self.assertNotIn("Salmon", query)
        for field in ("jsonb_each_text(c.research)", "c.Description", "c.Organization", "c.Name", "tag.TagLabel"):
            self.assertIn(field, query)

    async def test_public_summaries_do_not_retain_withdrawn_tags_or_counts(self):
        self.cursor.fetchall.side_effect = [
            [], [("Salmon", 1)], [], [], [], [],
            [(1, 1, None, None)], [(0, 0)], [(0, 0, None, None)], [(0, 0)],
        ]
        first = await self.client.get("/atlas/summary/taxonomy")
        second = await self.client.get("/atlas/summary/taxonomy")
        self.assertIn("Salmon", first.text)
        self.assertNotIn("Salmon", second.text)
        sql = self.cursor.execute.call_args_list[1].args[0]
        self.assertIn("JOIN Cards c ON c.CardID = ct.CardID", sql)
        self.assertIn("WHERE c.is_public IS NOT FALSE", sql)
        first = await self.client.get("/atlas/summary/stats")
        second = await self.client.get("/atlas/summary/stats")
        self.assertEqual(first.json()["public_cards"], 1)
        self.assertEqual(second.json()["public_cards"], 0)
        self.assertEqual(second.headers["cache-control"], "no-store")

    async def test_public_summary_uses_only_public_data_even_with_a_session(self):
        self.cursor.fetchall.side_effect = [[("River", 3)], []]
        response = await self.client.get("/cards/summary", params={"q": "river"}, headers=self.headers)
        self.assertIn("Total public cards: 3", response.json()["context"])
        self.assertEqual(response.headers["cache-control"], "no-store")
        for call in self.cursor.execute.call_args_list:
            self.assertIn("WHERE c.is_public IS NOT FALSE", call.args[0])
