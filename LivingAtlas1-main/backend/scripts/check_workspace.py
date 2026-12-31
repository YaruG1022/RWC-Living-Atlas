"""Exercise the local workspace against three disposable accounts and one project.

Run python -m scripts.check_workspace with the isolated backend on port 8000.
No production URL, existing user session or external delivery service is used.
"""
import json
import math
import os
import uuid
from contextlib import closing

import psycopg2
import requests

from local_config import load_local_config
from sessions import hash_password


def main(browser_check=None):
    load_local_config()
    if (os.getenv("LOCAL_TEST_MODE") != "1" or os.getenv("DATABASE_URL") or
            (os.getenv("DB_HOST"), os.getenv("DB_PORT"), os.getenv("DB_NAME")) !=
            ("127.0.0.1", "5433", "livingatlas_test")):
        raise RuntimeError("Requires the isolated local test database.")
    prefix = "ws_" + uuid.uuid4().hex[:10]
    names = [prefix + suffix for suffix in ("_lead", "_editor", "_reader")]
    emails = [name + "@example.invalid" for name in names]
    password = uuid.uuid4().hex
    times = []
    credentials = {}
    print("Local sample", prefix, flush=True)
    with closing(psycopg2.connect(
        dbname="livingatlas_test", user=os.environ["DB_USER"], password=os.environ["DB_PASSWORD"],
        host="127.0.0.1", port=5433, sslmode="disable", connect_timeout=5,
    )) as db, requests.Session() as client:
        client.trust_env = False

        def call(user, method, path, expected=200, **kwargs):
            headers = {"Authorization": "Bearer " + credentials[user]} if user in credentials else {}
            result = client.request(method, "http://127.0.0.1:8000" + path, headers=headers,
                                    timeout=12, allow_redirects=False, **kwargs)
            times.append(result.elapsed.total_seconds() * 1000)
            assert result.status_code == expected, (method, path, result.status_code, expected)
            return result.json() if result.content else None

        def dashboard(user):
            return call(user, "GET", "/workspace")

        def unread(user):
            return call(user, "GET", "/workspace/unread")["unread"]

        lead, editor, reader = range(3)
        ids = []
        try:
            call(None, "GET", "/workspace", 401)
            with db, db.cursor() as cur:
                cur.execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
                cur.execute("SELECT COALESCE(MAX(userid),0)+1 FROM users")
                base = cur.fetchone()[0]
                for i in range(3):
                    salt = os.urandom(32)
                    cur.execute("""
                        INSERT INTO users(userid,username,email,hashedpassword,salt,is_admin)
                        VALUES (%s,%s,%s,%s,%s,false)
                    """, (base+i, names[i], emails[i], hash_password(password, salt), salt))
                    ids.append(base+i)
            for i in range(3):
                credentials[i] = call(i, "POST", "/profileAccount", json={
                    "email": emails[i], "password": password,
                })["session_token"]

            initial = {"status": "Ongoing", "start_year": 2020}
            fields = dict(username=names[0], email=emails[0], name="Research group", title=prefix,
                          latitude=46.92, longitude=-120.54, is_public="true", defer_images="true")
            drafts = "/workspace/drafts"
            first, second = (str(uuid.uuid4()) for _ in range(2))
            draft = drafts + "/" + first
            payload = {"formData": {"title": prefix, "is_public": False, "team_only": True},
                       "research": initial, "multiPoints": [{"lat": 46.92, "lng": -120.54}]}
            call(None, "GET", drafts, 401)
            for key in (first, second):
                call(lead, "PUT", drafts+"/"+key, json={"version": 0, "payload": payload})
            assert len(call(lead, "GET", drafts)["drafts"]) == 2
            assert not call(reader, "GET", drafts)["drafts"]
            assert not dashboard(lead)["projects"]
            call(reader, "GET", draft, 404)
            call(reader, "DELETE", draft+"?version=1", 409)
            call(reader, "PUT", draft, 409, json={"version": 1, "payload": payload})
            call(lead, "PUT", draft, json={"version": 1, "payload": {**payload, "needsFiles": True}})
            call(lead, "PUT", draft, 409, json={"version": 1, "payload": payload})
            call(lead, "DELETE", draft+"?version=1", 409)
            publish = {**fields, "research": json.dumps(initial), "draft_id": first, "draft_version": 2}
            call(lead, "POST", "/uploadForm", 409, data={**publish, "draft_version": 1})
            call(lead, "POST", "/uploadForm", 400, data={**publish, "latitude": 97})
            remaining = call(lead, "GET", draft)["draft"]
            assert remaining["version"] == 2 and remaining["payload"]["research"] == initial
            assert remaining["needsFiles"] and remaining["payload"]["formData"]["team_only"]
            cid = call(lead, "POST", "/uploadForm", data=publish)["card_id"]
            call(lead, "POST", "/uploadForm", 409, data=publish)
            call(lead, "GET", draft, 404)
            assert [d["id"] for d in call(lead, "GET", drafts)["drafts"]] == [second]
            call(lead, "DELETE", drafts+"/"+second+"?version=1")
            assert not call(lead, "GET", drafts)["drafts"]
            # A new restricted project must never appear publicly, even on first read.
            restricted = call(lead, "POST", "/uploadForm", data={
                **fields, "is_public": "false", "team_only": "true", "title": prefix + "_team",
            })["card_id"]
            assert call(lead, "GET", f"/card/{restricted}")["team_only"]
            call(None, "GET", f"/card/{restricted}", 404)
            call(editor, "GET", f"/card/{restricted}", 404)
            print("PASS draft privacy, stale writes, rollback, single publish and deletion", flush=True)
            path = f"/workspace/projects/{cid}"
            comment = f"/cards/{cid}/comments"
            update = dict(fields, update="true", cardID=cid, original_username=names[0],
                          original_email=emails[0], original_title=prefix)
            member = {"username": names[editor]}
            follow = {"following": True, "notify_comments": True}
            assert {item["cardID"] for item in dashboard(lead)["projects"]} == {cid, restricted}
            assert dashboard(reader)["projects"] == []
            call(None, "PUT", path+"/follow", 401, json=follow)
            call(lead, "PUT", path+"/follow", 403, json=follow)
            call(reader, "PUT", path+"/follow", 422, json={**follow, "user_id": ids[lead]})
            for _ in range(2):
                call(reader, "PUT", path+"/follow", json=follow)
            assert len(dashboard(reader)["following"]) == 1
            call(reader, "POST", "/bookmarkCard", data={"cardID": cid})
            call(reader, "POST", "/user_preferences", json={
                "email": emails[reader], "preferences": {"workspaceRecent": [cid, cid, None, "bad"]},
            })
            assert len(dashboard(reader)["recent"]) == len(dashboard(reader)["saved"]) == 1
            posted = call(editor, "POST", comment, 201, json={"body": "What instrument did you use?"})
            assert len(dashboard(editor)["comments"]) == 1
            assert [unread(i) for i in range(3)] == [1, 0, 1]
            notice = dashboard(lead)["notifications"][0]
            assert notice["kind"] == "comment"
            call(reader, "POST", "/workspace/read", 404, json={"id": notice["id"]})
            assert call(lead, "POST", "/workspace/read", json={"id": notice["id"]})["unread"] == 0
            call(lead, "DELETE", comment + "/" + str(posted["id"]))
            assert unread(reader) == 0 and not dashboard(editor)["comments"]
            call(reader, "PUT", path+"/follow", json={"following": True, "notify_comments": False})
            call(editor, "POST", comment, 201, json={"body": "Thank you!"})
            assert unread(reader) == 0 and unread(lead) == 1
            print("PASS notification delivery, same-user exclusion, read isolation and opt-out", flush=True)

            call(reader, "POST", path+"/invite", 403, json=member)
            call(lead, "POST", path+"/invite", 201, json=member)
            call(lead, "POST", path+"/invite", 409, json=member)
            assert len(dashboard(editor)["invitations"]) == 1
            assert not call(reader, "GET", path)["members"]
            call(reader, "POST", path+"/respond", 404, json={"accept": True})
            status = call(editor, "GET", path)
            change = {"updated_at": status["updated_at"], "research": {"study_area": "Yakima"}}
            call(editor, "PUT", path+"/research", 403, json=change)
            call(editor, "POST", path+"/respond", json={"accept": False})
            assert not dashboard(editor)["invitations"]
            call(lead, "POST", path+"/invite", 201, json=member)
            call(editor, "POST", path+"/respond", json={"accept": True})
            assert dashboard(editor)["collaborating"][0]["cardID"] == cid
            call(editor, "POST", "/uploadForm", 403, data=update)
            call(editor, "PUT", path+"/research", 422, json={**change, "is_public": False})
            call(editor, "PUT", path+"/research", 422, json={**change, "research": {"end_year": 2017}})
            changed = call(editor, "PUT", path+"/research", json=change)
            assert changed["research"] == {**initial, "study_area": "Yakima"}
            call(editor, "PUT", path+"/research", 409, json=change)
            call(lead, "POST", "/uploadForm", 409, data={**update, "original_research": json.dumps(initial)})
            assert unread(reader) == 1 and dashboard(reader)["notifications"][0]["kind"] == "update"
            assert dashboard(lead)["notifications"][0]["kind"] == "update"
            call(lead, "POST", path+"/remove", json=member)
            call(editor, "PUT", path+"/research", 403, json=changed)
            assert not dashboard(editor)["collaborating"]
            call(lead, "POST", "/uploadForm", data=update)
            assert unread(reader) == 2
            assert call(reader, "POST", "/workspace/read", json={})["unread"] == 0
            call(reader, "PUT", path+"/follow", json={"following": False})
            call(lead, "POST", "/uploadForm", data=update)
            assert unread(reader) == 0
            print("PASS accepted and declined invitations, restricted edits, conflict, removal and unfollow", flush=True)

            if browser_check:
                browser_check(names, emails, credentials, cid, prefix)
            if call(editor, "GET", path)["member"]:
                call(lead, "POST", path+"/remove", json=member)
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET username = %s WHERE userid = %s", (" " + names[editor], ids[reader]))
            call(lead, "POST", path+"/invite", 422, json=member)
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET username = %s WHERE userid = %s", (names[reader], ids[reader]))
            call(lead, "POST", path+"/invite", 201, json=member)
            call(editor, "POST", path+"/respond", json={"accept": True})
            call(reader, "PUT", path+"/follow", json=follow)
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET is_suspended = true WHERE userid = %s", (ids[lead],))
            assert call(editor, "GET", path)["role"] == "viewer"
            call(editor, "PUT", path+"/research", 404, json=changed)
            call(reader, "PUT", path+"/follow", json={"following": False})
            assert not dashboard(reader)["following"]
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET is_suspended = false WHERE userid = %s", (ids[lead],))
            print("PASS ambiguous usernames, suspended creator restrictions and unfollow", flush=True)
            call(lead, "POST", path+"/invite", 201, json={"username": names[reader]})
            call(reader, "PUT", path+"/follow", json=follow)
            link = dict(card_id=cid, service_key=prefix, display_name=prefix,
                        item_type="layer", state_code="WA", folder_name="local")
            call(lead, "POST", "/cardArcGISLinks", json=link)
            team = {**update, "is_public": "false", "team_only": "true"}
            call(lead, "POST", "/uploadForm", data=team)

            def check_access(user, allowed):
                expected = 200 if allowed else 404
                card = call(user, "GET", f"/card/{cid}", expected)
                if allowed:
                    assert card["team_only"] and not card["is_public"] and card["can_edit"] == (user == lead)
                call(user, "GET", f"/cardImages/{cid}", expected)
                call(user, "GET", comment, expected)
                assert bool(call(user, "GET", f"/cardArcGISLinks?card_id={cid}")["data"]) == allowed
                for route in ("/allCards", "/getMarkers", "/searchBar?titleSearch="+prefix):
                    rows = call(user, "GET", route)["data"]
                    assert any(r["cardID"] == cid and r["team_only"] for r in rows) == allowed, route

            check_access(None, False)
            check_access(lead, True)
            check_access(editor, True)
            check_access(reader, False)
            pending = dashboard(reader)
            assert not (pending["following"] or pending["recent"] or pending["saved"])
            assert pending["invitations"][0]["team_only"]
            call(reader, "GET", path, 404)
            call(reader, "PUT", path+"/follow", 404, json=follow)
            whom = {"username": names[reader]}
            call(lead, "POST", path+"/role", json={**whom, "role": "viewer"})
            assert dashboard(reader)["invitations"][0]["role"] == "viewer"
            call(reader, "POST", path+"/respond", json={"accept": True})
            check_access(reader, True)
            assert not call(reader, "GET", comment)["can_post"]
            call(reader, "POST", comment, 403, json={"body": "Read-only"})
            status = call(reader, "GET", path)
            change = {"updated_at": status["updated_at"], "research": {"study_area": "Palouse"}}
            edit = {**status["details"], "org": "Local research", "updated_at": status["updated_at"]}
            call(reader, "PUT", path+"/research", 403, json=change)
            call(reader, "PUT", path+"/details", 403, json=edit)
            call(editor, "PUT", path+"/details", 403, json=edit)
            call(editor, "POST", comment, 201, json={"body": "Study area updated"})
            call(editor, "PUT", path+"/research", json=change)
            call(lead, "POST", path+"/role", json={**whom, "role": "project_editor"})
            call(reader, "PUT", path+"/details", 409, json=edit)
            edit["updated_at"] = call(reader, "GET", path)["updated_at"]
            call(reader, "PUT", path+"/details", 422, json={**edit, "is_public": True})
            call(reader, "PUT", path+"/details", json=edit)
            assert call(lead, "GET", f"/card/{cid}")["org"] == "Local research"
            call(lead, "POST", "/uploadForm", 409, data={**team, "original_details": json.dumps(status["details"])})
            call(reader, "POST", "/uploadForm", 404, data=update)
            call(reader, "POST", path+"/role", 404, json={**member, "role": "viewer"})
            call(reader, "POST", path+"/leave", json={})
            check_access(reader, False)
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET is_admin = true WHERE userid = %s", (ids[reader],))
                cur.execute("UPDATE users SET is_suspended = true WHERE userid = %s", (ids[lead],))
            check_access(reader, True)
            check_access(editor, False)
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET is_suspended = false WHERE userid = %s", (ids[lead],))
            call(reader, "POST", "/uploadForm", 404, data=update)
            call(reader, "POST", path+"/invite", 403, json=member)
            with db, db.cursor() as cur:
                cur.execute("UPDATE users SET is_admin = false WHERE userid = %s", (ids[reader],))
            check_access(editor, True)
            call(lead, "POST", path+"/remove", json=member)
            check_access(editor, False)
            call(lead, "POST", path+"/invite", 201, json=member)
            call(editor, "POST", path+"/respond", json={"accept": True})
            call(lead, "POST", path+"/invite", 201, json=whom)
            print("PASS team boundaries, role changes, stale details, leave, suspension and removal", flush=True)
            call(lead, "POST", "/uploadForm", data={**team, "team_only": "false"})
            for i in (editor, reader):
                assert prefix not in json.dumps(dashboard(i)) and unread(i) == 0
                call(i, "GET", path, 404)
                call(i, "GET", f"/card/{cid}", 404)
            call(editor, "PUT", path+"/research", 404, json=changed)
            call(lead, "POST", "/uploadForm", data=update)
            assert call(editor, "GET", path)["role"] == "viewer"
            assert not dashboard(reader)["following"] and not dashboard(reader)["invitations"]
            call(editor, "PUT", path+"/research", 403, json=changed)
            print("PASS private access, republishing without restoring collaborators or follows", flush=True)
            print("Requests", len(times), "p50/p95/p99 ms", [
                round(sorted(times)[math.ceil(p*len(times))-1], 2) for p in (0.5, 0.95, 0.99)
            ], flush=True)
        finally:
            with db, db.cursor() as cur:
                cur.execute("SELECT cardid FROM cards WHERE userid=ANY(%s) AND title=ANY(%s)",
                            (ids, [prefix, prefix + "_team"]))
                cards = [r[0] for r in cur.fetchall()]
                cur.execute("DELETE FROM cardarcgislinks WHERE card_id=ANY(%s)", (cards,))
                for table in ("favorites", "cardimages", "cardpolygonvertices", "cardtags", "files"):
                    cur.execute(f"DELETE FROM {table} WHERE cardid=ANY(%s)", (cards,))
                cur.execute("DELETE FROM cards WHERE cardid=ANY(%s) AND userid=ANY(%s)", (cards, ids))
                cur.execute("DELETE FROM users WHERE userid=ANY(%s) AND email=ANY(%s)", (ids, emails))
                for table, column, keys in (
                    ("cards", "cardid", cards), ("users", "email", emails), ("accounttokens", "userid", ids),
                    ("favorites", "cardid", cards), ("user_preferences", "user_email", emails),
                    ("card_comments", "card_id", cards), ("project_collaborators", "card_id", cards),
                    ("project_follows", "card_id", cards), ("workspace_notifications", "card_id", cards),
                    ("project_drafts", "user_id", ids), ("cardarcgislinks", "card_id", cards),
                ):
                    cur.execute(f"SELECT COUNT(*) FROM {table} WHERE {column}=ANY(%s)", (keys,))
                    assert cur.fetchone()[0] == 0, table
            print("PASS clean fixture audit", flush=True)


if __name__ == "__main__":
    main()
