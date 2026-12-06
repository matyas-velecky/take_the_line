
import * as THREE from 'three';
import { io } from 'socket.io-client';
import {
    BOARD_HALF,
    animateObstacleMotion,
    animateCoins,
    makeArenaBorder,
    makeCoins,
    makeFloor,
    makeGrid,
    makeObstacles,
    setObstacleMotionTargets,
} from './floor';
import { Player } from './player';
import { showMatchStopped, updateMatchStatus } from './functionalities';

const scene = new THREE.Scene();
// Use the same deep-purple base in Three.js and CSS for a seamless arena backdrop.
scene.background = new THREE.Color(0x08051a);
scene.fog = new THREE.FogExp2(0x08051a, 0.004);

const camera = new THREE.PerspectiveCamera(
    75,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
);
const cameraClock = new THREE.Clock();
const cameraPosition = new THREE.Vector3();
const cameraLookTarget = new THREE.Vector3();

// The renderer owns the arena canvas while HTML elements provide lobby and status UI.
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

// Soft hemisphere and directional lights create the requested light-shaded purple arena.
scene.add(new THREE.HemisphereLight(0x82dfff, 0x17092f, 2.0));
const arenaKeyLight = new THREE.DirectionalLight(0xb9a1ff, 2.2);
arenaKeyLight.position.set(-24, 52, 28);
scene.add(arenaKeyLight);
const arenaFillLight = new THREE.DirectionalLight(0x79dfff, 1.15);
arenaFillLight.position.set(38, 18, -30);
scene.add(arenaFillLight);

const socket = io();

// Local and remote players are both represented by the same lightweight mesh class.
const playerOne = new Player(-20, BOARD_HALF + 1, 0, 0xA78BFA);
const playerTwo = new Player(20, BOARD_HALF + 1, 0, 0x79DFFF);
let localPlayerNumber = null;
let localRoomId = null;
let matchInProgress = false;
let pressedKeys = new Set();
let obstacleGroup = null;
let obstacleLayoutKey = null;
let coinGroup = null;
let coinLayoutKey = null;

scene.add(makeFloor());
scene.add(makeGrid());
scene.add(makeArenaBorder());
scene.add(playerOne.mesh);
scene.add(playerOne.trailGroup);
scene.add(playerTwo.mesh);
scene.add(playerTwo.trailGroup);

// Overlay shown while waiting, countdown-running, or after a match ends.
const gameOverScreen = document.createElement('div');
gameOverScreen.style.cssText = `
    position: fixed;
    inset: 0;
    display: none;
    place-items: center;
    background: rgba(8, 5, 26, 0.82);
    color: white;
    font-family: sans-serif;
    z-index: 10;
`;

gameOverScreen.innerHTML = `
    <div style="text-align: center">
        <h1 id="game-over-title" style="margin: 0 0 16px">Finding an opponent...</h1>
        <button id="restart-game" type="button">Restart</button>
    </div>
`;
document.body.appendChild(gameOverScreen);

const pointerLockHint = document.createElement('div');
pointerLockHint.textContent = 'Click to lock cursor · Esc to release';
pointerLockHint.style.cssText = `
    position: fixed;
    bottom: 20px;
    left: 50%;
    display: none;
    transform: translateX(-50%);
    padding: 8px 12px;
    border: 1px solid #7867ad;
    border-radius: 6px;
    background: rgba(8, 5, 26, 0.82);
    color: white;
    font: 13px sans-serif;
    pointer-events: none;
    z-index: 5;
`;
document.body.appendChild(pointerLockHint);

