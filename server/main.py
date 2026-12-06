import asyncio
import math
import os
import re
import secrets
import time
from pathlib import Path

import socketio
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

try:
    from .config import (
        ALLOWED_KEYS,
        BOOST_DURATION_SECONDS,
        COUNTDOWN_SECONDS,
        JUMP_COOLDOWN_SECONDS,
        JUMP_DURATION_SECONDS,
        PLAYER_SPEED,
        ROOM_CODE_CHARACTERS,
        ROOM_CODE_LENGTH,
        REDIS_URL,
        STATE_UPDATE_RATE,
        TICK_RATE,
        TURN_SPEED,
    )
    from .game_state import new_room, reset_room, state_payload
    from .leaderboard import LeaderboardStore
    from .physics import (
        append_trail_segment,
        collect_coin,
        cross,
        dot,
        hit_trail,
        move_on_cube,
        obstacle_collision,
        rotate_vector,
    )
except ImportError:
    from config import (
        ALLOWED_KEYS,
        BOOST_DURATION_SECONDS,
        COUNTDOWN_SECONDS,
        JUMP_COOLDOWN_SECONDS,
        JUMP_DURATION_SECONDS,
        PLAYER_SPEED,
        ROOM_CODE_CHARACTERS,
        ROOM_CODE_LENGTH,
        REDIS_URL,
        STATE_UPDATE_RATE,
        TICK_RATE,
        TURN_SPEED,
    )
    from game_state import new_room, reset_room, state_payload
    from leaderboard import LeaderboardStore
    from physics import (
        append_trail_segment,
        collect_coin,
        cross,
        dot,
        hit_trail,
        move_on_cube,
        obstacle_collision,
        rotate_vector,
    )

fastapi_app = FastAPI()
redis_url = os.environ.get("REDIS_URL", REDIS_URL)
if redis_url:
    sio = socketio.AsyncServer(
        async_mode="asgi",
        cors_allowed_origins="*",
        client_manager=socketio.AsyncRedisManager(redis_url),
    )
else:
    sio = socketio.AsyncServer(async_mode="asgi", cors_allowed_origins="*")
frontend_dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
leaderboard = LeaderboardStore(
    os.environ.get(
        "LEADERBOARD_DB_PATH",
        str(Path(__file__).resolve().parent / "data" / "leaderboard.sqlite3"),
    )
)

sid_to_player = {}
sid_to_room = {}
rooms = {}


async def emit_room_state(room):
    await sio.emit("state", state_payload(room), room=room["id"])
    room["trails_reset"] = False
    for player in room["players"].values():
        player["trail_updates"].clear()


def public_rooms_payload():
    return [
        {
            "code": room["id"],
            "id": room["id"],
            "room_code": room["id"],
            "name": next(
                (
                    player["name"]
                    for number, player in room["players"].items()
                    if number in room["participants"]
                ),
                "Public room",
            ),
            "host_name": next(
                (
                    player["name"]
                    for number, player in room["players"].items()
                    if number in room["participants"]
                ),
                "Public room",
            ),
            "players": len(room["participants"]),
            "count": len(room["participants"]),
            "max_players": 2,
        }
        for room in rooms.values()
        if room.get("public", False)
        and not room["started"]
        and len(room["participants"]) < 2
    ]


async def broadcast_public_rooms():
    await sio.emit("public_rooms", public_rooms_payload())


def is_public_room_request(data):
    if not isinstance(data, dict):
        return False
    return (
        data.get("public") is True
        or data.get("is_public") is True
        or data.get("isPublic") is True
        or str(data.get("visibility", "")).lower() == "public"
    )


def valid_player_name(name):
    return isinstance(name, str) and 1 <= len(name.strip()) <= 20


async def assign_to_room(sid, room, name):
    player_number = next(
        number for number in (1, 2) if number not in room["participants"]
    )
    room["participants"][player_number] = sid
    room["players"][player_number]["name"] = name.strip()
    room["players"][player_number]["score"] = leaderboard.score_for(name.strip())
    sid_to_player[sid] = player_number
    sid_to_room[sid] = room["id"]
    await sio.enter_room(sid, room["id"])
    if len(room["participants"]) == 2:
        room["countdown_deadline"] = time.monotonic() + COUNTDOWN_SECONDS

    await sio.emit(
        "assigned",
        {"player": player_number, "room": room["id"], "name": name.strip()},
        room=sid,
    )
    await emit_room_state(room)
    await broadcast_public_rooms()


async def emit_room_error(sid, message):
    await sio.emit("room_error", {"message": message}, room=sid)


@fastapi_app.get("/")
def home():
    return FileResponse(frontend_dist / "index.html")


@fastapi_app.get("/healthz")
def health():
    return {"status": "ok"}


@fastapi_app.get("/api/leaderboard")
def get_leaderboard():
    return {"leaderboard": leaderboard.top_players()}


@fastapi_app.get("/api/rooms")
@fastapi_app.get("/api/public_rooms")
def get_public_rooms():
    return {"rooms": public_rooms_payload()}


