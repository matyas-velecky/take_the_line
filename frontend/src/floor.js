import * as THREE from "three";

// Keep in sync with BOARD_SIZE in server/config.py.
export const BOARD_SIZE = 93.75;
export const BOARD_HALF = BOARD_SIZE / 2;

export function makeFloor() {
    // BoxGeometry gives the floor all six faces, so the player can cross onto it.
    const geometry = new THREE.BoxGeometry(BOARD_SIZE, BOARD_SIZE, BOARD_SIZE);
    // A plain, low-opacity purple shell keeps the cube visible without hiding the grid.
    const material = new THREE.MeshBasicMaterial({
        color: 0x25164f,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        side: THREE.DoubleSide,
    });
    const cube = new THREE.Mesh(geometry, material);
    cube.renderOrder = -1;
    return cube;
}

export function makeGrid() {
    const gridGroup = new THREE.Group();
    // Each Euler rotates one copy of the grid onto a face of the cube.
    const faceRotations = [
        new THREE.Euler(0, 0, 0),
        new THREE.Euler(Math.PI, 0, 0),
        new THREE.Euler(Math.PI / 2, 0, 0),
        new THREE.Euler(-Math.PI / 2, 0, 0),
        new THREE.Euler(0, 0, -Math.PI / 2),
        new THREE.Euler(0, 0, Math.PI / 2),
    ];
    const faceNormals = [
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, -1, 0),
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(-1, 0, 0),
    ];

    // Place the same grid pattern on every exterior face with a small inset offset.
    for (let index = 0; index < faceRotations.length; index++) {
        const grid = new THREE.GridHelper(
            BOARD_SIZE,
            15,
            0x79dfff,
            0x6c4fa3
        );
        grid.rotation.copy(faceRotations[index]);
        grid.position.copy(faceNormals[index]).multiplyScalar(BOARD_HALF + 0.04);
        gridGroup.add(grid);
    }

    return gridGroup;
}

export function makeArenaBorder() {
    const border = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color: 0x79dfff });
    const edgeGeometry = [
        new THREE.BoxGeometry(BOARD_SIZE + 0.25, 0.25, 0.25),
        new THREE.BoxGeometry(0.25, BOARD_SIZE + 0.25, 0.25),
        new THREE.BoxGeometry(0.25, 0.25, BOARD_SIZE + 0.25),
    ];

    for (const x of [-BOARD_HALF, BOARD_HALF]) {
        for (const y of [-BOARD_HALF, BOARD_HALF]) {
            const edge = new THREE.Mesh(edgeGeometry[2], material);
            edge.position.set(x, y, 0);
            border.add(edge);
        }
    }

    for (const x of [-BOARD_HALF, BOARD_HALF]) {
        for (const z of [-BOARD_HALF, BOARD_HALF]) {
            const edge = new THREE.Mesh(edgeGeometry[1], material);
            edge.position.set(x, 0, z);
            border.add(edge);
        }
    }

    for (const y of [-BOARD_HALF, BOARD_HALF]) {
        for (const z of [-BOARD_HALF, BOARD_HALF]) {
            const edge = new THREE.Mesh(edgeGeometry[0], material);
            edge.position.set(0, y, z);
            border.add(edge);
        }
    }

    return border;
}

