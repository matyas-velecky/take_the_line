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
`/data` to retain scores when the container is replaced. Match state is stored
in memory, so run a single replica unless game state is moved to a shared
service.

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
single-replica deployment backed by a 1Gi PersistentVolumeClaim; change the
image or storage request to suit your cluster. SQLite supports one application
replica at a time. `docker compose up --build` also runs the application with
a named persistent volume.