// The list that opens under a field while an @name or a #tag is typed in it. Choosing one writes it in full in the field.
import * as L from "./logic.js";

const list = document.createElement("ul");
let fieldId = null, offered = [], chosen = 0, turn = 0;

const field = () => document.getElementById(fieldId);
const isWhole = (input) => input.dataset.people === "whole"; // The whole field is a name, with or without @
const mentionIn = (input) => (isWhole(input) ? { start: 0, typed: input.value.trim().replace(/^@/, ""), sign: "@" } : L.mentionAt(input.value, input.selectionStart));

function close() {
  turn++;
  fieldId = null;
  list.remove();
}

export function placeList() {
  if (!fieldId) return;
  if (!field()) return close();
  const box = field().getBoundingClientRect();
  list.style.left = Math.max(8, Math.min(box.left, innerWidth - 288)) + scrollX + "px";
  list.style.top = box.bottom + scrollY + 4 + "px";
}

function show(onPick) {
  list.replaceChildren(...offered.map((user, i) => {
    const row = document.createElement("li"), email = document.createElement("small");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(i === chosen));
    email.textContent = user.email || "";
    row.append(user.name, email);
    row.onmousedown = (event) => event.preventDefault(); // Keeps the cursor in the field
    row.onclick = () => pick(user, onPick);
    return row;
  }));
  document.body.append(list);
  placeList();
  list.children[chosen]?.scrollIntoView({ block: "nearest" });
}

function pick(user, onPick) {
  const input = field(), { start, sign } = mentionIn(input) || {};
  if (start === undefined) return close();
  const after = isWhole(input) ? "" : input.value.slice(input.selectionStart).trimStart();
  const before = input.value.slice(0, start) + sign + L.handle(user) + (isWhole(input) ? "" : " ");
  if (sign === "@") onPick(user);
  input.value = before + after;
  input.setSelectionRange(before.length, before.length);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  close();
  if (isWhole(input)) input.form.requestSubmit();
}

export function startTagging({ offer, onPick }) {
  list.id = "people-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Suggestions");

  // While Notion is still searching, so Enter never picks someone who no longer fits
  const narrow = (typed, first) => {
    [offered, chosen] = [L.offerPeople(typed, offered), first];
    if (offered.length) show(onPick); else close();
  };

  document.addEventListener("input", async ({ target, isTrusted }) => {
    if (!target.dataset?.people) return;
    const first = isTrusted ? 0 : -1; // A list that opened by itself has nobody chosen, so Enter and Tab change nothing
    const mention = mentionIn(target);
    if (!mention || (isWhole(target) && !mention.typed)) return close();
    if (fieldId) narrow(mention.typed, first);
    const mine = ++turn;
    await new Promise((done) => setTimeout(done, 120)); // Waits for a pause in the typing
    if (mine !== turn) return;
    const people = await offer(mention.typed, mention.sign, target.id);
    if (mine !== turn || document.activeElement?.id !== target.id) return;
    if (!people.length) return close();
    [fieldId, offered, chosen] = [target.id, people, first];
    show(onPick);
  });

  document.addEventListener("keydown", (event) => {
    if (!fieldId || event.target.id !== fieldId || event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step && !["Enter", "Tab", "Escape"].includes(event.key)) return;
    if (!mentionIn(event.target) || (chosen < 0 && !step && event.key !== "Escape")) return close();
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return close();
    if (!step) return pick(offered[chosen], onPick);
    chosen = chosen < 0 && step < 0 ? offered.length - 1 : (chosen + step + offered.length) % offered.length;
    show(onPick);
  }, true);

  document.addEventListener("focusout", () => setTimeout(() => { if (fieldId && document.activeElement?.id !== fieldId) close(); }));
}
