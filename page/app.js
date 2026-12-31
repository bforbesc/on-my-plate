// Draws the dashboard. Text from Notion is only ever set as text, never as HTML.
import * as L from "./logic.js";
import { createStore } from "./store.js";
import { sweep } from "./sweep.js";
import { startTagging, placeList } from "./tagging.js";
import { startTips } from "./tips.js";
import { THEMES, colour, currentTheme, setTheme } from "./themes.js";
import { setRain } from "./rain.js";
import { glideFrom, hideLine, isStill, placesIn, showGhost, showLine } from "./motion.js";

setTheme(recall("theme"));
setRain();
const app = document.getElementById("app");
const view = { open: null, info: false, justOpened: false, swap: null, person: null, search: "", drafts: {}, adding: null, justAdding: false, options: {}, closed: recall("closed-lists"), sorts: { ...recall("sorted-lists") }, arrived: null, menu: null, step: null, checked: "" };
const VERBS = { New: "Add", "Looks done": "Mark done", Changed: "Update", "Gone quiet": "Accept" };
const ICONS = {
  Today: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4", // Sun
  Next: "M4 12h16M14 6l6 6-6 6", // Arrow
  Later: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7v5l3.5 2", // Clock
  Ongoing: "M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3", // Loop
  "I am waiting on": "M6 3h12M6 21h12M7.5 3v4.5L12 12l4.5-4.5V3M7.5 21v-4.5L12 12l4.5 4.5V21", // Hourglass
  "Waiting on me": "M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21a8 8 0 0 1 16 0", // Person
  "No list yet": "M3 13h5l2 3h4l2-3h5M6 5h12l3 8v6H3v-6z", // Tray
  Drag: "M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01", // Six dots
  Undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3", // Arrow back
  Flag: "M6 21V4h11l-2.5 4L17 12H6", // Flag
  Sort: "M7 4v16M3.5 16.5L7 20l3.5-3.5M13 6h8M13 12h6M13 18h4", // Arrow down next to lines
  Info: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 11v5.5M12 7.5h.01", // i in a circle
  Due: "M4 6h16v14H4zM4 10.5h16M8 3.5V7M16 3.5V7", // Calendar
  Theme: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 3v18M12 7.5l6.5-1M12 12h9M12 16.5l6.5 1", // Circle, half shaded
  Late: "M12 8v5M12 16.5h.01M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", // Exclamation mark
  Search: "M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M16 16l5 5", // Magnifier
  Check: "M3 5.5h18v13H3zM3.5 6.5L12 13l8.5-6.5", // Envelope
  Refresh: "M19.9 11a8 8 0 1 0-2.2 6.7M20 5v6h-6", // Turning arrow
};
let store = null, connectors = null, ask = null, dragged = null, draggedName = null, pressing = false, pressedOutside = false, pressedOffMenu = false, wasBusy = false, stale = false, drawing = false, composing = false;

// This browser remembers which lists are closed, and the address and list of finished tasks, for Undo.
// Without that memory lists start open and Undo starts empty

function recall(name) {
  try { return JSON.parse(localStorage.getItem(name)) || []; } catch { return []; }
}

function keep(name, value) {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* not remembered */ }
}

function toggleList(name) {
  const isClosed = view.closed.includes(name);
  view.closed = isClosed ? view.closed.filter((other) => other !== name) : [...view.closed, name];
  if (!isClosed) view.person = null;
  keep("closed-lists", view.closed);
  draw();
}

const SORT_NAMES = { due: "Due date", tag: "Tag" };
const listOf = (lane) => lane || "I am waiting on";
const sorting = (lane) => L.SORTS[view.sorts[listOf(lane)]]; // Nothing when the order is made by hand

const today = () => L.localDate(new Date());
const plural = (n) => n + (n === 1 ? " task" : " tasks");

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name.startsWith("on") || name === "value" || name === "draggable") node[name] = value;
    else node.setAttribute(name === "className" ? "class" : name, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return node;
}
const button = (label, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, label);
let icon = drawIcon();

// Finishing is saved at once, but the task stays a moment in its place, ticked, before it goes

const LEAVE_TIME = 700, ARRIVE_TIME = 1400;
const leaving = new Map();

function finish(task) {
  if (isOpened(task)) view.open = null;
  if (task.url && !isStill()) {
    leaving.set(task.url, { lane: task.lane, leftAt: Date.now() });
    setTimeout(() => { leaving.delete(task.url); draw(); }, LEAVE_TIME);
  }
  store.finish(task);
}

const stillShown = (task) => (task.lane === "Done" && leaving.has(task.url) ? { ...task, ...leaving.get(task.url) } : task);

// Undo takes back the latest change, then the one before it. What came back, or was just dropped, lights up for a moment

const arrive = (task) => { view.arrived = { url: task.url, at: Date.now(), isNew: true }; };

function undo() {
  const step = store.nextUndo();
  if (!step) return;
  arrive(step.task);
  store.undo();
}

function undoButton() {
  const step = store.nextUndo(), isBack = ["Done", "Deleted", "Dismissed"].includes(step?.message);
  const what = !step ? "Nothing to undo" : (isBack ? "Bring back: " : "Undo: " + step.message + ", ") + step.task.title;
  return iconButton("Undo", what, what, undo, { id: "undo", "aria-disabled": step ? null : "true" });
}

// A field remembers the value it was drawn with, so only what was typed in it is kept or saved, never an older text from Notion

const remember = (field) => { field.dataset.drawn = field.value; return field; };
const isEdited = (field) => field.value !== field.dataset.drawn;

// People

