# take_the_line

## Run with Docker

Build and run the combined frontend and Socket.IO server as one image:

```sh
docker build -t take-the-line .
docker run --rm -p 8000:8000 -v take-the-line-data:/data take-the-line
```

Open `http://localhost:8000`. The container serves the frontend and API on port
`8000`; `/healthz` is available for Kubernetes health probes. The leaderboard
is stored in SQLite at `/data/leaderboard.sqlite3`; mount persistent storage at
`/data` to retain scores when the container is replaced.

Redis is included in Docker Compose and Kubernetes for Socket.IO cross-pod
pub/sub. A scaled deployment should use sticky client sessions for each
WebSocket connection. Match state is still process-local; use Redis-backed
match state before expecting live matches to migrate freely between replicas.

Enter a name to join a public waiting room, create a public room, or create a
private room and share its six-character code. Public rooms appear in the lobby
and accept any player; private rooms can only be joined with their code. Each
match starts after a 10-second countdown when the second player joins. Use the color picker in the top-left
corner to change your player and trail color.
Both players can steer with either WASD or the arrow keys. Players move
automatically across the outside of a 93.75-unit cube. Hold left/right to turn,
or up/down to steer across the current face; crossing an edge carries you onto
the next face.
Press Space to jump over trails, or Shift to double your speed for one second.
Collect gold coins for 10 points each. Scores accumulate by player name and are
tracked case-insensitively by player name (there are no accounts). The top
scores are also available as JSON from `/api/leaderboard`. Set
`LEADERBOARD_DB_PATH` to change the SQLite database location.

The same image can be published to a registry and used by a Kubernetes
Deployment. `kubectl apply -f k8s/persistent-storage.yaml` creates a
two-replica deployment with Redis-backed Socket.IO pub/sub and a 1Gi
PersistentVolumeClaim; change the image or storage request to suit your
cluster. SQLite leaderboard storage still requires a shared or external database
for multiple application replicas. `docker compose up --build` runs the
application and Redis with named persistent volumes.