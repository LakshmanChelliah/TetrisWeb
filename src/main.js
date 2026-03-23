import "./styles/base.css";
import "./styles/themes/winxp.css";
import "./styles/themes/crt.css";
import "./styles/themes/papercraft.css";

import { createRunRecorder } from "./antiCheat";
import { createDailyRngFromKey, getUtcDailyKey } from "./daily";
import {
  fetchLeaderboard,
  getLastPlayerName,
  requestRunToken,
  sanitizeDisplayName,
  setLastPlayerName,
  submitScore
} from "./leaderboardApi";
import { THEME_LABELS, THEME_ORDER, THEMES } from "./themes";

const COLS = 10;
const VISIBLE_ROWS = 20;
const HIDDEN_ROWS = 2;
const TOTAL_ROWS = VISIBLE_ROWS + HIDDEN_ROWS;
const CELL = 30;
const THEME_STORAGE_KEY = "tetris-theme";
const MODE_STORAGE_KEY = "tetris-mode";

const SHAPES = {
  I: [[1, 1, 1, 1]],
  O: [
    [1, 1],
    [1, 1]
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1]
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0]
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1]
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1]
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1]
  ]
};

const PIECE_TYPES = Object.keys(SHAPES);
const LINE_SCORE = [0, 100, 300, 500, 800];
const ROTATION_KICKS = [0, -1, 1, -2, 2];

const canvas = document.querySelector("#gameCanvas");
const ctx = canvas.getContext("2d");
const overlay = document.querySelector("#overlay");

const scoreValue = document.querySelector("#scoreValue");
const levelValue = document.querySelector("#levelValue");
const linesValue = document.querySelector("#linesValue");
const themeValue = document.querySelector("#themeValue");
const modeBadge = document.querySelector("#modeBadge");
const dailyKeyValue = document.querySelector("#dailyKeyValue");
const leaderboardStatus = document.querySelector("#leaderboardStatus");
const leaderboardList = document.querySelector("#leaderboardList");

const newGameBtn = document.querySelector("#newGameBtn");
const modeBtn = document.querySelector("#modeBtn");
const copyBtn = document.querySelector("#copyBtn");
const touchButtons = Array.from(document.querySelectorAll("[data-touch]"));

let board = createEmptyBoard();
let currentPiece = null;
let holdType = null;
let canHold = true;
let bag = [];
let score = 0;
let level = 1;
let lines = 0;
let gameOver = false;
let paused = false;
let softDropHeld = false;
let mode = loadInitialMode();
let dailyKey = mode === "daily" ? getUtcDailyKey() : null;
let rng = mode === "daily" ? createDailyRngFromKey(dailyKey) : Math.random;
let activeTheme = loadInitialTheme();
let lastFrame = 0;
let dropAccumulator = 0;
let recorder = createRunRecorder(mode, dailyKey);
let runSubmitted = false;

resizeCanvasForDpr();
applyTheme(activeTheme);
syncHud();
resetForNewGame();
refreshLeaderboard();

requestAnimationFrame(tick);

newGameBtn.addEventListener("click", () => {
  resetForNewGame();
});

modeBtn.addEventListener("click", () => {
  toggleMode();
});

copyBtn.addEventListener("click", async () => {
  const summary = getResultSummary();
  try {
    await navigator.clipboard.writeText(summary);
    setTemporaryStatus("Result copied to clipboard.");
  } catch {
    setTemporaryStatus("Clipboard not available.");
  }
});

