import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "./page/store.js";
import { fakeNotion } from "./fake-notion.js";
import { PHOTOS } from "./page/config.js";
import { inLane, linkedFile, localDate, reorder } from "./page/logic.js";

async function open() {
  const notion = fakeNotion();
  const store = createStore(notion, () => {});
  await store.refresh();
  const find = (title) => store.state.tasks.find((t) => t.title === title);
  const row = (title) => notion.rows.find((r) => r.Task === title);
  return { notion, store, find, row };
}

test("opening reads tasks, suggestions and names", async () => {
  const { store } = await open();
  assert.equal(store.state.tasks.length, 10);
  assert.deepEqual(store.state.suggestions.map((s) => s.kind), ["New", "Looks done"]);
  assert.equal(store.state.users.get("u1").name, "Ana Silva");
});

test("people are matched to their People Directory page, when they have one", async () => {
  const { store } = await open();
  assert.equal(store.state.profiles.get("u1"), "https://app.notion.com/p/profile-u1");
  assert.equal(store.state.profiles.get("u2"), null);
});

test("the most urgent suggestion comes first", async () => {
  const { notion, store } = await open();
  const add = (Suggestion, values) => notion.suggestions.push({ url: "https://app.notion.com/p/" + Suggestion, Suggestion, Kind: "New", Status: "Pending", "Proposed values": JSON.stringify(values) });
  add("Someday", { priority: "P3" });
  add("Friday", { priority: "P2", due: "2026-03-06" });
  add("Thursday", { priority: "P2", due: "2026-03-05" });
  add("Now", { priority: "P1" });
  await store.refresh();
  assert.deepEqual(store.state.suggestions.map((s) => s.title), ["Now", "Thursday", "Friday", "Send the room list", "Someday", "Budget request."]);
});

test("finishing saves to Notion and undo brings it back", async () => {
  const { store, find, row } = await open();
  store.finish(find("Share the test set"));
  assert.equal(find("Share the test set").lane, "Done", "moves at once");
  await store.idle();
  assert.equal(row("Share the test set").Lane, "Done");
  assert.equal(row("Share the test set")["date:Done on:start"], localDate(new Date()));
  store.undo();
  await store.idle();
  assert.equal(row("Share the test set").Lane, "Today");
  assert.equal(row("Share the test set")["date:Done on:start"], undefined);
});

test("a failed save puts the card back, says why and is not repeated", async () => {
  const { notion, store, find } = await open();
  notion.fail = { tool: "notion-update-page", error: { code: "needs_reauth", message: "x" } };
  notion.calls.length = 0;
  store.move(find("Budget request"), "Today");
  await store.idle();
  assert.equal(find("Budget request").lane, "Next");
  assert.match(store.state.status, /Reconnect Notion/);
  assert.equal(notion.calls.filter((c) => c === "notion-update-page").length, 1);
  assert.equal(store.nextUndo(), undefined);
});

test("two quick changes both survive the refresh in between", async () => {
  const { notion, store, find, row } = await open();
  notion.delay = 5;
  store.move(find("Budget request"), "Today");
  store.move(find("Update the course notes"), "Next");
  await store.idle();
  assert.equal(find("Budget request").lane, "Today");
  assert.equal(row("Update the course notes").Lane, "Next");
});

test("losing access clears the tasks, a hiccup keeps them", async () => {
  const { notion, store } = await open();
  notion.fail = { tool: "notion-query-data-sources", error: { code: "server_unavailable", message: "x" } };
  await store.refresh();
  assert.equal(store.state.tasks.length, 10);
  notion.fail.error = { code: "approval_required", message: "x" };
  await store.refresh();
  assert.equal(store.state.tasks.length, 0);
});

test("adding a tagged task to a list means they wait on me", async () => {
  const { store, row } = await open();
  assert.equal(await store.add("send slides @ana p2", "Next"), true);
  await store.idle();
  const saved = row("send slides");
  assert.deepEqual([saved.Lane, saved.Priority, saved.Waiting, saved.People], ["Next", "P2", "They wait on me", '["user://u1"]']);
});

test("adding under I am waiting on keeps it out of the lists", async () => {
  const { store, row } = await open();
  await store.add("invoice @Bynd", "waiting");
  await store.idle();
  assert.deepEqual([row("invoice @Bynd").Lane, row("invoice @Bynd").Waiting], [undefined, "I wait on them"]);
});

test("an ambiguous name is refused and nothing is saved", async () => {
  const { notion, store } = await open();
  assert.equal(await store.add("call @tom", "Next"), false);
  assert.match(store.state.status, /Tom\.Hale/);
  assert.equal(notion.rows.length, 10);
});

test("moving a task to I am waiting on marks it as waiting, and undo reverses it", async () => {
  const { store, find, row } = await open();
  store.move(find("Update the course notes"), null);
  await store.idle();
  const saved = row("Update the course notes");
  assert.deepEqual([saved.Lane ?? null, saved.Waiting, saved["date:Waiting since:start"]], [null, "I wait on them", localDate(new Date())]);
  store.undo();
  await store.idle();
  assert.deepEqual([saved.Lane, saved.Waiting ?? null], ["Later", null]);
});

