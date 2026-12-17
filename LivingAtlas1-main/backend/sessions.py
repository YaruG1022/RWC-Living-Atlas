"""Issue and verify opaque, revocable account credentials."""

import hashlib
import re
import secrets

from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer


_bearer = HTTPBearer(auto_error=False)
_token_format = re.compile(r"[A-Za-z0-9_-]{43}")
_token_lifetimes = {"session": "7 days", "password_reset": "30 minutes"}
PRESENCE_WINDOW_SECONDS = 120


def invalid_session():
    return HTTPException(
        status_code=401,
        detail="Sign in again or request a new password reset link.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def optional_bearer_token(credentials=Depends(_bearer)):
    return credentials.credentials if credentials else None


def bearer_token(token=Depends(optional_bearer_token)):
    if not token or not _token_format.fullmatch(token):
        raise invalid_session()
    return token


def _token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def hash_password(password, salt):
    # Keep compatibility with passwords already stored by Living Atlas.
    return hashlib.sha256(password.encode("utf-8") + bytes(salt) + b"xe5Dx93xefx16x9ax12wy").hexdigest()


def issue_token(cursor, user_id, purpose="session"):
    duration = _token_lifetimes[purpose]
    cursor.execute(
        """
        DELETE FROM AccountTokens
        WHERE UserID = %s AND (ExpiresAt <= statement_timestamp() OR Purpose = 'password_reset' AND Purpose = %s)
        """,
        (user_id, purpose),
    )
    token = secrets.token_urlsafe(32)
    cursor.execute(
        """
        INSERT INTO AccountTokens (TokenHash, UserID, Purpose, ExpiresAt)
        VALUES (%s, %s, %s, statement_timestamp() + %s::interval)
        """,
        (_token_hash(token), user_id, purpose, duration),
    )
    return token


def require_account(cursor, token, *, lock_user=False):
    if not token or not _token_format.fullmatch(token):
        raise invalid_session()
    if lock_user:
        # Match sign-in and suspension: acquire the table lock before the user
        # row, so updating a profile never has to upgrade a lock mid-write.
        # NO KEY UPDATE still serializes suspension and role changes, while
        # allowing a concurrent project's notifications to reference this
        # recipient via a foreign key without waiting on its account lock.
        cursor.execute("LOCK TABLE Users IN ROW EXCLUSIVE MODE")
    cursor.execute(
        """
        SELECT u.UserID, u.Email, COALESCE(u.Is_Admin, FALSE)
        FROM AccountTokens t
        JOIN Users u ON u.UserID = t.UserID
        WHERE t.TokenHash = %s AND t.Purpose = 'session' AND t.ExpiresAt > statement_timestamp()
          AND NOT u.Is_Suspended
        """ + (" FOR NO KEY UPDATE OF u" if lock_user else ""),
        (_token_hash(token),),
    )
    account = cursor.fetchone()
    if account is None:
        raise invalid_session()
    return account


def viewer_user_id(cursor, token):
    """A guest can see public projects. Client-supplied email never grants access."""
    return require_account(cursor, token)[0] if token else None


def require_project_editor(cursor, card_id, account):
    """Lock the project before changing an asset or association."""
    cursor.execute("""
        SELECT c.UserID, COALESCE(c.is_public, TRUE), u.Email
        FROM Cards c JOIN Users u ON u.UserID = c.UserID
        WHERE c.CardID = %s FOR UPDATE OF c
    """, (card_id,))
    row = cursor.fetchone()
    if not row or (row[0] != account[0] and not row[1]):
        raise HTTPException(404, "Project not found.")
    if row[0] != account[0] and not account[2]:
        raise HTTPException(403, "You cannot edit this project.")
    return row


def require_write_account(cursor, token, *, email=None):
    """Bind a personal write to the signed-in user for this transaction."""
    account = require_account(cursor, token, lock_user=True)
    if email is not None and email != account[1]:
        raise HTTPException(403, "You can only change your own account.")

    # A logout, password reset or suspension could have revoked this session
    # while we waited for the user row. Keep the token valid through the write.
    # Bind the verified actor for the project update trigger. The setting
    # expires on commit or rollback, even when the connection is pooled.
    cursor.execute(
        """
        SELECT set_config('living_atlas.actor_id', UserID::text, TRUE) FROM AccountTokens
        WHERE TokenHash = %s AND UserID = %s AND Purpose = 'session'
          AND ExpiresAt > statement_timestamp()
        FOR SHARE
        """,
        (_token_hash(token), account[0]),
    )
    if cursor.fetchone() is None:
        raise invalid_session()
    return account


def require_admin(cursor, token):
    account = require_account(cursor, token)
    if not account[2]:
        raise HTTPException(status_code=403, detail="Administrator permission is required.")
    return account


def record_session_presence(cursor, token):
    user_id, _, _ = require_account(cursor, token)
    # Follow sign-in and password reset by locking the user before its token.
    cursor.execute(
        "UPDATE Users SET PresenceObserved = TRUE WHERE UserID = %s AND NOT PresenceObserved",
        (user_id,),
    )
    cursor.execute(
        """
        UPDATE AccountTokens
        SET LastSeenAt = GREATEST(LastSeenAt, statement_timestamp())
        WHERE TokenHash = %s AND Purpose = 'session' AND ExpiresAt > statement_timestamp()
        RETURNING UserID
        """,
        (_token_hash(token),),
    )
    if cursor.fetchone() is None:
        # A concurrent logout or reset can revoke the token after verification.
        raise invalid_session()


def revoke_session(cursor, token):
    if token and _token_format.fullmatch(token):
        cursor.execute(
            "DELETE FROM AccountTokens WHERE TokenHash = %s AND Purpose = 'session'",
            (_token_hash(token),),
        )


def consume_reset_token(cursor, token):
    if not token or not _token_format.fullmatch(token):
        raise invalid_session()
    token_hash = _token_hash(token)
    # Serialize reset and login credential changes by taking the user lock first.
    cursor.execute(
        """
        SELECT u.UserID FROM AccountTokens t JOIN Users u ON t.UserID = u.UserID
        WHERE t.TokenHash = %s AND t.Purpose = 'password_reset'
          AND t.ExpiresAt > statement_timestamp() AND NOT u.Is_Suspended
        FOR UPDATE OF u
        """,
        (token_hash,),
    )
    if cursor.fetchone() is None:
        raise invalid_session()
    cursor.execute(
        """
        DELETE FROM AccountTokens
        WHERE TokenHash = %s AND Purpose = 'password_reset' AND ExpiresAt > statement_timestamp()
        RETURNING UserID
        """,
        (token_hash,),
    )
    account = cursor.fetchone()
    if account is None:
        raise invalid_session()
    return account[0]


def revoke_user_sessions(cursor, user_id):
    cursor.execute("DELETE FROM AccountTokens WHERE UserID = %s", (user_id,))