window.addEventListener("keydown", (event) => {
  const key = event.code;
  const isInput =
    event.target instanceof HTMLElement &&
    ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName);

  const controlKeys = [
    "ArrowLeft",
    "ArrowRight",
    "ArrowDown",
    "ArrowUp",
    "Space",
    "ShiftLeft",
    "ShiftRight",
    "KeyC",
    "KeyT",
    "KeyM"
  ];

  if (controlKeys.includes(key) && !isInput) {
    event.preventDefault();
  }

  if (gameOver) {
    if (key === "Enter") {
      resetForNewGame();
    }
    return;
  }

  if (key === "KeyP" && !event.repeat) {
    paused = !paused;
    overlay.classList.toggle("hidden", !paused);
    overlay.textContent = paused ? "Paused" : "";
    return;
  }

  if (paused) {
    return;
  }

  switch (key) {
    case "ArrowLeft":
      tryMove(-1, 0);
      recorder.recordAction("move", { dx: -1 });
      break;
    case "ArrowRight":
      tryMove(1, 0);
      recorder.recordAction("move", { dx: 1 });
      break;
    case "ArrowDown":
      softDropHeld = true;
      break;
    case "ArrowUp":
      if (!event.repeat) {
        rotateCurrent();
      }
      break;
    case "Space":
      if (!event.repeat) {
        hardDrop();
      }
      break;
    case "ShiftLeft":
    case "ShiftRight":
    case "KeyC":
      if (!event.repeat) {
        holdCurrent();
      }
      break;
    case "KeyT":
      if (!event.repeat) {
        cycleTheme();
      }
      break;
    case "KeyM":
      if (!event.repeat) {
        toggleMode();
      }
      break;
    default:
      break;
  }
});

window.addEventListener("keyup", (event) => {
  if (event.code === "ArrowDown") {
    softDropHeld = false;
  }
});

touchButtons.forEach((button) => {
  const action = button.dataset.touch;
  const start = (event) => {
    event.preventDefault();
    if (action === "down") {
      softDropHeld = true;
      return;
    }
    executeTouchAction(action);
  };

  const end = (event) => {
    event.preventDefault();
    if (action === "down") {
      softDropHeld = false;
    }
  };

  button.addEventListener("pointerdown", start);
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.addEventListener("pointerleave", end);
});

async function refreshLeaderboard() {
  leaderboardStatus.textContent = "Loading leaderboard...";
  const result = await fetchLeaderboard(mode, 25);
  renderLeaderboard(result.scores ?? []);
  if (result.ok) {
    leaderboardStatus.textContent = "Global leaderboard";
  } else if (result.reason === "no-api") {
    leaderboardStatus.textContent =
      "No API configured (set VITE_API_BASE_URL). Showing local cache.";
  } else {
    leaderboardStatus.textContent = "Leaderboard unavailable. Showing local cache.";
  }
}

function renderLeaderboard(entries) {
  leaderboardList.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("li");
    empty.textContent = "No scores yet.";
    leaderboardList.append(empty);
    return;
  }
  entries.forEach((entry) => {
    const li = document.createElement("li");
    const modeLabel = entry.mode === "daily" && entry.dailyKey ? ` (${entry.dailyKey})` : "";
    li.textContent = `${entry.display_name ?? "Player"} — ${entry.score ?? 0}${modeLabel}`;
    leaderboardList.append(li);
  });
}

function createEmptyBoard() {
  return Array.from({ length: TOTAL_ROWS }, () => Array(COLS).fill(null));
}

function cloneMatrix(matrix) {
  return matrix.map((row) => row.slice());
}

function rotateMatrixCW(matrix) {
  const rows = matrix.length;
  const cols = matrix[0].length;
  const rotated = Array.from({ length: cols }, () => Array(rows).fill(0));
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      rotated[x][rows - 1 - y] = matrix[y][x];
    }
  }
  return rotated;
}

function makePiece(type) {
  const matrix = cloneMatrix(SHAPES[type]);
  return {
    type,
    matrix,
    x: Math.floor((COLS - matrix[0].length) / 2),
    y: 0
  };
}

function refillBag() {
  const source = PIECE_TYPES.slice();
  for (let i = source.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [source[i], source[j]] = [source[j], source[i]];
  }
  bag.push(...source);
}

function nextPieceType() {
  if (!bag.length) {
    refillBag();
  }
  return bag.shift();
}

