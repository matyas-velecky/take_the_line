export function updateMatchStatus(state, elements) {
    // Keep match status UI logic separate from the Socket.IO state synchronization.
    const { gameOverScreen, title, restartButton } = elements;

    // A winner or draw replaces the normal game view with the result overlay.
    if (state.winner) {
        title.textContent =
            state.winner === 'Draw' ? 'Draw!' : `${state.winner} Wins!`;
        gameOverScreen.dataset.waiting = 'false';
        gameOverScreen.style.display = 'grid';
        restartButton.style.display = 'inline-block';
        return;
    }

    restartButton.style.display = 'none';
    // Hide the waiting overlay once the server starts the countdown's match.
    if (state.started) {
        gameOverScreen.dataset.waiting = 'false';
        gameOverScreen.style.display = 'none';
        return;
    }

    gameOverScreen.dataset.waiting = state.countdown === null ? 'true' : 'false';
    title.textContent = state.countdown === null
        ? 'Waiting for an opponent...'
        : `Starting in ${Math.ceil(state.countdown)}...`;
    gameOverScreen.style.display = 'grid';
}

export function showMatchStopped(elements) {
    const { gameOverScreen, title, restartButton, roomStatus } = elements;
    title.textContent = 'Connection lost. Match stopped.';
    roomStatus.textContent = 'Disconnected';
    gameOverScreen.dataset.waiting = 'false';
    gameOverScreen.style.display = 'grid';
    restartButton.style.display = 'none';
}