test("a new task is saved with everything chosen while writing it", async () => {
  const { notion, store, find, row } = await open();
  const options = { lane: "Later", priority: "P1", due: "2027-01-08", people: ["u2"], other: "Northwind", waiting: "I wait on them", note: "Ask for *both* rooms" };
  assert.equal(await store.add("Book rooms @ana", "Next", options), true);
  await store.idle();
  const saved = row("Book rooms");
  assert.deepEqual([saved.Lane, saved.Priority, saved["date:Due:start"], saved.People, saved["Other people"], saved.Waiting], ["Later", "P1", "2027-01-08", '["user://u2","user://u1"]', "Northwind", "I wait on them"]);
  assert.equal(notion.notes[saved.url], "Ask for \\*both\\* rooms");
  assert.equal(store.state.notes.get(find("Book rooms").url).text, "Ask for *both* rooms", "shows at once under the task");
});

test("a date typed in a new task wins over the one chosen under it", async () => {
  const { store, row } = await open();
  await store.add("Water plants today", "Later", { due: "2027-01-08" });
  await store.idle();
  assert.equal(row("Water plants")["date:Due:start"], localDate(new Date()));
});

test("a name for a new task is someone in Notion, or stays a name", async () => {
  const { store } = await open();
  assert.equal(await store.personFor("@Ana.Silva"), "u1");
  assert.equal(await store.personFor("Northwind"), "name:Northwind");
  assert.equal(await store.personFor("tom"), null);
  assert.match(store.state.status, /Tom\.Hale/);
});

test("a task added to Ongoing is saved there", async () => {
  const { store, row } = await open();
  await store.add("Learn to weld", "Ongoing");
  await store.idle();
  assert.equal(row("Learn to weld").Lane, "Ongoing");
});

test("a task already waiting keeps its waiting date when it goes back", async () => {
  const { store, find } = await open();
  const since = find("Dataset access").waitingSince;
  store.move(find("Dataset access"), "Later");
  store.move(find("Dataset access"), null);
  await store.idle();
  assert.deepEqual([find("Dataset access").lane, find("Dataset access").waitingSince], [null, since]);
});

test("accepting writes the task and then the suggestion, and undo reverses both", async () => {
  const { notion, store, row } = await open();
  store.answer(false);
  await store.idle();
  assert.equal(notion.suggestions[1].Status, "Dismissed");
  store.answer(true);
  await store.idle();
  assert.equal(row("Budget request").Lane, "Done");
  assert.equal(notion.suggestions[0].Status, "Accepted");
  store.undo();
  await store.idle();
  assert.equal(row("Budget request").Lane, "Next");
  assert.equal(notion.suggestions[0].Status, "Pending");
});

test("accepting a new task twice adds it once", async () => {
  const { notion, store } = await open();
  store.answer(true);
  await store.idle();
  notion.suggestions[1].Status = "Pending";
  await store.refresh();
  store.answer(true);
  await store.idle();
  assert.equal(notion.rows.filter((r) => r.Task === "Send the room list").length, 1);
});

test("notes load, save and undo", async () => {
  const { notion, store, find } = await open();
  const task = find("Send evaluation results");
  await store.loadNotes(task);
  assert.equal(store.state.notes.get(task.url).text, "She needs the table for Monday.\nInclude the new baseline.");
  store.saveNotes(task, "Sent [v2]");
  await store.idle();
  assert.equal(notion.notes[task.url], "Sent \\[v2\\]");
});

test("photos load by name from the photo page", async () => {
  const { store } = await open();
  await store.loadPhotos();
  assert.deepEqual([...store.state.photos.keys()], ["Ana Silva", "Priya Nair"]);
  assert.match(store.state.photos.get("Ana Silva"), /^data:image\/svg\+xml;base64,/);
});

test("photos that fail are named and leave the tasks alone", async () => {
  const { notion, store } = await open();
  notion.fail = { tool: "notion-get-file-content", error: { code: "tool_error", message: "Too large." } };
  await store.loadPhotos();
  assert.equal(store.state.photos.size, 0);
  assert.equal(store.state.tasks.length, 10);
  assert.equal(store.state.status, "No photo for Ana Silva, Priya Nair. Too large.");
});