const settingsPanel = document.createElement('div');
settingsPanel.style.cssText = `
    position: fixed;
    top: 16px;
    left: 16px;
    display: grid;
    gap: 8px;
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    padding: 12px 16px;
    border: 1px solid #7867ad;
    border-radius: 8px;
    background: rgba(18, 10, 48, 0.9);
    color: white;
    font: 14px sans-serif;
    z-index: 11;
`;
settingsPanel.innerHTML = `
    <strong id="room-status">Finding an opponent...</strong>
    <span id="match-score">Scores: waiting for players</span>
    <strong>Leaderboard</strong>
    <ol id="leaderboard-list"><li>Loading scores...</li></ol>
    <span id="room-code-display"></span>
    <button id="copy-room-code" type="button" style="display: none">Copy room code</button>
    <button id="music-toggle" type="button">Mute music</button>
    <label style="display: flex; align-items: center; gap: 10px">
        Player color
        <input id="player-color" type="color" value="#a78bfa" aria-label="Player color">
    </label>
`;
document.body.appendChild(settingsPanel);

const lobbyPanel = document.createElement('div');
lobbyPanel.style.cssText = `
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    z-index: 30;
`;
lobbyPanel.className = 'lobby';
lobbyPanel.innerHTML = `
    <main class="lobby-card">
        <p class="lobby-kicker">Two players · One arena</p>
        <h1 class="lobby-title">TAKE THE LINE</h1>
        <p class="lobby-subtitle">Join a public room, create a room, or invite a friend. The match begins when both players arrive.</p>

        <section class="controls-tutorial" aria-labelledby="controls-heading">
            <h2 class="controls-heading" id="controls-heading">Controls</h2>
            <div class="controls-row">
                <span>WASD or arrows</span>
                <span class="key-group" aria-label="W A S D or arrow keys">
                    <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>
                </span>
            </div>
            <p class="controls-note">Both players can use either key set. Riders move automatically; hold left/right to turn, or up/down to steer across the current face. Cross an edge to ride onto the next face.</p>
            <p class="controls-note">Collect the gold coins for 10 points each. Your score is saved to the leaderboard.</p>
            <div class="controls-row action-control">
                <span>Jump over trails</span>
                <span class="key-group"><kbd>SPACE</kbd></span>
            </div>
            <div class="controls-row action-control">
                <span>Double speed for 1 second</span>
                <span class="key-group"><kbd>SHIFT</kbd></span>
            </div>
        </section>

        <div class="lobby-form">
            <label class="lobby-label" for="player-name">Your name</label>
            <input id="player-name" maxlength="20" autocomplete="nickname" placeholder="Enter your name">
            <button id="join-public-room" type="button">Join public room</button>
            <section class="public-rooms" aria-labelledby="public-rooms-heading">
                <h2 class="controls-heading" id="public-rooms-heading">Public rooms</h2>
                <div id="public-room-list"><p>Looking for rooms...</p></div>
            </section>
            <button id="create-public-room" type="button">Create public room</button>
            <button id="create-room" type="button">Create private room</button>
            <div class="lobby-divider">OR JOIN A ROOM</div>
            <label class="lobby-label" for="join-room-code">Room code</label>
            <input id="join-room-code" maxlength="6" autocomplete="off" placeholder="6-character code">
            <button id="join-room" type="button">Join room</button>
            <button id="lobby-music-toggle" type="button">Mute music</button>
            <p id="lobby-error" class="lobby-error" role="status"></p>
        </div>
    </main>
`;
document.body.appendChild(lobbyPanel);

const backgroundMusic = new Audio('/Zambolino%20-%20Machine%20(freetouse.com).mp3');
backgroundMusic.loop = true;
backgroundMusic.volume = 0.35;
backgroundMusic.muted = localStorage.getItem('musicMuted') === 'true';

const lobbyMusicToggle = document.querySelector('#lobby-music-toggle');
const musicToggle = document.querySelector('#music-toggle');

function updateMusicToggleLabels() {
    const label = backgroundMusic.muted ? 'Play music' : 'Mute music';
    lobbyMusicToggle.textContent = label;
    musicToggle.textContent = label;
}

function startBackgroundMusic() {
    if (backgroundMusic.muted) return;
    backgroundMusic.play().catch(() => {
        // Browsers may defer playback until the next trusted user gesture.
    });
}

