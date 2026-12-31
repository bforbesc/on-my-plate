// Everything the page knows, and every call to Notion. Cards move at once; saves run one at a time.
import * as L from "./logic.js";
import * as C from "./config.js";

const SERVER = "Notion";

const REASONS = {
  needs_reauth: "Reconnect Notion in Claude's settings, under Connectors.",
  server_not_connected: "Notion isn't connected. Add it in Claude's settings, under Connectors.",
  selection_required: "Choose which Notion connection this page should use.",
  approval_required: "This page needs your permission to use Notion.",
  consent_required: "This page needs your permission to use Notion.",
  not_in_manifest: "This page isn't allowed to use Notion.",
  blocked_by_policy: "Notion isn't available to this page.",
  rate_limited: "Notion asked for a pause. Try again in a minute.",
  server_unavailable: "Notion isn't answering.",
};
const ACCESS_LOST = ["needs_reauth", "server_not_connected", "selection_required", "approval_required", "consent_required", "not_in_manifest", "blocked_by_policy"];
const isUsedUp = (error) => Boolean(error.message?.includes("usage_limit_reached"));
export const explain = (error, server = SERVER) => (isUsedUp(error) ? server + "'s limit for your workspace is used up for now." : null) || REASONS[error.code]?.replaceAll(SERVER, server) || error.message;
const today = () => L.localDate(new Date());

const STEPS = 100;

