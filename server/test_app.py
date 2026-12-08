import io
import json
import sqlite3
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from wsgiref.util import setup_testing_defaults

from server.app import COOKIE, DAY_MS, SCHEMA, LeaderboardApp, session_digest


class LeaderboardTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 1_800_000_000_000
        self.path = Path(tmp.name) / "nested" / "scores.sqlite3"
        self.app = LeaderboardApp(self.path, lambda: self.now)

    def call(self, path, body=None, cookie="", **overrides):
        env = {}
        setup_testing_defaults(env)
        env.update(PATH_INFO="/api/" + path, HTTP_HOST="ri.test", HTTP_COOKIE=cookie,
                   HTTP_ORIGIN="https://ri.test")
        env["wsgi.url_scheme"] = "https"
        if body is not None:
            data = json.dumps(body).encode()
            env.update(REQUEST_METHOD="POST", CONTENT_TYPE="application/json", CONTENT_LENGTH=str(len(data)))
            env["wsgi.input"] = io.BytesIO(data)
        env.update(overrides)
        response = {}

        def start_response(status, headers):
            response.update(status=int(status[:3]), headers=dict(headers))

        result = json.loads(b"".join(self.app(env, start_response)))
        return response["status"], result, response["headers"]

    def create(self, name):
        status, player, headers = self.call("profile", {"nickname": name})
        self.assertEqual(status, 200, player)
        return headers["Set-Cookie"].split(";")[0]

    def run_id(self, cookie, vehicle="bike"):
        status, run, _ = self.call("runs", {"vehicle": vehicle}, cookie)
        self.assertEqual(status, 200)
        return run["runId"]

    def finish(self, cookie, run, ms):
        return self.call("runs/finish", {"runId": run, "elapsedMs": ms}, cookie)[:2]

    def record(self, cookie, vehicle, ms):
        ticket = self.run_id(cookie, vehicle)
        self.now += ms
        status, result = self.finish(cookie, ticket, ms)
        self.assertEqual(status, 200, result)
        return result

    def board(self, vehicle):
        return self.call("leaderboard", QUERY_STRING=f"vehicle={vehicle}")[1]

    def test_profiles_are_distinct_and_nicknames_are_normalized(self):
        self.assertEqual(self.call("me")[1], {"player": None})
        status, data, headers = self.call("profile", {"nickname": "  Ｌi 小林  "})
        self.assertEqual((status, data["player"]), (200, {"nickname": "Li 小林", "bestMs": None,
                         "bests": {"bike": None, "scooter": None}}))
        cookie = headers["Set-Cookie"]
        for flag in ("Path=/", "HttpOnly", "SameSite=Lax", "Secure"):
            self.assertIn(flag, cookie)
        cookie = cookie.split(";")[0]
        self.assertEqual(self.call("profile", {"nickname": "li 小林"})[:2][1]["error"], "nickname_taken")
        self.assertEqual(self.call("me", cookie=cookie)[1], data)
        self.assertEqual(self.call("me", cookie=cookie + "wrong")[1], {"player": None})
        for bad in ("", "   ", "a" * 17, "a\u202eb", "\nname", None, []):
            self.assertEqual(self.call("profile", {"nickname": bad})[0], 400)
        self.assertEqual(self.call("runs", {})[0], 401)
        self.assertEqual(self.call("leaderboard")[1], {"entries": [], "total": 0})

    def test_best_ranking_ties_rename_and_restart(self):
        alice, bob, charlie = (self.create(name) for name in ("Alice", "Bob", "Charlie"))
        for cookie, ms in [(bob, 8000), (alice, 8000), (charlie, 9000), (bob, 15000)]:
            ticket = self.run_id(cookie)
            self.now += ms + 14000  # Pausing does not count against an elapsed run.
            self.assertEqual(self.finish(cookie, ticket, ms)[0], 200)
        board = self.call("leaderboard")[1]
        self.assertEqual(board["total"], 3)
        self.assertEqual([(r["rank"], r["nickname"], r["bestMs"]) for r in board["entries"]],
                         [(1, "Alice", 8000), (1, "Bob", 8000), (3, "Charlie", 9000)])
        self.assertEqual(self.call("profile", {"nickname": "Bob"}, alice)[0], 409)
        self.assertEqual(self.call("profile", {"nickname": "雪"}, alice)[1]["player"]["bestMs"], 8000)
        self.app = LeaderboardApp(self.path)
        self.assertEqual(self.call("me", cookie=alice)[1]["player"], {"nickname": "雪", "bestMs": 8000,
                         "bests": {"bike": 8000, "scooter": None}})
        self.assertEqual([r["nickname"] for r in self.call("leaderboard")[1]["entries"]], ["Bob", "雪", "Charlie"])

    def test_run_ownership_time_bounds_and_retry(self):
        alice, other = self.create("A"), self.create("B")
        ticket = self.run_id(alice)
        self.assertEqual(self.finish(other, ticket, 6000)[0], 404)
        for bad in (True, -1, 12.5, 4499, DAY_MS + 1, "6000", 6000):
            self.assertEqual(self.finish(alice, ticket, bad)[0], 400)
        self.now += 9000
        done = self.finish(alice, ticket, 7000)
        self.assertEqual(done, (200, {"player": {"nickname": "A", "bestMs": 7000,
                                  "bests": {"bike": 7000, "scooter": None}},
                                  "rank": 1, "vehicle": "bike", "bestMs": 7000}))
        self.assertEqual(self.finish(alice, ticket, 7000), done)
        self.assertEqual(self.finish(alice, ticket, 6500)[0], 409)
        ticket = self.run_id(alice)
        self.now += DAY_MS + 1
        self.assertEqual(self.finish(alice, ticket, 5000)[0], 410)
        self.run_id(alice)
        self.assertEqual(self.finish(alice, ticket, 5000)[0], 404)

    def test_fastest_twenty_handle_ties_and_retain_unlisted_players(self):
        # Two share first place, and three share 19th with only two public places left.
        with closing(self.app.connect()) as db, db:
            for i in reversed(range(23)):
                name = f"rider-{i:03}"
                ms = 6000 + (0 if i <= 1 else 18 if 18 <= i <= 20 else i)
                db.execute("INSERT INTO players(session_hash, nickname, name_key, best_ms, bike_best_ms) VALUES (?, ?, ?, ?, ?)",
                           (name, name, name, ms, ms))
        first = self.call("leaderboard")[1]
        self.assertEqual((len(first["entries"]), first["total"]), (20, 23))
        self.assertEqual([r["rank"] for r in first["entries"][:3]], [1, 1, 3])
        self.assertEqual([(r["nickname"], r["rank"]) for r in first["entries"][-2:]],
                         [("rider-018", 19), ("rider-019", 19)])
        self.assertEqual(self.call("leaderboard", QUERY_STRING="offset=19")[1]["entries"], first["entries"][-1:])
        for query in ("offset=20", "offset=21", "offset=10000"):
            self.assertEqual(self.call("leaderboard", QUERY_STRING=query)[1], {"entries": [], "total": 23})

        newcomer = self.create("晚到的骑手")
        for ms, expected_rank in [(7000, 24), (5500, 1)]:
            ticket = self.run_id(newcomer)
            self.now += ms
            self.assertEqual(self.finish(newcomer, ticket, ms)[1]["rank"], expected_rank)
            self.assertEqual(self.call("me", cookie=newcomer)[1]["player"]["bestMs"], ms)
            board = self.call("leaderboard")[1]
            self.assertEqual((len(board["entries"]), board["total"]), (20, 24))
            if expected_rank == 1:
                self.assertEqual(board["entries"][0], {"nickname": "晚到的骑手", "bestMs": 5500, "rank": 1})
            else:
                self.assertNotIn("晚到的骑手", [r["nickname"] for r in board["entries"]])

    def test_invalid_offsets(self):
        for query in ("offset=-1", "offset=", "offset=nan", "offset=2.5", "offset=0&offset=1",
                      "offset=9223372036854775808"):
            status, result, _ = self.call("leaderboard", QUERY_STRING=query)
            self.assertEqual((status, result["error"]), (400, "invalid_offset"))

    def test_independent_vehicle_bests_ranks_and_rename(self):
        a, b, c = (self.create(name) for name in ("Alice", "Bob", "Charlie"))
        self.record(b, "bike", 7000)
        self.record(c, "bike", 7000)
        self.record(b, "scooter", 14000)
        first = self.record(a, "scooter", 13500)
        self.assertEqual((first["vehicle"], first["rank"], first["bestMs"]), ("scooter", 1, 13500))
        bike = self.record(a, "bike", 7200)
        self.assertEqual((bike["vehicle"], bike["rank"], bike["bestMs"]), ("bike", 3, 7200))
        self.assertEqual(self.record(a, "scooter", 16500)["bestMs"], 13500)
        new_name = self.call("profile", {"nickname": "小艾"}, a)[1]["player"]
        self.assertEqual(new_name, {"nickname": "小艾", "bestMs": 7200,
                                    "bests": {"bike": 7200, "scooter": 13500}})
        self.assertEqual(self.board("bike"), {"vehicle": "bike", "total": 3, "entries": [
            {"rank": 1, "nickname": "Bob", "bestMs": 7000},
            {"rank": 1, "nickname": "Charlie", "bestMs": 7000},
            {"rank": 3, "nickname": "小艾", "bestMs": 7200}]})
        self.assertEqual(self.board("scooter"), {"vehicle": "scooter", "total": 2, "entries": [
            {"rank": 1, "nickname": "小艾", "bestMs": 13500},
            {"rank": 2, "nickname": "Bob", "bestMs": 14000}]})
        self.assertEqual(self.record(a, "bike", 6300)["rank"], 1)
        self.assertEqual(self.board("scooter")["entries"][0]["bestMs"], 13500)

    def test_vehicle_is_bound_to_ticket_and_roller_is_unranked(self):
        cookie = self.create("Scoot")
        for value in ("roller", "", None, "unknown", [], 1):
            status, result, _ = self.call("runs", {"vehicle": value}, cookie)
            self.assertEqual((status, result["error"]), (400, "invalid_vehicle"))
        for query in ("vehicle=roller", "vehicle=bike&vehicle=scooter", "vehicle="):
            self.assertEqual(self.call("leaderboard", QUERY_STRING=query)[0], 400)
        self.assertEqual(self.call("runs", {}, cookie)[0], 400)
        bike = self.run_id(cookie, "bike")
        self.now += 8000
        for value, expected in [("scooter", 409), ("roller", 400)]:
            result = self.call("runs/finish", {"runId": bike, "elapsedMs": 7150, "vehicle": value}, cookie)
            self.assertEqual(result[0], expected)
        self.assertEqual(self.board("bike")["total"], 0)
        first = self.finish(cookie, bike, 7200)
        self.assertEqual(first, self.finish(cookie, bike, 7200))
        self.assertEqual(first[1]["bestMs"], 7200)
        self.assertEqual(self.finish(cookie, bike, 7000)[0], 409)
        self.assertEqual((self.board("bike")["total"], self.board("scooter")["total"]), (1, 0))

    def test_each_vehicle_returns_its_own_fastest_twenty_with_boundary_ties(self):
        with closing(self.app.connect()) as db, db:
            for i in range(23):
                name = f"rider-{i:02}"
                bike_ms = 7000 + min(i, 18)
                scooter_ms = 16000 + min(22 - i, 18)
                db.execute("""INSERT INTO players(session_hash, nickname, name_key, best_ms, bike_best_ms,
                                                  scooter_best_ms) VALUES (?, ?, ?, ?, ?, ?)""",
                           (name, name, name, bike_ms, bike_ms, scooter_ms))
        for vehicle, leader, last in [("bike", "rider-00", "rider-19"), ("scooter", "rider-22", "rider-01")]:
            board = self.board(vehicle)
            self.assertEqual((board["total"], len(board["entries"])), (23, 20))
            self.assertEqual((board["entries"][0]["nickname"], board["entries"][-1]["nickname"]), (leader, last))
            self.assertEqual([r["rank"] for r in board["entries"][-2:]], [19, 19])
            tail = self.call("leaderboard", QUERY_STRING=f"offset=19&vehicle={vehicle}")[1]
            self.assertEqual(tail["entries"], board["entries"][-1:])

    def assert_scoreboard_reset_once(self, version):
        token = "T" * 43
        cookie = f"{COOKIE}={token}"
        ticket = "r" * 32
        old_finish = "x" * 32
        self.path.parent.mkdir(parents=True)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
            db.execute("INSERT INTO players(id, session_hash, nickname, name_key, best_ms) VALUES(47, ?, ?, ?, ?)",
                       (session_digest(token), "原玩家", "原玩家", 7600))
            db.execute("INSERT INTO runs(id, player_id, started_ms) VALUES(?, 47, ?)", (ticket, self.now - 10000))
            db.execute("INSERT INTO runs(id, player_id, started_ms, elapsed_ms) VALUES(?, 47, ?, 7600)",
                       (old_finish, self.now - 10000))
            if version == 1:
                for col in ("legacy_best_ms", "bike_best_ms", "scooter_best_ms"):
                    db.execute(f"ALTER TABLE players ADD COLUMN {col} INTEGER")
                    db.execute(f"UPDATE players SET {col} = 7600")
                db.execute("ALTER TABLE runs ADD COLUMN vehicle TEXT")
                db.execute("UPDATE runs SET vehicle = 'bike'")
                db.execute("PRAGMA user_version = 1")

        # Two independently started WSGI workers may see the old schema at the same instant.
        ready = Barrier(2)
        def open_worker(_):
            ready.wait()
            LeaderboardApp(self.path).connect().close()
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(open_worker, range(2)))

        for vehicle in ("bike", "scooter"):
            self.assertEqual(self.board(vehicle), {"vehicle": vehicle, "total": 0, "entries": []})
        self.assertEqual(self.call("leaderboard")[1], {"entries": [], "total": 0})
        player = self.call("me", cookie=cookie)[1]["player"]
        self.assertEqual(player, {"nickname": "原玩家", "bestMs": None, "bests": {"bike": None, "scooter": None}})
        for old in (ticket, old_finish):
            self.assertEqual(self.finish(cookie, old, 7600)[0], 404)
        with closing(self.app.connect()) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM runs").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT id FROM players").fetchone()[0], 47)
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 2)
            if version == 1:
                self.assertIsNone(db.execute("SELECT legacy_best_ms FROM players").fetchone()[0])

        self.record(cookie, "bike", 6100)
        inflight = self.run_id(cookie, "scooter")
        self.app = LeaderboardApp(self.path, lambda: self.now)
        self.now += 16000
        self.assertEqual(self.finish(cookie, inflight, 16000)[0], 200)
        self.app = LeaderboardApp(self.path, lambda: self.now)
        player = self.call("me", cookie=cookie)[1]["player"]
        self.assertEqual(player, {"nickname": "原玩家", "bestMs": 6100, "bests": {"bike": 6100, "scooter": 16000}})

    def test_reset_of_v0_scores_preserves_identities_and_future_scores(self):
        self.assert_scoreboard_reset_once(0)

    def test_reset_of_v1_scores_preserves_identities_and_future_scores(self):
        self.assert_scoreboard_reset_once(1)

    def test_concurrent_finishes_preserve_personal_best(self):
        cookie = self.create("骑手")
        runs = [(self.run_id(cookie), ms) for ms in (7800, 6200, 8500, 9400)]
        self.now += 10000
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda run: self.finish(cookie, *run)[0], runs))
        self.assertEqual(results, [200] * 4)
        self.assertEqual(self.call("me", cookie=cookie)[1]["player"]["bestMs"], 6200)

    def test_separate_workers_can_initialize_an_empty_database_together(self):
        ready = Barrier(4)

        def connect_worker(_):
            worker = LeaderboardApp(self.path)
            ready.wait()
            worker.connect().close()

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(connect_worker, range(4)))
        self.assertEqual(self.call("leaderboard")[1], {"entries": [], "total": 0})

    def test_posts_are_json_size_limited_and_same_origin(self):
        for overrides, status in [({"HTTP_ORIGIN": "https://elsewhere.test"}, 403),
                                  ({"CONTENT_TYPE": "text/plain"}, 415),
                                  ({"CONTENT_LENGTH": "3000"}, 413)]:
            self.assertEqual(self.call("profile", {"nickname": "name"}, **overrides)[0], status)
        self.assertEqual(self.call("profile", [])[0], 400)
        self.assertEqual(self.call("profile", {}, **{"wsgi.input": io.BytesIO(b"{")})[0], 400)
        self.assertEqual(self.call("leaderboard", {})[0], 405)
        self.assertEqual(self.call("missing")[0], 404)


if __name__ == "__main__":
    unittest.main()