function toggleBackgroundMusic() {
    backgroundMusic.muted = !backgroundMusic.muted;
    localStorage.setItem('musicMuted', String(backgroundMusic.muted));
    updateMusicToggleLabels();
    if (!backgroundMusic.muted) startBackgroundMusic();
}

updateMusicToggleLabels();
lobbyMusicToggle.addEventListener('click', toggleBackgroundMusic);
musicToggle.addEventListener('click', toggleBackgroundMusic);
document.addEventListener('pointerdown', startBackgroundMusic, { once: true });

// Room and name preferences are remembered locally so reconnecting is faster.
const nameInput = document.querySelector('#player-name');
nameInput.value = localStorage.getItem('playerName') || '';
const createRoomButton = document.querySelector('#create-room');
const createPublicRoomButton = document.querySelector('#create-public-room');
const joinPublicRoomButton = document.querySelector('#join-public-room');
const joinRoomButton = document.querySelector('#join-room');
const lobbyError = document.querySelector('#lobby-error');

function requestRoom(eventName, payload) {
    const name = nameInput.value.trim();
    if (!name || name.length > 20) {
        lobbyError.textContent = 'Enter a name between 1 and 20 characters.';
        return;
    }

    localStorage.setItem('playerName', name);
    lobbyError.textContent = 'Connecting to room...';
    createRoomButton.disabled = true;
    createPublicRoomButton.disabled = true;
    joinPublicRoomButton.disabled = true;
    joinRoomButton.disabled = true;
    socket.emit(eventName, { ...payload, name });
}

createRoomButton.addEventListener('click', () => {
    startBackgroundMusic();
    requestRoom('create_room', {});
});

createPublicRoomButton.addEventListener('click', () => {
    startBackgroundMusic();
    requestRoom('create_room', { public: true });
});

joinPublicRoomButton.addEventListener('click', () => {
    startBackgroundMusic();
    requestRoom('join_public_room', {});
});

joinRoomButton.addEventListener('click', () => {
    startBackgroundMusic();
    requestRoom('join_room', {
        code: document.querySelector('#join-room-code').value.trim().toUpperCase(),
    });
});

document.querySelector('#join-room-code').addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});

const colorInput = document.querySelector('#player-color');
let storedColor = localStorage.getItem('playerColor');
if (storedColor && /^#[0-9a-f]{6}$/i.test(storedColor)) {
    colorInput.value = storedColor;
}

colorInput.addEventListener('input', () => {
    storedColor = colorInput.value;
    localStorage.setItem('playerColor', colorInput.value);
    if (localPlayerNumber === null) return;

    const localPlayer = localPlayerNumber === 1 ? playerOne : playerTwo;
    localPlayer.setColor(colorInput.value);
    socket.emit('set_color', { color: colorInput.value });
});

const restartButton = document.querySelector('#restart-game');
restartButton.style.cssText = `
    display: none;
    min-width: 120px;
    padding: 12px 20px;
    border: 0;
    border-radius: 6px;
    background: #79dfff;
    color: #10052a;
    font: bold 16px sans-serif;
    cursor: pointer;
`;

restartButton.addEventListener('click', () => {
    socket.emit('restart');
});

const matchStatusElements = {
    gameOverScreen,
    title: document.querySelector('#game-over-title'),
    restartButton,
    roomStatus: document.querySelector('#room-status'),
};

function updateDrivingCamera(delta, snap = false) {
    if (localPlayerNumber === null) return;

    // Position the chase camera behind the rider and rotate "up" to the current face normal.
    const localPlayer = localPlayerNumber === 1 ? playerOne : playerTwo;
    const position = localPlayer.mesh.position;
    const forward = localPlayer.forward;
    const normal = localPlayer.surfaceNormal;

    cameraPosition.set(
        position.x - forward.x * 15 + normal.x * 8,
        position.y - forward.y * 15 + normal.y * 8,
        position.z - forward.z * 15 + normal.z * 8
    );
    cameraLookTarget.set(
        position.x + forward.x * 7 + normal.x,
        position.y + forward.y * 7 + normal.y,
        position.z + forward.z * 7 + normal.z
    );
    camera.up.copy(normal);

    if (snap) {
        camera.position.copy(cameraPosition);
    } else {
        camera.position.lerp(
            cameraPosition,
            1 - Math.exp(-6 * delta)
        );
    }
    camera.lookAt(cameraLookTarget);
}

