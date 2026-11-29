import sqlite3
from contextlib import closing
from pathlib import Path


class LeaderboardStore:
    def __init__(self, database_path):
        self.database_path = Path(database_path)

    def _connect(self):
        self.database_path.parent.mkdir(parents=True, exist_ok=True)
        return sqlite3.connect(self.database_path, timeout=10)

    def initialize(self):
        with closing(self._connect()) as connection, connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS leaderboard (
                    player_key TEXT PRIMARY KEY,
                    player_name TEXT NOT NULL,
                    score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """
            )

    def score_for(self, player_name):
        with closing(self._connect()) as connection:
            row = connection.execute(
                "SELECT score FROM leaderboard WHERE player_key = ?",
                (player_name.casefold(),),
            ).fetchone()
        return row[0] if row else 0

    def award_points(self, player_name, points):
        player_key = player_name.casefold()
        with closing(self._connect()) as connection, connection:
            row = connection.execute(
                """
                INSERT INTO leaderboard (player_key, player_name, score)
                VALUES (?, ?, ?)
                ON CONFLICT(player_key) DO UPDATE SET
                    player_name = excluded.player_name,
                    score = leaderboard.score + excluded.score,
                    updated_at = CURRENT_TIMESTAMP
                RETURNING score
                """,
                (player_key, player_name, points),
            ).fetchone()
        return row[0]

    def top_players(self, limit=10):
        with closing(self._connect()) as connection:
            rows = connection.execute(
                """
                SELECT player_name, score
                FROM leaderboard
                ORDER BY score DESC, player_key ASC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [{"name": name, "score": score} for name, score in rows]
