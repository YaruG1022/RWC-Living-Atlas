"""Project follows, invitations and in-app notifications, installed at startup."""


def ensure_workspace_schema(cursor):
    cursor.execute("""
        ALTER TABLE Cards ADD COLUMN IF NOT EXISTS team_only BOOLEAN NOT NULL DEFAULT FALSE
            CHECK (NOT team_only OR is_public IS FALSE);

        CREATE TABLE IF NOT EXISTS project_follows (
            card_id INTEGER NOT NULL REFERENCES Cards(CardID) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
            notify_comments BOOLEAN NOT NULL DEFAULT FALSE,
            PRIMARY KEY (card_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS project_follows_user_idx ON project_follows (user_id);

        CREATE TABLE IF NOT EXISTS project_collaborators (
            card_id INTEGER NOT NULL REFERENCES Cards(CardID) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK (status IN ('invited', 'editor')),
            PRIMARY KEY (card_id, user_id)
        );
        -- Keep 'editor' as the accepted status on existing installations.
        -- The separate role preserves each legacy collaborator's research rights.
        ALTER TABLE project_collaborators ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'editor'
            CHECK (role IN ('viewer', 'editor', 'project_editor'));
        CREATE INDEX IF NOT EXISTS project_collaborators_user_idx ON project_collaborators (user_id);

        -- Store references only. Resolve titles and names at read time, and
        -- remove notifications about deleted projects, accounts or comments.
        CREATE TABLE IF NOT EXISTS workspace_notifications (
            id BIGSERIAL PRIMARY KEY,
            recipient_id INTEGER NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
            card_id INTEGER NOT NULL REFERENCES Cards(CardID) ON DELETE CASCADE,
            actor_id INTEGER NOT NULL REFERENCES Users(UserID) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK (kind IN ('comment','update','invitation','accepted','declined')),
            comment_id INTEGER REFERENCES card_comments(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
            read_at TIMESTAMPTZ,
            edit_transaction BIGINT,
            CHECK (recipient_id <> actor_id),
            CHECK ((kind = 'comment') = (comment_id IS NOT NULL))
        );
        CREATE INDEX IF NOT EXISTS workspace_inbox_idx ON workspace_notifications (recipient_id, id DESC);
        CREATE INDEX IF NOT EXISTS workspace_unread_idx ON workspace_notifications (recipient_id)
            WHERE read_at IS NULL;
        CREATE INDEX IF NOT EXISTS workspace_actor_idx ON workspace_notifications (actor_id);
        CREATE INDEX IF NOT EXISTS workspace_comment_idx ON workspace_notifications (comment_id)
            WHERE comment_id IS NOT NULL;
        -- Saving metadata with a gallery can touch the timestamp twice.
        CREATE UNIQUE INDEX IF NOT EXISTS workspace_edit_idx
            ON workspace_notifications (card_id, recipient_id, edit_transaction);
    """)
    # Run in the same transaction as the change, including edits made from
    # gallery, attachment and layer endpoints. User display preferences do
    # not change Cards.updated_at and must not count as project updates.
    cursor.execute("""
        CREATE OR REPLACE FUNCTION atlas_workspace_project_changed() RETURNS TRIGGER
        LANGUAGE plpgsql AS $$
        DECLARE
            actor INTEGER := NULLIF(current_setting('living_atlas.actor_id', TRUE), '')::INTEGER;
        BEGIN
            IF OLD.UserID IS DISTINCT FROM NEW.UserID OR (NEW.is_public IS FALSE AND NOT NEW.team_only) THEN
                DELETE FROM project_follows WHERE card_id = NEW.CardID;
                DELETE FROM project_collaborators WHERE card_id = NEW.CardID;
                DELETE FROM workspace_notifications WHERE card_id = NEW.CardID;
                RETURN NEW;
            END IF;
            IF NEW.team_only AND NOT OLD.team_only THEN
                -- Retain the team and pending invitations, but permanently
                -- retire followers' alerts even if this project reopens later.
                DELETE FROM project_follows WHERE card_id = NEW.CardID;
                DELETE FROM workspace_notifications
                WHERE card_id = NEW.CardID AND recipient_id <> NEW.UserID AND kind <> 'invitation';
            END IF;
            IF NEW.updated_at IS DISTINCT FROM OLD.updated_at AND actor IS NOT NULL THEN
                INSERT INTO workspace_notifications (recipient_id, card_id, actor_id, kind, edit_transaction)
                SELECT u.UserID, NEW.CardID, actor, 'update', txid_current()
                FROM (
                    SELECT user_id FROM project_follows WHERE card_id = NEW.CardID AND NOT NEW.team_only
                    UNION SELECT NEW.UserID
                ) audience JOIN Users u ON u.UserID = audience.user_id
                WHERE u.UserID <> actor AND NOT u.Is_Suspended
                ON CONFLICT (card_id, recipient_id, edit_transaction) DO NOTHING;
            END IF;
            RETURN NEW;
        END;
        $$;
        DROP TRIGGER IF EXISTS atlas_workspace_on_project ON Cards;
        CREATE TRIGGER atlas_workspace_on_project
            AFTER UPDATE OF updated_at, is_public, team_only, UserID ON Cards
            FOR EACH ROW EXECUTE FUNCTION atlas_workspace_project_changed();

        CREATE OR REPLACE FUNCTION atlas_workspace_comment_added() RETURNS TRIGGER
        LANGUAGE plpgsql AS $$
        BEGIN
            INSERT INTO workspace_notifications (recipient_id, card_id, actor_id, kind, comment_id)
            SELECT u.UserID, NEW.card_id, NEW.user_id, 'comment', NEW.id
            FROM (
                SELECT user_id FROM project_follows WHERE card_id = NEW.card_id AND notify_comments
                UNION SELECT UserID FROM Cards WHERE CardID = NEW.card_id
            ) audience JOIN Users u ON u.UserID = audience.user_id
            JOIN Cards c ON c.CardID = NEW.card_id
            WHERE u.UserID <> NEW.user_id AND NOT u.Is_Suspended
              AND (c.is_public IS NOT FALSE OR (c.team_only AND u.UserID = c.UserID));
            RETURN NEW;
        END;
        $$;
        DROP TRIGGER IF EXISTS atlas_workspace_on_comment ON card_comments;
        CREATE TRIGGER atlas_workspace_on_comment
            AFTER INSERT ON card_comments FOR EACH ROW EXECUTE FUNCTION atlas_workspace_comment_added();
    """)
