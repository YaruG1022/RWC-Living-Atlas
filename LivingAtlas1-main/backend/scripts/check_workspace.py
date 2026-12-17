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
            cid = call(lead, "POST", "/uploadForm", data={**fields, "research": json.dumps(initial)})["card_id"]
            path = f"/workspace/projects/{cid}"
            comment = f"/cards/{cid}/comments"
            update = dict(fields, update="true", cardID=cid, original_username=names[0],
                          original_email=emails[0], original_title=prefix)
            member = {"username": names[editor]}
            follow = {"following": True, "notify_comments": True}
            assert dashboard(lead)["projects"][0]["cardID"] == cid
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
            if call(editor, "GET", path)["role"] != "viewer":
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
            call(lead, "POST", "/uploadForm", data={**update, "is_public": "false"})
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
                cur.execute("SELECT cardid FROM cards WHERE userid=ANY(%s) AND title=%s", (ids, prefix))
                cards = [r[0] for r in cur.fetchall()]
                for table in ("favorites", "cardimages", "cardpolygonvertices", "cardtags", "files"):
                    cur.execute(f"DELETE FROM {table} WHERE cardid=ANY(%s)", (cards,))
                cur.execute("DELETE FROM cards WHERE cardid=ANY(%s) AND userid=ANY(%s)", (cards, ids))
                cur.execute("DELETE FROM users WHERE userid=ANY(%s) AND email=ANY(%s)", (ids, emails))
                for table, column, keys in (
                    ("cards", "cardid", cards), ("users", "email", emails), ("accounttokens", "userid", ids),
                    ("favorites", "cardid", cards), ("user_preferences", "user_email", emails),
                    ("card_comments", "card_id", cards), ("project_collaborators", "card_id", cards),
                    ("project_follows", "card_id", cards), ("workspace_notifications", "card_id", cards),
                ):
                    cur.execute(f"SELECT COUNT(*) FROM {table} WHERE {column}=ANY(%s)", (keys,))
                    assert cur.fetchone()[0] == 0, table
            print("PASS clean fixture audit", flush=True)


if __name__ == "__main__":
    main()
