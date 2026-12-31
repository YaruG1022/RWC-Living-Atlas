import os
import psycopg2
from custom_layer_schema import ensure_custom_layer_schema
from card_link_schema import ensure_card_link_schema
from card_comment_schema import ensure_card_comment_schema
from workspace_schema import ensure_workspace_schema
from project_draft_schema import ensure_project_draft_schema
from email_two_factor import ensure_email_two_factor_schema
from psycopg2 import OperationalError, errorcodes, errors
from psycopg2.pool import ThreadedConnectionPool
from threading import BoundedSemaphore, Lock

conn = None  # Ensure conn is always defined
cur = None
_request_pool = None
_request_pool_lock = Lock()
_request_pool_size = max(1, min(int(os.environ.get("DB_REQUEST_POOL_SIZE", "1")), 10))
_request_slots = BoundedSemaphore(_request_pool_size)


def _connection_params():
    database_url = os.environ.get("DATABASE_URL")
    application_name = os.environ.get("DB_APPLICATION_NAME", "livingatlas_backend")
    if database_url:
        return {"dsn": database_url, "connect_timeout": 10, "application_name": application_name}

    db_name = os.environ.get("DB_NAME")
    db_user = os.environ.get("DB_USER")
    db_password = os.environ.get("DB_PASSWORD")
    db_host = os.environ.get("DB_HOST")

    if not all([db_name, db_user, db_password, db_host]):
        raise RuntimeError(
            "Missing database configuration. Set DATABASE_URL or DB_NAME, DB_USER, DB_PASSWORD, and DB_HOST."
        )

    return {
        "dbname": db_name, "user": db_user, "password": db_password,
        "host": db_host, "port": os.environ.get("DB_PORT", "5432"),
        "sslmode": os.environ.get("DB_SSLMODE", "require"),
        "application_name": application_name, "connect_timeout": 10,
    }


def _connect_from_env():
    return psycopg2.connect(**_connection_params())


def get_connection():
    """Return a live DB connection, reconnecting once if startup initialization failed."""
    global conn, cur

    if conn is not None and not conn.closed:
        return conn

    conn = None
    cur = None

    try:
        conn = _connect_from_env()
        cur = conn.cursor()
        print("Database Connection Success!")
        return conn
    except Exception as e:
        print("Unable to connect to the database")
        print(f"Error: {e}")
        conn = None
        cur = None
        return None


def get_request_connection():
    """Borrow an exclusive connection, probing stale pooled sessions first."""
    global _request_pool
    if not _request_slots.acquire(timeout=10):
        return None
    try:
        if _request_pool is None:
            with _request_pool_lock:
                if _request_pool is None:
                    _request_pool = ThreadedConnectionPool(1, _request_pool_size, **_connection_params())
        for attempt in range(2):
            connection = _request_pool.getconn()
            try:
                with connection.cursor() as probe:
                    probe.execute("SELECT 1")
                connection.rollback()
                return connection
            except (OperationalError, psycopg2.InterfaceError):
                _request_pool.putconn(connection, close=True)
                if attempt:
                    break
    except (OperationalError, psycopg2.InterfaceError):
        pass
    except Exception:
        _request_slots.release()
        raise
    _request_slots.release()
    return None


def release_request_connection(connection):
    """End the request transaction and return the connection to the pool."""
    try:
        if connection.closed:
            _request_pool.putconn(connection, close=True)
        else:
            try:
                connection.rollback()
                _request_pool.putconn(connection)
            except (OperationalError, psycopg2.InterfaceError):
                _request_pool.putconn(connection, close=True)
    finally:
        _request_slots.release()

try:
    conn = _connect_from_env()
    cur = conn.cursor()
    print("Database Connection Success!")
    connectionsucceeded = True

except Exception as e:
    print("Unable to connect to the database")
    print(f"Error: {e}")
    if conn:
        conn.rollback()  # Force rollback if stuck in error state
    connectionsucceeded = False


