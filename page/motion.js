// Movement: what changes place glides there, and a line shows where a dragged task will land.

const GLIDE = { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" };
const line = document.createElement("div"), ghost = document.createElement("div");
line.id = "drop-line";
ghost.id = "drag-ghost";

export const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The page is rebuilt on every change, so a thing is found again by the name in its data-move.
// Measured mid-glide, it goes on from where it is. Nothing glides when a task only grew, as when its note came in:
// the ones below would slide over its text

let glidingUntil = 0;

export function placesIn(root) {
  return new Map([...root.querySelectorAll("[data-move]")].map((node) => [node.dataset.move, node.getBoundingClientRect()]));
}

export function glideFrom(before, root, except) {
  const nodes = [...root.querySelectorAll("[data-move]")], isSameOrder = nodes.map((node) => node.dataset.move).join() === [...before.keys()].join();
  if (isStill() || !before.size || (isSameOrder && Date.now() > glidingUntil)) return;
  if (!isSameOrder) glidingUntil = Date.now() + GLIDE.duration;
  const moved = nodes.map((node) => [node, before.get(node.dataset.move), node.getBoundingClientRect()]);
  for (const [node, from, to] of moved) {
    const x = from && from.left - to.left, y = from && from.top - to.top;
    if (from && node.dataset.move !== except && (x || y)) node.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], GLIDE);
  }
}

// What follows the cursor: a small card with the task's text

export function showGhost(event, text) {
  ghost.textContent = text;
  document.body.append(ghost);
  event.dataTransfer.setDragImage(ghost, 24, 24);
  setTimeout(() => ghost.remove()); // The browser has taken its picture by then
}

// The line sits in the middle of the space next to a task or block. It slides within a list, and jumps to another one

export function showLine(node, isBelow) {
  const { left, top, bottom, width } = node.getBoundingClientRect(), space = parseFloat(getComputedStyle(node.parentElement).rowGap) || 0;
  const isSameList = line.isConnected && line.dataset.left === String(left);
  line.dataset.left = left;
  line.style.transition = isSameList ? "" : "none";
  line.style.width = width + "px";
  line.style.transform = `translate(${left}px, ${(isBelow ? bottom + space / 2 : top - space / 2) - 1}px)`;
  if (!line.isConnected) document.body.append(line);
}

export const hideLine = () => line.remove();