test("without permission to read files, it asks once and not for every photo", async () => {
  const { notion, store } = await open();
  notion.fail = { tool: "notion-get-file-content", error: { code: "approval_required", message: "" } };
  await store.loadPhotos();
  assert.equal(notion.calls.filter((tool) => tool === "notion-get-file-content").length, 1);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("Google files on tasks and in notes get their real name, asked once", async () => {
  const { notion, store, find } = await open();
  await settle();
  assert.equal(store.state.files.get("budget-sheet-0123456789").name, "Budget 2027");
  const task = find("Update the course notes");
  notion.notes[task.url] = "See https://docs.google.com/document/d/review-doc-0123456789/edit";
  await store.loadNotes(task);
  await store.refresh();
  await settle();
  assert.equal(store.state.files.get("review-doc-0123456789").name, "Review notes");
  assert.equal(notion.calls.filter((tool) => tool === "get_file_metadata").length, 2);
});

test("Notion pages on tasks get their real name, asked once", async () => {
  const { notion, store, find } = await open();
  const id = "0123456789abcdef0123456789abcdef", asked = () => notion.inputs.filter(({ tool, input }) => tool === "notion-fetch" && input.id === id).length;
  store.change(find("Share the test set"), { source: "https://app.notion.com/p/team/Course-outline-" + id });
  await store.idle();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(store.state.files.get(id).name, "Course outline 2027");
  await store.refresh();
  assert.equal(asked(), 1);
});

test("a Notion page that cannot be read says why", async () => {
  const { notion, store, find } = await open();
  notion.fail = { tool: "notion-fetch", error: { code: "tool_error", message: "Page not found." } };
  store.change(find("Share the test set"), { source: "https://app.notion.com/p/0123456789abcdef0123456789abcdef" });
  await store.idle();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(store.state.files.get("0123456789abcdef0123456789abcdef"), { problem: "Page not found." });
});

async function nameOfLink(source, prepare = () => {}) {
  const { notion, store, find } = await open();
  prepare(notion);
  store.change(find("Share the test set"), { source });
  await store.idle();
  await settle();
  return { notion, file: store.state.files.get(linkedFile(source).id) };
}

const slackLink = (message) => "https://team.slack.com/archives/" + message.channel + "/p" + (message.at / 1000).toFixed(6).replace(".", "");

test("a Slack message is named by who it is with, or by its channel", async () => {
  const { slack } = fakeNotion();
  const add = (message) => (notion) => notion.slack.push(message);
  const direct = { ...slack[0], at: 1798400000123 }, inChannel = { ...slack[2], at: 1798400100123 };
  assert.deepEqual((await nameOfLink(slackLink(direct), add(direct))).file, { name: "Message with Marta Reis" });
  assert.deepEqual((await nameOfLink(slackLink(inChannel), add(inChannel))).file, { name: "Message in #course" });
  assert.deepEqual((await nameOfLink(slackLink(direct))).file, { problem: "Slack did not find this message." });
});

test("an email is named by its subject", async () => {
  const link = "https://mail.google.com/mail/#all/thread-f:1234567890123456789";
  const { notion, file } = await nameOfLink(link, (notion) => notion.mail.push({ id: "112210f47de98115", messages: [{ subject: "Room booking" }] }));
  assert.deepEqual(file, { name: "Room booking" });
  assert.equal(notion.inputs.find(({ tool }) => tool === "get_thread").input.messageFormat, "MINIMAL");
});

test("without Google Drive the tasks still load, and the link says why it has no name", async () => {
  const notion = fakeNotion();
  notion.fail = { tool: "get_file_metadata", error: { code: "approval_required" } };
  const store = createStore(notion, () => {});
  await store.refresh();
  await settle();
  assert.equal(store.state.tasks.length, 10);
  assert.deepEqual(store.state.files.get("budget-sheet-0123456789"), { problem: "This page needs your permission to use Google Drive." });
});

test("a link typed with a new task, or pasted into its text, becomes its source", async () => {
  const { store, find, row } = await open();
  await store.add("Read this https://docs.google.com/document/d/review-doc-0123456789/edit p2", "Next");
  await store.idle();
  assert.deepEqual([row("Read this").Source, row("Read this").Priority], ["https://docs.google.com/document/d/review-doc-0123456789/edit", "P2"]);
  store.rename(find("Pick a review date"), "Pick a date https://example.com/calendar");
  await store.idle();
  assert.equal(row("Pick a date").Source, "https://example.com/calendar");
  store.rename(find("Pick a date"), "https://example.com/other");
  await store.idle();
  assert.equal(row("Pick a date").Source, "https://example.com/other", "the text stays when only a link is pasted");
  store.undo();
  await store.idle();
  assert.equal(row("Pick a date").Source, "https://example.com/calendar");
});

test("deleting moves the task to Notion's Trash at once, and undo brings it back unchanged", async () => {
  const { notion, store, find, row } = await open();
  const before = structuredClone(row("Dataset access"));
  store.remove(find("Dataset access"));
  assert.equal(find("Dataset access"), undefined, "goes at once");
  await store.idle();
  assert.deepEqual(notion.trash.map((r) => r.Task), ["Dataset access"]);
  assert.equal(notion.rows.length, 9);
  store.undo();
  assert.equal(find("Dataset access").waiting, "I wait on them");
  await store.idle();
  assert.equal(notion.trash.length, 0);
  assert.deepEqual(row("Dataset access"), before);
});

test("a delete that fails puts the task back and says why", async () => {
  const { notion, store, find } = await open();
  notion.fail = { tool: "notion-delete-pages", error: { code: "approval_required" } };
  store.remove(find("Budget request"));
  await store.idle();
  assert.equal(find("Budget request").lane, "Next");
  assert.match(store.state.status, /Not saved, so it was put back/);
  assert.equal(store.nextUndo(), undefined);
});

test("a task deleted right after it was added is deleted in Notion too", async () => {
  const { notion, store, find } = await open();
  notion.delay = 5;
  await store.add("Oops", "Next");
  store.remove(find("Oops"));
  await store.idle();
  assert.equal(find("Oops"), undefined);
  assert.deepEqual(notion.trash.map((r) => r.Task), ["Oops"]);
});

test("hundreds of past checks never stop the dashboard from loading", async () => {
  const { notion, store } = await open();
  for (let i = 0; i < 150; i++) notion.suggestions.push({ url: "https://app.notion.com/p/log" + i, Suggestion: "Check", Kind: "Sweep log", Status: "Accepted", Key: "button " + i });
  await store.refresh();
  assert.match(store.state.status, /^Updated/);
  assert.equal(store.state.suggestions.length, 2);
});

test("opening a task again reads its notes again, so text written in Notion is not overwritten", async () => {
  const { notion, store, find } = await open();
  const url = find("Send evaluation results").url;
  await store.loadNotes(find("Send evaluation results"));
  notion.notes[url] = "Rewritten in Notion";
  await store.loadNotes(find("Send evaluation results"));
  assert.equal(store.state.notes.get(url).text, "Rewritten in Notion");
});

test("reading notes waits for a note that is still being saved", async () => {
  const { notion, store, find } = await open();
  const task = find("Send evaluation results");
  await store.loadNotes(task);
  notion.delay = 5;
  store.saveNotes(task, "Typed here");
  await store.loadNotes(task);
  assert.equal(store.state.notes.get(task.url).text, "Typed here");
});

test("nothing the page reads counts towards the workspace's Notion limit", async () => {
  const { notion, store } = await open();
  await store.loadPhotos(true);
  assert.equal(notion.inputs.filter(({ input }) => input.data?.mode === "rows").length, 0);
  assert.match(store.state.status, /^Updated [^.]*$/);
});

test("two people with the same first name each get their own page", async () => {
  const { store, find } = await open();
  await store.addPerson(find("Budget request"), "tom.ward");
  await store.idle();
  await store.refresh();
  assert.equal(store.state.profiles.get("u6"), "https://app.notion.com/p/profile-u6");
});

test("an @name typed into an existing task tags that person and leaves the text", async () => {
  const { store, find, row } = await open();
  await store.rename(find("Pick a review date"), "Pick a new date @marta");
  await store.idle();
  assert.deepEqual(find("Pick a new date").people, ["u3", "u4"]);
  assert.equal(row("Pick a new date").People, '["user://u3","user://u4"]');
  store.undo();
  await store.idle();
  assert.deepEqual(find("Pick a review date").people, ["u3"]);
});

test("only an @name keeps the task's text", async () => {
  const { store, find } = await open();
  await store.rename(find("Budget request"), "@priya");
  await store.idle();
  assert.deepEqual(find("Budget request").people, ["u3"]);
});

test("an unclear @name in an existing task saves the text as typed and says who it could be", async () => {
  const { store, find } = await open();
  await store.rename(find("Budget request"), "Budget for @tom");
  assert.deepEqual(find("Budget for @tom").people, []);
  await store.idle();
  assert.match(store.state.status, /More than one person matches @tom. Use one of: @Tom.Hale, @Tom.Ward/);
});

test("offering people starts with those already on the dashboard and adds the rest from Notion", async () => {
  const { store } = await open();
  assert.deepEqual((await store.offerPeople("")).map((user) => user.name), ["Ana Silva", "Rui Matos", "Priya Nair", "Marta Reis"]);
  assert.deepEqual((await store.offerPeople("tom")).map((user) => user.name), ["Tom Hale", "Tom Ward"]);
});

test("an @word that is nobody in Notion is only text, in new and existing tasks", async () => {
  const { store, find, row } = await open();
  await store.add("Prepare @Acme Labs class with @ana p2", "Next");
  await store.idle();
  const added = row("Prepare @Acme Labs class with");
  assert.deepEqual([added.People, added["Other people"], added.Priority, added.Waiting], ['["user://u1"]', "", "P2", "They wait on me"]);
  await store.add("Plan the @Acme day", "Later");
  await store.idle();
  assert.deepEqual([find("Plan the @Acme day").people, row("Plan the @Acme day").Waiting], [[], undefined]);
  assert.equal(await store.add("@ana p2", "Next"), false, "a tag alone is not a task");
  await store.rename(find("Budget request"), "Budget for @Acme");
  await store.idle();
  assert.equal(row("Budget for @Acme")["Other people"], "");
});

test("someone outside Notion can still be added by name", async () => {
  const { store, find } = await open();
  await store.addPerson(find("Budget request"), "Northwind");
  assert.equal(find("Budget request").other, "Northwind");
});

test("a wrongly tagged person is replaced by another, in the same place, and undo brings them back", async () => {
  const { store, find, row } = await open();
  store.change(find("Budget request"), { people: ["u1", "u5", "u3"] }, "x");
  await store.changePerson([find("Budget request")], "u5", "@Tom.Ward");
  await store.idle();
  assert.equal(row("Budget request").People, '["user://u1","user://u6","user://u3"]');
  store.undo();
  await store.idle();
  assert.equal(row("Budget request").People, '["user://u1","user://u5","user://u3"]');
});

test("replacing a person on several tasks at once is undone at once", async () => {
  const { store, find, row } = await open();
  const both = ["Send evaluation results", "Share the test set"], people = () => both.map((title) => row(title).People);
  const before = people();
  await store.changePerson(both.map(find), "u1", "tom.ward");
  assert.equal(store.state.status, "Saving");
  await store.idle();
  assert.deepEqual(people(), ['["user://u6"]', '["user://u6"]']);
  assert.match(store.nextUndo().message, /Person changed on 2 tasks/);
  store.undo();
  await store.idle();
  assert.deepEqual(people(), before);
});

test("replacing someone with a person already on the task leaves that person once", async () => {
  const { store, find } = await open();
  store.change(find("Budget request"), { people: ["u1", "u5"] }, "x");
  await store.changePerson([find("Budget request")], "u5", "ana");
  assert.deepEqual(find("Budget request").people, ["u1"]);
});

test("an outside name can become a person in Notion, and choosing the same person saves nothing", async () => {
  const { notion, store, find } = await open();
  store.change(find("Budget request"), { people: [], other: "Northwind" }, "x");
  await store.changePerson([find("Budget request")], "name:Northwind", "ana");
  await store.idle();
  assert.deepEqual([find("Budget request").people, find("Budget request").other], [["u1"], ""]);
  notion.calls.length = 0;
  await store.changePerson([find("Budget request")], "u1", "ana");
  await store.idle();
  assert.equal(notion.calls.includes("notion-update-page"), false);
});

test("a picture missing from the photo page comes from the person's People Directory page", async () => {
  const { notion, store } = await open();
  notion.notes["https://app.notion.com/p/profile-u4"] = '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef" icon="https://s3-us-west-2.amazonaws.com/secure.notion-static.com/f4/marta.jpg">';
  await store.loadPhotos();
  assert.deepEqual([...store.state.photos.keys()].sort(), ["Ana Silva", "Marta Reis", "Priya Nair"]);
});

test("a picture that was missing is looked for again when asked, not every minute", async () => {
  const { notion, store } = await open();
  await store.loadPhotos();
  assert.equal(store.state.photos.has("Marta Reis"), false);
  notion.notes["https://app.notion.com/p/profile-u4"] = '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef" icon="https://s3-us-west-2.amazonaws.com/secure.notion-static.com/f4/marta.jpg">';
  const asked = notion.calls.length;
  await store.loadPhotos();
  assert.equal(notion.calls.length, asked);
  await store.loadPhotos(true);
  assert.equal(store.state.photos.has("Marta Reis"), true);
});

test("profile links that Notion refused are looked for again when asked, not every minute", async () => {
  const notion = fakeNotion();
  notion.fail = { tool: "notion-search", error: { code: "tool_error", message: "Busy." } };
  const store = createStore(notion, () => {});
  await store.refresh();
  assert.equal(store.state.tasks.length, 10);
  assert.match(store.state.status, /^Updated .*No links to profiles: Busy\.$/);
  await store.refresh();
  assert.equal(notion.calls.filter((tool) => tool === "notion-search").length, 1);
  notion.fail = null;
  await store.refresh(true);
  assert.equal(store.state.profiles.get("u1"), "https://app.notion.com/p/profile-u1");
  assert.match(store.state.status, /^Updated [^.]*$/);
});

const PHOTO_PAGE = PHOTOS;
const slackPage = '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef" icon="https://avatars.slack-edge.com/2025-12-01/42_ab_192.png">';

test("a Slack picture is saved once to the photo page, then shown from there", async () => {
  const { notion, store } = await open();
  notion.notes["https://app.notion.com/p/profile-u4"] = slackPage;
  await Promise.all([store.loadPhotos(true), store.loadPhotos(true)]);
  assert.equal(store.state.photos.has("Marta Reis"), true);
  assert.match(notion.notes[PHOTO_PAGE], /## Marta Reis\n\n<image source="notion-file-block:[^"]*42_ab_192\.png/);
  assert.equal(notion.inputs.find(({ tool }) => tool === "notion-create-attachment").input.source_url, "https://avatars.slack-edge.com/2025-12-01/42_ab_192.png");
  const again = createStore(notion, () => {});
  await again.refresh();
  await again.loadPhotos(true);
  assert.equal(again.state.photos.has("Marta Reis"), true);
  assert.equal(notion.calls.filter((tool) => tool === "notion-create-attachment").length, 1);
});

test("a Slack picture that cannot be saved is named, and nothing is written", async () => {
  const { notion, store } = await open();
  notion.notes["https://app.notion.com/p/profile-u4"] = slackPage;
  notion.fail = { tool: "notion-create-attachment", error: { code: "tool_error", message: "Could not download." } };
  await store.loadPhotos();
  assert.equal(store.state.status, "No photo for Marta Reis. Could not download.");
  assert.doesNotMatch(notion.notes[PHOTO_PAGE], /Marta/);
});

// One write to Notion fails, the others go through

function failOnce(notion, tool, nth = 1) {
  const callTool = notion.callTool;
  let seen = 0;
  notion.callTool = async (server, name, input, options) => {
    if (name === tool && ++seen === nth) throw { code: "tool_error", message: "Busy." };
    return callTool(server, name, input, options);
  };
}

// Holds the answer to one tool until it is let go, to put a slow reply after a newer action

function hold(notion, tool) {
  const callTool = notion.callTool;
  let release;
  const held = new Promise((done) => { release = done; });
  notion.callTool = async (server, name, input, options) => {
    if (name === tool) await held;
    return callTool(server, name, input, options);
  };
  return release;
}

async function soon(isTrue) {
  for (let tries = 0; !isTrue() && tries < 50; tries++) await new Promise((done) => setTimeout(done, 2));
}

test("a failed save is still reported when a later one works", async () => {
  const { notion, store, find } = await open();
  failOnce(notion, "notion-update-page");
  store.move(find("Budget request"), "Today");
  store.move(find("Update the course notes"), "Next");
  await store.idle();
  assert.equal(find("Budget request").lane, "Next");
  assert.equal(find("Update the course notes").lane, "Next");
  assert.match(store.state.status, /^Not saved, so it was put back\. Busy\.$/);
  store.move(find("Budget request"), "Today");
  await store.idle();
  assert.equal(store.nextUndo().message, "Moved to Today");
  assert.match(store.state.status, /^Updated/);
});

test("a change to several tasks that stops halfway says how many were saved", async () => {
  const { notion, store, find } = await open();
  failOnce(notion, "notion-update-page", 2);
  await store.changePerson([find("Dataset access"), find("Cluster quota")], "u4", "ana");
  await store.idle();
  assert.deepEqual([find("Dataset access").people, find("Cluster quota").people], [["u1"], ["u4"]]);
  assert.match(store.state.status, /^Saved on 1 of 2 tasks only\. Busy\.$/);
});

test("a task deleted while its new text is still being checked stays deleted, and can be undone", async () => {
  const { notion, store, find } = await open();
  const release = hold(notion, "notion-get-users");
  const renaming = store.rename(find("Budget request"), "Budget for @Acme");
  store.remove(find("Budget request"));
  release();
  await renaming;
  await store.idle();
  assert.deepEqual([find("Budget request"), find("Budget for @Acme")], [undefined, undefined]);
  store.undo();
  await store.idle();
  assert.equal(find("Budget request").lane, "Next");
});

test("of two quick edits to a task's text, the newer one stays", async () => {
  const { notion, store, find, row } = await open();
  const task = find("Budget request"), release = hold(notion, "notion-get-users");
  const first = store.rename(task, "Budget for @Acme"), second = store.rename(task, "Budget for @Contoso");
  release();
  await Promise.all([first, second]);
  await store.idle();
  assert.ok(row("Budget for @Contoso"));
  const slow = store.rename(find("Budget for @Contoso"), "Budget for @Other");
  store.rename(find("Budget for @Contoso"), "Plain budget");
  await slow;
  await store.idle();
  assert.ok(row("Plain budget"));
});

test("a person picked for a task that was deleted meanwhile changes nothing", async () => {
  const { notion, store, find } = await open();
  const task = find("Dataset access"), release = hold(notion, "notion-get-users");
  const changing = store.changePerson([task], "u4", "tom.ward"), adding = store.addPerson(task, "tom.ward");
  store.remove(task);
  release();
  await Promise.all([changing, adding]);
  await store.idle();
  assert.equal(find("Dataset access"), undefined);
  assert.equal(store.nextUndo().message, "Deleted");
  assert.match(store.state.status, /^Updated/);
});

test("a note written while the dashboard refreshes is not replaced by the older one", async () => {
  const { notion, store, find } = await open();
  const task = find("Send evaluation results");
  await store.loadNotes(task);
  notion.delay = 5;
  store.refresh();
  const reopened = store.loadNotes(task);
  store.saveNotes(task, "Newer note");
  await reopened;
  await store.idle();
  assert.equal(store.state.notes.get(task.url).text, "Newer note");
});

test("a change made during a refresh keeps saying Saving until it is saved", async () => {
  const notion = fakeNotion(), said = [];
  notion.delay = 2;
  const isSaved = () => notion.rows.find((row) => row.Task === "Share the test set").Lane === "Done";
  const store = createStore(notion, () => said.push({ status: store?.state.status, isSaved: isSaved() }));
  const first = store.refresh();
  while (!store.state.loaded) await new Promise((done) => setTimeout(done, 1));
  store.finish(store.state.tasks.find((task) => task.title === "Share the test set"));
  const from = said.length;
  await first;
  await store.idle();
  assert.equal(said.slice(from).some(({ status, isSaved }) => status.startsWith("Updated") && !isSaved), false);
  assert.match(store.state.status, /^Updated/);
  assert.equal(store.nextUndo().message, "Done");
});

test("someone newly put on a task gets their profile and picture without waiting", async () => {
  const { notion, store, find } = await open();
  await store.loadPhotos();
  notion.notes["https://app.notion.com/p/profile-u6"] = '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef" icon="https://s3-us-west-2.amazonaws.com/secure.notion-static.com/f6/tom.jpg">';
  await store.addPerson(find("Budget request"), "tom.ward");
  await soon(() => store.state.photos.has("Tom Ward"));
  assert.equal(store.state.photos.has("Tom Ward"), true);
});

test("a person without a picture is looked for again when put on a task", async () => {
  const { notion, store, find } = await open();
  await store.loadPhotos();
  assert.equal(store.state.photos.has("Marta Reis"), false);
  notion.notes["https://app.notion.com/p/profile-u4"] = '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef" icon="https://s3-us-west-2.amazonaws.com/secure.notion-static.com/f4/marta.jpg">';
  await store.addPerson(find("Budget request"), "marta");
  await soon(() => store.state.photos.has("Marta Reis"));
  assert.equal(store.state.photos.has("Marta Reis"), true);
});

test("a directory page added later is found on Refresh, past the saved answer", async () => {
  const { notion, store } = await open();
  assert.equal(store.state.profiles.get("u2"), null);
  const callTool = notion.callTool, asked = [];
  notion.callTool = async (server, tool, input, options) => {
    if (tool === "notion-search") { asked.push(options.cache); return { payload: { results: [{ url: "https://app.notion.com/p/profile-u2" }] } }; }
    return callTool(server, tool, input, options);
  };
  await store.refresh();
  assert.equal(asked.length, 0);
  await store.refresh(true);
  assert.equal(store.state.profiles.get("u2"), "https://app.notion.com/p/profile-u2");
  assert.deepEqual(asked, [{ refresh: true }]);
});

test("a name written with a space at the end in Notion saves one picture, not one each time", async () => {
  const notion = fakeNotion(), callTool = notion.callTool;
  notion.callTool = async (server, tool, input, options) => {
    const answer = await callTool(server, tool, input, options);
    if (tool === "notion-get-users") for (const user of answer.payload.results) if (user.id === "u4") user.name = "Marta Reis ";
    return answer;
  };
  notion.notes["https://app.notion.com/p/profile-u4"] = slackPage;
  const store = createStore(notion, () => {});
  await store.refresh();
  await store.loadPhotos(true);
  await store.loadPhotos(true);
  assert.equal(store.state.photos.has("Marta Reis "), true);
  assert.equal(notion.calls.filter((tool) => tool === "notion-create-attachment").length, 1);
});

test("the notes of all open tasks are read once, and again only when asked", async () => {
  const { notion, store, find } = await open();
  const reads = () => notion.inputs.filter(({ tool, input }) => tool === "notion-fetch" && /\/t\d+$/.test(input.id)).length;
  const openTasks = store.state.tasks.filter((task) => task.lane !== "Done").length;
  await store.loadAllNotes();
  assert.match(store.state.notes.get(find("Send evaluation results").url).text, /table for Monday/);
  assert.equal(reads(), openTasks);
  await store.loadAllNotes();
  assert.equal(reads(), openTasks);
  await store.loadAllNotes(true);
  assert.equal(reads(), openTasks * 2);
});

test("when notes cannot be read, it says so once and stops", async () => {
  const { notion, store } = await open();
  notion.fail = { tool: "notion-fetch", error: { code: "tool_error", message: "Too many requests." } };
  const before = notion.calls.length;
  await store.loadAllNotes();
  assert.equal(notion.calls.length, before + 1);
  assert.match(store.state.status, /^Could not read the notes\./);
});

test("reordering tasks that had no order saves them together, and one Undo puts them all back", async () => {
  const { notion, store, find, row } = await open();
  for (const title of ["Pick a review date", "Budget request", "Update the course notes"]) Object.assign(row(title), { Lane: "Next", Order: undefined });
  await store.refresh();
  const shown = () => inLane(store.state.tasks, "Next").map((task) => task.title);
  const before = shown(), last = find(before[2]);
  store.move(last, "Next", reorder(store.state.tasks, "Next", last, find(before[1]), false));
  await store.idle();
  assert.deepEqual(shown(), [before[0], before[2], before[1]]);
  assert.equal(notion.rows.filter((saved) => saved.Lane === "Next" && saved.Order).length, 3);
  store.undo();
  await store.idle();
  assert.deepEqual(shown(), before);
});

test("dropping a task where it already is saves nothing", async () => {
  const { notion, store, find } = await open();
  const calls = notion.calls.length;
  store.move(find("Budget request"), "Next", []);
  await store.idle();
  assert.equal(notion.calls.length, calls);
});

test("undo goes back one change at a time, the latest first", async () => {
  const { store, find, row } = await open();
  store.finish(find("Share the test set"));
  store.finish(find("Budget request"));
  store.remove(find("Cluster quota"));
  await store.idle();
  assert.deepEqual([store.nextUndo().message, store.nextUndo().task.title], ["Deleted", "Cluster quota"]);
  store.undo();
  assert.deepEqual([store.nextUndo().message, store.nextUndo().task.title], ["Done", "Budget request"]);
  store.undo();
  store.undo();
  assert.equal(store.nextUndo(), undefined);
  await store.idle();
  assert.deepEqual([row("Cluster quota").Lane, row("Budget request").Lane, row("Share the test set").Lane], [undefined, "Next", "Today"]);
});

test("the last 100 changes can be undone", async () => {
  const { store, find, row } = await open();
  for (let day = 1; day <= 120; day++) store.change(find("Budget request"), { order: day }, "Moved");
  let undone = 0;
  while (store.nextUndo()) { store.undo(); undone++; }
  await store.idle();
  assert.equal(undone, 100);
  assert.equal(row("Budget request").Order, 20);
});

test("a finished task can still be brought back to its list after the page is opened again", async () => {
  const { notion, store, find, row } = await open();
  store.finish(find("Budget request"));
  store.finish(find("Dataset access"));
  await store.idle();
  const kept = JSON.parse(JSON.stringify(store.finished()));
  assert.deepEqual(kept.map(({ lane }) => lane), ["Next", null]);
  assert.doesNotMatch(JSON.stringify(kept), /Budget|Dataset/, "only the address and the list are kept, never the text");

  const later = createStore(notion, () => {}, [...kept, { url: "https://app.notion.com/p/gone", lane: "Today" }]);
  assert.equal(later.nextUndo(), undefined, "not before the tasks are read");
  await later.refresh();
  assert.equal(later.nextUndo().task.title, "Dataset access", "a task that is gone is skipped");
  later.undo();
  later.undo();
  await later.idle();
  assert.equal(later.nextUndo(), undefined);
  assert.deepEqual([row("Budget request").Lane, row("Dataset access").Lane, row("Budget request")["date:Done on:start"]], ["Next", undefined, undefined]);
  assert.deepEqual(later.finished(), []);
});

test("a finished task that was reopened in Notion is not offered again", async () => {
  const { notion, store, find, row } = await open();
  store.finish(find("Budget request"));
  await store.idle();
  row("Budget request").Lane = "Later";
  const later = createStore(notion, () => {}, store.finished());
  await later.refresh();
  assert.equal(later.nextUndo(), undefined);
});

test("a save that fails loses only its own step, and an undo can be tried again when Notion is away", async () => {
  const { notion, store, find, row } = await open();
  store.finish(find("Share the test set"));
  await store.idle();
  notion.fail = { tool: "notion-update-page", error: { code: "server_unavailable", message: "x" } };
  store.finish(find("Budget request"));
  await store.idle();
  assert.equal(store.nextUndo().task.title, "Share the test set");
  store.undo();
  await store.idle();
  assert.equal(find("Share the test set").lane, "Done");
  assert.equal(store.nextUndo().task.title, "Share the test set");
  notion.fail = null;
  store.undo();
  await store.idle();
  assert.equal(row("Share the test set").Lane, "Today");
});

test("an undo that Notion refuses for good does not block the ones before it", async () => {
  const { notion, store, find } = await open();
  store.finish(find("Share the test set"));
  store.finish(find("Budget request"));
  await store.idle();
  notion.fail = { tool: "notion-update-page", error: { code: "tool_error", message: "That page is gone." } };
  store.undo();
  await store.idle();
  assert.match(store.state.status, /That page is gone/);
  assert.equal(store.nextUndo().task.title, "Share the test set");
});

test("a Slack app link typed in a note is saved as its web link", async () => {
  const { notion, store, find } = await open();
  const task = find("Budget request"), app = "slackMessage://example.slack.com/C0123ABCD/1798475520.426199/1798475520.426199", web = "https://example.slack.com/archives/C0123ABCD/p1798475520426199";
  await store.loadNotes(task);
  store.saveNotes(task, app);
  await store.add("New one", "Next", { note: app });
  await store.idle();
  assert.deepEqual([notion.notes[task.url], store.state.notes.get(task.url).text, notion.notes[find("New one").url], store.state.notes.get(find("New one").url).text], [web, web, web, web]);
});

// Flags, subtasks and the waiting rule

test("choosing I wait on them moves the task to that list only, and undo brings it back", async () => {
  const { store, find, row } = await open();
  store.setWaiting(find("Send evaluation results"), "I wait on them");
  await store.idle();
  const saved = row("Send evaluation results");
  assert.deepEqual([saved.Lane ?? null, saved.Waiting, saved["date:Today since:start"] ?? null], [null, "I wait on them", null]);
  store.undo();
  await store.idle();
  assert.deepEqual([saved.Lane, saved.Waiting], ["Today", "They wait on me"]);
});

test("a suggestion that I now wait on someone also takes the task out of its list", async () => {
  const { notion, store, row } = await open();
  notion.suggestions.splice(0, 9, { url: "https://app.notion.com/p/s9", Suggestion: "Budget request", Kind: "Changed", Status: "Pending", "About task": '["https://app.notion.com/p/t6"]', "Proposed values": '{"waiting":"I wait on them"}' });
  await store.refresh();
  store.answer(true);
  await store.idle();
  assert.deepEqual([row("Budget request").Lane ?? null, row("Budget request").Waiting], [null, "I wait on them"]);
});

test("a new task keeps its flag, priority and tags, and only a flagged one mentions the flag", async () => {
  const { notion, store, row } = await open();
  await store.add("Pay rent #home", "Next", { flag: true, priority: "P2" });
  await store.add("Water plants p1 #home", "Next", { priority: "P2" });
  await store.add("Read", "Next");
  await store.idle();
  assert.deepEqual([row("Pay rent #home").Flag, row("Pay rent #home").Priority], ["__YES__", "P2"]);
  assert.equal(row("Water plants #home").Priority, "P1", "what was typed wins");
  assert.deepEqual([row("Read").Priority, "Flag" in row("Read")], ["P3", false]);
});

const T6 = "https://app.notion.com/p/t6";

test("ticking a subtask keeps what was changed in Notion meanwhile, and undo unticks it", async () => {
  const { notion, store, find } = await open();
  notion.notes[T6] = "- [ ] Ask\n- [ ] Send";
  await store.loadNotes(find("Budget request"));
  notion.notes[T6] = "New line\n- [x] Ask\n- [ ] Send";
  store.changeSubtask(find("Budget request"), { words: "Send", done: false }, { words: "Send", done: true });
  assert.match(store.state.notes.get(T6).text, /- \[x\] Send/, "shows at once");
  await store.idle();
  assert.equal(notion.notes[T6], "New line\n- [x] Ask\n- [x] Send");
  store.undo();
  await store.idle();
  assert.equal(notion.notes[T6], "New line\n- [x] Ask\n- [ ] Send");
});

test("a subtask that is gone from Notion is not written, and the page shows what is there", async () => {
  const { notion, store, find } = await open();
  notion.notes[T6] = "- [ ] Ask";
  await store.loadNotes(find("Budget request"));
  notion.notes[T6] = "- [ ] Ask Ana";
  store.changeSubtask(find("Budget request"), { words: "Ask", done: false }, { words: "Ask", done: true });
  await store.idle();
  assert.equal(notion.notes[T6], "- [ ] Ask Ana");
  assert.equal(store.state.notes.get(T6).text, "- [ ] Ask Ana");
  assert.match(store.state.status, /changed in Notion/);
});

test("the first subtask can be added to a task without a note", async () => {
  const { notion, store, find } = await open();
  await store.loadNotes(find("Budget request"));
  store.changeSubtask(find("Budget request"), null, { words: "Ask *Ana*", done: false });
  await store.idle();
  assert.equal(notion.notes[T6], "- [ ] Ask \\*Ana\\*");
});
