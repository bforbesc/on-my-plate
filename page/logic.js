// The dashboard's rules, with no page or Notion calls in them.

export const LANES = ["Today", "Next", "Later", "Ongoing"];
export const ON_ME = "They wait on me";
export const ON_THEM = "I wait on them";

const COLUMNS = {
  title: "Task", lane: "Lane", priority: "Priority", waiting: "Waiting", people: "People", other: "Other people",
  due: "date:Due:start", waitingSince: "date:Waiting since:start", todaySince: "date:Today since:start",
  doneOn: "date:Done on:start", order: "Order", source: "Source", key: "Suggestion key", flag: "Flag",
};
const MARKDOWN_FIELDS = ["title", "other"];

export const EMPTY_TASK = {
  url: null, title: "", lane: null, priority: null, waiting: null, people: [], other: "",
  due: null, waitingSince: null, todaySince: null, doneOn: null, order: 0, source: "", key: "", flag: false,
};

// Text to and from Notion markdown

const URL_PART = /(https?:\/\/[^\s<>]+)/;
const CHECKBOX = /^(\s*- )\\\[([ x])\\\]/gm;

export function toMarkdown(text) {
  const escaped = text.split(URL_PART).map((part, i) => (i % 2 ? part : part.replace(/[\\*~`$[\]<>{}|^_]/g, "\\$&"))).join("");
  return escaped.replace(CHECKBOX, "$1[$2]");
}

// The Slack app copies links in a form only it can open. A reply is always later than the message its thread began with

export const webLinks = (text) => text.replace(/slackMessage:\/\/([\w-]+\.slack\.com)\/(\w+)\/(\d{10}\.\d{6})\/(\d{10}\.\d{6})/gi, (link, site, channel, ...times) => {
  const [thread, message] = times.slice(0, 2).sort();
  return "https://" + site + "/archives/" + channel + "/p" + message.replace(".", "") + (thread === message ? "" : "?thread_ts=" + thread + "&cid=" + channel);
});

const simplify = (markdown) => webLinks(markdown)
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

// What shows under a task: the words of its note, without formatting marks. Links are left out, as they show by name

export function notePreview({ text, editable }) {
  const plain = editable ? text : text.replace(/<[^>]*>/g, "").replace(/\[([^\]]*)\]\((https?:[^)]+)\)/g, "$1 $2").replace(/\*\*|~~|^#+ /gm, "");
  return plain.split(URL_PART).filter((part) => !safeLink(part)).join("").replace(/\s*\n\s*/g, "\n").trim();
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
  task.flag = row.Flag === "__YES__";
  task.people = parseList(row.People).map((url) => url.replace("user://", ""));
  return task;
}

export function toProperties(changes) {
  return Object.fromEntries(Object.entries(changes).map(([field, value]) => {
    if (!COLUMNS[field]) throw new Error("Unknown field: " + field);
    if (field === "source") return [COLUMNS.source, value || null];
    if (field === "flag") return [COLUMNS.flag, value ? "__YES__" : "__NO__"];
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

// How a due date shows: late, today, soon (the next three days), or further away without a colour

const SOON = 3;

export function dueSign({ due }, today) {
  if (!due) return null;
  const days = daysBetween(today, due);
  const near = { "-1": "yesterday", 0: "today", 1: "tomorrow" }[days];
  return { state: days < 0 ? "late" : days === 0 ? "today" : days <= SOON ? "soon" : "", words: (days < 0 ? "Was due " : "Due ") + (near || shortDate(due)) };
}

export function dueCounts(tasks, today) {
  const states = tasks.map((task) => dueSign(task, today)?.state);
  return ["late", "today", "soon"].map((state) => [state, states.filter((other) => other === state).length])
    .filter(([, count]) => count).map(([state, count]) => [state, count + " " + state]);
}

export function subtitle(task, today) {
  const day = task.lane === "Today" && task.todaySince ? daysBetween(task.todaySince, today) + 1 : 1;
  return day > 1 ? "Day " + day : "";
}

export const quickDays = (today) => [["Today", today], ["Tomorrow", addDays(today, 1)], ["Next week", readDay("mon", today)]];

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

// A tag is a # and a word that starts with a letter, so "order #2" has none. It stays in the text, like in Apple Notes

const TAG = /(?<!\S)#\p{L}[\p{L}\p{M}\p{N}_-]*/gu;
export const tagsIn = (text) => text.match(TAG) || [];
export const withoutBareTag = (text) => text.replace(/(^|\s+)#\s*$/, "");
export const splitTags = (text) => text.split(new RegExp("(" + TAG.source + ")", "u"));

export function parseNewTask(text, today) {
  const words = wordsOf(text), tags = [];
  let priority = null, due = null;
  while (words.length) {
    const last = words.at(-1), day = readDay(last, today);
    if (!priority && /^p[123]$/i.test(last)) priority = last.toUpperCase();
    else if (!due && day) due = day;
    else if (tagsIn(last).length) tags.unshift(last);
    else break;
    words.pop();
  }
  return { title: [...words, ...tags].join(" "), priority, due };
}

const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export const handle = (user) => user.name.trim().replace(/\s+/g, ".");

export function matchPeople(mention, users) {
  const wanted = plain(mention);
  const exact = users.filter((user) => wanted.includes(".") && [plain(handle(user)), plain(user.email || "").split("@")[0]].includes(wanted));
  return exact.length ? exact : users.filter((user) => plain(user.name).split(" ")[0] === wanted);
}

export function mentionAt(text, cursor) {
  const [, sign, typed] = text.slice(0, cursor).match(/(?:^|\s)([@#])([^\s@#]*)$/) || [];
  return sign ? { start: cursor - typed.length - 1, typed, sign } : null;
}

export function offerPeople(typed, users) {
  const wanted = plain(typed), words = wanted.replaceAll(".", " "), isFirstName = (user) => plain(user.name).startsWith(words);
  const fitting = users.filter((user) => (" " + plain(user.name)).includes(" " + words) || plain(user.email || "").startsWith(wanted));
  return fitting.sort((a, b) => isFirstName(b) - isFirstName(a));
}

export function offerTags(typed, tasks) {
  const names = tasks.flatMap(({ title }) => tagsIn(title)).map((tag) => tag.slice(1)), wanted = plain(typed);
  const unique = [...new Map(names.map((name) => [plain(name), name]))].sort(([a], [b]) => a.localeCompare(b));
  return unique.filter(([name]) => name.startsWith(wanted) && name !== wanted).map(([name]) => ({ name }));
}

// Searching. @ana looks at people and #cou at tags, both from their first letters. Everything else is looked for as it is typed.
// A lone @ or # is someone still typing, so it hides nothing

export function isFound(search, title, names) {
  const words = wordsOf(plain(search)).filter((word) => !["@", "#"].includes(word)), text = plain(title), begins = (word) => (" " + text).includes(" " + word);
  const isPerson = (word) => begins(word) || names.some((name) => (" " + plain(name)).includes(" " + word.slice(1).replaceAll(".", " ")));
  const rest = words.filter((word) => !/^[@#]/.test(word)).join(" ");
  return words.every((word) => (word[0] === "@" ? isPerson(word) : word[0] !== "#" || begins(word))) && [text, ...names.map(plain)].join(" ").includes(rest);
}

// Lists and groups

export const NAMED = "name:";

// The first person on a task is the main one. Notion keeps its people and other names apart, so when a name comes before
// one of its people, an @ among the names holds that person's place: "Acme, @" is Acme and then someone in Notion

export function peopleOf({ people, other }) {
  const names = other.split(",").map((name) => name.trim()).filter(Boolean), left = [...people];
  if (!names.includes("@")) return [...people, ...names.map((name) => NAMED + name)];
  return [...names.map((name) => (name === "@" ? left.shift() : NAMED + name)).filter(Boolean), ...left];
}

export function asPeople(everyone) {
  const people = everyone.filter((id) => !id.startsWith(NAMED)), places = everyone.map((id) => (id.startsWith(NAMED) ? id.slice(NAMED.length) : "@"));
  const names = places.filter((name) => name !== "@"), isUsual = places.slice(0, people.length).every((name) => name === "@");
  return { people, other: (isUsual ? names : places).join(", ") };
}

const byOrder = (a, b) => a.order - b.order;
const lastWithout = (keyOf) => (a, b) => { const [one, other] = [keyOf(a), keyOf(b)]; return !one - !other || (one || "").localeCompare(other || "") || byOrder(a, b); };
export const SORTS = { due: lastWithout((task) => task.due), tag: lastWithout((task) => plain(tagsIn(task.title)[0] || "")) };
export const inLane = (tasks, lane, by = byOrder) => tasks.filter((task) => task.lane === lane).sort(by);
export const unplaced = (tasks, by = byOrder) => tasks.filter((task) => !task.lane && task.waiting !== ON_THEM).sort(by);

export function groupTasks(tasks, by = byOrder) {
  const sorted = [...tasks].sort(by), blocks = [], groups = new Map();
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

export function iWaitOn(tasks, by = byOrder) {
  const waiting = tasks.filter((task) => task.waiting === ON_THEM && !task.lane).sort(by);
  return [...new Set(waiting.map((task) => peopleOf(task)[0] || null))].map((person) => {
    const theirs = waiting.filter((task) => (peopleOf(task)[0] || null) === person);
    return { person, tasks: theirs, since: oldest(theirs) };
  });
}

// Who waits on a new task. Until that is chosen, people on it wait on me, and without a list it is something I wait for

export const waitingFor = (chosen, lane, hasPeople) => (chosen !== undefined ? chosen : !lane ? ON_THEM : hasPeople ? ON_ME : null);

// Moving. What I wait for leaves its list, until it is put in one by hand

export const waitOn = (task, waiting, today) => ({ waiting, waitingSince: waiting && today, ...(waiting === ON_THEM && task.lane ? moveTo(null, today) : {}) });

export function moveTo(lane, today) {
  if (lane === "Done") return { lane, doneOn: today };
  return { lane, todaySince: lane === "Today" ? today : null, doneOn: null };
}

// A new task goes to the bottom, and one with high priority to the top. From there the order is made by hand

export function orderFor(priority, tasks) {
  const orders = tasks.map((task) => task.order);
  return priority === "P1" ? Math.min(1, ...orders) - 1 : Math.max(0, ...orders) + 1;
}

// Where a task ends up when dropped above or below another. Tasks shown under one person move together,
// and a task of someone else goes before or after them, never in between. Places are those on screen, also in a sorted list

const shownIn = (lane, by) => (all) => (lane ? groupTasks(inLane(all, lane), by) : iWaitOn(all, by)).map((block) => block.tasks);

function arrange(tasks, lane, dragged, target, isBelow, by) {
  const show = shownIn(lane, by), isHere = show(tasks).some((block) => block.includes(dragged));
  const blocks = show(isHere ? tasks : tasks.filter((task) => task !== dragged));
  const home = blocks.find((block) => block.includes(dragged)), goal = blocks.find((block) => block.includes(target));
  if (!goal) return null;

  const joins = goal === home || (goal.length > 1 && peopleOf(goal[0])[0] === peopleOf(dragged)[0]);
  const moving = joins || !home ? [isHere ? dragged : { ...dragged, lane, waiting: lane ? dragged.waiting : ON_THEM }] : home;
  const rest = goal.filter((task) => !moving.includes(task)), place = rest.indexOf(target) + (isBelow ? 1 : 0);
  const insert = joins ? place : place > rest.length / 2 ? rest.length : 0;
  const filled = [...rest.slice(0, insert), ...moving, ...rest.slice(insert)];
  const wanted = blocks.filter((block) => block !== home || block === goal).flatMap((block) => (block === goal ? filled : block));
  const isSame = isHere && blocks.flat().every((task, i) => task === wanted[i]);
  return { isHere, isSame, moving, wanted, joins, rest, insert };
}

// The task the drop line goes next to, or its whole block when it lands outside a person's group. Nothing when dropping changes nothing

export function landing(tasks, lane, dragged, target, isBelow, by) {
  const place = arrange(tasks, lane, dragged, target, isBelow, by);
  if (!place || place.isSame) return null;
  const { joins, rest, insert } = place;
  if (!joins) return { task: target, isBelow: insert > 0, isWhole: true };
  return rest[insert] ? { task: rest[insert], isBelow: false, isWhole: false } : { task: rest.at(-1), isBelow: true, isWhole: false };
}

// Which tasks get a new order. Mostly that is only what was dragged. When there is no room between its neighbours,
// or the list was sorted, the whole list is numbered again as it is on screen

export function reorder(tasks, lane, dragged, target, isBelow, by) {
  const place = arrange(tasks, lane, dragged, target, isBelow, by), show = shownIn(lane);
  if (!place) return [[dragged, { order: orderFor(null, tasks) }]];
  if (place.isSame) return [];
  const { isHere, moving, wanted } = place;
  const first = wanted.indexOf(moving[0]), before = wanted[first - 1], after = wanted[first + moving.length];
  const start = before ? before.order : after ? after.order - moving.length - 1 : 0, step = after ? (after.order - start) / (moving.length + 1) : 1;
  const spaced = new Map(moving.map((task, i) => [task, start + step * (i + 1)])), numbered = new Map(wanted.map((task, i) => [task, i + 1]));
  const isShownAs = (orders) => {
    const copies = new Map(wanted.map((task) => [{ ...task, order: orders.get(task) ?? task.order }, task]));
    return show([...copies.keys()]).flat().every((copy, i) => copies.get(copy) === wanted[i]);
  };
  const orders = !by && step > 0 && isShownAs(spaced) ? spaced : numbered;
  return [...orders].map(([task, order]) => [isHere || task !== moving[0] ? task : dragged, { order }]).filter(([task, { order }]) => task.order !== order);
}

export const safeLink = (url) => (/^https:\/\//.test(url || "") ? url : null);

// What a link leads to. With an id, its real name can be asked for. Until then, or without one, it is named from its address

const KINDS = { "docs.google.com/document": "Doc", "docs.google.com/spreadsheets": "Sheet", "docs.google.com/presentation": "Slides", "docs.google.com/forms": "Form", "drive.google.com/file": "File", "drive.google.com/open": "File", "drive.google.com/drive": "Folder" };

function googleFile(url) {
  const [, place, rest] = (url || "").match(/^https:\/\/((?:docs|drive)\.google\.com\/\w+)(.*)/) || [];
  const id = rest?.match(/(?:\/d\/|\/folders\/|[?&]id=)([\w-]{20,})/)?.[1];
  return KINDS[place] && id ? { app: "Google", id, kind: KINDS[place] } : null;
}

function notionPage(url) {
  const [, name, id] = (url || "").match(/^https:\/\/(?:(?:www|app)\.)?notion\.(?:com|so)\/(?:[^?#]*\/)?(?:([\w-]+)-)?([0-9a-f]{32})(?=[?#]|$)/) || [];
  return id ? { app: "Notion", id, kind: "Page", name: name?.replaceAll("-", " ") } : null;
}

function slackMessage(url) {
  const [, channel, seconds, rest] = (url || "").match(/^https:\/\/[\w-]+\.slack\.com\/archives\/(\w+)\/p(\d{10})(\d{6})(?=[?#]|$)/) || [];
  return channel ? { app: "Slack", id: channel + " " + seconds + "." + rest, kind: "message" } : null;
}

// Gmail writes a thread's number in the address, and asks for the same number in base 16

function gmailThread(url) {
  const [, number] = (url || "").match(/^https:\/\/mail\.google\.com\/.*[#/]thread-f:(\d+)/) || [];
  return number ? { app: "Gmail", id: BigInt(number).toString(16), kind: "email" } : null;
}

const SITES = [
  ["Claude", /^(.+\.)?claude\.(ai|com)$/],
  ["Anthropic", /^(.+\.)?anthropic\.com$|^anthropic(-[a-z]+)*\.skilljar\.com$/],
  ["AWS", /^(.+\.)?(aws\.amazon\.com|skillbuilder\.aws)$/],
  ["Slack", /\.slack\.com$/],
  ["Gmail", /^mail\.google\.com$/],
];
const NO_NAME = /^(home|index|mail)?(\.\w+)?$/;
const WORDS = /^(?=.*[a-z]{2})([a-z]{1,20}\d{0,2}|\d{1,4})([-_]([a-z]{1,20}\d{0,2}|\d{1,4}))*$/i;

function webPage(url) {
  const [, host, path] = (url || "").match(/^https:\/\/(?:www\.)?([^/?#]+)([^?#]*)/) || [];
  if (!host) return null;
  const site = SITES.find(([, hosts]) => hosts.test(host))?.[0];
  const last = path.split("/").filter((part) => !NO_NAME.test(part)).at(-1)?.replace(/\.\w+$/, "");
  const words = WORDS.test(last || "") ? last[0].toUpperCase() + last.slice(1).replace(/[-_]/g, " ") : null;
  return { app: site || host, kind: site === "Claude" ? path.match(/^\/(chat|project|artifact|code)/)?.[1] : null, name: words && !site ? words + " · " + host : words };
}

export const linkedFile = (url) => googleFile(url) || notionPage(url) || slackMessage(url) || gmailThread(url) || webPage(url);

export const linksIn = (text) => text.match(/https:\/\/[^\s<>"]+/g) || [];

export const withoutLink = (text, link) => text.replace(/[ \t]*(https:\/\/[^\s<>]+)/g, (found, url) => (url === link ? "" : found));

export function takeLink(typed) {
  const text = webLinks(typed), link = linksIn(text)[0] || null;
  return { text: link ? text.replace(link, "").replace(/\s+/g, " ").trim() : text, link };
}

// A hover label goes under its button, or above when there is no room, and never off the screen

export function tipPlace(button, label, screen) {
  const left = button.left + (button.width - label.width) / 2, below = button.top + button.height + 6;
  return {
    left: Math.max(8, Math.min(left, screen.width - label.width - 8)),
    top: below + label.height + 8 > screen.height ? button.top - label.height - 6 : below,
  };
}