function collides(piece, offsetX = 0, offsetY = 0, matrixOverride = piece.matrix) {
  const matrix = matrixOverride;
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix[y].length; x += 1) {
      if (!matrix[y][x]) {
        continue;
      }
      const boardX = piece.x + x + offsetX;
      const boardY = piece.y + y + offsetY;
      if (boardX < 0 || boardX >= COLS || boardY >= TOTAL_ROWS) {
        return true;
      }
      if (boardY >= 0 && board[boardY][boardX]) {
        return true;
      }
    }
  }
  return false;
}

function spawnPiece(type = nextPieceType()) {
  currentPiece = makePiece(type);
  canHold = true;
  recorder.recordAction("spawn", { type, mode, dailyKey });
  if (collides(currentPiece)) {
    finishGame();
  }
}

function tryMove(dx, dy) {
  if (!currentPiece) {
    return false;
  }
  if (!collides(currentPiece, dx, dy)) {
    currentPiece.x += dx;
    currentPiece.y += dy;
    return true;
  }
  return false;
}

function rotateCurrent() {
  if (!currentPiece || currentPiece.type === "O") {
    return;
  }
  const rotated = rotateMatrixCW(currentPiece.matrix);
  for (const kick of ROTATION_KICKS) {
    if (!collides(currentPiece, kick, 0, rotated)) {
      currentPiece.matrix = rotated;
      currentPiece.x += kick;
      recorder.recordAction("rotate", { kick });
      return;
    }
  }
}

function hardDrop() {
  if (!currentPiece) {
    return;
  }
  let distance = 0;
  while (tryMove(0, 1)) {
    distance += 1;
  }
  score += distance * 2;
  recorder.recordAction("hard_drop", { distance });
  lockPiece();
}

function holdCurrent() {
  if (!currentPiece || !canHold) {
    return;
  }
  const oldType = currentPiece.type;
  if (!holdType) {
    holdType = oldType;
    spawnPiece();
  } else {
    const swap = holdType;
    holdType = oldType;
    currentPiece = makePiece(swap);
    if (collides(currentPiece)) {
      finishGame();
    }
  }
  canHold = false;
  recorder.recordAction("hold", { holdType });
}

function lockPiece() {
  if (!currentPiece) {
    return;
  }
  const matrix = currentPiece.matrix;
  let touchedHidden = false;
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix[y].length; x += 1) {
      if (!matrix[y][x]) {
        continue;
      }
      const boardX = currentPiece.x + x;
      const boardY = currentPiece.y + y;
      if (boardY < HIDDEN_ROWS) {
        touchedHidden = true;
      }
      if (boardY >= 0 && boardY < TOTAL_ROWS && boardX >= 0 && boardX < COLS) {
        board[boardY][boardX] = currentPiece.type;
      }
    }
  }

  const cleared = clearLines();
  if (cleared > 0) {
    lines += cleared;
    score += LINE_SCORE[cleared] * level;
  }
  level = Math.floor(lines / 10) + 1;

  recorder.recordAction("lock", {
    type: currentPiece.type,
    lines: cleared,
    score,
    level
  });

  if (touchedHidden) {
    finishGame();
    return;
  }

  spawnPiece();
}

function clearLines() {
  let cleared = 0;
  for (let y = TOTAL_ROWS - 1; y >= 0; y -= 1) {
    if (board[y].every(Boolean)) {
      board.splice(y, 1);
      board.unshift(Array(COLS).fill(null));
      cleared += 1;
      y += 1;
    }
  }
  return cleared;
}

function computeGhostY() {
  if (!currentPiece) {
    return 0;
  }
  let ghostY = currentPiece.y;
  while (!collides(currentPiece, 0, ghostY - currentPiece.y + 1)) {
    ghostY += 1;
  }
  return ghostY;
}

function draw() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const styles = getComputedStyle(document.documentElement);
  ctx.fillStyle = styles.getPropertyValue("--well-bg").trim();
  ctx.fillRect(0, 0, COLS * CELL, VISIBLE_ROWS * CELL);

  drawGrid(styles.getPropertyValue("--grid-line").trim());
  drawBoard();
  drawGhostPiece();
  drawCurrentPiece();
}