# -----------------------------------------------------------
# Auto-apply pending schema migrations (idempotent)
# -----------------------------------------------------------
def _ensure_schema():
    """Run on every startup to guarantee the schema is up-to-date."""
    if not conn or not cur:
        return
    try:
        ensure_custom_layer_schema(cur)
        ensure_card_link_schema(cur)
        ensure_card_comment_schema(cur)
        # Fresh databases need the same bookmark relation as existing deployments.
        cur.execute("""
            CREATE TABLE IF NOT EXISTS Favorites (
                FavoriteID SERIAL PRIMARY KEY,
                UserID INT NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
                CardID INT NOT NULL REFERENCES Cards(CardID) ON DELETE CASCADE,
                UNIQUE (UserID, CardID)
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS AccountTokens (
                TokenHash CHAR(64) PRIMARY KEY,
                UserID INT NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
                Purpose TEXT NOT NULL CHECK (Purpose IN ('session', 'password_reset')),
                ExpiresAt TIMESTAMPTZ NOT NULL
            );
            CREATE INDEX IF NOT EXISTS accounttokens_user_idx ON AccountTokens (UserID);
        """)
        cur.execute("""
            ALTER TABLE Users ADD COLUMN IF NOT EXISTS PresenceObserved BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE Users ADD COLUMN IF NOT EXISTS Is_Suspended BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE AccountTokens ADD COLUMN IF NOT EXISTS LastSeenAt TIMESTAMPTZ;
        """)
        ensure_email_two_factor_schema(cur)
        # Migration 003 — LocationType column + CardPolygonVertices table
        cur.execute("""
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS LocationType VARCHAR(10) DEFAULT 'point';
        """)
        # Make Latitude / Longitude nullable (safe even if already nullable)
        cur.execute("""
            ALTER TABLE Cards ALTER COLUMN Latitude DROP NOT NULL;
        """)
        cur.execute("""
            ALTER TABLE Cards ALTER COLUMN Longitude DROP NOT NULL;
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS CardPolygonVertices (
                VertexID SERIAL PRIMARY KEY,
                CardID INT NOT NULL,
                VertexOrder INT NOT NULL,
                Latitude DECIMAL(10,8) NOT NULL,
                Longitude DECIMAL(11,8) NOT NULL,
                FOREIGN KEY (CardID) REFERENCES Cards(CardID) ON DELETE CASCADE
            );
        """)
        cur.execute("""
            CREATE INDEX IF NOT EXISTS idx_card_polygon_cardid
            ON CardPolygonVertices(CardID, VertexOrder);
        """)

        # Migration 004 — None / Other categories + CategoryID nullable
        cur.execute("""
            INSERT INTO Categories (CategoryID, CategoryLabel)
            VALUES (4, 'None'), (5, 'Other')
            ON CONFLICT (CategoryID) DO NOTHING;
        """)
        cur.execute("""
            ALTER TABLE Cards ALTER COLUMN CategoryID DROP NOT NULL;
        """)

        # Migration 005 — Polygon style columns (fill color + line style)
        cur.execute("""
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS PolygonFillColor VARCHAR(20) DEFAULT '#0077c0';
        """)
        cur.execute("""
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS PolygonLineStyle VARCHAR(20) DEFAULT 'solid';
        """)

        # Migration 006 — distinguish public and private cards.
        cur.execute("""
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT TRUE;
        """)

        # Migration 006b — user-specific UI preferences (extensible JSONB payload)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_preferences (
                user_email VARCHAR(255) PRIMARY KEY,
                preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
                created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                CONSTRAINT fk_user_preferences_email
                    FOREIGN KEY (user_email) REFERENCES users(email) ON DELETE CASCADE
            );
        """)
        cur.execute("""
            CREATE INDEX IF NOT EXISTS idx_user_preferences_updated_at
            ON user_preferences(updated_at DESC);
        """)

        # Migration 007 — user profile: bio and profile_image columns
        cur.execute("""
            ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '';
        """)
        cur.execute("""
            ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_image TEXT DEFAULT '';
        """)

        # Migration 008 — LinkText column for custom link display labels
        cur.execute("""
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS LinkText VARCHAR(255);
        """)

        # Migration 009 — user account creation timestamp for admin Date Joined column
        cur.execute("""
            ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
        """)

        # Migration 010 — user last online timestamp for admin User Management table
        cur.execute("""
            ALTER TABLE users ADD COLUMN IF NOT EXISTS last_online_at TIMESTAMP WITH TIME ZONE;
        """)

        # Migration 011 — RingIndex column for multi-ring polygon support
        cur.execute("""
            ALTER TABLE CardPolygonVertices ADD COLUMN IF NOT EXISTS RingIndex INT DEFAULT 0;
        """)

        # Migration 012 — Icon column for multi-point marker icons
        cur.execute("""
            ALTER TABLE CardPolygonVertices ADD COLUMN IF NOT EXISTS Icon VARCHAR(60);
        """)

        # Migration 013 — polygon style columns. Run DDL at startup, not in
        # read endpoints, where concurrent requests can block each other.
        cur.execute("""
            ALTER TABLE CardPolygonVertices
              ADD COLUMN IF NOT EXISTS FillColor VARCHAR(20),
              ADD COLUMN IF NOT EXISTS FillOpacity DOUBLE PRECISION,
              ADD COLUMN IF NOT EXISTS LineStyle VARCHAR(20);
        """)

        cur.execute("""
            ALTER TABLE CardImages ADD COLUMN IF NOT EXISTS OriginalURL TEXT;
            ALTER TABLE CardImages ADD COLUMN IF NOT EXISTS ImageWidth INT;
            ALTER TABLE CardImages ADD COLUMN IF NOT EXISTS ImageHeight INT;
            ALTER TABLE CardImages ADD COLUMN IF NOT EXISTS Presentation JSONB;
            ALTER TABLE CardImages ADD COLUMN IF NOT EXISTS UploadToken VARCHAR(64);
            CREATE UNIQUE INDEX IF NOT EXISTS cardimages_upload_token ON CardImages (CardID, UploadToken);
        """)

        # Keep the project contact separate from the account that owns the card.
        cur.execute("ALTER TABLE Cards ADD COLUMN IF NOT EXISTS ContactEmail VARCHAR(255);")

        # Persist the learn-more image presentation; existing cards retain their layout.
        cur.execute("""
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS GalleryLayout VARCHAR(20) DEFAULT 'featured';
            ALTER TABLE Cards ADD COLUMN IF NOT EXISTS GalleryImageIDs JSONB;
        """)

        # A published date is independent of both the study years and edit
        # time. Leave the edit time unknown for cards predating this change.
        cur.execute("""
            ALTER TABLE Cards
                ADD COLUMN IF NOT EXISTS research JSONB NOT NULL DEFAULT '{}'::jsonb,
                ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
        """)
        ensure_workspace_schema(cur)
        ensure_project_draft_schema(cur)

        # Permalinks must never point to another project after a deletion.
        # Seed from legacy IDs under the Cards DDL lock and never move back.
        cur.execute("""
            CREATE SEQUENCE IF NOT EXISTS project_card_id_seq AS INTEGER OWNED BY Cards.CardID;
            SELECT setval(
                'project_card_id_seq',
                GREATEST(
                    COALESCE((SELECT MAX(CardID) FROM Cards), 0) + 1,
                    (SELECT last_value + is_called::int FROM project_card_id_seq)
                ),
                false
            );
        """)

        # Give legacy fallback covers a deletable identity. An empty thumbnail is
        # the intentional no-image state and must never be materialized again.
        cur.execute("""
            INSERT INTO CardImages (CardID, ImageURL, DisplayOrder, AltText)
            SELECT c.CardID, c.Thumbnail_Link, 0, 'Card cover'
            FROM Cards c
            WHERE COALESCE(c.LocationType, 'point') <> 'image'
              AND COALESCE(c.Thumbnail_Link, '') <> ''
              AND NOT EXISTS (SELECT 1 FROM CardImages i WHERE i.CardID = c.CardID);
        """)

        # Migration 014 — allocate new signup IDs with a sequence. Historical
        # duplicate IDs must not prevent the rest of the app from starting;
        # create the unique index once those rows have been reconciled.
        cur.execute("""
            CREATE SEQUENCE IF NOT EXISTS signupdata_id_seq;
            ALTER SEQUENCE signupdata_id_seq OWNED BY SignupData.SignupID;
            ALTER TABLE SignupData ALTER COLUMN SignupID
                SET DEFAULT nextval('signupdata_id_seq');
            SELECT setval(
                'signupdata_id_seq',
                GREATEST(
                    COALESCE((SELECT MAX(SignupID) FROM SignupData), 0) + 1,
                    (SELECT last_value + 1 FROM signupdata_id_seq)
                ),
                false
            );
        """)
        cur.execute("""
            SELECT SignupID, COUNT(*) FROM SignupData
            WHERE SignupID IS NOT NULL
            GROUP BY SignupID HAVING COUNT(*) > 1
            LIMIT 1
        """)
        duplicate_id = cur.fetchone()
        if duplicate_id:
            print(
                f"[MIGRATIONS] WARNING: SignupID {duplicate_id[0]} appears "
                f"{duplicate_id[1]} times; skipping unique index until "
                "historical duplicates are resolved."
            )
        else:
            cur.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS signupdata_signupid_key
                    ON SignupData (SignupID);
            """)

        cur.execute("""
            SELECT Email, COUNT(*) FROM SignupData
            WHERE Email IS NOT NULL
            GROUP BY Email HAVING COUNT(*) > 1
            LIMIT 1
        """)
        duplicate_email = cur.fetchone()
        if duplicate_email:
            print(
                "[MIGRATIONS] WARNING: duplicate SignupData.Email values "
                "exist; skipping unique email index until historical "
                "duplicates are resolved."
            )
        else:
            cur.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS signupdata_email_key
                    ON SignupData (Email);
            """)

        conn.commit()
        print("[MIGRATIONS] Schema is up-to-date.")
    except Exception as e:
        conn.rollback()
        print(f"[MIGRATIONS] Error applying migrations: {e}")
        raise

_ensure_schema()
