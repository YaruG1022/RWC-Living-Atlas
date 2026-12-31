"""Private project drafts live independently of published cards."""


def ensure_project_draft_schema(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS project_drafts (
            user_id INTEGER NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
            id UUID NOT NULL,
            version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, id)
        );
        CREATE INDEX IF NOT EXISTS project_drafts_recent_idx
            ON project_drafts (user_id, updated_at DESC, id);
    """)