function drawGrid(gridColor) {
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  for (let x = 0; x <= COLS; x += 1) {
    ctx.beginPath();
    ctx.moveTo(x * CELL + 0.5, 0);
    ctx.lineTo(x * CELL + 0.5, VISIBLE_ROWS * CELL);
    ctx.stroke();
  }
  for (let y = 0; y <= VISIBLE_ROWS; y += 1) {
    ctx.beginPath();
    ctx.moveTo(0, y * CELL + 0.5);
    ctx.lineTo(COLS * CELL, y * CELL + 0.5);
    ctx.stroke();
  }
}

function drawBoard() {
  for (let y = HIDDEN_ROWS; y < TOTAL_ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const type = board[y][x];
      if (!type) {
        continue;
      }
      drawCell(x, y - HIDDEN_ROWS, type, false);
    }
  }
}

function drawGhostPiece() {
  if (!currentPiece) {
    return;
  }
  const ghostY = computeGhostY();
  const matrix = currentPiece.matrix;
  const theme = THEMES[activeTheme];
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix[y].length; x += 1) {
      if (!matrix[y][x]) {
        continue;
      }
      const drawY = ghostY + y - HIDDEN_ROWS;
      if (drawY < 0) {
        continue;
      }
      ctx.fillStyle = theme.ghost;
      ctx.fillRect((currentPiece.x + x) * CELL, drawY * CELL, CELL, CELL);
    }
  }
}

function drawCurrentPiece() {
  if (!currentPiece) {
    return;
  }
  const matrix = currentPiece.matrix;
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix[y].length; x += 1) {
      if (!matrix[y][x]) {
        continue;
      }
      const drawY = currentPiece.y + y - HIDDEN_ROWS;
      if (drawY < 0) {
        continue;
      }
      drawCell(currentPiece.x + x, drawY, currentPiece.type, true);
    }
  }
}

function drawCell(x, y, type, active) {
  const theme = THEMES[activeTheme];
  const base = theme.minos[type];
  ctx.fillStyle = base;
  ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
  ctx.strokeStyle = theme.blockStroke;
  ctx.strokeRect(x * CELL + 0.5, y * CELL + 0.5, CELL - 1, CELL - 1);
  ctx.fillStyle = theme.blockHighlight;
  ctx.fillRect(x * CELL + 2, y * CELL + 2, CELL - 6, 3);
  if (active && activeTheme === "crt") {
    ctx.fillStyle = "rgba(155, 255, 190, 0.1)";
    ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
  }
}

function tick(timestamp) {
  const delta = timestamp - lastFrame;
  lastFrame = timestamp;

  if (!paused && !gameOver) {
    dropAccumulator += delta;
    const baseInterval = Math.max(85, 1000 - (level - 1) * 70);
    const interval = softDropHeld ? 50 : baseInterval;

    while (dropAccumulator >= interval) {
      if (!tryMove(0, 1)) {
        lockPiece();
        break;
      }
      if (softDropHeld) {
        score += 1;
      }
      dropAccumulator -= interval;
    }
  }

  syncHud();
  draw();
  requestAnimationFrame(tick);
}

async function finishGame() {
  if (gameOver) {
    return;
  }
  gameOver = true;
  overlay.classList.remove("hidden");
  overlay.textContent = "Game over - Press Enter or New game";
  await submitRunIfNeeded();
}

