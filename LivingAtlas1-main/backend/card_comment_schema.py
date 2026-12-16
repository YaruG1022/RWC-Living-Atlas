"""Install the card discussion tables and indexes at application startup."""


def ensure_card_comment_schema(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS card_comments (
            id SERIAL PRIMARY KEY,
            card_id INTEGER NOT NULL REFERENCES Cards(CardID) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
            body VARCHAR(2000) NOT NULL CHECK (btrim(body) <> ''),
            created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
        );
        CREATE INDEX IF NOT EXISTS card_comments_card_idx ON card_comments (card_id, id DESC);
        CREATE INDEX IF NOT EXISTS card_comments_user_idx ON card_comments (user_id);
    """)
