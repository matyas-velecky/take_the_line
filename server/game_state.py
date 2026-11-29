import math
import random
import secrets
import time
from collections import deque

try:
    from .config import (
        BOARD_HALF,
        COUNTDOWN_SECONDS,
        JUMP_DURATION_SECONDS,
        MAX_TRAIL_SEGMENTS,
        SURFACE_LEVEL,
    )
except ImportError:
    from config import (
        BOARD_HALF,
        COUNTDOWN_SECONDS,
        JUMP_DURATION_SECONDS,
        MAX_TRAIL_SEGMENTS,
        SURFACE_LEVEL,
    )

try:
    from .physics import cylinder_visible_height
except ImportError:
    from physics import cylinder_visible_height


def generate_obstacles():
    rng = random.Random(secrets.randbits(64))
    obstacles = []
    clearance = 2.0

    for face in ("bottom", "front", "back", "left", "right"):
        placements = []
        types = ["rectangle"] * 3 + ["cylinder"] * 4
        rng.shuffle(types)

        for obstacle_type in types:
            if obstacle_type == "rectangle":
                size = [
                    round(rng.uniform(5.0, 9.0), 2),
                    round(rng.uniform(2.5, 4.0), 2),
                ]
                half_u, half_v = size[0] / 2, size[1] / 2
                obstacle = {
                    "face": face,
                    "type": obstacle_type,
                    "position": None,
                    "size": size,
                    "height": round(rng.uniform(1.5, 2.2), 2),
                }
            else:
                radius = round(rng.uniform(2.2, 3.5), 2)
                half_u = half_v = radius
                obstacle = {
                    "face": face,
                    "type": obstacle_type,
                    "position": None,
                    "radius": radius,
                    "height": round(rng.uniform(6.0, 9.0), 2),
                    "motion_phase": rng.uniform(0.0, math.tau),
                    "motion_period": round(rng.uniform(2.5, 5.0), 2),
                }

            for attempt in range(1000):
                placement_limit = BOARD_HALF - 13.0
                u = rng.uniform(-placement_limit, placement_limit)
                v = rng.uniform(-placement_limit, placement_limit)

                if all(
                    abs(u - other["u"]) >= half_u + other["half_u"] + clearance
                    or abs(v - other["v"]) >= half_v + other["half_v"] + clearance
                    for other in placements
                ):
                    obstacle["position"] = [round(u, 2), round(v, 2)]
                    placements.append({
                        "u": u,
                        "v": v,
                        "half_u": half_u,
                        "half_v": half_v,
                    })
                    break
            else:
                raise RuntimeError(
                    f"Could not place all obstacles on the {face} face"
                )

            obstacles.append(obstacle)

    return obstacles


def new_player(number, color):
    x = -20.0 if number == 1 else 20.0
    return {
        "position": [x, SURFACE_LEVEL, 0.0],
        "normal": [0.0, 1.0, 0.0],
        "forward": [1.0 if number == 1 else -1.0, 0.0, 0.0],
        "color": color,
        "name": f"Player {number}",
        "keys": set(),
        "trails": deque(maxlen=MAX_TRAIL_SEGMENTS),
        "trail_updates": [],
        "last_trail": [x, SURFACE_LEVEL, 0.0],
        "jump_until": 0.0,
        "jump_ready_at": 0.0,
        "boost_until": 0.0,
        "game_over": False,
    }


def new_room(room_id):
    return {
        "id": room_id,
        "participants": {},
        "players": {
            1: new_player(1, "#a78bfa"),
            2: new_player(2, "#79dfff"),
        },
        "winner": None,
        "started": False,
        "countdown_deadline": None,
        "trails_reset": True,
        "obstacles": generate_obstacles(),
    }


def reset_room(room):
    room["winner"] = None
    room["started"] = False
    room["trails_reset"] = True
    room["obstacles"] = generate_obstacles()
    room["countdown_deadline"] = (
        time.monotonic() + COUNTDOWN_SECONDS
        if len(room["participants"]) == 2
        else None
    )
    for number, position, forward in (
        (1, [-20.0, SURFACE_LEVEL, 0.0], [1.0, 0.0, 0.0]),
        (2, [20.0, SURFACE_LEVEL, 0.0], [-1.0, 0.0, 0.0]),
    ):
        color = room["players"][number]["color"]
        room["players"][number] = {
            "position": position,
            "normal": [0.0, 1.0, 0.0],
            "forward": forward,
            "color": color,
            "name": room["players"][number]["name"],
            "keys": set(),
            "trails": deque(maxlen=MAX_TRAIL_SEGMENTS),
            "trail_updates": [],
            "last_trail": position.copy(),
            "jump_until": 0.0,
            "jump_ready_at": 0.0,
            "boost_until": 0.0,
            "game_over": False,
        }


def state_payload(room):
    now = time.monotonic()
    payload = {
        "room": room["id"],
        "started": room["started"],
        "countdown": (
            max(0.0, room["countdown_deadline"] - time.monotonic())
            if room["countdown_deadline"] is not None
            else None
        ),
        "trails_reset": room["trails_reset"],
        "winner": room["winner"],
        "obstacles": [
            {
                **obstacle,
                **(
                    {"current_height": cylinder_visible_height(obstacle, now)}
                    if obstacle["type"] == "cylinder"
                    else {}
                ),
            }
            for obstacle in room["obstacles"]
        ],
        "players": {},
    }

    for number, player in room["players"].items():
        payload["players"][str(number)] = {
            "position": player["position"],
            "normal": player["normal"],
            "forward": player["forward"],
            "color": player["color"],
            "name": player["name"],
            "jump_height": (
                2.5
                * math.sin(
                    math.pi
                    * (1 - (player["jump_until"] - now) / JUMP_DURATION_SECONDS)
                )
                if player["jump_until"] > now
                else 0.0
            ),
            "boosting": player["boost_until"] > now,
            "trail_updates": list(player["trail_updates"]),
            "game_over": player["game_over"],
        }

    return payload