@sio.event
async def connect(sid, environ):
    await sio.emit("leaderboard", leaderboard.top_players(), room=sid)
    await sio.emit("public_rooms", public_rooms_payload(), room=sid)
    return None


@sio.event
async def create_room(sid, data):
    if sid in sid_to_room:
        await emit_room_error(sid, "You are already in a room.")
        return
    name = data.get("name") if isinstance(data, dict) else None
    if not valid_player_name(name):
        await emit_room_error(sid, "Enter a name between 1 and 20 characters.")
        return

    room_code = "".join(
        secrets.choice(ROOM_CODE_CHARACTERS) for _ in range(ROOM_CODE_LENGTH)
    )
    while room_code in rooms:
        room_code = "".join(
            secrets.choice(ROOM_CODE_CHARACTERS) for _ in range(ROOM_CODE_LENGTH)
        )
    room = new_room(room_code, is_public_room_request(data))
    rooms[room_code] = room
    await assign_to_room(sid, room, name)
    await broadcast_public_rooms()


@sio.event
async def join_room(sid, data):
    if sid in sid_to_room:
        await emit_room_error(sid, "You are already in a room.")
        return
    name = data.get("name") if isinstance(data, dict) else None
    room_code = data.get("code", "") if isinstance(data, dict) else ""
    if not valid_player_name(name):
        await emit_room_error(sid, "Enter a name between 1 and 20 characters.")
        return
    if not isinstance(room_code, str) or re.fullmatch(
        rf"[A-Z0-9]{{{ROOM_CODE_LENGTH}}}", room_code.upper()
    ) is None:
        await emit_room_error(sid, "Enter a valid 6-character room code.")
        return

    room = rooms.get(room_code.upper())
    if room is None:
        await emit_room_error(sid, "That room code was not found.")
        return
    if len(room["participants"]) >= 2:
        await emit_room_error(sid, "That room is full.")
        return
    await assign_to_room(sid, room, name)


async def join_public_room_impl(sid, data):
    if sid in sid_to_room:
        await emit_room_error(sid, "You are already in a room.")
        return
    name = data.get("name") if isinstance(data, dict) else None
    if not valid_player_name(name):
        await emit_room_error(sid, "Enter a name between 1 and 20 characters.")
        return

    room_code = data.get("code", "") if isinstance(data, dict) else ""
    room = rooms.get(room_code.upper()) if isinstance(room_code, str) else None
    if room is None or not room.get("public", False) or len(room["participants"]) >= 2:
        room = next(
            (
                candidate
                for candidate in rooms.values()
                if candidate.get("public", False)
                and not candidate["started"]
                and len(candidate["participants"]) < 2
            ),
            None,
        )

    if room is None:
        room_code = "".join(
            secrets.choice(ROOM_CODE_CHARACTERS) for _ in range(ROOM_CODE_LENGTH)
        )
        while room_code in rooms:
            room_code = "".join(
                secrets.choice(ROOM_CODE_CHARACTERS)
                for _ in range(ROOM_CODE_LENGTH)
            )
        room = new_room(room_code, public=True)
        rooms[room_code] = room

    await assign_to_room(sid, room, name)


@sio.event
async def join_public_room(sid, data):
    await join_public_room_impl(sid, data)


@sio.event
async def join_public(sid, data):
    await join_public_room_impl(sid, data)


@sio.event
async def list_public_rooms(sid):
    await sio.emit("public_rooms", public_rooms_payload(), room=sid)


@sio.event
async def get_public_rooms(sid):
    await sio.emit("public_rooms", public_rooms_payload(), room=sid)


@sio.event
async def disconnect(sid):
    player_number = sid_to_player.pop(sid, None)
    room_id = sid_to_room.pop(sid, None)
    room = rooms.get(room_id)
    if room is None:
        return
    room["participants"].pop(player_number, None)
    reset_room(room)
    if room["participants"]:
        await emit_room_state(room)
    else:
        rooms.pop(room_id, None)
    await broadcast_public_rooms()


@sio.event
async def input(sid, data):
    player_number = sid_to_player.get(sid)
    room = rooms.get(sid_to_room.get(sid))
    if player_number is None or room is None:
        return

    keys = data.get("keys", []) if isinstance(data, dict) else []
    if isinstance(keys, list):
        room["players"][player_number]["keys"] = {
            key
            for key in keys
            if isinstance(key, str) and key in ALLOWED_KEYS
        }


@sio.event
async def action(sid, data):
    player_number = sid_to_player.get(sid)
    room = rooms.get(sid_to_room.get(sid))
    if (
        player_number is None
        or room is None
        or not room["started"]
        or room["winner"] is not None
        or len(room["participants"]) != 2
        or not isinstance(data, dict)
    ):
        return

    player = room["players"][player_number]
    now = time.monotonic()
    if data.get("action") == "jump" and now >= player["jump_ready_at"]:
        player["jump_until"] = now + JUMP_DURATION_SECONDS
        player["jump_ready_at"] = now + JUMP_COOLDOWN_SECONDS
    elif data.get("action") == "boost" and now >= player["boost_until"]:
        player["boost_until"] = now + BOOST_DURATION_SECONDS


