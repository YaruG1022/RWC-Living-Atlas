"""Offline workspace API contracts. All account and project state is synthetic."""

from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch

import httpx
from fastapi import FastAPI


class WorkspaceTests(unittest.IsolatedAsyncioTestCase):
    base = "/workspace/projects/42"
    headers = {"Authorization": "Bearer " + "a" * 43}
    viewer = (2, "viewer@example.invalid", False)
    owner = (5, "owner@example.invalid", False)
    project = (5, {"start_year": 2020}, datetime(2026, 12, 1, tzinfo=timezone.utc), False)
    actions = (
        ("put", "/follow", {"following": True, "notify_comments": True}),
        ("post", "/invite", {"username": "Alex"}),
        ("post", "/respond", {"accept": True}),
        ("post", "/remove", {"username": "Alex"}),
        ("put", "/research", {"research": {"end_year": 2024}, "updated_at": None}),
    )

    @classmethod
    def setUpClass(cls):
        cls.db = MagicMock()
        source = Path(__file__).resolve().parents[1] / "endpoint_files" / "workspace.py"
        spec = importlib.util.spec_from_file_location("workspace_test_routes", source)
        cls.module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"database": cls.db}):
            spec.loader.exec_module(cls.module)
        cls.app = FastAPI()
        cls.app.include_router(cls.module.workspace_router)

    async def asyncSetUp(self):
        self.db.reset_mock()
        self.connection = MagicMock()
        self.db.get_request_connection.return_value = self.connection
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        if self.db.get_request_connection.return_value is not None:
            self.assertEqual(self.db.get_request_connection.call_count, self.db.release_request_connection.call_count)

    async def test_all_routes_require_authenticated_accounts(self):
        paths = [("get", "/workspace", None), ("get", "/workspace/unread", None),
                 ("post", "/workspace/read", {}), ("get", self.base, None)]
        paths.extend((method, self.base + path, body) for method, path, body in self.actions)
        for method, path, body in paths:
            result = await self.client.request(method, path, json=body)
            self.assertEqual(result.status_code, 401, path)
        self.db.get_request_connection.assert_not_called()
        self.cursor.fetchone.return_value = None
        for method, path, body in paths:
            result = await self.client.request(method, path, json=body, headers=self.headers)
            self.assertEqual(result.status_code, 401, path)
        self.assertTrue(all("Users" in call.args[0] for call in self.cursor.execute.call_args_list))

    async def test_server_ignores_claimed_identity_and_validates_mutations(self):
        for method, path, body in self.actions:
            forged = {**body, "user_id": 5, "is_admin": True}
            result = await self.client.request(method, self.base + path, headers=self.headers, json=forged)
            self.assertEqual(result.status_code, 422, path)
        for invalid in ({"id": None}, {"id": -1}, {"id": False}, {"other": 42}):
            response = await self.client.post("/workspace/read", headers=self.headers, json=invalid)
            self.assertEqual(response.status_code, 422)
        self.db.get_request_connection.assert_not_called()

    async def test_workspace_uses_authorized_projects_and_recent_order(self):
        self.cursor.fetchone.side_effect = [self.viewer, ([12, True, "15", 901, 12, 44, {}, -1],), (3,)]
        common = ("Lab", "River", True, None, "Author")
        self.cursor.fetchall.side_effect = [
            [(44, "One", *common, True, False, False, None),
             (12, "Two", *common, False, True, True, "editor"),
             (15, "Third", *common, False, False, False, "invited")],
            [(1, 12, "Two", "Question", None)],
            [(3, 44, "One", "comment", "Alex", None, False)],
        ]
        result = await self.client.get("/workspace?user_id=5&is_admin=true", headers=self.headers)
        self.assertEqual(result.status_code, 200)
        self.assertIn("no-store", result.headers["cache-control"])
        data = result.json()
        for key, ids in {"projects": [44], "saved": [12], "following": [12], "collaborating": [12],
                         "invitations": [15], "recent": [12, 44]}.items():
            self.assertEqual([p["cardID"] for p in data[key]], ids)
        self.assertEqual(data["comments"][0]["body"], "Question")
        self.assertEqual(data["notifications"][0]["kind"], "comment")
        self.assertFalse(data["notifications"][0]["read"])
        self.assertEqual(data["unread"], 3)
        self.assertNotIn("@example.invalid", result.text)
        _, preferences, projects, comments, inbox, count = self.cursor.execute.call_args_list
        self.assertEqual(preferences.args[1], (self.viewer[1],))
        for query in (projects, comments):
            self.assertIn("COALESCE(c.is_public, TRUE)", query.args[0])
            self.assertFalse(query.args[1]["viewer_admin"])
            self.assertEqual(query.args[1]["viewer_id"], self.viewer[0])
        self.assertEqual(projects.args[1]["recent"], [12, 901, 44])
        for query in (inbox, count):
            self.assertIn("c.is_public IS NOT FALSE", query.args[0])
            self.assertEqual(query.args[1], (2,))
        self.assertEqual(self.module._recent_ids("123"), [])
        self.assertEqual(self.module._recent_ids(list(range(50))), list(range(1, 13)))

    async def test_only_current_recipient_can_acknowledge(self):
        self.cursor.fetchone.side_effect = [self.viewer, (1,), None]
        response = await self.client.post("/workspace/read", headers=self.headers, json={"id": 100})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.cursor.execute.call_args.args[1], (2, 100))
        for payload in ({}, {"id": 22}):
            self.cursor.fetchone.side_effect = [self.viewer, (1,), *([(22,)] if payload else []), (0,)]
            response = await self.client.post("/workspace/read", headers=self.headers, json=payload)
            self.assertEqual(response.json(), {"unread": 0})
            self.assertIn("recipient_id = %s", self.cursor.execute.call_args_list[-2].args[0])

    async def test_private_projects_are_not_collaboration_targets_even_for_admins(self):
        admin = (3, "admin@example.invalid", True)
        self.cursor.fetchone.side_effect = [admin, None]
        self.assertEqual((await self.client.get(self.base, headers=self.headers)).status_code, 404)
        for method, path, body in self.actions:
            self.cursor.fetchone.side_effect = [admin, (1,), None]
            response = await self.client.request(method, self.base + path, headers=self.headers, json=body)
            self.assertEqual(response.status_code, 404)
            sql, params = self.cursor.execute.call_args.args
            self.assertIn("c.is_public IS NOT FALSE", sql)
            self.assertIn("FOR UPDATE OF c", sql)
            self.assertEqual(params, (42,))

    async def test_only_creator_can_list_or_manage_the_team(self):
        self.cursor.fetchone.side_effect = [self.viewer, self.project, ("editor",), (False,)]
        response = await self.client.get(self.base, headers=self.headers)
        state = response.json()
        self.assertEqual(state["members"], [])
        self.assertTrue(state["following"])
        self.assertFalse(state["notify_comments"])
        self.assertEqual(state["role"], "editor")
        self.cursor.fetchall.assert_not_called()
        for path in ("/invite", "/remove"):
            self.cursor.fetchone.side_effect = [(8, "admin@example.invalid", True), (1,), self.project]
            response = await self.client.post(self.base + path, headers=self.headers, json={"username": "Alex"})
            self.assertEqual(response.status_code, 403)
        self.cursor.fetchone.side_effect = [self.owner, self.project, None]
        self.cursor.fetchall.return_value = [("Alex", "invited")]
        response = await self.client.get(self.base, headers=self.headers)
        self.assertEqual(response.json()["members"], [{"username": "Alex", "status": "invited"}])

    async def test_invitation_requires_existing_account_and_cannot_repeat(self):
        for matches, inserted, status in (
            ([], None, 404), ([(2, True)], None, 404), ([(5, False)], None, 422),
            ([(2, False)], None, 409), ([(2, False)], (2,), 201),
        ):
            self.cursor.fetchall.return_value = matches
            self.cursor.fetchone.side_effect = [self.owner, (1,), self.project, inserted]
            response = await self.client.post(self.base + "/invite", headers=self.headers, json={"username": "Alex"})
            self.assertEqual(response.status_code, status)
        self.assertEqual(self.cursor.execute.call_args.args[1], (42, 2, 5, "invitation"))
        self.cursor.fetchone.side_effect = [self.owner, (1,), self.project, (2,)]
        response = await self.client.post(self.base + "/remove", headers=self.headers, json={"username": "Alex"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("kind = 'invitation'", self.cursor.execute.call_args.args[0])
        self.assertEqual(self.cursor.execute.call_args.args[1], (42, 2))

    async def test_legacy_names_reject_ambiguous_invites_and_remove_exact_members(self):
        for second_suspended in (False, True):
            self.cursor.fetchall.return_value = [(2, False), (3, second_suspended)]
            self.cursor.fetchone.side_effect = [self.owner, (1,), self.project]
            result = await self.client.post(self.base + "/invite", headers=self.headers, json={"username": "\tAlex\u3000"})
            self.assertEqual(result.status_code, 422)
            query, params = self.cursor.execute.call_args.args
            self.assertIn("btrim(Username, %s)", query)
            self.assertIn("\t", params[0])
            self.assertIn("\u3000", params[0])
            self.assertEqual(params[1], "Alex")
        self.cursor.fetchall.return_value = [(3, False)]
        self.cursor.fetchone.side_effect = [self.owner, (1,), self.project, (3,)]
        result = await self.client.post(self.base + "/invite", headers=self.headers, json={"username": " Alex "})
        self.assertEqual(result.status_code, 201)
        self.assertEqual(self.cursor.execute.call_args.args[1], (42, 3, 5, "invitation"))
        self.cursor.fetchone.side_effect = [self.owner, (1,), self.project, (3,)]
        result = await self.client.post(self.base + "/remove", headers=self.headers, json={"username": " Alex "})
        self.assertEqual(result.status_code, 200)
        removal = self.cursor.execute.call_args_list[-2]
        self.assertIn("u.Username = %s", removal.args[0])
        self.assertEqual(removal.args[1], (42, " Alex "))
        self.assertEqual(self.cursor.execute.call_args.args[1], (42, 3))

    async def test_suspended_creator_allows_follow_controls_but_hides_team_and_blocks_edits(self):
        suspended = (*self.project[:3], True)
        self.cursor.fetchone.side_effect = [self.viewer, suspended, (True,)]
        result = await self.client.get(self.base, headers=self.headers)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["role"], "viewer")
        self.assertTrue(result.json()["following"])
        self.assertTrue(result.json()["notify_comments"])
        self.assertFalse(any("project_collaborators" in call.args[0] for call in self.cursor.execute.call_args_list))
        self.cursor.fetchone.side_effect = [self.viewer, (1,), suspended]
        result = await self.client.put(self.base + "/follow", headers=self.headers, json={"following": False})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.cursor.execute.call_args.args[1], (42, 2))
        self.assertIn("DELETE FROM project_follows", self.cursor.execute.call_args.args[0])
        for method, path, body in self.actions[1:]:
            self.cursor.fetchone.side_effect = [self.viewer, (1,), suspended]
            result = await self.client.request(method, self.base + path, headers=self.headers, json=body)
            self.assertEqual(result.status_code, 404, path)
            self.assertIn("FOR UPDATE OF c", self.cursor.execute.call_args.args[0])

    async def test_respond_only_affects_own_outstanding_invitation(self):
        for accept in (True, False):
            for invited in (True, False):
                self.cursor.fetchone.side_effect = [self.viewer, (1,), self.project, (2,) if invited else None]
                response = await self.client.post(self.base + "/respond", headers=self.headers, json={"accept": accept})
                self.assertEqual(response.status_code, 200 if invited else 404)
                membership = self.cursor.execute.call_args_list[-3 if invited else -1]
                self.assertIn("status = 'invited'", membership.args[0])
                self.assertEqual(membership.args[1], (42, 2))
                if invited:
                    self.assertEqual(self.cursor.execute.call_args.args[1],
                                     (42, 5, 2, "accepted" if accept else "declined"))

    async def test_follow_and_unfollow_are_bound_to_viewer(self):
        for follow in (True, False):
            self.cursor.fetchone.side_effect = [self.viewer, (1,), self.project]
            response = await self.client.put(self.base + "/follow", headers=self.headers,
                                             json={"following": follow, "notify_comments": True})
            self.assertEqual(response.json(), {"following": follow, "notify_comments": follow})
            self.assertEqual(self.cursor.execute.call_args.args[1][:2], (42, 2))
        self.cursor.fetchone.side_effect = [self.owner, (1,), self.project]
        result = await self.client.put(self.base + "/follow", headers=self.headers, json={"following": True})
        self.assertEqual(result.status_code, 403)

    async def test_only_current_editors_can_apply_valid_research_to_current_version(self):
        stamp = self.project[2].isoformat()
        for editor, version, patch_fields, status in (
            (False, stamp, {}, 403), (True, None, {}, 409), (True, stamp, {"title": "Forbidden"}, 422),
            (True, stamp, {"is_public": False}, 422), (True, stamp, {"end_year": 2001}, 422),
            (True, stamp, {}, 200), (True, stamp, {"end_year": 2025}, 200),
        ):
            self.cursor.execute.reset_mock()
            self.cursor.fetchone.side_effect = [self.viewer, (1,), self.project, (1,) if editor else None, (stamp,)]
            body = {"updated_at": version, "research": patch_fields}
            response = await self.client.put(self.base + "/research", headers=self.headers, json=body)
            self.assertEqual(response.status_code, status)
            calls = self.cursor.execute.call_args_list
            self.assertIn("status = 'editor'", calls[4].args[0])
            self.assertEqual(calls[4].args[1], (42, 2))
            if status != 200 or not patch_fields:
                self.assertFalse(any("UPDATE Cards" in c.args[0] for c in calls))
            else:
                sql, params = calls[-1].args
                self.assertIn("UPDATE Cards SET research", sql)
                self.assertEqual(json.loads(params[0]), {"start_year": 2020, "end_year": 2025})
                self.assertEqual(response.json()["research"], json.loads(params[0]))

    async def test_workspace_releases_transaction_after_storage_failure(self):
        self.cursor.execute.side_effect = RuntimeError("internal details")
        with self.assertLogs(level="ERROR") as logs:
            response = await self.client.get("/workspace", headers=self.headers)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("internal details", response.text + str(logs.output))
        self.assertIs(self.connection.__exit__.call_args.args[0], RuntimeError)
        self.db.get_request_connection.return_value = None
        response = await self.client.get("/workspace/unread", headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.db.release_request_connection.assert_called_once_with(self.connection)
