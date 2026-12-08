"""WSGI entry point for the RI time-trial leaderboard (Python standard library)."""

from contextlib import closing
from hashlib import sha256
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
import json
import os
from pathlib import Path
import secrets
import sqlite3
import threading
import time
import unicodedata
from urllib.parse import parse_qs


COOKIE = "ri_arcade_player"
DAY_MS = 86_400_000
MIN_TIME_MS = 4_500
PUBLIC_BOARD_SIZE = 20
MAX_BODY = 2_048
# SQL identifiers come only from this map, never from client input. None is the old combined board.
BEST_COLUMNS = {None: "best_ms", "bike": "bike_best_ms", "scooter": "scooter_best_ms"}
ROUTES = {
    "/api/leaderboard": "GET",
    "/api/me": "GET",
    "/api/profile": "POST",
    "/api/runs": "POST",
    "/api/runs/finish": "POST",
}
SCHEMA = """
CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY,
    session_hash TEXT NOT NULL UNIQUE,
    nickname TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    best_ms INTEGER CHECK (best_ms IS NULL OR best_ms > 0)
);
CREATE INDEX IF NOT EXISTS players_best ON players(best_ms, name_key)
    WHERE best_ms IS NOT NULL;
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    player_id INTEGER NOT NULL REFERENCES players(id),
    started_ms INTEGER NOT NULL,
    elapsed_ms INTEGER
);
CREATE INDEX IF NOT EXISTS runs_started ON runs(started_ms);
CREATE INDEX IF NOT EXISTS pending_runs ON runs(player_id, started_ms)
    WHERE elapsed_ms IS NULL;
"""


def initialize_schema(db):
    # Check the version after acquiring the writer lock so two workers cannot migrate twice.
    db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA)
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version == 0:
        db.execute("ALTER TABLE runs ADD COLUMN vehicle TEXT CHECK (vehicle IN ('bike', 'scooter'))")
        for vehicle in ("bike", "scooter"):
            column = BEST_COLUMNS[vehicle]
            db.execute(f"ALTER TABLE players ADD COLUMN {column} INTEGER CHECK ({column} > 0)")
            db.execute(f"CREATE INDEX players_{vehicle}_best ON players({column}, name_key) "
                       f"WHERE {column} IS NOT NULL")
    if version in (0, 1):
        # Begin the new course with a clean scoreboard. Also invalidate outstanding
        # tickets so a finish from the previous course cannot repopulate the board.
        db.execute("DELETE FROM runs")
        if version == 1:
            db.execute("UPDATE players SET legacy_best_ms = NULL WHERE legacy_best_ms IS NOT NULL")
        db.execute("UPDATE players SET best_ms = NULL, bike_best_ms = NULL, scooter_best_ms = NULL")
        db.execute("PRAGMA user_version = 2")
    db.commit()


class APIError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code


def nickname_fields(raw):
    if isinstance(raw, str):
        normalized = unicodedata.normalize("NFKC", raw)
        nickname = normalized.strip()
        if 1 <= len(nickname) <= 16 and not any(
            unicodedata.category(char).startswith("C") for char in normalized
        ):
            return nickname, unicodedata.normalize("NFKC", nickname.casefold())
    raise APIError(400, "invalid_nickname", "昵称需为 1 至 16 个字符，不能含控制字符。")