renderer.domElement.addEventListener('click', () => {
    if (!matchInProgress || document.pointerLockElement === renderer.domElement) return;
    if (typeof renderer.domElement.requestPointerLock !== 'function') {
        pointerLockHint.textContent = 'Cursor locking is not supported by this browser';
        return;
    }

    const lockRequest = renderer.domElement.requestPointerLock();
    if (lockRequest instanceof Promise) {
        lockRequest.catch(() => {
            pointerLockHint.textContent = 'Click to lock cursor · Esc to release';
        });
    }
});

document.addEventListener('pointerlockchange', () => {
    const isLocked = document.pointerLockElement === renderer.domElement;
    document.body.classList.toggle('pointer-locked', isLocked);
    if (!isLocked && pressedKeys.size > 0) {
        pressedKeys.clear();
        socket.emit('input', { keys: [] });
    }
    pointerLockHint.style.display = matchInProgress && !isLocked ? 'block' : 'none';
});

document.addEventListener('pointerlockerror', () => {
    pointerLockHint.textContent = 'Cursor lock failed · Click to try again';
    pointerLockHint.style.display = matchInProgress ? 'block' : 'none';
});

// Recover cleanly from invalid room joins without resetting the lobby form.
socket.on('room_error', ({ message }) => {
    lobbyError.textContent = message;
    createRoomButton.disabled = false;
    createPublicRoomButton.disabled = false;
    joinPublicRoomButton.disabled = false;
    joinRoomButton.disabled = false;
});

socket.on('assigned', ({ player, room, name }) => {
    localPlayerNumber = player;
    localRoomId = room;
    lobbyPanel.style.display = 'none';
    createRoomButton.disabled = false;
    createPublicRoomButton.disabled = false;
    joinPublicRoomButton.disabled = false;
    joinRoomButton.disabled = false;
    const localPlayer = localPlayerNumber === 1 ? playerOne : playerTwo;
    updateDrivingCamera(0, true);
    const selectedColor = storedColor || (player === 1 ? '#a78bfa' : '#79dfff');
    colorInput.value = selectedColor;
    localPlayer.setColor(selectedColor);
    socket.emit('set_color', { color: selectedColor });
    document.querySelector('#room-status').textContent = `${name} · Room ${localRoomId}`;
    document.querySelector('#room-code-display').textContent = `Code: ${localRoomId}`;
    document.querySelector('#copy-room-code').style.display = 'block';
});

document.querySelector('#copy-room-code').addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(localRoomId);
        document.querySelector('#copy-room-code').textContent = 'Copied!';
    } catch {
        document.querySelector('#room-code-display').textContent =
            `Room code: ${localRoomId} (copy it to share)`;
    }
});

