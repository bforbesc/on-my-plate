// The small label that says what a button does, shown on hover and when reached with the keyboard. The words are in data-tip.
import { tipPlace } from "./logic.js";

const DELAY = 350;
const label = document.createElement("div");
let current = "", timer = null;

function hide() {
  clearTimeout(timer);
  label.remove();
}

function show(words, box) {
  label.textContent = words;
  document.body.append(label);
  const { left, top } = tipPlace(box, label.getBoundingClientRect(), { width: document.documentElement.clientWidth, height: innerHeight });
  label.style.left = left + "px";
  label.style.top = top + "px";
}

// A redraw puts a new button in the same place. That one counts as the same, so its label does not blink or come back after a click

function point(target) {
  const button = target.closest?.("[data-tip]"), box = button?.getBoundingClientRect();
  const next = button ? [button.dataset.tip, box.left, box.top].join() : "";
  if (next === current) return;
  current = next;
  hide();
  if (button) timer = setTimeout(show, DELAY, button.dataset.tip, box);
}

export function startTips() {
  label.id = "tip";
  label.setAttribute("aria-hidden", "true"); // Every button already has a name for screen readers
  document.addEventListener("pointerover", (event) => { if (event.pointerType !== "touch") point(event.target); });
  document.addEventListener("focusin", (event) => { if (event.target.matches("button:focus-visible")) point(event.target); });
  document.documentElement.addEventListener("pointerleave", () => point(document));
  for (const name of ["pointerdown", "keydown", "scroll", "dragstart"]) addEventListener(name, hide, true);
}