const fullName = (person) => (person.startsWith(L.NAMED) ? person.slice(L.NAMED.length) : store.state.users.get(person)?.name || "Loading name");

function shortName(person) {
  const first = fullName(person).split(" ")[0];
  const everyone = new Set(store.state.tasks.flatMap(L.peopleOf));
  const shared = [...everyone].filter((other) => fullName(other).split(" ")[0] === first).length > 1;
  return person.startsWith(L.NAMED) || shared || !store.state.users.has(person) ? fullName(person) : first;
}

// Clicking a face opens a field to put someone else in that person's place, on the task or tasks the face stands for

function startSwap(place, person) {
  const shown = person.startsWith(L.NAMED) ? fullName(person) : fullName(person).split(" ")[0]; // So the list starts with everyone of that name
  view.swap = { place, person, shown, justOpened: true };
  view.drafts.swap = shown;
  draw();
}

function swapField(place, person, tasks) {
  if (view.swap?.place !== place || view.swap.person !== person) return null;
  const close = () => { view.swap = null; draw(); };
  const profile = L.safeLink(store.state.profiles.get(person));
  const form = el("form", {
    className: "swap",
    onsubmit: (event) => { event.preventDefault(); const name = view.drafts.swap.trim(), isTyped = name && name !== view.swap.shown; close(); if (isTyped) store.changePerson(tasks, person, name); },
    onkeydown: (event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } },
  }, draftInput("swap", "Name", "Who instead of " + fullName(person)), profile ? el("a", { href: profile, target: "_blank", rel: "noopener" }, "Profile") : null);
  form.addEventListener("focusout", (event) => { if (!drawing && !form.contains(event.relatedTarget)) close(); });
  return form;
}

function face(person, place) {
  const initials = fullName(person).split(" ").filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
  const shade = [...person].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 5 + 1;
  const photo = store.state.photos.get(fullName(person));
  const inside = photo ? el("img", { src: photo, alt: "", draggable: false, decoding: "sync" }) : initials;
  return button(inside, () => startSwap(place, person), { className: "face", style: "background: var(--face-" + shade + ")", "data-tip": "Change " + fullName(person), "aria-label": "Change " + fullName(person) });
}

const isOpened = (task) => Boolean(task.url) && view.open === task.url;
const isFaded = (task) => view.person && !L.peopleOf(task).includes(view.person);
const matchesSearch = (task) => L.isFound(view.search, task.title, L.peopleOf(task).map(fullName));

// One task

const dueTag = (state, words) => el("span", { className: "due " + state }, ["late", "today"].includes(state) ? lineIcon("Late") : null, words);

