"""Offline workspace API contracts. All account and project state is synthetic."""

from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
import sqlite3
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
    admin = (7, "admin@example.invalid", True)
    details = {"title": "Spring", "name": "Alex", "contact_email": "a@example.invalid",
               "org": "Lab", "funding": "", "description": "<p>Study</p>"}
    project = (5, {"start_year": 2020}, datetime(2026, 12, 1, tzinfo=timezone.utc), False, False, details)
    team = (*project[:4], True, details)
    actions = (
        ("put", "/follow", {"following": True, "notify_comments": True}),
        ("post", "/invite", {"username": "Alex"}),
        ("post", "/respond", {"accept": True}),
        ("post", "/remove", {"username": "Alex"}),
        ("put", "/research", {"research": {"end_year": 2024}, "updated_at": None}),
        ("post", "/role", {"username": "Alex", "role": "viewer"}),
        ("post", "/leave", {}),
        ("put", "/details", {**details, "updated_at": None}),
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
            [(44, "One", *common, True, False, False, None, False),
             (12, "Two", *common, False, True, True, "editor", False),
             (62, "Team", "Lab", "River", False, None, "Alex", False, False, False, "viewer", True)],
            [(901, "Third", "Author", True, "project_editor")],
            [(1, 62, "Team", "Question", None, True, False)],
            [(3, 44, "One", "comment", "Alex", None, False, False, None),
             (2, 901, "Third", "invitation", "Author", None, False, True, "project_editor")],
        ]
        result = await self.client.get("/workspace?user_id=5&is_admin=true", headers=self.headers)
        self.assertEqual(result.status_code, 200)
        self.assertIn("no-store", result.headers["cache-control"])
        data = result.json()
        for key, ids in {"projects": [44], "saved": [12], "following": [12], "collaborating": [12, 62],
                         "invitations": [901], "recent": [12, 44]}.items():
            self.assertEqual([p["cardID"] for p in data[key]], ids)
        self.assertEqual(data["invitations"][0], {"cardID": 901, "title": "Third", "username": "Author",
                                                 "is_public": False, "team_only": True, "role": "project_editor"})
        self.assertEqual(data["collaborating"][1]["role"], "viewer")
        self.assertTrue(data["notifications"][1]["team_only"])
        self.assertEqual(data["notifications"][1]["role"], "project_editor")
        self.assertEqual(data["comments"][0]["body"], "Question")
        self.assertTrue(data["comments"][0]["team_only"])
        self.assertFalse(data["comments"][0]["is_public"])
        self.assertEqual(data["notifications"][0]["kind"], "comment")
        self.assertFalse(data["notifications"][0]["read"])
        self.assertEqual(data["unread"], 3)
        self.assertNotIn("@example.invalid", result.text)
        _, preferences, projects, invitations, comments, inbox, count = self.cursor.execute.call_args_list
        self.assertEqual(preferences.args[1], (self.viewer[1],))
        for query in (projects, comments):
            self.assertIn("COALESCE(c.is_public, TRUE)", query.args[0])
            self.assertFalse(query.args[1]["viewer_admin"])
            self.assertEqual(query.args[1]["viewer_id"], self.viewer[0])
        self.assertEqual(projects.args[1]["recent"], [12, 901, 44])
        self.assertIn("member.status = 'editor'", projects.args[0])
        self.assertIn("m.status = 'invited'", invitations.args[0])
        self.assertIn("NOT owner.Is_Suspended", invitations.args[0])
        self.assertEqual(invitations.args[1], (2,))
        for query in (inbox, count):
            self.assertIn("c.is_public IS NOT FALSE", query.args[0])
            self.assertIn("c.team_only AND NOT creator.Is_Suspended", query.args[0])
            self.assertIn("n.kind = 'invitation' AND m.status = 'invited'", query.args[0])
            self.assertEqual(query.args[1], (2,))
        self.assertEqual(self.module._recent_ids("123"), [])
        self.assertEqual(self.module._recent_ids(list(range(50))), list(range(1, 13)))

    def test_inbox_checks_team_access_even_if_stale_notifications_exist(self):
        # Exercise the shared read/count predicate with synthetic rows. There
        # are deliberately no triggers here to clean up former subscriptions.
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE Users (UserID INTEGER, Is_Suspended BOOLEAN);
            CREATE TABLE Cards (CardID INTEGER, UserID INTEGER, is_public BOOLEAN, team_only BOOLEAN);
            CREATE TABLE project_collaborators (card_id INTEGER, user_id INTEGER, status TEXT);
            CREATE TABLE workspace_notifications (card_id INTEGER, recipient_id INTEGER, actor_id INTEGER, kind TEXT);
            INSERT INTO Users VALUES (5, FALSE), (2, FALSE), (9, FALSE), (7, TRUE);
            INSERT INTO Cards VALUES (42, 5, FALSE, TRUE), (43, 5, TRUE, FALSE), (44, 5, FALSE, FALSE);
            INSERT INTO workspace_notifications VALUES (42, 2, 5, 'invitation'), (42, 2, 5, 'update'),
                (42, 2, 9, 'comment'), (42, 2, 7, 'comment'), (42, 5, 2, 'accepted'),
                (43, 2, 9, 'comment'), (44, 2, 5, 'update');
        """)
        sql = "SELECT n.card_id, n.kind " + self.module._INBOX.replace("%s", "?") + " ORDER BY 1, 2"
        public = [(43, "comment")]
        self.assertEqual(db.execute(sql, (5,)).fetchall(), [(42, "accepted")])
        self.assertEqual(db.execute(sql, (2,)).fetchall(), public)
        db.execute("INSERT INTO project_collaborators VALUES (42, 2, 'invited')")
        self.assertEqual(db.execute(sql, (2,)).fetchall(), [(42, "invitation"), *public])
        db.execute("UPDATE project_collaborators SET status = 'editor'")
        db.execute("DELETE FROM workspace_notifications WHERE kind = 'invitation'")
        self.assertEqual(db.execute(sql, (2,)).fetchall(), [(42, "comment"), (42, "update"), *public])
        db.execute("UPDATE Users SET Is_Suspended = TRUE WHERE UserID = 5")
        self.assertEqual(db.execute(sql, (2,)).fetchall(), public)
        db.execute("UPDATE Users SET Is_Suspended = FALSE WHERE UserID = 5")
        db.execute("DELETE FROM project_collaborators")
        self.assertEqual(db.execute(sql, (2,)).fetchall(), public)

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
        self.cursor.fetchone.side_effect = [self.viewer, self.project, ("editor", "editor"), (False,)]
        response = await self.client.get(self.base, headers=self.headers)
        state = response.json()
        self.assertEqual(state["members"], [])
        self.assertTrue(state["following"])
        self.assertFalse(state["notify_comments"])
        self.assertEqual(state["role"], "editor")
        self.assertTrue(state["member"])
        self.cursor.fetchall.assert_not_called()
        for path in ("/invite", "/remove", "/role"):
            self.cursor.fetchone.side_effect = [(8, "admin@example.invalid", True), (1,), self.project]
            body = {"username": "Alex", "role": "viewer"} if path == "/role" else {"username": "Alex"}
            response = await self.client.post(self.base + path, headers=self.headers, json=body)
            self.assertEqual(response.status_code, 403)
        self.cursor.fetchone.side_effect = [self.owner, self.project, None]
        self.cursor.fetchall.return_value = [("Alex", "invited", "project_editor")]
        response = await self.client.get(self.base, headers=self.headers)
        self.assertEqual(response.json()["members"],
                         [{"username": "Alex", "status": "invited", "role": "project_editor"}])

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
        self.assertEqual(self.cursor.execute.call_args_list[-2].args[1], (42, 2, "editor"))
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
        suspended = (*self.project[:3], True, False, self.details)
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
            self.cursor.fetchone.side_effect = [self.viewer, (1,), self.project, ("editor",) if editor else None, (stamp,)]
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

    async def test_team_status_requires_membership_except_owner_and_admin(self):
        for account, membership, expected, role in (
            (self.viewer, None, 404, None),
            (self.viewer, ("invited", "project_editor"), 404, None),
            (self.admin, None, 200, "viewer"),
            (self.viewer, ("editor", "viewer"), 200, "viewer"),
            (self.viewer, ("editor", "editor"), 200, "editor"),
            (self.admin, ("editor", "project_editor"), 200, "project_editor"),
            (self.owner, None, 200, "owner"),
        ):
            self.cursor.fetchone.side_effect = [account, self.team, membership]
            result = await self.client.get(self.base, headers=self.headers)
            self.assertEqual(result.status_code, expected)
            if expected == 404:
                self.assertEqual(result.json(), {"detail": "Project not found."})
                continue
            state = result.json()
            self.assertEqual(state["member"], bool(membership))
            self.assertEqual(state["role"], role)
            self.assertEqual(state["details"], self.details)
            self.assertTrue(state["team_only"])
            self.assertFalse(state["following"])
        self.cursor.fetchone.side_effect = [self.viewer, self.project, ("invited", "viewer"), None]
        state = (await self.client.get(self.base, headers=self.headers)).json()
        self.assertEqual(state["role"], "invited")
        self.assertEqual(state["invitation_role"], "viewer")
        self.assertFalse(state["member"])

    async def test_team_status_when_creator_suspended_and_no_followers(self):
        suspended = (*self.team[:3], True, True, self.details)
        for account in (self.viewer, self.admin):
            self.cursor.fetchone.side_effect = [account, suspended]
            result = await self.client.get(self.base, headers=self.headers)
            if account == self.admin:
                self.assertEqual(result.json()["role"], "viewer")
                self.assertFalse(result.json()["member"])
            else:
                self.assertEqual(result.status_code, 404)
            for method, path, body in self.actions:
                self.cursor.fetchone.side_effect = [account, (1,), suspended]
                result = await self.client.request(method, self.base + path, headers=self.headers, json=body)
                self.assertEqual(result.status_code, 404, path)
            self.cursor.fetchone.side_effect = [account, (1,), self.team]
            result = await self.client.put(self.base + "/follow", headers=self.headers, json={"following": True})
            self.assertEqual(result.status_code, 404)

    async def test_team_role_assignment_and_leaving(self):
        for path, payload in (("/invite", {"username": "Alex", "role": "owner"}),
                              ("/role", {"username": "Alex", "role": "admin"}),
                              ("/role", {"username": "Alex"}), ("/leave", {"username": "Alex"}),
                              ("/respond", {"accept": True, "role": "project_editor"})):
            result = await self.client.post(self.base + path, headers=self.headers, json=payload)
            self.assertEqual(result.status_code, 422)
        self.db.get_request_connection.assert_not_called()
        self.cursor.fetchall.return_value = [(2, False)]
        for role in ("viewer", "editor", "project_editor"):
            payload = {"username": " Alex ", "role": role}
            self.cursor.fetchone.side_effect = [self.owner, (1,), self.team, (2,)]
            result = await self.client.post(self.base + "/invite", headers=self.headers, json=payload)
            self.assertEqual(result.status_code, 201)
            self.assertEqual(self.cursor.execute.call_args_list[-2].args[1], (42, 2, role))
            for found in (None, (2,)):
                self.cursor.fetchone.side_effect = [self.owner, (1,), self.team, found]
                result = await self.client.post(self.base + "/role", headers=self.headers, json=payload)
                self.assertEqual(result.status_code, 200 if found else 404)
                sql, params = self.cursor.execute.call_args.args
                self.assertIn("SET role = %s", sql)
                self.assertNotIn("SET status", sql)
                self.assertIn("NOT u.Is_Suspended", sql)
                self.assertEqual(params, (role, 42, " Alex "))
        for found in (None, (2,)):
            self.cursor.fetchone.side_effect = [self.viewer, (1,), self.team, found]
            result = await self.client.post(self.base + "/leave", headers=self.headers, json={})
            self.assertEqual(result.status_code, 200 if found else 404)
            sql, params = self.cursor.execute.call_args.args
            self.assertIn("status = 'editor'", sql)
            self.assertEqual(params, (42, 2))

    async def test_project_editor_can_change_only_project_details_and_research(self):
        stamp = self.team[2].isoformat()
        body = {**self.details, "title": "Team project", "updated_at": stamp}
        for bad in ({"is_public": True}, {"team_only": True}, {"email": "owner@example.invalid"},
                    {"username": "Alex"}, {"files": []}, {"latitude": 10}, {"research": {}},
                    {"name": " "}, {"contact_email": "not an email"}, {"title": "a" * 256},
                    {"org": None}, {"description": "x" * 2001}, {"description": "\0"}):
            result = await self.client.put(self.base + "/details", headers=self.headers, json={**body, **bad})
            self.assertEqual(result.status_code, 422, str(bad.keys()))
        self.db.get_request_connection.assert_not_called()
        for path, payload in (("/details", body), ("/research", {"updated_at": stamp, "research": {"end_year": 2024}})):
            for account, membership, expected in (
                (self.viewer, None, 404), (self.admin, None, 403), (self.admin, ("viewer",), 403),
                (self.viewer, ("viewer",), 403), (self.viewer, ("editor",), 403 if path == "/details" else 200),
                (self.viewer, ("project_editor",), 200), (self.admin, ("project_editor",), 200),
            ):
                self.cursor.execute.reset_mock()
                self.cursor.fetchone.side_effect = [account, (1,), self.team, membership, (stamp,)]
                response = await self.client.put(self.base + path, headers=self.headers, json=payload)
                self.assertEqual(response.status_code, expected)
                calls = self.cursor.execute.call_args_list
                self.assertIn("FOR UPDATE OF c", calls[3].args[0])
                self.assertIn("status = 'editor'", calls[4].args[0])
                self.assertEqual(calls[4].args[1], (42, account[0]))
                if expected != 200:
                    self.assertFalse(any("UPDATE Cards" in call.args[0] for call in calls))
                elif path == "/details":
                    sql, params = calls[-1].args
                    self.assertIn("UPDATE Cards SET Title", sql)
                    for field in ("UserID", "is_public", "team_only", "research", "Thumbnail_Link"):
                        self.assertNotIn(field, sql)
                    self.assertEqual(params, ("Team project", "Alex", "a@example.invalid", "Lab", "", "<p>Study</p>", 42))
                    self.assertEqual(response.json()["details"], {**self.details, "title": "Team project"})
        for version, expected in ((None, 409), (stamp, 200)):
            self.cursor.execute.reset_mock()
            self.cursor.fetchone.side_effect = [self.viewer, (1,), self.team, ("project_editor",)]
            result = await self.client.put(self.base + "/details", headers=self.headers,
                                           json={**self.details, "updated_at": version})
            self.assertEqual(result.status_code, expected)
            self.assertFalse(any("UPDATE Cards" in c.args[0] for c in self.cursor.execute.call_args_list))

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