export function makeObstacles(obstacles) {
    const group = new THREE.Group();
    group.userData.movingCylinders = [];
    const obstacleMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });

    for (const [obstacleIndex, obstacle] of obstacles.entries()) {
        const [u, v] = obstacle.position;
        let normal;
        let position;

        if (obstacle.face === "top") {
            normal = new THREE.Vector3(0, 1, 0);
            position = new THREE.Vector3(u, BOARD_HALF, v);
        } else if (obstacle.face === "bottom") {
            normal = new THREE.Vector3(0, -1, 0);
            position = new THREE.Vector3(u, -BOARD_HALF, v);
        } else if (obstacle.face === "front") {
            normal = new THREE.Vector3(0, 0, 1);
            position = new THREE.Vector3(u, v, BOARD_HALF);
        } else if (obstacle.face === "back") {
            normal = new THREE.Vector3(0, 0, -1);
            position = new THREE.Vector3(u, v, -BOARD_HALF);
        } else if (obstacle.face === "left") {
            normal = new THREE.Vector3(-1, 0, 0);
            position = new THREE.Vector3(-BOARD_HALF, u, v);
        } else {
            normal = new THREE.Vector3(1, 0, 0);
            position = new THREE.Vector3(BOARD_HALF, u, v);
        }

        let mesh;
        if (obstacle.type === "rectangle") {
            const [width, depth] = obstacle.size;
            mesh = new THREE.Mesh(
                new THREE.BoxGeometry(width, obstacle.height, depth),
                obstacleMaterial
            );
        } else {
            mesh = new THREE.Mesh(
                new THREE.CylinderGeometry(obstacle.radius, obstacle.radius, obstacle.height, 20),
                obstacleMaterial
            );
        }

        mesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            normal
        );
        const visibleHeight = obstacle.type === "cylinder"
            ? obstacle.current_height ?? obstacle.height
            : obstacle.height;
        position.addScaledVector(normal, visibleHeight / 2);
        mesh.position.copy(position);
        group.add(mesh);

        if (obstacle.type === "cylinder") {
            mesh.scale.y = visibleHeight / obstacle.height;
            group.userData.movingCylinders.push({
                mesh,
                normal,
                surfacePosition: position.clone().addScaledVector(normal, -visibleHeight / 2),
                maxHeight: obstacle.height,
                currentHeight: visibleHeight,
                targetHeight: visibleHeight,
                obstacleIndex,
            });
        }
    }

    return group;
}

export function makeCoins(coins) {
    const group = new THREE.Group();
    group.userData.coins = [];
    const coinGeometry = new THREE.CylinderGeometry(0.9, 0.9, 0.18, 24);
    const coinMaterial = new THREE.MeshBasicMaterial({ color: 0xffd84d });
    const rimGeometry = new THREE.TorusGeometry(0.72, 0.07, 8, 24);
    const rimMaterial = new THREE.MeshBasicMaterial({ color: 0xfff0a3 });
    group.userData.dispose = () => {
        coinGeometry.dispose();
        coinMaterial.dispose();
        rimGeometry.dispose();
        rimMaterial.dispose();
    };

    for (const coinData of coins) {
        const [u, v] = coinData.position;
        let normal;
        let position;

        if (coinData.face === "top") {
            normal = new THREE.Vector3(0, 1, 0);
            position = new THREE.Vector3(u, BOARD_HALF, v);
        } else if (coinData.face === "bottom") {
            normal = new THREE.Vector3(0, -1, 0);
            position = new THREE.Vector3(u, -BOARD_HALF, v);
        } else if (coinData.face === "front") {
            normal = new THREE.Vector3(0, 0, 1);
            position = new THREE.Vector3(u, v, BOARD_HALF);
        } else if (coinData.face === "back") {
            normal = new THREE.Vector3(0, 0, -1);
            position = new THREE.Vector3(u, v, -BOARD_HALF);
        } else if (coinData.face === "left") {
            normal = new THREE.Vector3(-1, 0, 0);
            position = new THREE.Vector3(-BOARD_HALF, u, v);
        } else {
            normal = new THREE.Vector3(1, 0, 0);
            position = new THREE.Vector3(BOARD_HALF, u, v);
        }

        const mesh = new THREE.Group();
        mesh.position.copy(position).addScaledVector(normal, 0.85);
        mesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            normal
        );
        const coin = new THREE.Mesh(coinGeometry, coinMaterial);
        const rim = new THREE.Mesh(rimGeometry, rimMaterial);
        rim.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(0, 1, 0)
        );
        mesh.add(coin, rim);
        group.add(mesh);
        group.userData.coins.push(mesh);
    }

    return group;
}

export function animateCoins(group, delta) {
    if (!group) return;
    for (const coin of group.userData.coins) {
        coin.rotateY(delta * 2.5);
    }
}

export function setObstacleMotionTargets(group, obstacles) {
    if (!group) return;
    for (const cylinder of group.userData.movingCylinders) {
        const obstacle = obstacles[cylinder.obstacleIndex];
        if (obstacle) {
            cylinder.targetHeight = obstacle.current_height;
        }
    }
}

export function animateObstacleMotion(group, delta) {
    if (!group) return;
    const blend = 1 - Math.exp(-14 * delta);
    for (const cylinder of group.userData.movingCylinders) {
        cylinder.currentHeight +=
            (cylinder.targetHeight - cylinder.currentHeight) * blend;
        cylinder.mesh.scale.y = cylinder.currentHeight / cylinder.maxHeight;
        cylinder.mesh.position
            .copy(cylinder.surfacePosition)
            .addScaledVector(cylinder.normal, cylinder.currentHeight / 2);
    }
}
