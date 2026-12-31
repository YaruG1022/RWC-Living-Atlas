"""Reusable SQL for accepted team membership. Arguments are internal SQL aliases."""


def team_role_sql(card, viewer):
    # 'editor' is the legacy accepted status. The separate role determines access.
    return f"""(SELECT pc.role FROM project_collaborators pc
        JOIN Users team_creator ON team_creator.UserID = {card}.UserID
        WHERE pc.card_id = {card}.CardID AND pc.user_id = {viewer}
          AND pc.status = 'editor' AND NOT team_creator.Is_Suspended)"""


def team_access_sql(card, viewer):
    return f"({card}.team_only AND {team_role_sql(card, viewer)} IS NOT NULL)"