function card(task, { grouped = false } = {}) {
  const isOpen = isOpened(task), hasInfo = isOpen && view.info, must = task.priority === "P1";
  const faces = L.peopleOf(task).slice(grouped ? 1 : 0).map((person) => face(person, task.url));
  const waitingNote = task.waiting === L.ON_THEM && task.lane ? "Waiting for a reply" : "";
  const words = [L.subtitle(task, today()), waitingNote].filter(Boolean).join(", "), due = L.dueSign(task, today());
  const note = due || words ? el("small", {}, due && !hasInfo ? dueTag(due.state, due.words) : null, words) : null;
  const isArriving = task.url && view.arrived?.url === task.url && Date.now() - view.arrived.at < ARRIVE_TIME;
  const since = task.leftAt || (isArriving ? view.arrived.at : null); // A redraw goes on with the animation instead of starting it again
  const node = el("article", {
    className: "task" + (must ? " must" : task.priority === "P2" ? " medium" : "") + (isFaded(task) ? " faded" : "") + (task.leftAt ? " leaving" : isArriving ? " arrived" : ""), draggable: !isOpen,
    "data-move": task.url, style: since ? "--since: " + (since - Date.now()) + "ms" : null,
    ondragstart: (event) => { dragged = task; node.classList.add("lifted"); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", task.title); showGhost(event, task.title); },
    ondragend: () => { dragged = null; pressing = false; hideLine(); draw(); },
  },
  el("div", { className: "row" },
    isOpen ? null : el("span", { className: "grip", "data-tip": "Drag to move" }, lineIcon("Drag")),
    button("", () => finish(task), { className: "tick", "data-tip": "Mark done", "aria-label": "Mark done: " + task.title + (must ? ", high priority" : "") }),
    isOpen ? el("div", { className: "title" }, el("div", { className: "typing" }, priorityMark(task), titleField(task)), note)
      : button([priorityMark(task), ...titleWords(task.title || "Untitled"), note], () => openTask(task), { className: "title", "aria-expanded": "false" }),
    task.url ? infoButton(hasInfo, () => { if (isOpen) toggleInfo(); else openTask(task, true); }, task.title) : null,
    task.flag && !hasInfo ? button(lineIcon("Flag"), () => store.change(task, { flag: false }, "Flag removed"), { className: "flag", "data-tip": "Remove flag", "aria-label": "Remove the flag from " + task.title }) : null,
    faces.length ? el("span", { className: "faces" }, faces) : null,
    button("×", () => { if (isOpen) view.open = null; store.remove(task); }, { className: "delete", "data-tip": "Delete task", "aria-label": "Delete: " + task.title })),
  L.peopleOf(task).map((person) => swapField(task.url, person, [task])),
  hasInfo ? null : underTask(task),
  fileChips([task.source], () => store.change(task, { source: "" }, "Link removed")),
  hasInfo ? details(task) : noteFiles(task));
  node.task = task;
  return node;
}

const MARKS = { P1: ["!!!", "High priority"], P2: ["!!", "Medium priority"] }; // Low is the usual one, so it shows nothing
const priorityMark = ({ priority }) => (MARKS[priority] ? el("span", { className: "mark", role: "img", "aria-label": MARKS[priority][1] }, MARKS[priority][0]) : null);
const titleWords = (title) => L.splitTags(title).map((part) => (L.tagsIn(part)[0] === part ? el("span", { className: "tag" }, part) : part));

// The note of a closed task. A click on the words opens the task

function underTask(task) {
  const notes = store.state.notes.get(task.url), words = notes ? L.notePreview(notes) : "";
  return words ? el("p", { className: "under", onclick: () => openTask(task) }, words) : null;
}

// Links show by name, with a cross to take the link off. What it leads to is never touched

function fileChips(links, remove) {
  const chips = [...new Set(links)].filter(L.linkedFile).map((link) => {
    const { app, id, kind, name: nameInLink } = L.linkedFile(link), { name = nameInLink, problem } = store.state.files.get(id) || {};
    const any = app + (kind ? " " + kind : "");
    const open = el("a", { href: link, target: "_blank", rel: "noopener", draggable: false, "data-tip": problem || "Open " + (name || any), "aria-label": "Open " + (name || any) }, el("i", { className: any.toLowerCase() }), el("span", {}, name || any));
    return el("span", { className: "file" }, open, remove ? button("×", () => remove(link), { "data-tip": "Remove link", "aria-label": "Remove the link to " + (name || "this " + any) }) : null);
  });
  return chips.length ? el("div", { className: "files" }, chips) : null;
}

function noteFiles(task) {
  const notes = store.state.notes.get(task.url);
  const remove = (link) => store.saveNotes(task, L.withoutLink(store.state.notes.get(task.url).text, link), "Link removed");
  return notes ? fileChips(L.linksIn(notes.text), notes.editable ? remove : null) : null;
}

function titleField(task) {
  const save = (event) => {
    const text = L.withoutBareTag(event.target.value).replace(/\s+/g, " ").trim();
    if (!drawing && isEdited(event.target) && text && text !== task.title) store.rename(task, text);
  };
  const nextOnEnter = (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    closeTask();
    document.getElementById("draft-" + (task.lane || "waiting"))?.focus();
  };
  return remember(el("textarea", { id: "title", "data-people": "mention", "aria-label": "Task", rows: "1", value: task.title, onblur: save, onkeydown: nextOnEnter }));
}

// A click on a task edits its words. The i shows the rest: note, date, flag, priority, people

const keepCursor = (event) => event.preventDefault(); // For onmousedown: the cursor stays in the text
const infoButton = (isShown, onPress, title) => button(lineIcon("Info"), onPress, { className: "info", onmousedown: keepCursor, "data-tip": isShown ? "Hide details" : "Show details", "aria-label": "Details: " + title, "aria-expanded": String(isShown) });

function toggleInfo() {
  view.info = !view.info;
  view.justAdding = Boolean(view.adding);
  setMenu(null);
}

function openTask(task, info = false) {
  if (!task.url) return; // Still being added to Notion
  stopAdding();
  view.menu = null;
  view.open = task.url;
  view.info = info;
  view.justOpened = true;
  view.drafts.person = "";
  draw();
  store.loadNotes(task);
}

// Leaving the field first saves what was typed in it

function closeTask() {
  if (!view.open) return;
  if (document.activeElement.closest(".task")) document.activeElement.blur();
  view.open = null;
  draw();
}

// The tasks may have been read again during the drag, so they are looked up by their page

const latest = (old) => old && store.state.tasks.find((task) => task === old || (task.url && task.url === old.url));

const isIn = (task, lane) => task.lane === lane && (lane || task.waiting === L.ON_THEM);

// A task dropped in a sorted list stays where it was dropped, so from then on that list has an order made by hand

function dropOn(lane, onto, isBelow) {
  hideLine();
  const task = latest(dragged), target = latest(onto), by = sorting(lane);
  dragged = null;
  pressing = false;
  if (!task || task === target || (!target && isIn(task, lane))) return draw();
  arrive(task);
  const orders = L.reorder(store.state.tasks, lane, task, target, isBelow, by);
  if (by && (orders.length || !isIn(task, lane))) setSort(listOf(lane), "");
  store.move(task, lane, orders);
  draw();
}

// The same options for a saved task and for a new one. Only where a change goes is different

function details(task, edits = store) {
  return el("div", { className: "details" },
    task.url ? notesBox(task) : newNote(task),
    chips(task, edits),
    peopleRow(task, edits),
    task.url ? noteFiles(task) : null);
}

// The names of the people. Dragging one left or right moves it, and the first is the main one: the task stands under that face

function peopleRow(task, edits) {
  const everyone = L.peopleOf(task), canMove = everyone.length > 1;
  const tags = everyone.map((person) => {
    const name = fullName(person);
    return el("span", {
      className: "person-tag", draggable: canMove, "data-tip": canMove ? "Drag to change the order" : null,
      ondragstart: (event) => { event.stopPropagation(); draggedName = event.currentTarget; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", name); draggedName.classList.add("lifted"); },
      ondragend: () => { draggedName = null; pressing = false; draw(); },
    },
    task.url ? button(name, () => startSwap(task.url, person), { "data-tip": canMove ? "Change person, or drag to change the order" : "Change person", "aria-label": "Change " + name }) : name,
    button("×", () => edits.removePerson(task, person), { "data-tip": "Remove person", "aria-label": "Remove " + name }));
  });
  // A name dragged over another takes its place
  let order = tags; // Only shown in another order until the drop, because moving the dragged name itself would end the drag
  const makeRoom = (event) => {
    if (!draggedName) return;
    event.preventDefault();
    const onto = event.target.closest(".person-tag");
    if (!onto || onto === draggedName) return;
    order = tags.filter((tag) => tag !== draggedName);
    order.splice(tags.indexOf(onto), 0, draggedName);
    order.forEach((tag, i) => { tag.style.order = i; });
  };
  const save = (event) => {
    if (!draggedName) return;
    makeRoom(event);
    const people = order.map((tag) => everyone[tags.indexOf(tag)]);
    if (people.join() !== everyone.join()) edits.change(task, L.asPeople(people), "Order of people changed");
  };
  return everyone.length ? el("div", { className: "fields", ondragenter: makeRoom /* So a quick drop counts too */, ondragover: makeRoom, ondrop: save }, tags) : null;
}

// Date, flag, priority, tag, person and who waits, as a row of icons like in Apple Reminders. The page draws the menus itself,
// because one drawn by the browser closes whenever the page is redrawn

function chips(task, edits) {
  const priority = task.priority || "P3", due = L.dueSign(task, today());
  const setDue = (day) => edits.change(task, { due: day }, "Due date saved");
  const setPriority = (value) => edits.change(task, { priority: value, ...(value === "P1" ? { order: L.orderFor("P1", store.state.tasks) } : {}) }, "Priority changed");
  const dates = [...L.quickDays(today()).map(([name, day]) => choice(name, task.due === day, () => setDue(day))), dueField(task, edits), due ? choice("No date", false, () => setDue(null)) : null];
  const priorities = [["P1", "High"], ["P2", "Medium"], ["P3", "Low"]].map(([value, name]) => choice(name, value === priority, () => setPriority(value)));
  const waits = [[null, "Nobody is waiting"], [L.ON_ME, L.ON_ME], [L.ON_THEM, L.ON_THEM]].map(([value, name]) => choice(name, value === (task.waiting || null), () => edits.setWaiting(task, value)));
  return el("div", { className: "chips" },
    menuButton("Due", due ? "Due date" : "Add a date", [lineIcon("Due"), due?.words], dates, { className: "chip" + (due ? " on" : "") }),
    button(lineIcon("Flag"), () => edits.change(task, { flag: !task.flag }, task.flag ? "Flag removed" : "Flagged"), { className: "chip flagged", onmousedown: keepCursor, "data-tip": task.flag ? "Remove flag" : "Flag", "aria-label": "Flag", "aria-pressed": String(task.flag) }),
    menuButton("Priority", MARKS[priority]?.[1] || "Low priority", MARKS[priority]?.[0] || "!", priorities, { className: "chip marks " + priority }),
    button("#", () => startTag(task), { className: "chip marks", "data-tip": "Add a tag", "aria-label": "Add a tag" }),
    menuButton("Person", "Add a person", lineIcon("Waiting on me"), personField(task, edits), { className: "chip" }),
    menuButton("Waiting", task.waiting || "Who is waiting", [lineIcon("I am waiting on"), task.waiting], waits, { className: "chip" + (task.waiting ? " on" : ""), "data-value": task.waiting || "" }));
}

// Adding someone also asks who waits on whom, unless the task says so already

function personField(task, edits) {
  const add = (event) => {
    event.preventDefault();
    const name = (view.drafts.person || "").trim();
    if (!name) return;
    setMenu(task.waiting ? null : "Waiting");
    leaveMenu("Person");
    edits.addPerson(task, name);
  };
  return el("form", { onsubmit: add }, draftInput("person", "Name", "Add a person"));
}

// The # button types a # at the end of the task, where the list of tags opens

function startTag(task) {
  const field = document.getElementById(task.url ? "title" : "draft-" + task.place);
  field.focus();
  field.value = (L.withoutBareTag(field.value).trim() + " #").trim();
  field.setSelectionRange(field.value.length, field.value.length);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

// Saved on leaving the field, because each digit typed is already a date. Nothing is redrawn until then

function dueField(task, edits) {
  const save = ({ target }) => {
    const day = target.value, isWhole = !target.validity.badInput && (!day || day >= "2000");
    if (!drawing && isEdited(target) && isWhole) { remember(target); view.menu = null; edits.change(task, { due: day || null }, "Due date saved"); }
    if (stale) draw();
  };
  return remember(el("input", { id: "due", type: "date", "aria-label": "Another day", value: (task.due || "").slice(0, 10), onblur: save, onkeydown: (event) => { if (event.key === "Enter") event.target.blur(); } }));
}

function notesBox(task) {
  const notes = store.state.notes.get(task.url);
  if (!notes) return el("p", {}, "Loading notes");
  if (!notes.editable) return el("p", {}, notes.text + "\n\nThis note has formatting, so it can't be edited here.");
  return remember(el("textarea", { id: "notes", "aria-label": "Notes", rows: "1", placeholder: "Add a note", value: notes.text, onblur: (event) => { if (!drawing && isEdited(event.target)) store.saveNotes(task, event.target.value); } }));
}

// Lists

function lineIcon(name) {
  const shape = (tag, attributes) => { const node = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };
  const icon = shape("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  icon.append(shape("path", { d: ICONS[name] }));
  return icon;
}

const draftInput = (key, placeholder, label = placeholder) => el("input", { id: "draft-" + key, "data-people": ["person", "swap"].includes(key) ? "whole" : "mention", "aria-label": label, placeholder, autocomplete: "off", value: view.drafts[key] || "", oninput: (event) => { view.drafts[key] = event.target.value; } });

// A new task. Its line cannot be seen until the empty space of a list is clicked: then the hint about names shows, and the i that opens all the options.
// Leaving it saves what was typed, like any other field, so nothing stays behind looking like a task

const chosen = (place) => ({ ...(place === "waiting" ? { lane: null, waiting: L.ON_THEM } : { lane: place }), ...view.options[place] });

function newTask(place) {
  const task = { ...L.EMPTY_TASK, waiting: undefined, ...chosen(place), place };
  const isTagged = L.mentionsIn(view.drafts[place] || "").some((name) => L.matchPeople(name, [...store.state.users.values()]).length);
  return { ...task, waiting: L.waitingFor(task.waiting, task.lane, isTagged || L.peopleOf(task).length > 0) };
}

const choose = ({ place }, fields) => { view.options[place] = { ...view.options[place], ...fields }; draw(); };
const withPerson = (task, person) => L.asPeople([...new Set([...L.peopleOf(task), person])]);
const newEdits = {
  change: choose,
  setWaiting: (task, waiting) => choose(task, { waiting, lane: waiting === L.ON_THEM || task.place === "waiting" ? null : task.place }),
  removePerson: (task, person) => choose(task, L.asPeople(L.peopleOf(task).filter((other) => other !== person))),
  addPerson: async ({ place }, name) => {
    const person = await store.personFor(name);
    if (person) choose({ place }, withPerson(newTask(place), person));
  },
};

const newNote = ({ place }) => el("textarea", { id: "notes", "aria-label": "Notes", rows: "1", placeholder: "Add a note", value: view.options[place]?.note || "", oninput: (event) => { view.options[place] = { ...view.options[place], note: event.target.value }; } });

async function addNew(place, isLeaving = false) {
  const text = L.withoutBareTag(view.drafts[place] || ""), name = (view.drafts.person || "").trim(), options = chosen(place), line = () => document.getElementById("draft-" + place);
  if (!text.trim()) return isLeaving ? draw() : line()?.focus();
  view.drafts[place] = view.drafts.person = "";
  delete view.options[place];
  if (!isLeaving) { view.info = false; view.menu = null; }
  draw();
  if (!isLeaving) line()?.focus();
  const person = name && await store.personFor(name);
  if (person) Object.assign(options, withPerson({ ...L.EMPTY_TASK, ...options }, person));
  const isAdded = (person || !name) && await store.add(text, place, options);
  if (!isAdded) {
    view.drafts[place] = (text + " " + view.drafts[place]).trim();
    view.options[place] = { ...options, ...view.options[place] };
    if (!view.adding && !view.open) view.adding = place;
    if (!person && view.adding === place) { view.drafts.person ||= name; if (name) { view.info = true; view.menu = "Person"; } }
  }
  view.justAdding = view.adding === place;
  draw();
}

function startAdding(place) {
  const left = view.adding;
  if (left === place) return;
  view.adding = place;
  view.justAdding = true;
  view.info = false;
  view.open = view.menu = null;
  if (left) addNew(left, true);
  view.drafts.person = "";
  draw();
}

// The line gives up the cursor first, or the next drawing would put it back and start a new task again

function stopAdding() {
  if (document.activeElement.closest(".new")) document.activeElement.blur();
  const left = view.adding;
  view.adding = null;
  if (left) addNew(left, true);
}

function addLine(place, label) {
  const field = draftInput(place, "New task, @name or #tag", "New task in " + label), keepText = field.oninput;
  field.onfocus = () => startAdding(place);
  field.oninput = (event) => { keepText(event); startAdding(place); if (document.getElementById("menu-Waiting")?.dataset.value !== (newTask(place).waiting || "")) draw(); };
  return el("div", { className: "new", "data-move": "add " + place },
    el("form", { className: "add", onsubmit: (event) => { event.preventDefault(); addNew(place); } }, field, view.adding === place ? infoButton(view.info, toggleInfo, "new task") : null),
    view.adding === place && view.info ? details(newTask(place), newEdits) : null);
}

const block = ({ person, tasks }, lane) => el("div", { className: "block" + (person ? " grouped" : ""), "data-block": "" },
  person ? el("div", { className: "group" + (view.person && view.person !== person ? " faded" : ""), "data-move": lane + " " + person }, face(person, lane), el("b", {}, shortName(person)), el("span", {}, plural(tasks.length))) : null,
  person ? swapField(lane, person, tasks) : null,
  tasks.map((task) => card(task, { grouped: Boolean(person) })));

const heading = (name, count) => el("div", { className: "heading", "data-move": name }, el("h2", {}, lineIcon(name), name), el("span", {}, String(count)), L.LANES.includes(name) ? sortButton(name) : null);

// A search opens every list, so nothing it finds stays hidden. A closed one still says what is late or due

function foldingList(name, count, tasks, props, ...content) {
  const isClosed = view.closed.includes(name) && !view.search;
  const toggle = button([lineIcon(name), name, el("span", {}, String(count)), isClosed ? el("span", { className: "signals" }, L.dueCounts(tasks.filter((task) => !task.leftAt), today()).map(([state, words]) => dueTag(state, words))) : ""], () => toggleList(name), { id: "toggle-" + name.replaceAll(" ", "-"), className: "fold", "data-tip": isClosed ? "Show list" : "Hide list", "aria-expanded": String(!isClosed) });
  return el("section", { "aria-label": name, ...props }, el("div", { className: "heading", "data-move": name }, el("h2", {}, toggle), !isClosed && "data-adds" in props ? sortButton(name) : null), ...(isClosed ? [] : content));
}

// Anywhere in a list counts: the task nearest to the cursor decides where the dragged one goes, and a line shows that place.
// In a list without tasks, or a closed one, the line goes under its heading

function nearestTask({ currentTarget, clientY }) {
  const places = [...currentTarget.querySelectorAll(".task")].map((node) => {
    const { top, bottom } = node.getBoundingClientRect();
    return { node, distance: Math.max(top - clientY, clientY - bottom, 0), isBelow: clientY > (top + bottom) / 2 };
  });
  return places.sort((a, b) => a.distance - b.distance)[0] || {};
}

function markPlace(section, lane, { node, isBelow }) {
  const task = latest(dragged);
  if (!task) return hideLine();
  if (!node) return showLine(section.querySelector(".heading"), true);
  const place = latest(node.task) && L.landing(store.state.tasks, lane, task, latest(node.task), isBelow, sorting(lane));
  const next = place && [...section.querySelectorAll(".task")].find((other) => latest(other.task) === place.task);
  if (next) showLine(place.isWhole ? next.closest("[data-block]") : next, place.isBelow); else hideLine();
}

const dropZone = (lane) => ({
  "data-adds": lane || "waiting",
  ondragover: (event) => { if (!dragged) return; event.preventDefault(); markPlace(event.currentTarget, lane, nearestTask(event)); },
  ondragleave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) hideLine(); },
  ondrop: (event) => { event.preventDefault(); const { node, isBelow } = nearestTask(event); dropOn(lane, node?.task, isBelow); },
});

function laneSection(lane, tasks) {
  const main = lane === "Today", mine = L.inLane(tasks, lane), props = { className: "lane" + (main ? " main" : ""), ...dropZone(lane) };
  const blocks = el("div", { className: "blocks" }, main && !mine.length && !view.search ? el("p", { className: "empty" }, "Nothing on your plate today") : null, L.groupTasks(mine, sorting(lane)).map((group) => block(group, lane)), addLine(lane, lane));
  if (["Later", "Ongoing"].includes(lane)) return foldingList(lane, mine.length, mine, props, blocks);
  return el("section", { "aria-label": lane, ...props }, heading(lane, mine.length), blocks);
}

function personRow(place, { person, tasks, since }) {
  const pick = () => { view.person = view.person === person ? null : person; draw(); };
  const filter = button([el("span", { className: "who" }, shortName(person), el("small", {}, plural(tasks.length))), el("span", { className: "age" }, since ? L.age(since, today()) : "")], pick, { "data-tip": view.person === person ? "Show everyone" : "Show only " + shortName(person), "aria-pressed": String(view.person === person) });
  return [el("div", { className: "person", "data-move": place + " " + person }, face(person, place), filter), swapField(place, person, tasks)];
}

function peopleColumn(tasks) {
  const onMe = L.waitingOnMe(tasks), onThem = L.iWaitOn(tasks, sorting(null));
  return el("aside", { className: "column people", "aria-label": "People" },
    foldingList("I am waiting on", onThem.reduce((sum, row) => sum + row.tasks.length, 0), onThem.flatMap((row) => row.tasks), dropZone(null),
      onThem.map((row) => el("div", { "data-block": "" }, row.person ? personRow("waiting", row) : null, el("div", { className: row.person ? "owed" : "" }, row.tasks.map((task) => card(task, { grouped: true }))))),
      addLine("waiting", "I am waiting on")),
    foldingList("Waiting on me", tasks.filter((task) => task.waiting === L.ON_ME && task.lane !== "Done" && L.peopleOf(task).length).length, [], {}, // Its tasks show their dates in the other lists

      onMe.flatMap((row) => personRow("me", row))));
}

// Checking Slack and Gmail, only when the button is pressed

async function check() {
  if (view.step) return;
  view.checked = "";
  try {
    view.checked = await sweep({ mcp: connectors, ask, state: store.state, onStep: (step) => { view.step = step; draw(); } });
  } catch (error) {
    view.checked = "Check stopped, nothing was saved. " + error.message;
  }
  view.step = null;
  draw();
  update(true);
}

const iconButton = (icon, label, tip, onclick, props = {}) => button(lineIcon(icon), onclick, { className: "icon", "data-tip": tip, "aria-label": label, ...props });

// A button that opens a menu. Choosing something closes it and goes back to the button, or to the line of a new task, where Enter adds it

function setMenu(name) {
  view.menu = name;
  view.drafts.person = "";
  view.namePerson = name === "Person";
  draw();
}

const leaveMenu = (name) => document.getElementById(view.adding ? "draft-" + view.adding : "menu-" + name.replaceAll(" ", "-"))?.focus({ preventScroll: true });

function menuButton(name, label, content, choices, props) {
  const isOpen = view.menu === name;
  return el("div", { className: "menus" },
    button(content, () => setMenu(isOpen ? null : name), { id: "menu-" + name.replaceAll(" ", "-"), "data-tip": isOpen ? null : label, "aria-label": label, "aria-expanded": String(isOpen), ...props }),
    isOpen ? el("div", { className: "menu", role: "group", "aria-label": label }, choices) : null);
}

function choice(label, isChosen, onPick, props = {}) {
  const pick = () => { const name = view.menu; view.menu = null; onPick(); draw(); leaveMenu(name); };
  return button(label, pick, { "aria-pressed": String(isChosen), ...props });
}

// The menu shows each theme in its own colours. The desktop icon stays the same in all of them

function chooseTheme(id) {
  setTheme(id);
  setRain();
  keep("theme", id);
  icon = drawIcon();
}

const themeButton = () => menuButton("Theme", "Change theme", lineIcon("Theme"), THEMES.map(({ id, name }) => choice(name, currentTheme() === id, () => chooseTheme(id), { "data-theme": id })), { className: "icon" });

// Sorting changes how a list is shown, never the order made by hand

function setSort(list, id) {
  view.sorts[list] = id;
  keep("sorted-lists", view.sorts);
}

function sortButton(list) {
  const now = SORT_NAMES[view.sorts[list]] ? view.sorts[list] : "";
  const choices = [["", "My order"], ...Object.entries(SORT_NAMES)].map(([id, name]) => choice(name, id === now, () => setSort(list, id)));
  return el("div", { className: "sort" }, menuButton("Sort " + list, now ? "Sorted by " + SORT_NAMES[now].toLowerCase() : "Sort " + list, lineIcon("Sort"), choices, { className: now ? "on" : null }));
}

const checkButton = () => (view.step ? button(view.step, check, { id: "check", "aria-disabled": "true" }) : iconButton("Check", "Check Slack and Gmail", "Check Slack and Gmail for tasks", check, { id: "check" }));

function suggestionBar([first, ...rest]) {
  if (!first) return null;
  const source = L.safeLink(first.source);
  return el("section", { className: "suggestion", "aria-label": "Suggestions from Claude" },
    el("div", {}, el("small", {}, first.kind + ", " + (rest.length ? "1 of " + (rest.length + 1) + " suggestions" : "last suggestion")),
      el("b", {}, first.title), " ", el("span", {}, first.problem || first.why, " "), source ? el("a", { href: source, target: "_blank", rel: "noopener" }, "Source") : null),
    el("div", { className: "answers" }, button("Dismiss", () => store.answer(false)), first.problem ? null : button(VERBS[first.kind] || "Accept", () => store.answer(true), { className: "yes" })));
}

// Drawing: the whole page is rebuilt, and the field being typed in keeps its text, focus and cursor.
// A focused button or link is found again by its name, counting those before it with the same name

const alike = (node) => [...app.querySelectorAll(node.tagName)].filter((other) => other.ariaLabel === node.ariaLabel && other.textContent === node.textContent);

function draw() {
  if (dragged || draggedName || pressing || composing || document.activeElement?.id === "due") { stale = true; return; }
  stale = false;
  const { state } = store, focused = document.activeElement;
  const kept = focused?.id && app.contains(focused) ? { id: focused.id, value: focused.value, start: focused.selectionStart, end: focused.selectionEnd, typed: focused.matches("input, textarea"), edited: isEdited(focused) } : null;
  const control = !kept && focused?.matches("button, a") && app.contains(focused) ? { node: focused, place: alike(focused).indexOf(focused) } : null;
  const tasks = state.tasks.map(stillShown).filter(matchesSearch), before = placesIn(app), lost = L.unplaced(tasks);
  if (![...L.waitingOnMe(tasks), ...L.iWaitOn(tasks)].some(({ person }) => person === view.person)) view.person = null;
  drawing = true;
  app.replaceChildren(...[
    el("header", {}, el("div", { className: "name" }, el("img", { src: icon, alt: "" }), el("h1", {}, "On my plate"), el("span", {}, new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", ""))),
      el("div", { className: "status" },
        el("label", { className: "search", "data-tip": "Search words, @people or #tags" }, lineIcon("Search"), el("input", { id: "search", type: "search", autocomplete: "off", "data-people": "mention", "aria-label": "Search tasks", placeholder: "Search", value: view.search, oninput: (event) => { view.search = event.target.value; draw(); } })),
        el("span", { role: "status" }, state.status),
        state.loaded ? undoButton() : null, ask && state.loaded ? checkButton() : null, iconButton("Refresh", "Refresh", "Refresh", () => update(true)), themeButton())),
    view.checked ? el("p", { className: "checked", role: "status" }, view.checked) : null,
    suggestionBar(state.suggestions),
    state.loaded ? el("main", {},
      el("div", { className: "column first" }, laneSection("Today", tasks)),
      el("div", { className: "column second" }, laneSection("Next", tasks), laneSection("Later", tasks), laneSection("Ongoing", tasks),
        lost.length ? el("section", { "aria-label": "No list yet" }, heading("No list yet", lost.length), el("div", { className: "blocks" }, lost.map((task) => card(task)))) : null),
      peopleColumn(tasks)) : null,
  ].filter(Boolean));
  const again = kept && document.getElementById(kept.id);
  if (again) {
    again.focus({ preventScroll: true });
    const isDraft = kept.id.startsWith("draft-") || kept.id === "search";
    if (kept.typed && kept.edited && !isDraft && !view.justOpened) again.value = kept.value;
    if (kept.typed && again.type !== "search") again.setSelectionRange(kept.start, kept.end);
  }
  if (control) alike(control.node)[control.place]?.focus({ preventScroll: true });
  const title = view.justOpened && document.getElementById("title");
  if (title) {
    title.focus({ preventScroll: true });
    title.setSelectionRange(title.value.length, title.value.length);
  }
  const swap = view.swap?.justOpened && document.getElementById("draft-swap");
  if (swap) {
    swap.focus({ preventScroll: true });
    swap.select();
    swap.dispatchEvent(new Event("input", { bubbles: true })); // Opens the list of people
    view.swap.justOpened = false;
  }
  view.justOpened = false;
  if (view.namePerson) document.getElementById("draft-person")?.focus({ preventScroll: true });
  view.namePerson = false;
  const menu = app.querySelector(".menu"), over = menu ? menu.getBoundingClientRect().right - document.documentElement.clientWidth + 8 : 0;
  if (over > 0) menu.style.marginLeft = -over + "px";
  if (view.justAdding) (app.querySelector(".new .details") || app.querySelector(".new:has(.info)"))?.scrollIntoView({ block: "nearest", behavior: isStill() ? "auto" : "smooth" });
  view.justAdding = false;
  if (view.arrived?.isNew) app.querySelector(".arrived")?.scrollIntoView({ block: "nearest", behavior: isStill() ? "auto" : "smooth" });
  glideFrom(before, app, view.arrived?.isNew ? view.arrived.url : null);
  if (view.arrived) view.arrived.isNew = false;
  if (state.loaded) keepFinished();
  drawing = false;
  placeList();
}

// Written only when it changed here, so a second open window does not lose what this one remembers

let keptFinished = "";
function keepFinished() {
  const finished = store.finished(), text = JSON.stringify(finished);
  if (text !== keptFinished) keep("finished-tasks", finished);
  keptFinished = text;
}

// A redraw between press and release would lose the click, so it waits

addEventListener("pointerdown", (event) => { pressing = true; pressedOutside = !event.target.closest(".task, .new, #people-list"); pressedOffMenu = !event.target.closest(".menus, #people-list"); wasBusy = Boolean(view.open || view.adding || view.menu || document.activeElement?.matches("input, textarea")); }, true);
for (const name of ["pointerup", "pointercancel"]) addEventListener(name, () => setTimeout(() => { pressing = false; if (stale) draw(); }, 60), true);

// So does one in the middle of an accented letter

addEventListener("compositionstart", () => { composing = true; });
addEventListener("compositionend", () => { composing = false; if (stale) draw(); });

// A press on the empty space of a list starts a new task there. While something is open, it only closes that

addEventListener("click", ({ target }) => {
  if (pressedOutside) { closeTask(); stopAdding(); }
  if (pressedOffMenu && view.menu) setMenu(null);
  if (pressedOutside && !wasBusy && !target.closest("button, a, label, .heading, .group, .person")) document.getElementById("draft-" + target.closest("[data-adds]")?.dataset.adds)?.focus();
  pressedOutside = pressedOffMenu = false;
});

addEventListener("keydown", (event) => {
  if (event.key === "Escape" && view.menu) { if (document.activeElement.closest(".menu")) document.activeElement.blur(); return setMenu(null); }
  if (event.key === "Escape") { closeTask(); stopAdding(); }
  if (!store || event.altKey || event.target.closest?.("input, textarea")) return;
  if ((event.metaKey || event.ctrlKey) && event.key === "z" && !event.shiftKey) { event.preventDefault(); undo(); }
  if (event.metaKey || event.ctrlKey) return;
  const open = store.state.tasks.find(isOpened);
  if (event.key === "n") { event.preventDefault(); document.getElementById("draft-Today")?.focus(); }
  if (event.key === "/") { event.preventDefault(); document.getElementById("search")?.focus(); }
  if (event.key === "e" && open) finish(open);
});

const update = (again) => store.refresh(again).then(() => Promise.all([store.loadPhotos(again), store.loadAllNotes(again)]));

async function start(saved) {
  Object.assign(view.drafts, saved?.drafts);
  Object.assign(view.options, saved?.options);
  view.adding = [...L.LANES, "waiting"].find((place) => view.drafts[place]?.trim()) || null;
  app.textContent = "Loading";
  const mcp = window.claude ? await window.claude.use("mcp") : null;
  if (!mcp) { app.textContent = "This page can't reach Notion here. Open it in Claude while signed in. Your tasks are safe in Notion."; return; }
  connectors = mcp;
  store = createStore(mcp, draw, recall("finished-tasks"));
  startTips();
  const onTasks = () => [...new Set(store.state.tasks.flatMap(L.peopleOf))].map((id) => store.state.users.get(id) || { id, name: fullName(id) }); // A search offers only people it can find
  startTagging({ offer: (typed, sign, id) => (sign === "#" ? L.offerTags(typed, store.state.tasks).slice(0, 6) : id === "search" ? L.offerPeople(typed, onTasks()).slice(0, 6) : store.offerPeople(typed)), onPick: (user) => store.state.users.set(user.id, user) });
  window.claude.use("sample").then((sample) => { ask = sample; draw(); });
  draw();
  update(true);
  setInterval(() => { if (!document.hidden) update(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) update(true); });
}

window.claude?.hot?.snapshot?.(() => ({ drafts: view.drafts, options: view.options }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data);

// The icon, in the header and when installed as a desktop app: a plate with one thing on it, between a fork and a knife

function drawIcon(paint = (name) => (name === "ground" ? "transparent" : colour(name))) {
  const canvas = el("canvas", { width: 256, height: 256 }), pen = canvas.getContext("2d");
  const shape = (colour, x, y, width, height, radius) => { pen.fillStyle = colour; pen.beginPath(); pen.roundRect(x, y, width, height, radius); pen.fill(); };
  const disc = (colour, radius) => shape(colour, 128 - radius, 128 - radius, radius * 2, radius * 2, radius);
  const ink = paint("ink");
  shape(paint("ground"), 20, 20, 216, 216, 48);
  disc(paint("rim"), 58);
  disc(paint("card"), 51);
  disc(paint("line"), 38);
  disc(paint("card"), 34);
  disc(paint("must"), 20);
  for (const x of [35, 45, 55]) shape(ink, x, 72, 5, 36, 2.5);
  shape(ink, 35, 98, 25, 14, 7);
  shape(ink, 43, 104, 9, 80, 4.5);
  shape(ink, 200, 72, 17, 62, [4, 14, 4, 4]);
  shape(ink, 200, 122, 9, 62, 4.5);
  return canvas.toDataURL("image/png");
}

window.claude?.use("desktop").then((desktop) => desktop?.app?.dock.setIcon(drawIcon((name) => ({ ink: "#1d1d1b", rim: "#1d1d1b", ground: "#fafaf8", card: "#ffffff", line: "#dcdcd6", must: "#d3381c" })[name]))).catch(console.error);