export function createStore(mcp, onChange, finishedBefore = []) {
  const state = { tasks: [], suggestions: [], users: new Map(), profiles: new Map(), photos: new Map(), files: new Map(), notes: new Map(), status: "Reading from Notion", loaded: false };
  const soughtPhotos = new Set(), soughtAgain = new Set(), latestText = new Map(), noAccess = new Map();
  let queue = Promise.resolve(), photoQueue = Promise.resolve(), noteQueue = Promise.resolve(), waiting = 0, changes = 0, steps = finishedBefore.map(finishedStep), undoing = null, failure = null, profileProblem = null;

  const call = async (tool, input, cache = false) => (await mcp.callTool(SERVER, tool, input, { cache })).payload;
  const updatePage = (url, properties) => call("notion-update-page", { page_id: url, command: "update_properties", properties, allow_async: false });
  const sayUpdated = () => say("Updated " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + (profileProblem || ""));
  const say = (status) => { state.status = status; onChange(); };

  // Reading

  // Always through a saved view: Notion limits "rows" queries for the whole workspace together, and this runs every minute

  async function readView(view_url) {
    const { results, has_more } = await call("notion-query-data-sources", { data: { mode: "view", view_url, page_size: 100 } }, { refresh: true });
    if (has_more) throw new Error("There are more than 100 rows, and only the first 100 can be shown.");
    return results;
  }

  function readSuggestion(row) {
    try {
      return L.fromSuggestion(row);
    } catch (error) {
      return { ...L.fromSuggestion({ ...row, "Proposed values": "" }), problem: error.message };
    }
  }

  async function readAll() {
    const startedAt = changes;
    const [active, done, suggested] = [await readView(C.ACTIVE_TASKS), await readView(C.DONE_TASKS), await readView(C.PENDING_SUGGESTIONS)];
    if (changes !== startedAt) return;
    state.tasks = [...active, ...done].map(L.fromRow);
    state.suggestions = suggested.map(readSuggestion).sort(L.bySuggestedUrgency);
    state.loaded = true;
    onChange();
    nameFiles();
    const people = new Set(state.tasks.flatMap((task) => task.people));
    for (const id of people) {
      if (state.users.has(id)) continue;
      const { results } = await call("notion-get-users", { user_id: id }, { staleTime: 86400000, gcTime: 604800000 });
      if (results[0]) state.users.set(id, results[0]);
      onChange();
    }
    for (const id of people) {
      if (state.profiles.has(id) || profileProblem) continue;
      try {
        state.profiles.set(id, await findProfile(id));
      } catch (error) {
        profileProblem = ". No links to profiles: " + explain(error);
      }
      onChange();
    }
  }

  // Links are named on the side, so a slow or refused answer never holds up the tasks

  const LASTING = { staleTime: 3600000, gcTime: 604800000 };
  const ask = async (server, tool, input) => (await mcp.callTool(server, tool, input, { cache: LASTING })).payload;
  const NAMERS = {
    Google: ["Google Drive", async (fileId) => (await ask("Google Drive", "get_file_metadata", { fileId, excludeContentSnippets: true })).title],
    Notion: [SERVER, async (id) => (await ask(SERVER, "notion-fetch", { id })).title.trim()],
    Gmail: ["Gmail", async (threadId) => (await ask("Gmail", "get_thread", { threadId, messageFormat: "MINIMAL" })).messages[0].subject],
    Slack: ["Slack", nameMessage],
  };

  async function nameFiles() {
    const links = [...state.tasks.map((task) => task.source), ...[...state.notes.values()].flatMap((notes) => L.linksIn(notes.text))];
    for (const { app, id } of links.map(L.linkedFile).filter((link) => link?.id)) {
      if (state.files.has(id)) continue;
      state.files.set(id, {});
      state.files.set(id, await readName(id, ...NAMERS[app]));
      onChange();
    }
  }

  async function readName(id, server, read) {
    if (noAccess.has(server)) return { problem: noAccess.get(server) };
    try {
      return { name: await read(id) };
    } catch (error) {
      const problem = explain(error, server);
      if (ACCESS_LOST.includes(error.code)) noAccess.set(server, problem);
      return { problem };
    }
  }

  // Slack has no tool for one message, so it is searched for by its place and its second

  async function nameMessage(id) {
    const [channel, ts] = id.split(" "), second = Math.floor(ts);
    const { result: profile } = await ask("Slack", "slack_read_user_profile", {});
    const { results } = await ask("Slack", "slack_search_public_and_private", { filters: "in:<#" + channel + ">", after: String(second), before: String(second + 1), content_types: "messages", include_context: false, include_bots: true });
    const found = results.split(/^### Result .*$/m).find((part) => part.includes("\nMessage_ts: " + ts + "\n"));
    if (!found) throw new Error("Slack did not find this message.");
    const me = profile.match(/^User ID: (\w+)/m)?.[1], people = found.match(/^Participants: (.+)$/m)?.[1] || "";
    const others = [...people.matchAll(/([^,]+?) \(ID: (\w+)\)/g)].filter(([, , person]) => person !== me).map(([, name]) => name.trim());
    return others.length ? "Message with " + others.join(", ") : "Message in " + found.match(/^Channel: (.+) \(ID/m)[1];
  }

  // Found by name, then checked by Notion account, because names repeat and may be written differently

  async function findProfile(id) {
    const user = state.users.get(id), lasting = soughtAgain.has(id) ? { refresh: true } : { staleTime: 86400000, gcTime: 604800000 };
    if (!user) return null;
    const { results } = await call("notion-search", { query: user.name, data_source_url: C.DIRECTORY, page_size: 5, max_highlight_length: 0 }, lasting);
    for (const { url } of results) if (L.isPageOf(id, (await call("notion-fetch", { id: url }, lasting)).text)) return url.split("?")[0];
    return null;
  }

  // Notion's answer is kept for a day, so whoever had no page or picture is asked about afresh

  function seekAgain(id) {
    soughtPhotos.delete(id);
    if (state.profiles.get(id) !== null) return;
    state.profiles.delete(id);
    soughtAgain.add(id);
  }

  async function loadPhoto(name, file) {
    const { content } = await mcp.callTool(SERVER, "notion-get-file-content", { file }, { cache: { staleTime: 604800000, gcTime: 604800000 } });
    const image = content.find((block) => block.type === "image");
    if (!image) throw new Error("Notion did not send an image.");
    state.photos.set(name, "data:" + image.mimeType + ";base64," + image.data);
    onChange();
  }

  // The photo page comes first, then the person's own page. Whoever has no picture is looked for again only when asked

  function loadPhotos(again = false) {
    photoQueue = photoQueue.then(() => findPhotos(again));
    return photoQueue;
  }

  async function findPhotos(again) {
    if (again) soughtPhotos.clear();
    const tagged = [...new Set(state.tasks.flatMap((task) => task.people))].map((id) => state.users.get(id)).filter(Boolean);
    const people = tagged.filter((user) => !state.photos.has(user.name) && !soughtPhotos.has(user.id));
    if (!people.length) return;
    const missing = [];
    let problem = null;
    try {
      const saved = await savedPhotos();
      for (const user of people) {
        soughtPhotos.add(user.id);
        try {
          const file = saved.get(user.name.trim()) || (await pictureOnProfile(user));
          if (file) await loadPhoto(user.name, file);
        } catch (error) {
          missing.push(user.name);
          problem = error;
          if (ACCESS_LOST.includes(error.code)) break;
        }
      }
    } catch (error) {
      say("Could not read the photo page. " + explain(error));
    }
    if (missing.length) say("No photo for " + missing.join(", ") + ". " + explain(problem));
  }

  const savedPhotos = async () => new Map(L.readPhotos((await call("notion-fetch", { id: C.PHOTOS }, { refresh: true })).text));

  async function pictureOnProfile(user) {
    const profile = state.profiles.get(user.id);
    if (!profile) return null;
    const { text } = await call("notion-fetch", { id: profile }, { refresh: true }), slackPicture = L.slackPictureOf(text);
    return slackPicture ? savePhoto(user.name, slackPicture) : L.pictureOf(text, C.SPACE);
  }

  // A page like this one cannot show a picture from Slack, so Notion keeps a copy on the private photo page

  async function savePhoto(name, picture) {
    const { suggested_markdown: image } = await call("notion-create-attachment", { source_url: picture, filename: picture.split("/").pop() });
    await call("notion-update-page", { page_id: C.PHOTOS, command: "insert_content", content: "## " + L.toMarkdown(name) + "\n\n" + image, allow_async: false });
    return (await savedPhotos()).get(name.trim());
  }

  function readFailed(error) {
    if (ACCESS_LOST.includes(error.code)) Object.assign(state, { tasks: [], suggestions: [], loaded: false });
    say("Could not read from Notion. " + explain(error));
  }

  function refresh(again = false) {
    queue = queue.then(async () => {
      if (again) { profileProblem = null; [...state.profiles.keys()].forEach(seekAgain); }
      if (waiting) return;
      try {
        await readAll();
        if (!waiting) sayUpdated();
      } catch (error) {
        readFailed(error);
      }
    });
    return queue;
  }

  // Saving

  // The first failure is kept until everything is saved, so a later success does not hide it.
  // Each change is a step that Undo can take back. A step whose save fails is gone. One that could not be undone
  // because Notion is away comes back, to try again

  function save(change, write, putBack, failed = () => "Not saved, so it was put back. ") {
    const isUndo = Boolean(undoing), step = undoing || { ...change, at: changes };
    if (!isUndo) steps = [...steps, step].slice(-STEPS);
    waiting++;
    changes++;
    say("Saving");
    queue = queue.then(async () => {
      try {
        await write();
      } catch (error) {
        putBack();
        if (!isUndo) steps = steps.filter((other) => other !== step);
        else if (REASONS[error.code] || isUsedUp(error)) steps = [...steps, step].sort((a, b) => a.at - b.at);
        failure ||= failed() + explain(error);
      }
      waiting--;
      if (waiting) say("Saving"); else if (failure) say(failure); else sayUpdated();
      if (waiting) return;
      failure = null;
      try {
        await readAll();
        loadPhotos();
      } catch (error) {
        readFailed(error);
      }
    });
  }

  // Undo goes back one step at a time. Of finished tasks the list they were in is remembered too, for when the page is opened again

  function finishedStep({ url, lane }, i) {
    return {
      message: "Done", lane, at: i - STEPS,
      get task() { return state.tasks.find((task) => task.url === url && task.lane === "Done"); },
      undo() { changeAll([[this.task, { lane, doneOn: null }]]); },
    };
  }

  const nextUndo = () => steps.findLast((step) => step.task);
  const finished = () => steps.filter(({ message, task, lane }) => message === "Done" && lane !== undefined && task?.url).map(({ task, lane }) => ({ url: task.url, lane }));

  function undo() {
    const step = nextUndo();
    steps = steps.filter((other) => other !== step);
    undoing = step;
    step.undo();
    undoing = null;
  }

  const current = (task) => state.tasks.find((other) => other === task || (task.url && other.url === task.url));

  function apply(task, fields) {
    const live = current(task);
    if (!live) { state.tasks.push(task); return apply(task, fields); }
    const before = Object.fromEntries(Object.keys(fields).map((field) => [field, live[field]]));
    Object.assign(live, fields);
    return { live, before };
  }

  const change = (task, fields, message) => changeAll([[task, fields]], message);

  function changeAll(edits, message, more = {}) {
    const done = edits.map(([task, fields]) => ({ ...apply(task, fields), fields })), unsaved = [...done];
    const step = { message, task: edits[0][0], undo: () => changeAll(done.map(({ live, before }) => [live, before])), ...more };
    const write = async () => { for (const { live, fields } of done) { await updatePage(live.url, L.toProperties(fields)); unsaved.shift(); } };
    const saved = () => done.length - unsaved.length;
    save(step, write, () => unsaved.forEach(({ live, before }) => apply(live, before)), () => (saved() ? "Saved on " + saved() + " of " + done.length + " tasks only. " : "Not saved, so it was put back. "));
  }

  // Moving to a list may also give other tasks there a new order. They are saved, and undone, together

  function move(task, lane, orders = []) {
    const toLane = task.lane === lane ? {} : L.moveTo(lane, today()), toWaiting = lane || task.waiting === L.ON_THEM ? {} : { waiting: L.ON_THEM, waitingSince: today() };
    const own = orders.find(([other]) => other === task)?.[1], fields = { ...toLane, ...toWaiting, ...own };
    const edits = [[task, fields], ...orders.filter(([other]) => other !== task)].filter(([, changed]) => Object.keys(changed).length);
    if (edits.length) changeAll(edits, lane ? "Moved to " + lane : "Moved to I am waiting on");
  }

  async function writeNew(task, note) {
    const { url, doneOn, ...fields } = task;
    const filled = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== "" && value !== false && value.length !== 0));
    const { pages } = await call("notion-create-pages", { parent: { type: "data_source_id", data_source_id: C.TASKS }, pages: [{ properties: L.toProperties(filled), ...(note ? { content: L.toMarkdown(note) } : {}) }], allow_async: false });
    task.url = pages[0].url.split("?")[0];
    if (note) state.notes.set(task.url, { text: note, editable: true });
  }

  const drop = (task) => { state.tasks = state.tasks.filter((other) => other !== current(task)); };
  const REMOVED = { lane: "Done", doneOn: null, waiting: null };

  // Deleting moves the task to Notion's Trash. It is only ever called by the person pressing the cross on that task

  function remove(task) {
    const live = current(task), putBack = () => { state.tasks.push(live); }, page = () => [live.url.split("/").pop()];
    drop(live);
    const undo = () => {
      putBack();
      save(null, () => call("notion-restore-pages", { page_ids: page() }), () => drop(live));
    };
    save({ message: "Deleted", task: live, undo }, () => call("notion-delete-pages", { page_ids: page(), user_confirmed: true }), putBack);
  }

  // Adding and tagging

  async function findPerson(mention) {
    let found = L.matchPeople(mention, [...state.users.values()]);
    if (!found.length) {
      const { results } = await call("notion-get-users", { query: mention.split(".")[0], page_size: 100 });
      found = L.matchPeople(mention, results.filter((user) => user.type === "person"));
    }
    if (found.length > 1) throw new Error("More than one person matches @" + mention + ". Use one of: " + found.map((user) => "@" + L.handle(user)).join(", "));
    if (found.length) { state.users.set(found[0].id, found[0]); seekAgain(found[0].id); }
    return found[0] || null;
  }

  // For the list that opens while typing @: people already on the dashboard first, then everyone else in Notion

  async function offerPeople(typed) {
    const known = [...state.users.values()];
    let others = [];
    try {
      if (typed) others = (await call("notion-get-users", { query: typed.split(".")[0], page_size: 100 }, { staleTime: 3600000, gcTime: 86400000 })).results.filter((user) => user.type === "person" && !state.users.has(user.id));
    } catch (error) {
      say("Could not search for people. " + explain(error));
    }
    return L.offerPeople(typed, [...known, ...others]).slice(0, 6);
  }

  // An @word that is nobody in Notion, like a company, means nothing special and stays in the text

  async function tag(text) {
    const people = [], names = [];
    for (const name of L.mentionsIn(text)) {
      const user = await findPerson(name);
      if (user) { people.push(user.id); names.push(name); }
    }
    return { people, text: L.withoutMentions(text, names) };
  }

  // What was chosen under the line of a new task goes together with what was typed in it

  async function add(text, place, { lane = place === "waiting" ? null : place, note = "", ...chosen } = {}) {
    const { text: words, link } = L.takeLink(text);
    let tagged;
    try {
      tagged = await tag(words);
    } catch (error) {
      say(explain(error));
      return false;
    }
    const { title, ...typed } = L.parseNewTask(tagged.text, today());
    if (!title) { say("Type what the task is, then tags like @name p2 fri."); return false; }
    const people = [...new Set([...(chosen.people || []), ...tagged.people])], other = chosen.other || "";
    const priority = typed.priority || chosen.priority || "P3", waiting = L.waitingFor(chosen.waiting, lane, Boolean(people.length || other));
    const task = {
      ...L.EMPTY_TASK, ...L.moveTo(lane, today()), title, priority, due: typed.due || chosen.due || null, people, other, flag: Boolean(chosen.flag),
      waiting, waitingSince: waiting && today(), order: L.orderFor(priority, state.tasks), source: link || "",
    };
    state.tasks.push(task);
    save({ message: "Added to " + (lane || "I am waiting on"), task, undo: () => change(task, REMOVED) }, () => writeNew(task, L.webLinks(note.trim())), () => drop(task));
    return true;
  }

  const withPeople = (live, ids) => ({ people: [...new Set([...live.people, ...ids])] });

  // Looking up a name takes a moment. If the task was deleted or its text edited again meanwhile, the older text is dropped

  async function rename(task, typed) {
    const mine = Symbol(), isLatest = () => current(task) && latestText.get(task.url) === mine;
    latestText.set(task.url, mine);
    const { text, link } = L.takeLink(typed);
    const save = (words, more, message) => change(task, { ...(words ? { title: words } : {}), ...(link ? { source: link } : {}), ...more }, message);
    if (!L.mentionsIn(text).length) return save(text, {}, link ? "Link saved" : "Renamed");
    try {
      const tagged = await tag(text);
      if (!isLatest()) return;
      if (tagged.people.length) save(tagged.text, withPeople(current(task), tagged.people), "Person added");
      else save(text, {}, "Renamed");
    } catch (error) {
      if (isLatest()) { save(text, {}, "Renamed"); failure ||= explain(error); }
    }
  }

  // Someone in Notion, or else just the name. Nobody when it could be more than one person

  async function personFor(mention) {
    try {
      const name = mention.replace(/^@/, ""), user = await findPerson(name);
      return user ? user.id : L.NAMED + name;
    } catch (error) {
      say(explain(error));
      return null;
    }
  }

  async function addPerson(task, mention) {
    const person = await personFor(mention), live = current(task);
    if (person && live) change(task, L.asPeople([...new Set([...L.peopleOf(live), person])]), "Person added");
  }

  const removePerson = (task, person) => change(task, L.asPeople(L.peopleOf(task).filter((other) => other !== person)), "Person removed");

  async function changePerson(tasks, from, mention) {
    const to = await personFor(mention), live = tasks.map(current).filter(Boolean);
    if (!to || to === from || !live.length) return;
    const swapped = (task) => L.asPeople([...new Set(L.peopleOf(task).map((person) => (person === from ? to : person)))]);
    changeAll(live.map((task) => [task, swapped(task)]), "Person changed" + (live.length > 1 ? " on " + live.length + " tasks" : ""));
  }

  // Suggestions

  const setSuggestion = (suggestion, status) => updatePage(suggestion.url, { Status: status });
  const hide = (suggestion) => { state.suggestions = state.suggestions.filter((other) => other.url !== suggestion.url); };
  const show = (suggestion) => { state.suggestions = [suggestion, ...state.suggestions]; };

  function reopen(suggestion, undoTask) {
    show(suggestion);
    save(null, async () => { await undoTask(); await setSuggestion(suggestion, "Pending"); }, () => hide(suggestion));
  }

  function answer(yes) {
    const suggestion = state.suggestions[0];
    if (!yes) {
      hide(suggestion);
      return save({ message: "Dismissed", task: suggestion, undo: () => reopen(suggestion, async () => {}) }, () => setSuggestion(suggestion, "Dismissed"), () => show(suggestion));
    }
    const { lane, waiting: waitingFor } = suggestion.values, moves = lane !== undefined || waitingFor === L.ON_THEM;
    const fields = { ...suggestion.values, ...(moves ? L.moveTo(lane ?? null, today()) : {}) };
    if (suggestion.about) return acceptChange(suggestion, fields);
    acceptNew(suggestion, fields);
  }

  function acceptChange(suggestion, fields) {
    const task = state.tasks.find((other) => other.url === suggestion.about);
    if (!task) return say("That task is no longer on the dashboard, so dismiss this suggestion.");
    hide(suggestion);
    const { live, before } = apply(task, fields);
    const undo = () => { apply(live, before); reopen(suggestion, () => updatePage(live.url, L.toProperties(before))); };
    save({ message: fields.lane === "Done" ? "Done" : "Updated", task: live, undo }, async () => { await updatePage(live.url, L.toProperties(fields)); await setSuggestion(suggestion, "Accepted"); }, () => { apply(live, before); show(suggestion); });
  }

  function acceptNew(suggestion, fields) {
    hide(suggestion);
    const already = state.tasks.find((other) => other.key === suggestion.id);
    const task = already || { ...L.EMPTY_TASK, title: suggestion.title, priority: "P3", source: suggestion.source, order: L.orderFor(fields.priority, state.tasks), ...fields, key: suggestion.id };
    if (!already) state.tasks.push(task);
    const undo = () => { apply(task, REMOVED); reopen(suggestion, () => updatePage(task.url, L.toProperties({ ...REMOVED, key: "" }))); };
    save({ message: "Added", task, undo }, async () => { if (!already) await writeNew(task); await setSuggestion(suggestion, "Accepted"); }, () => { if (!already) drop(task); show(suggestion); });
  }

  // Notes live in the body of the task's Notion page. They are read each time a task opens, because they may have changed in Notion

  async function readNotes(task) {
    const page = await call("notion-fetch", { id: task.url }, { refresh: true }), notes = L.readNotes(page.text);
    return page.truncated ? { ...notes, editable: false } : notes;
  }

  const writeNotes = (task, text) => call("notion-update-page", { page_id: task.url, command: "replace_content", new_str: L.toMarkdown(text), allow_async: false });

  async function loadNotes(task) {
    for (let seen = null; seen !== queue;) { seen = queue; await seen; } // Also waits for what was saved meanwhile
    const startedAt = changes;
    try {
      const notes = await readNotes(task);
      if (changes !== startedAt && state.notes.has(task.url)) return true;
      state.notes.set(task.url, notes);
      onChange();
      nameFiles();
    } catch (error) {
      say("Could not read the notes. " + explain(error));
      return false;
    }
    return true;
  }

  // Notes also show under closed tasks, so each is read once, and again when asked. A failure stops the rest until the next time

  function loadAllNotes(again = false) {
    noteQueue = noteQueue.then(async () => {
      for (const task of state.tasks.filter(({ url, lane }) => url && lane !== "Done")) {
        if ((again || !state.notes.has(task.url)) && !(await loadNotes(task))) return;
      }
    });
    return noteQueue;
  }

  function saveNotes(task, typed, message = "Note saved") {
    const text = L.webLinks(typed), before = state.notes.get(task.url);
    state.notes.set(task.url, { ...before, text });
    save({ message, task, undo: () => saveNotes(task, before.text) }, () => writeNotes(task, text), () => state.notes.set(task.url, before));
  }

  // Subtasks can be ticked in Notion too, so the change is made to the note as it is there now

  function changeSubtask(task, from, to) {
    const before = state.notes.get(task.url);
    let latest = before;
    state.notes.set(task.url, { ...before, text: L.changeSubtask(before.text, from, to) ?? before.text });
    save({ message: "Subtask " + (!from ? "added" : !to ? "removed" : "changed"), task, undo: () => changeSubtask(task, to, from) }, async () => {
      latest = await readNotes(task);
      const text = latest.editable ? L.changeSubtask(latest.text, from, to) : null;
      if (text === null) throw new Error("This note was changed in Notion.");
      await writeNotes(task, text);
    }, () => state.notes.set(task.url, latest));
  }

  return {
    state, refresh, change, remove, add, rename, offerPeople, personFor, addPerson, removePerson, changePerson, answer, loadNotes, loadAllNotes, saveNotes, changeSubtask, loadPhotos,
    idle: () => queue,
    undo, nextUndo, finished,
    finish: (task) => changeAll([[task, L.moveTo("Done", today())]], "Done", { lane: task.lane }),
    move,
    setWaiting: (task, waitingFor) => change(task, L.waitOn(task, waitingFor, today()), waitingFor === L.ON_THEM ? "Moved to I am waiting on" : "Updated"),
  };
}