socket.on('state', (state) => {
    if (Array.isArray(state.obstacles)) {
        const layoutKey = JSON.stringify(
            state.obstacles.map(({ current_height, ...obstacle }) => obstacle)
        );
        if (layoutKey !== obstacleLayoutKey) {
            if (obstacleGroup) {
                scene.remove(obstacleGroup);
            }
            obstacleGroup = makeObstacles(state.obstacles);
            scene.add(obstacleGroup);
            obstacleLayoutKey = layoutKey;
        }
        setObstacleMotionTargets(obstacleGroup, state.obstacles);
    }
    if (Array.isArray(state.coins)) {
        const layoutKey = JSON.stringify(state.coins);
        if (layoutKey !== coinLayoutKey) {
            if (coinGroup) {
                scene.remove(coinGroup);
                coinGroup.userData.dispose();
            }
            coinGroup = makeCoins(state.coins);
            scene.add(coinGroup);
            coinLayoutKey = layoutKey;
        }
    }
    // Match status controls pointer lock and the waiting/result overlay.
    matchInProgress = state.started && !state.winner;
    if (!matchInProgress && document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock();
    }
    for (const [number, playerState] of Object.entries(state.players)) {
        const player = number === '1' ? playerOne : playerTwo;
        player.setServerState(
            playerState.position,
            playerState.forward,
            playerState.normal,
            playerState.jump_height
        );
        player.setColor(playerState.color);
        player.syncTrail(playerState.trail_updates, state.trails_reset);
        player.gameOver = playerState.game_over;
    }
    document.querySelector('#match-score').textContent = `Scores: ${Object.values(state.players)
        .map((playerState) => `${playerState.name} ${playerState.score}`)
        .join(' · ')}`;

    updateMatchStatus(state, matchStatusElements);
    pointerLockHint.style.display =
        matchInProgress && document.pointerLockElement !== renderer.domElement
            ? 'block'
            : 'none';
});

socket.on('leaderboard', (entries) => {
    const leaderboardList = document.querySelector('#leaderboard-list');
    leaderboardList.replaceChildren();
    if (!Array.isArray(entries) || entries.length === 0) {
        const emptyItem = document.createElement('li');
        emptyItem.textContent = 'No scores yet';
        leaderboardList.append(emptyItem);
        return;
    }
    for (const entry of entries) {
        const item = document.createElement('li');
        item.textContent = `${entry.name} — ${entry.score}`;
        leaderboardList.append(item);
    }
});

socket.on('public_rooms', (payload) => {
    const rooms = Array.isArray(payload) ? payload : payload?.rooms;
    const roomList = document.querySelector('#public-room-list');
    roomList.replaceChildren();
    if (!Array.isArray(rooms) || rooms.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = 'No rooms waiting yet';
        roomList.append(empty);
        return;
    }

    for (const room of rooms) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'public-room-row';
        row.textContent = `${room.name || 'Public room'} · ${room.players ?? 1}/2`;
        row.addEventListener('click', () => {
            startBackgroundMusic();
            requestRoom('join_public_room', { code: room.code });
        });
        roomList.append(row);
    }
});

socket.on('disconnect', () => {
    showMatchStopped(matchStatusElements);
});

window.addEventListener('keydown', (event) => {
    // Do not steal typing input or keyboard shortcuts from lobby fields.
    if (event.target instanceof HTMLElement && event.target.isContentEditable) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;

    if (event.code === 'Space' && !event.repeat) {
        event.preventDefault();
        socket.emit('action', { action: 'jump' });
        return;
    }

    if (event.key === 'Shift' && !event.repeat) {
        socket.emit('action', { action: 'boost' });
        return;
    }

    const key = event.key.toLowerCase();
    if (!event.repeat && ["a", "d", "w", "s", "arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key)) {
        pressedKeys.add(key);
        socket.emit('input', { keys: Array.from(pressedKeys) });
    }
});

window.addEventListener('keyup', (event) => {
    const key = event.key.toLowerCase();
    if (pressedKeys.delete(key)) {
        socket.emit('input', { keys: Array.from(pressedKeys) });
    }
});

window.addEventListener('blur', () => {
    // Clearing held keys prevents a stuck turn or movement state after tabbing away.
    if (pressedKeys.size === 0) return;
    pressedKeys.clear();
    socket.emit('input', { keys: [] });
});

function animate() {
    const delta = cameraClock.getDelta();
    animateObstacleMotion(obstacleGroup, delta);
    animateCoins(coinGroup, delta);
    playerOne.interpolate(delta);
    playerTwo.interpolate(delta);
    updateDrivingCamera(delta);
    renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

renderer.setAnimationLoop(animate);