def read_body(env):
    origin = env.get("HTTP_ORIGIN")
    expected_origin = env["wsgi.url_scheme"] + "://" + env.get("HTTP_HOST", "")
    if (origin and origin != expected_origin) or env.get("HTTP_SEC_FETCH_SITE") == "cross-site":
        raise APIError(403, "wrong_origin", "请从游戏页面提交。")
    if env.get("CONTENT_TYPE", "").split(";")[0].strip().lower() != "application/json":
        raise APIError(415, "invalid_media_type", "请使用 JSON 提交。")
    try:
        size = int(env.get("CONTENT_LENGTH", ""))
    except ValueError:
        raise APIError(400, "invalid_body", "请求内容无效。") from None
    if size < 0 or size > MAX_BODY:
        raise APIError(413, "body_too_large", "请求内容过大。")
    try:
        body = json.loads(env["wsgi.input"].read(size).decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise APIError(400, "invalid_body", "请求内容无效。") from None
    if not isinstance(body, dict):
        raise APIError(400, "invalid_body", "请求内容必须为 JSON 对象。")
    return body


def session_digest(token):
    return sha256(token.encode("ascii")).hexdigest()


def current_player(db, env):
    cookies = SimpleCookie()
    try:
        cookies.load(env.get("HTTP_COOKIE", ""))
    except CookieError:
        return None
    cookie = cookies.get(COOKIE)
    if not cookie or len(cookie.value) != 43 or not cookie.value.isascii():
        return None
    return db.execute("SELECT * FROM players WHERE session_hash = ?",
                      (session_digest(cookie.value),)).fetchone()


def player_info(player):
    if not player:
        return None
    return {"nickname": player["nickname"], "bestMs": player["best_ms"],
            "bests": {"bike": player["bike_best_ms"], "scooter": player["scooter_best_ms"]}}


def save_profile(db, player, env, body, headers):
    nickname, key = nickname_fields(body.get("nickname"))
    owner = db.execute("SELECT id FROM players WHERE name_key = ?", (key,)).fetchone()
    if owner and (not player or player["id"] != owner["id"]):
        raise APIError(409, "nickname_taken", "这个昵称已经有人使用，请换一个。")
    if player:
        if player["nickname"] != nickname:
            db.execute("UPDATE players SET nickname = ?, name_key = ? WHERE id = ?",
                       (nickname, key, player["id"]))
        return {"player": {**player_info(player), "nickname": nickname}}
    token = secrets.token_urlsafe(32)
    new_id = db.execute("INSERT INTO players(session_hash, nickname, name_key) VALUES (?, ?, ?)",
                        (session_digest(token), nickname, key)).lastrowid
    cookie = f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000"
    if env["wsgi.url_scheme"] == "https":
        cookie += "; Secure"
    headers.append(("Set-Cookie", cookie))
    row = db.execute("SELECT * FROM players WHERE id = ?", (new_id,)).fetchone()
    return {"player": player_info(row)}


def ranked_vehicle(value):
    if not isinstance(value, str) or value not in BEST_COLUMNS:
        raise APIError(400, "invalid_vehicle", "只有自行车和电瓶车可以参加计时排名。")
    return value


def start_run(db, player_id, now, body):
    vehicle = ranked_vehicle(body.get("vehicle"))
    db.execute("DELETE FROM runs WHERE started_ms < ?", (now - DAY_MS,))
    # Leave room for a new ticket while allowing independent tabs and abandoned attempts.
    db.execute("""
        DELETE FROM runs WHERE id IN (
            SELECT id FROM runs WHERE player_id = ? AND elapsed_ms IS NULL
            ORDER BY started_ms DESC, rowid DESC LIMIT -1 OFFSET 7
        )
    """, (player_id,))
    ticket = secrets.token_urlsafe(24)
    db.execute("INSERT INTO runs(id, player_id, started_ms, vehicle) VALUES (?, ?, ?, ?)",
               (ticket, player_id, now, vehicle))
    return {"runId": ticket}


def finish_run(db, player, body, now):
    ticket = body.get("runId")
    elapsed = body.get("elapsedMs")
    if not isinstance(ticket, str) or len(ticket) != 32 or not ticket.isascii():
        raise APIError(404, "run_not_found", "该次骑行记录不存在。")
    if type(elapsed) is not int or not MIN_TIME_MS <= elapsed <= DAY_MS:
        raise APIError(400, "invalid_time", "本次用时超出有效范围。")
    run = db.execute("SELECT started_ms, elapsed_ms, vehicle FROM runs WHERE id = ? AND player_id = ?",
                     (ticket, player["id"])).fetchone()
    if not run:
        raise APIError(404, "run_not_found", "该次骑行记录不存在。")
    vehicle = ranked_vehicle(run["vehicle"])
    if "vehicle" in body and ranked_vehicle(body["vehicle"]) != vehicle:
        raise APIError(409, "vehicle_mismatch", "结算载具与出发时的载具不一致。")
    if now - run["started_ms"] > DAY_MS:
        raise APIError(410, "run_expired", "本次骑行记录已过期。")
    if run["elapsed_ms"] is not None and elapsed != run["elapsed_ms"]:
        raise APIError(409, "run_finished", "本次骑行已经结算。")
    column = BEST_COLUMNS[vehicle]
    if run["elapsed_ms"] is None:
        # The game timer stops on pause; it cannot be longer than wall time plus transit jitter.
        if elapsed > now - run["started_ms"] + 1200:
            raise APIError(400, "invalid_time", "本次用时与出发时间不符。")
        db.execute("UPDATE runs SET elapsed_ms = ? WHERE id = ?", (elapsed, ticket))
        db.execute(f"""UPDATE players SET
                          best_ms = min(coalesce(best_ms, :ms), :ms),
                          {column} = :ms
                       WHERE id = :id AND ({column} IS NULL OR {column} > :ms)""",
                   {"ms": elapsed, "id": player["id"]})
    updated = db.execute("SELECT * FROM players WHERE id = ?",
                         (player["id"],)).fetchone()
    best = updated[column]
    rank = db.execute(f"SELECT COUNT(*) + 1 FROM players WHERE {column} < ?", (best,)).fetchone()[0]
    return {"player": player_info(updated), "rank": rank, "vehicle": vehicle, "bestMs": best}


def board_params(query):
    params = parse_qs(query, keep_blank_values=True)
    vehicle = None
    if "vehicle" in params:
        if len(params["vehicle"]) != 1:
            raise APIError(400, "invalid_vehicle", "请选择一种参赛载具。")
        vehicle = ranked_vehicle(params["vehicle"][0])
    values = params.get("offset", ["0"])
    raw = values[0]
    if len(values) == 1 and len(raw) <= 19 and raw.isascii() and raw.isdecimal():
        offset = int(raw)
        if offset <= 2**63 - 1:
            return offset, vehicle
    raise APIError(400, "invalid_offset", "分页起点必须是非负整数。")


def leaderboard(db, offset, vehicle):
    column = BEST_COLUMNS[vehicle]
    total = db.execute(f"SELECT COUNT(*) FROM players WHERE {column} IS NOT NULL").fetchone()[0]
    rows = db.execute(f"""SELECT nickname, {column} AS best_ms FROM players WHERE {column} IS NOT NULL
                          ORDER BY {column}, name_key LIMIT ?""", (PUBLIC_BOARD_SIZE,))
    entries = []
    rank = 0
    previous = None
    for position, row in enumerate(rows, 1):
        if row["best_ms"] != previous:
            rank = position
            previous = row["best_ms"]
        entries.append({"nickname": row["nickname"], "bestMs": row["best_ms"], "rank": rank})
    board = {"entries": entries[offset:], "total": total}
    if vehicle is not None:
        board["vehicle"] = vehicle
    return board


class LeaderboardApp:
    def __init__(self, db_path, clock_ms=None):
        self.db_path = Path(db_path)
        self.clock_ms = clock_ms or (lambda: time.time_ns() // 1_000_000)
        self.initialized = False
        self.init_lock = threading.Lock()

    def connect(self):
        if not self.initialized:
            with self.init_lock:
                if not self.initialized:
                    self.db_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                    with closing(sqlite3.connect(self.db_path, timeout=5)) as setup:
                        # Two fresh workers can both need to upgrade the journal;
                        # SQLite may report BUSY immediately on competing upgrades.
                        for attempt in range(5):
                            try:
                                setup.execute("PRAGMA journal_mode=WAL").fetchone()
                                break
                            except sqlite3.OperationalError as exc:
                                if exc.sqlite_errorcode != sqlite3.SQLITE_BUSY or attempt == 4:
                                    raise
                                time.sleep(0.05 * (attempt + 1))
                        initialize_schema(setup)
                    self.initialized = True
        db = sqlite3.connect(self.db_path, timeout=5)
        db.row_factory = sqlite3.Row
        return db

    def route(self, env, headers):
        path = env.get("PATH_INFO", "")
        method = env["REQUEST_METHOD"]
        if path not in ROUTES:
            raise APIError(404, "not_found", "接口不存在。")
        if method != ROUTES[path]:
            headers.append(("Allow", ROUTES[path]))
            raise APIError(405, "wrong_method", "请求方法无效。")
        body = read_body(env) if method == "POST" else {}
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE" if method == "POST" else "BEGIN")
            if path == "/api/leaderboard":
                return leaderboard(db, *board_params(env.get("QUERY_STRING", "")))
            player = current_player(db, env)
            if path == "/api/me":
                return {"player": player_info(player)}
            if path == "/api/profile":
                return save_profile(db, player, env, body, headers)
            if not player:
                raise APIError(401, "no_player", "请先设置昵称。")
            if path == "/api/runs":
                return start_run(db, player["id"], self.clock_ms(), body)
            return finish_run(db, player, body, self.clock_ms())

    def __call__(self, env, start_response):
        headers = []
        try:
            payload = self.route(env, headers)
            status = 200
        except APIError as exc:
            status = exc.status
            payload = {"error": exc.code, "message": str(exc)}
        except sqlite3.OperationalError as exc:
            print(f"RI leaderboard database error: {exc}", file=env["wsgi.errors"])
            status = 503
            headers = [("Retry-After", "2")]
            payload = {"error": "database_unavailable", "message": "排行榜暂时不可用，请稍后重试。"}
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        headers.extend([("Content-Type", "application/json; charset=utf-8"),
                        ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                        ("Content-Length", str(len(data)))])
        start_response(f"{status} {HTTPStatus(status).phrase}", headers)
        return [data]


application = LeaderboardApp(os.environ.get("RI_DB_PATH") or
                             Path.home() / ".local" / "share" / "ri-arcade" / "scores.sqlite3")
