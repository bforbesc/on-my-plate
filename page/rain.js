// The falling signs behind the Matrix theme. They fall for a few seconds, then stand still, so they never distract from the tasks.
import { colour, currentTheme } from "./themes.js";
import { isStill } from "./motion.js";

const SIGNS = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモラリルレロ0123456789";
const SIZE = 18, FALL_TIME = 5000, FALL_ROWS = 26;
let canvas = null, startedAt = 0;

// Always the same number for the same place, so a new drawing shows the same signs
const chance = (seed) => { const n = Math.sin(seed * 127.1 + 311.7) * 43758.5; return n - Math.floor(n); };

function paint() {
  const { innerWidth: width, innerHeight: height, devicePixelRatio: scale } = window, rows = Math.ceil(height / SIZE), pen = canvas.getContext("2d");
  const passed = isStill() ? 1 : Math.min((Date.now() - startedAt) / FALL_TIME, 1), fallen = FALL_ROWS * (1 - (1 - passed) ** 2); // Slows down to a stop
  canvas.width = width * scale;
  canvas.height = height * scale;
  pen.scale(scale, scale);
  pen.font = SIZE - 3 + "px monospace";
  pen.fillStyle = colour("line");
  for (let column = 0; column * SIZE < width; column++) {
    const length = 8 + Math.floor(chance(column) * 18), head = Math.floor((chance(column + 500) * (rows + length) + fallen * (0.5 + chance(column + 900))) % (rows + length));
    for (let i = 0; i < length; i++) {
      pen.globalAlpha = 1 - i / length;
      pen.fillText(SIGNS[Math.floor(chance(column * 97 + head - i) * SIGNS.length)], column * SIZE, (head - i) * SIZE);
    }
  }
  return passed < 1;
}

function fall() {
  if (canvas && paint()) setTimeout(() => requestAnimationFrame(fall), 50);
}

export function setRain() {
  canvas?.remove();
  canvas = null;
  if (currentTheme() !== "matrix") return;
  canvas = document.createElement("canvas");
  canvas.id = "rain";
  canvas.ariaHidden = "true";
  document.body.prepend(canvas);
  startedAt = Date.now();
  fall();
}

addEventListener("resize", () => { if (canvas) paint(); });