async function submitRunIfNeeded() {
  if (runSubmitted) {
    return;
  }
  runSubmitted = true;

  const fallbackName = getLastPlayerName() || "Player";
  const enteredName = window.prompt("Name for leaderboard:", fallbackName);
  const displayName = sanitizeDisplayName(enteredName ?? fallbackName);
  setLastPlayerName(displayName);

  const summary = {
    score,
    level,
    lines
  };
  const proof = recorder.finalize(summary);
  const payload = {
    displayName,
    score,
    level,
    linesCleared: lines,
    mode,
    dailyKey,
    antiCheat: proof
  };

  const result = await submitScore(payload);
  if (result.ok) {
    leaderboardStatus.textContent = "Score submitted.";
  } else if (result.reason === "no-api") {
    leaderboardStatus.textContent =
      "No API configured; score not submitted globally. Configure VITE_API_BASE_URL.";
  } else {
    leaderboardStatus.textContent = `Submit failed: ${result.reason}`;
  }
  await refreshLeaderboard();
}

function resetForNewGame() {
  board = createEmptyBoard();
  holdType = null;
  canHold = true;
  bag = [];
  score = 0;
  level = 1;
  lines = 0;
  gameOver = false;
  paused = false;
  runSubmitted = false;
  softDropHeld = false;
  dropAccumulator = 0;
  overlay.classList.add("hidden");
  overlay.textContent = "";

  dailyKey = mode === "daily" ? getUtcDailyKey() : null;
  rng = mode === "daily" ? createDailyRngFromKey(dailyKey) : Math.random;
  recorder = createRunRecorder(mode, dailyKey);

  requestRunToken(mode, dailyKey)
    .then((tokenResult) => {
      if (tokenResult.ok) {
        recorder.setRunToken(tokenResult.token);
      }
    })
    .catch(() => {
      // Token endpoint is optional during development.
    });

  spawnPiece();
  syncHud();
  refreshLeaderboard();
}

function syncHud() {
  scoreValue.textContent = String(score);
  levelValue.textContent = String(level);
  linesValue.textContent = String(lines);
  themeValue.textContent = THEME_LABELS[activeTheme];
  modeBadge.textContent = mode === "daily" ? "Daily" : "Endless";
  dailyKeyValue.textContent = dailyKey ?? "-";
}

function resizeCanvasForDpr() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = COLS * CELL * dpr;
  canvas.height = VISIBLE_ROWS * CELL * dpr;
  canvas.style.width = `${COLS * CELL}px`;
  canvas.style.height = `${VISIBLE_ROWS * CELL}px`;
}

window.addEventListener("resize", resizeCanvasForDpr);

function applyTheme(themeId) {
  activeTheme = THEME_ORDER.includes(themeId) ? themeId : "winxp";
  document.documentElement.dataset.theme = activeTheme;
  themeValue.textContent = THEME_LABELS[activeTheme];
  try {
    localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
  } catch {
    // Ignore storage write failures.
  }
}

function cycleTheme() {
  const index = THEME_ORDER.indexOf(activeTheme);
  const nextTheme = THEME_ORDER[(index + 1) % THEME_ORDER.length];
  applyTheme(nextTheme);
  recorder.recordAction("theme", { nextTheme });
}

function loadInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && THEME_ORDER.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage failures.
  }
  return "winxp";
}

function loadInitialMode() {
  try {
    const saved = localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "daily" || saved === "endless") {
      return saved;
    }
  } catch {
    // Ignore storage failures.
  }
  return "endless";
}

function toggleMode() {
  mode = mode === "daily" ? "endless" : "daily";
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage failures.
  }
  resetForNewGame();
}

function setTemporaryStatus(message) {
  leaderboardStatus.textContent = message;
  setTimeout(() => {
    refreshLeaderboard();
  }, 1000);
}

function executeTouchAction(action) {
  if (gameOver || paused) {
    return;
  }
  switch (action) {
    case "left":
      tryMove(-1, 0);
      break;
    case "right":
      tryMove(1, 0);
      break;
    case "rotate":
      rotateCurrent();
      break;
    case "drop":
      hardDrop();
      break;
    case "hold":
      holdCurrent();
      break;
    default:
      break;
  }
}

function getResultSummary() {
  const modeSegment = mode === "daily" ? `daily:${dailyKey}` : "endless";
  return `Tetris XP | ${modeSegment} | score:${score} lines:${lines} level:${level} theme:${activeTheme}`;
}