@sio.event
async def set_color(sid, data):
    player_number = sid_to_player.get(sid)
    room = rooms.get(sid_to_room.get(sid))
    color = data.get("color", "") if isinstance(data, dict) else ""
    if (
        player_number is None
        or room is None
        or not isinstance(color, str)
        or re.fullmatch(r"#[0-9a-fA-F]{6}", color) is None
    ):
        return

    room["players"][player_number]["color"] = color.lower()
    await emit_room_state(room)


@sio.event
async def restart(sid):
    room = rooms.get(sid_to_room.get(sid))
    if room is not None and len(room["participants"]) == 2:
        reset_room(room)
        await emit_room_state(room)


async def game_loop():
    tick_count = 0
    while True:
        await asyncio.sleep(1 / TICK_RATE)
        tick_count += 1
        should_emit_state = tick_count % max(1, TICK_RATE // STATE_UPDATE_RATE) == 0
        delta = 1 / TICK_RATE

        for room in list(rooms.values()):
            if room["countdown_deadline"] is not None:
                if time.monotonic() >= room["countdown_deadline"]:
                    room["countdown_deadline"] = None
                    room["started"] = True
                else:
                    room["started"] = False

            if len(room["participants"]) != 2:
                room["started"] = False
                room["countdown_deadline"] = None

            if not room["started"] or room["winner"] is not None:
                if should_emit_state:
                    await emit_room_state(room)
                continue

            now = time.monotonic()
            score_changed = False
            for number, player in room["players"].items():
                if number not in room["participants"] or player["game_over"]:
                    continue

                keys = player["keys"]
                turn_direction = int(bool(keys & {"a", "arrowleft"})) - int(bool(keys & {"d", "arrowright"}))
                normal = player["normal"]
                forward = player["forward"]
                if turn_direction:
                    player["forward"] = rotate_vector(
                        forward, normal, turn_direction * TURN_SPEED * delta
                    )
                else:
                    move_z = int(bool(keys & {"s", "arrowdown"})) - int(
                        bool(keys & {"w", "arrowup"})
                    )
                    if move_z:
                        north = [0.0, 1.0, 0.0]
                        if abs(dot(normal, north)) > 0.9:
                            north = [0.0, 0.0, 1.0]
                        target_forward = [
                            component * (-1 if move_z > 0 else 1)
                            for component in north
                        ]
                        turn_angle = math.atan2(
                            dot(normal, cross(forward, target_forward)),
                            dot(forward, target_forward),
                        )
                        turn_amount = max(
                            -TURN_SPEED * delta,
                            min(TURN_SPEED * delta, turn_angle),
                        )
                        player["forward"] = rotate_vector(
                            forward, normal, turn_amount
                        )

                speed = PLAYER_SPEED * (2 if player["boost_until"] > now else 1)
                move_on_cube(player, speed * delta)
                append_trail_segment(player, player["position"], player["normal"])

            for number, player in room["players"].items():
                if number not in room["participants"] or player["game_over"]:
                    continue
                if obstacle_collision(room, player, now):
                    player["game_over"] = True
                    opponent_number = 2 if number == 1 else 1
                    room["winner"] = room["players"][opponent_number]["name"]

            for number, player in room["players"].items():
                if number not in room["participants"] or player["game_over"]:
                    continue
                if collect_coin(room, player) is not None:
                    player["score"] = leaderboard.award_points(player["name"], 10)
                    score_changed = True
                    await sio.emit("leaderboard", leaderboard.top_players())

            position_one = room["players"][1]["position"]
            position_two = room["players"][2]["position"]
            if sum(
                (position_one[index] - position_two[index]) ** 2
                for index in range(3)
            ) < 4:
                room["winner"] = "Draw"
                room["players"][1]["game_over"] = True
                room["players"][2]["game_over"] = True
            elif should_emit_state:
                player_one_hit = (
                    room["players"][1]["jump_until"] <= time.monotonic()
                    and hit_trail(
                        room,
                        1,
                        ignore_recent=min(12, len(room["players"][1]["trails"])),
                    )
                )
                player_two_hit = (
                    room["players"][2]["jump_until"] <= time.monotonic()
                    and hit_trail(
                        room,
                        2,
                        ignore_recent=min(12, len(room["players"][2]["trails"])),
                    )
                )

                if player_one_hit:
                    room["winner"] = room["players"][2]["name"]
                    room["players"][1]["game_over"] = True
                if player_two_hit:
                    room["winner"] = room["players"][1]["name"]
                    room["players"][2]["game_over"] = True

            if should_emit_state or score_changed:
                await emit_room_state(room)


@fastapi_app.on_event("startup")
async def start_game_loop():
    leaderboard.initialize()
    sio.start_background_task(game_loop)


fastapi_app.mount("/", StaticFiles(directory=frontend_dist), name="frontend")
app = socketio.ASGIApp(sio, fastapi_app, socketio_path="socket.io")
