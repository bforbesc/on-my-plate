// The dashboard's rules, with no page or Notion calls in them.

export const LANES = ["Today", "Next", "Later", "Ongoing"];
export const ON_ME = "They wait on me";
export const ON_THEM = "I wait on them";

const COLUMNS = {
  title: "Task", lane: "Lane", priority: "Priority", waiting: "Waiting", people: "People", other: "Other people",
  due: "date:Due:start", waitingSince: "date:Waiting since:start", todaySince: "date:Today since:start",
  doneOn: "date:Done on:start", order: "Order", source: "Source", key: "Suggestion key",
};
const MARKDOWN_FIELDS = ["title", "other"];

export const EMPTY_TASK = {
  url: null, title: "", lane: null, priority: null, waiting: null, people: [], other: "",
  due: null, waitingSince: null, todaySince: null, doneOn: null, order: 0, source: "", key: "",
};

// Text to and from Notion markdown

const URL_PART = /(https?:\/\/[^\s<>]+)/;
const CHECKBOX = /^(\s*- )\\\[([ x])\\\]/gm;

export function toMarkdown(text) {
  const escaped = text.split(URL_PART).map((part, i) => (i % 2 ? part : part.replace(/[\\*~`$[\]<>{}|^_]/g, "\\$&"))).join("");
  return escaped.replace(CHECKBOX, "$1[$2]");
}

const simplify = (markdown) => markdown
  .replace(/<br\s*\/?>/g, "\n")
  .replace(/<mention url="([^"]+)"[^>]*>[^<]*<\/mention>/g, "$1")
  .replace(/\[(https?:\/\/[^\]]+)\]\(([^)]+)\)/g, (link, label, url) => (label.replace(/\\/g, "") === url ? url : link));

export const fromMarkdown = (markdown) => simplify(markdown).replace(/\\([^A-Za-z0-9\s])/g, "$1");

export function readNotes(pageText) {
  const found = pageText.match(/<content>\n?([\s\S]*)\n<\/content>/);
  const body = found ? found[1] : "";
  const leftover = simplify(body).replace(/\\[^A-Za-z0-9\s]/g, "").replace(/^\s*- \[[ x]\]/gm, "").split(URL_PART).filter((_, i) => i % 2 === 0).join("");
  return { text: fromMarkdown(body), editable: !/[*~`$<[_{]/.test(leftover) };
}

// What shows under a task: the words and links of its note, without formatting marks. Google files are left out, as they show by name

export function notePreview({ text, editable }) {
  const plain = editable ? text : text.replace(/<[^>]*>/g, "").replace(/\[([^\]]*)\]\((https?:[^)]+)\)/g, "$1 $2").replace(/\*\*|~~|^#+ /gm, "");
  const kept = plain.split(URL_PART).filter((part) => !googleFile(part)).join("").replace(/\s*\n\s*/g, "\n").trim();
  return kept.split(URL_PART).filter(Boolean).map((part) => (safeLink(part) ? { link: part } : { text: part }));
}

// The photo page: a heading with a name, then that person's photo

export function readPhotos(pageText) {
  const sections = pageText.split(/^#+ /m).slice(1);
  const photos = sections.map((section) => [fromMarkdown(section.split("\n")[0]).trim(), section.match(/<image [^>]*source="(notion-file-block:[^"]+)"/)?.[1]]);
  return photos.filter(([, file]) => file);
}

// The icon of someone's People Directory page: a picture uploaded there, as a reference that Notion lets this page read, or one kept by Slack

export const isPageOf = (id, pageText) => pageText.match(/"Notion User":\[([^\]]*)\]/)?.[1].includes("user://" + id) || false;
const ownTag = (pageText) => pageText.match(/<page [^>]*>/)?.[0] || "";

export function pictureOf(pageText, space) {
  const [, page, file, name] = ownTag(pageText).match(/url="[^"]*\/([0-9a-f]{32})".* icon="(?:https:\/\/[^"]*\/secure\.notion-static\.com\/|attachment:)([^/":]+)[/:]([^"]+)"/) || [];
  return page ? "notion-file-block://" + page.replace(/(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-") + "/" + file + "?space_id=" + space + "&name=" + name : null;
}

export const slackPictureOf = (pageText) => ownTag(pageText).match(/ icon="(https:\/\/avatars\.slack-edge\.com\/[^"]+)"/)?.[1] || null;

// Notion rows

const parseList = (text) => JSON.parse(text || "[]");

export function fromRow(row) {
  const task = { ...EMPTY_TASK, url: row.url };
  for (const [field, column] of Object.entries(COLUMNS)) if (row[column] != null) task[field] = row[column];
  for (const field of MARKDOWN_FIELDS) task[field] = fromMarkdown(task[field]);
  task.people = parseList(row.People).map((url) => url.replace("user://", ""));
  return task;
}

export function toProperties(changes) {
  return Object.fromEntries(Object.entries(changes).map(([field, value]) => {
    if (!COLUMNS[field]) throw new Error("Unknown field: " + field);
    if (field === "source") return [COLUMNS.source, value || null];
    return [COLUMNS[field], MARKDOWN_FIELDS.includes(field) ? toMarkdown(value) : value];
  }));
}

// Suggestions

export function suggestedChange(row) {
  let values;
  try {
    values = JSON.parse(fromMarkdown(row["Proposed values"] || "{}"));
  } catch {
    throw new Error("The proposed values could not be read");
  }
  toProperties(values);
  return values;
}

export const fromSuggestion = (row) => ({
  url: row.url, id: row.url.split("/").pop(), kind: row.Kind, title: fromMarkdown(row.Suggestion), why: fromMarkdown(row.Why || ""),
  source: row.Source, about: parseList(row["About task"])[0] || null, values: suggestedChange(row),
});

const urgency = ({ values }) => (values.priority || "P4") + (values.due || "9");
export const bySuggestedUrgency = (a, b) => urgency(a).localeCompare(urgency(b));

// Dates, always as local YYYY-MM-DD

export const localDate = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
const toDate = (day) => new Date(day.slice(0, 10) + "T12:00:00");
const addDays = (day, n) => { const date = toDate(day); date.setDate(date.getDate() + n); return localDate(date); };
const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / 86400000);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (day) => { const date = toDate(day); return WEEKDAYS[date.getDay()] + " " + date.getDate() + " " + MONTHS[date.getMonth()]; };

export function age(since, today) {
  const days = daysBetween(since, today);
  return days < 1 ? "today" : days === 1 ? "1 day" : days + " days";
}

export function subtitle(task, today) {
  const parts = [];
  if (task.due) parts.push(task.due.slice(0, 10) === today ? "Due today" : (task.due < today ? "Was due " : "Due ") + shortDate(task.due));
  const day = task.lane === "Today" && task.todaySince ? daysBetween(task.todaySince, today) + 1 : 1;
  if (day > 1) parts.push((parts.length ? "day " : "Day ") + day);
  return parts.join(", ");
}

// Typing a new task

function readDay(word, today) {
  const text = word.toLowerCase();
  if (text === "today") return today;
  if (text === "tomorrow") return addDays(today, 1);
  const weekday = WEEKDAYS.findIndex((name) => text === name.toLowerCase());
  return weekday < 0 ? null : addDays(today, ((weekday - toDate(today).getDay() + 6) % 7) + 1);
}

const wordsOf = (text) => text.trim().split(/\s+/);
const nameIn = (word) => word.match(/^@([^\s,.;:!?]\S*?)[,.;:!?]*$/)?.[1];
export const mentionsIn = (text) => wordsOf(text).map(nameIn).filter(Boolean);
export const withoutMentions = (text, names) => wordsOf(text).filter((word) => !names.includes(nameIn(word))).join(" ");

export function parseNewTask(text, today) {
  const words = wordsOf(text);
  let priority = null, due = null;
  while (words.length) {
    const last = words.at(-1), day = readDay(last, today);
    if (!priority && /^p[123]$/i.test(last)) priority = last.toUpperCase();
    else if (!due && day) due = day;
    else break;
    words.pop();
  }
  return { title: words.join(" "), priority: priority || "P3", due };
}

const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export const handle = (user) => user.name.trim().replace(/\s+/g, ".");

export function matchPeople(mention, users) {
  const wanted = plain(mention);
  const exact = users.filter((user) => wanted.includes(".") && [plain(handle(user)), plain(user.email || "").split("@")[0]].includes(wanted));
  return exact.length ? exact : users.filter((user) => plain(user.name).split(" ")[0] === wanted);
}

export function mentionAt(text, cursor) {
  const typed = text.slice(0, cursor).match(/(?:^|\s)@([^\s@]*)$/)?.[1];
  return typed === undefined ? null : { start: cursor - typed.length - 1, typed };
}

export function offerPeople(typed, users) {
  const wanted = plain(typed), words = wanted.replaceAll(".", " "), isFirstName = (user) => plain(user.name).startsWith(words);
  const fitting = users.filter((user) => (" " + plain(user.name)).includes(" " + words) || plain(user.email || "").startsWith(wanted));
  return fitting.sort((a, b) => isFirstName(b) - isFirstName(a));
}

// Lists and groups

export const NAMED = "name:";
export const peopleOf = (task) => [...task.people, ...task.other.split(",").map((name) => name.trim()).filter(Boolean).map((name) => NAMED + name)];
export const byUrgency = (a, b) => (a.priority || "P4").localeCompare(b.priority || "P4") || a.order - b.order;
export const inLane = (tasks, lane) => tasks.filter((task) => task.lane === lane).sort(byUrgency);
export const unplaced = (tasks) => tasks.filter((task) => !task.lane && task.waiting !== ON_THEM).sort(byUrgency);

export function groupTasks(tasks) {
  const sorted = [...tasks].sort(byUrgency), blocks = [], groups = new Map();
  for (const task of sorted) {
    const person = peopleOf(task)[0] || null;
    const mates = person ? sorted.filter((other) => peopleOf(other)[0] === person) : [];
    if (mates.length < 2) blocks.push({ person: null, tasks: [task] });
    else if (!groups.has(person)) { groups.set(person, true); blocks.push({ person, tasks: mates }); }
  }
  return blocks;
}

const oldest = (tasks) => tasks.map((task) => task.waitingSince).filter(Boolean).sort()[0] || null;

export function waitingOnMe(tasks) {
  const waiting = tasks.filter((task) => task.waiting === ON_ME && task.lane !== "Done");
  return [...new Set(waiting.flatMap(peopleOf))].map((person) => {
    const theirs = waiting.filter((task) => peopleOf(task).includes(person));
    return { person, tasks: theirs, since: oldest(theirs) };
  }).sort((a, b) => (a.since || "9").localeCompare(b.since || "9"));
}

export function iWaitOn(tasks) {
  const waiting = tasks.filter((task) => task.waiting === ON_THEM && !task.lane).sort(byUrgency);
  return [...new Set(waiting.map((task) => peopleOf(task)[0] || null))].map((person) => {
    const theirs = waiting.filter((task) => (peopleOf(task)[0] || null) === person);
    return { person, tasks: theirs, since: oldest(theirs) };
  });
}

// Moving

export function moveTo(lane, today) {
  if (lane === "Done") return { lane, doneOn: today };
  return { lane, todaySince: lane === "Today" ? today : null, doneOn: null };
}

export const nextOrder = (tasks) => Math.max(0, ...tasks.map((task) => task.order)) + 1;

export function orderBefore(laneTasks, target, dragged) {
  const others = laneTasks.filter((task) => task !== dragged);
  if (!target || target.priority !== dragged.priority) return nextOrder(laneTasks);
  const peers = others.filter((task) => task.priority === target.priority).sort(byUrgency);
  const before = peers[peers.indexOf(target) - 1];
  return before ? (before.order + target.order) / 2 : target.order - 1;
}

export const safeLink = (url) => (/^https:\/\//.test(url || "") ? url : null);

// Links to Google files

const KINDS = { "docs.google.com/document": "Doc", "docs.google.com/spreadsheets": "Sheet", "docs.google.com/presentation": "Slides", "docs.google.com/forms": "Form", "drive.google.com/file": "File", "drive.google.com/open": "File", "drive.google.com/drive": "Folder" };

export function googleFile(url) {
  const [, place, rest] = (url || "").match(/^https:\/\/((?:docs|drive)\.google\.com\/\w+)(.*)/) || [];
  const id = rest?.match(/(?:\/d\/|\/folders\/|[?&]id=)([\w-]{20,})/)?.[1];
  return KINDS[place] && id ? { id, kind: KINDS[place] } : null;
}

export const linksIn = (text) => text.match(/https:\/\/[^\s<>]+/g) || [];

export const withoutLink = (text, link) => text.replace(/[ \t]*(https:\/\/[^\s<>]+)/g, (found, url) => (url === link ? "" : found));

export function takeLink(text) {
  const link = linksIn(text)[0] || null;
  return { text: link ? text.replace(link, "").replace(/\s+/g, " ").trim() : text, link };
}
