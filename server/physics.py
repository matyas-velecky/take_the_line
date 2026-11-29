import math

try:
    from .config import JUMP_DURATION_SECONDS, SURFACE_LEVEL
except ImportError:
    from config import JUMP_DURATION_SECONDS, SURFACE_LEVEL


def dot(left, right):
    return sum(a * b for a, b in zip(left, right))


def cross(left, right):
    return [
        left[1] * right[2] - left[2] * right[1],
        left[2] * right[0] - left[0] * right[2],
        left[0] * right[1] - left[1] * right[0],
    ]


def rotate_vector(vector, axis, angle):
    cosine = math.cos(angle)
    sine = math.sin(angle)
    axis_cross_vector = cross(axis, vector)
    axis_dot_vector = dot(axis, vector)
    return [
        vector[index] * cosine
        + axis_cross_vector[index] * sine
        + axis[index] * axis_dot_vector * (1 - cosine)
        for index in range(3)
    ]


def append_trail_segment(player, end, normal):
    start = player["last_trail"]
    distance_squared = sum((end[index] - start[index]) ** 2 for index in range(3))
    if distance_squared < 1e-8:
        return
    segment = [*start, *end, *normal]
    player["trails"].append(segment)
    player["trail_updates"].append(segment)
    player["last_trail"] = end.copy()


def move_on_cube(player, distance):
    position = player["position"]
    normal = player["normal"]
    forward = player["forward"]
    remaining = distance
    crossings = 0

    while remaining > 1e-8 and crossings < 3:
        normal_axis = max(range(3), key=lambda axis: abs(normal[axis]))
        crossing_axis = None
        crossing_distance = remaining

        for axis in range(3):
            if axis == normal_axis or abs(forward[axis]) < 1e-8:
                continue
            boundary = SURFACE_LEVEL if forward[axis] > 0 else -SURFACE_LEVEL
            axis_distance = (boundary - position[axis]) / forward[axis]
            if -1e-8 <= axis_distance <= crossing_distance:
                crossing_axis = axis
                crossing_distance = max(0.0, axis_distance)

        for axis in range(3):
            position[axis] += forward[axis] * crossing_distance
        remaining -= crossing_distance

        if crossing_axis is None:
            break

        old_normal = normal.copy()
        crossing_sign = 1.0 if position[crossing_axis] >= 0 else -1.0
        new_normal = [0.0, 0.0, 0.0]
        new_normal[crossing_axis] = crossing_sign
        rotation_axis = cross(old_normal, new_normal)
        forward[:] = rotate_vector(forward, rotation_axis, math.pi / 2)
        normal[:] = new_normal
        position[crossing_axis] = crossing_sign * SURFACE_LEVEL
        position[normal_axis] = old_normal[normal_axis] * SURFACE_LEVEL
        append_trail_segment(player, position, old_normal)
        crossings += 1

    return crossings


def point_segment_distance_squared(position, segment):
    ax, ay, az, bx, by, bz = segment[:6]
    px, py, pz = position
    dx = bx - ax
    dy = by - ay
    dz = bz - az
    length_squared = dx * dx + dy * dy + dz * dz

    if length_squared == 0:
        distance_x = px - ax
        distance_y = py - ay
        distance_z = pz - az
        return distance_x * distance_x + distance_y * distance_y + distance_z * distance_z

    t = max(
        0.0,
        min(
            1.0,
            ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz)
            / length_squared,
        ),
    )
    closest_x = ax + t * dx
    closest_y = ay + t * dy
    closest_z = az + t * dz
    distance_x = px - closest_x
    distance_y = py - closest_y
    distance_z = pz - closest_z
    return distance_x * distance_x + distance_y * distance_y + distance_z * distance_z


def hit_trail(room, player_number, ignore_recent=0):
    position = room["players"][player_number]["position"]
    px, py, pz = position
    collision_distance_squared = 1.4 * 1.4

    for owner_number, player in room["players"].items():
        if owner_number not in room["participants"]:
            continue
        segments = player["trails"]
        segment_limit = (
            len(segments) - ignore_recent
            if owner_number == player_number and ignore_recent
            else len(segments)
        )

        for index, segment in enumerate(segments):
            if index >= segment_limit:
                break

            ax, ay, az, bx, by, bz = segment[:6]
            min_x, max_x = min(ax, bx) - 1.4, max(ax, bx) + 1.4
            min_y, max_y = min(ay, by) - 1.4, max(ay, by) + 1.4
            min_z, max_z = min(az, bz) - 1.4, max(az, bz) + 1.4
            if (
                px < min_x or px > max_x
                or py < min_y or py > max_y
                or pz < min_z or pz > max_z
            ):
                continue
            if point_segment_distance_squared(position, segment) < collision_distance_squared:
                return True

    return False


def current_jump_height(player, now):
    if player["jump_until"] <= now:
        return 0.0
    return 2.5 * math.sin(
        math.pi
        * (1 - (player["jump_until"] - now) / JUMP_DURATION_SECONDS)
    )


def cylinder_visible_height(obstacle, now):
    cycle_position = (
        math.tau * now / obstacle["motion_period"] + obstacle["motion_phase"]
    )
    return obstacle["height"] * (0.5 + 0.5 * math.sin(cycle_position))


def obstacle_collision(room, player, now):
    normal = player["normal"]
    position = player["position"]

    if abs(normal[1]) > 0.9:
        face = "top" if normal[1] > 0 else "bottom"
        u, v = position[0], position[2]
    elif abs(normal[2]) > 0.9:
        face = "front" if normal[2] > 0 else "back"
        u, v = position[0], position[1]
    else:
        face = "right" if normal[0] > 0 else "left"
        u, v = position[1], position[2]

    jump_height = current_jump_height(player, now)
    for obstacle in room["obstacles"]:
        if obstacle["face"] != face:
            continue

        obstacle_u, obstacle_v = obstacle["position"]
        if obstacle["type"] == "rectangle":
            width, depth = obstacle["size"]
            if (
                abs(u - obstacle_u) <= width / 2 + 1.0
                and abs(v - obstacle_v) <= depth / 2 + 1.0
                and jump_height < obstacle["height"]
            ):
                return True
        else:
            if cylinder_visible_height(obstacle, now) < 0.5:
                continue
            radius = obstacle["radius"]
            distance_squared = (
                (u - obstacle_u) * (u - obstacle_u)
                + (v - obstacle_v) * (v - obstacle_v)
            )
            if distance_squared <= (radius + 1.0) * (radius + 1.0):
                return True

    return False


def collect_coin(room, player):
    normal = player["normal"]
    position = player["position"]

    if abs(normal[1]) > 0.9:
        face = "top" if normal[1] > 0 else "bottom"
        u, v = position[0], position[2]
    elif abs(normal[2]) > 0.9:
        face = "front" if normal[2] > 0 else "back"
        u, v = position[0], position[1]
    else:
        face = "right" if normal[0] > 0 else "left"
        u, v = position[1], position[2]

    for index, coin in enumerate(room["coins"]):
        if coin["face"] != face:
            continue
        coin_u, coin_v = coin["position"]
        if (u - coin_u) ** 2 + (v - coin_v) ** 2 <= 2.25**2:
            return room["coins"].pop(index)
    return None
