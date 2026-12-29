import test from "node:test";
import assert from "node:assert/strict";
import * as L from "./page/logic.js";

const TODAY = "2026-12-28"; // a Monday
const task = (over) => ({ ...L.EMPTY_TASK, url: over.title, lane: "Today", priority: "P3", ...over });

test("a Notion row becomes a task", () => {
  const row = { Task: "\\[draft\\] a\\_b", Lane: "Today", Priority: "P1", Waiting: "I wait on them", People: '["user://u1","user://u2"]', "Other people": "Anthropic", "date:Due:start": "2026-12-30", Order: 2.5, Source: "https://x.y", url: "u" };
  const t = L.fromRow(row);
  assert.equal(t.title, "[draft] a_b");
  assert.deepEqual(t.people, ["u1", "u2"]);
  assert.equal(t.due, "2026-12-30");
  assert.equal(t.order, 2.5);
  assert.equal(L.fromRow({ Task: "x", url: "u" }).lane, null);
});

test("changes become Notion properties", () => {
  assert.deepEqual(L.toProperties({ title: "a [b]", lane: null, due: null, people: ["u1"], order: 1 }),
    { Task: "a \\[b\\]", Lane: null, "date:Due:start": null, People: ["u1"], Order: 1 });
  assert.throws(() => L.toProperties({ nonsense: 1 }), /nonsense/);
});

test("escaping round trips and leaves links alone", () => {
  for (const text of ["a_b *c* [d] <e> $5 {f} `g` h\\i", "see https://x.com/a_b?c=1 ok", "- [ ] box\n- [x] done"])
    assert.equal(L.fromMarkdown(L.toMarkdown(text)), text);
  assert.equal(L.toMarkdown("https://x.com/a_b"), "https://x.com/a_b");
});

test("notes: plain text is editable, formatted text is not", () => {
  const page = (body) => "<page>\n<content>\n" + body + "\n</content>\n</page>";
  assert.deepEqual(L.readNotes(page("One<br />Two \\$5")), { text: "One\nTwo $5", editable: true });
  assert.equal(L.readNotes(page("Some **bold**")).editable, false);
  assert.equal(L.readNotes(page('<page url="https://a">Child</page>')).editable, false);
  assert.deepEqual(L.readNotes("<page>\n<blank-page>x</blank-page>\n</page>"), { text: "", editable: true });
});

test("quick add reads person, priority and date from the end", () => {
  assert.deepEqual(L.parseNewTask("send slides p2 fri", TODAY), { title: "send slides", priority: "P2", due: "2027-01-01" });
  assert.deepEqual(L.parseNewTask("review sun screen p1 brief", TODAY), { title: "review sun screen p1 brief", priority: "P3", due: null });
  assert.equal(L.parseNewTask("call bank mon", TODAY).due, "2027-01-04");
  assert.equal(L.parseNewTask("call bank today", TODAY).due, TODAY);
  assert.equal(L.parseNewTask("call bank tomorrow", TODAY).due, "2026-12-29");
  assert.equal(L.parseNewTask("mail a@b.com", TODAY).title, "mail a@b.com");
  assert.equal(L.parseNewTask("p2", TODAY).title, "");
});

test("a mention finds one person or says who it could be", () => {
  const users = [{ id: "1", name: "Ana Silva", email: "ana@x.com" }, { id: "2", name: "João Costa", email: "joao.costa@x.com" }, { id: "3", name: "João Dias", email: "joao@x.com" }];
  assert.equal(L.matchPeople("ana", users)[0].id, "1");
  assert.equal(L.matchPeople("joao", users).length, 2);
  assert.deepEqual(L.matchPeople("joao.costa", users).map((u) => u.id), ["2"]);
  assert.deepEqual(L.matchPeople("zoe", users), []);
});

test("two tasks for one person form a group at the most urgent position", () => {
  const blocks = L.groupTasks([
    task({ title: "solo", priority: "P2", order: 1 }),
    task({ title: "low", priority: "P3", order: 2, people: ["ana"] }),
    task({ title: "urgent", priority: "P1", order: 3, people: ["ana", "rui"] }),
    task({ title: "one", priority: "P3", order: 4, people: ["rui"] }),
  ]);
  assert.deepEqual(blocks.map((b) => [b.person, b.tasks.map((t) => t.title)]), [["ana", ["urgent", "low"]], [null, ["solo"]], [null, ["one"]]]);
});

test("someone without a Notion account still counts as a person", () => {
  assert.deepEqual(L.peopleOf(task({ title: "x", people: ["u1"], other: "Anthropic, Bynd" })), ["u1", "name:Anthropic", "name:Bynd"]);
});

test("the People column counts who waits on me and lists what I wait for", () => {
  const tasks = [
    task({ title: "a", waiting: "They wait on me", people: ["ana"], waitingSince: "2026-12-26" }),
    task({ title: "b", waiting: "They wait on me", people: ["ana"], waitingSince: "2026-12-20" }),
    task({ title: "gone", lane: "Done", waiting: "They wait on me", people: ["ana"], waitingSince: "2026-01-01" }),
    task({ title: "c", lane: null, waiting: "I wait on them", people: ["rui", "ana"], waitingSince: TODAY }),
    task({ title: "chased", lane: "Today", waiting: "I wait on them", people: ["rui"] }),
  ];
  assert.deepEqual(L.waitingOnMe(tasks).map((row) => [row.person, row.tasks.length, row.since]), [["ana", 2, "2026-12-20"]]);
  assert.deepEqual(L.iWaitOn(tasks).map((g) => [g.person, g.tasks.map((t) => t.title)]), [["rui", ["c"]]]);
});

test("a task with neither lane nor waiting is still shown", () => {
  assert.deepEqual(L.unplaced([task({ title: "lost", lane: null }), task({ title: "w", lane: null, waiting: "I wait on them" })]).map((t) => t.title), ["lost"]);
});

test("ages and notes under a task", () => {
  assert.equal(L.age(TODAY, TODAY), "today");
  assert.equal(L.age("2026-12-27", TODAY), "1 day");
  assert.equal(L.age("2026-12-20", TODAY), "8 days");
  assert.equal(L.subtitle(task({ title: "x", due: TODAY, todaySince: "2026-12-26" }), TODAY), "Due today, day 3");
  assert.equal(L.subtitle(task({ title: "x", due: "2026-12-30" }), TODAY), "Due Wed 30 Dec");
  assert.equal(L.subtitle(task({ title: "x", due: "2026-12-20" }), TODAY), "Was due Sun 20 Dec");
  assert.equal(L.subtitle(task({ title: "x", todaySince: "2026-12-26" }), TODAY), "Day 3");
  assert.equal(L.subtitle(task({ title: "x" }), TODAY), "");
});

test("moving a task sets the dates that go with the lane", () => {
  assert.deepEqual(L.moveTo("Today", TODAY), { lane: "Today", todaySince: TODAY, doneOn: null });
  assert.deepEqual(L.moveTo("Next", TODAY), { lane: "Next", todaySince: null, doneOn: null });
  assert.deepEqual(L.moveTo("Done", TODAY), { lane: "Done", doneOn: TODAY });
  assert.deepEqual(L.moveTo(null, TODAY), { lane: null, todaySince: null, doneOn: null });
});

test("a task can be moved to four lists, and Ongoing has no dates of its own", () => {
  assert.deepEqual(L.LANES, ["Today", "Next", "Later", "Ongoing"]);
  assert.deepEqual(L.moveTo("Ongoing", TODAY), { lane: "Ongoing", todaySince: null, doneOn: null });
});

test("dropping before a task takes the midpoint, within the same priority", () => {
  const list = [task({ title: "a", order: 1 }), task({ title: "b", order: 2 }), task({ title: "c", order: 3 })];
  assert.equal(L.orderBefore(list, list[1], list[2]), 1.5);
  assert.equal(L.orderBefore(list, list[0], list[2]), 0);
  assert.equal(L.orderBefore(list, null, list[0]), 4);
});

test("a suggestion is read, and only known fields may be written", () => {
  const row = { Suggestion: "Do x", Kind: "New", "Proposed values": '\\{"lane":"Next","people":\\["u1"\\]\\}', Why: "because", Status: "Pending", Source: "https://a.b", url: "https://app.notion.com/p/abc" };
  const s = L.fromSuggestion(row);
  assert.deepEqual(s.values, { lane: "Next", people: ["u1"] });
  assert.equal(s.about, null);
  assert.throws(() => L.suggestedChange({ ...row, "Proposed values": "not json" }), /could not be read/);
  assert.throws(() => L.suggestedChange({ ...row, "Proposed values": '{"url":"x"}' }), /url/);
});

test("only https links are used", () => {
  assert.equal(L.safeLink("https://a.b"), "https://a.b");
  assert.equal(L.safeLink("javascript:alert(1)"), null);
});

test("links and page mentions come back from Notion as plain links", () => {
  const body = 'See [https://example.com/a\\_b?x=1](https://example.com/a_b?x=1) and <mention url="https://app.notion.com/p/123" type="database">Tasks</mention>\n\n- one \\~ two \\| three # five\n\n- [x] ticked \\{six\\}';
  assert.deepEqual(L.readNotes("<content>\n" + body + "\n</content>"), { text: "See https://example.com/a_b?x=1 and https://app.notion.com/p/123\n\n- one ~ two | three # five\n\n- [x] ticked {six}", editable: true });
  assert.equal(L.readNotes("<content>\n[a label](https://x.y)\n</content>").editable, false);
});

test("Google links are recognised by kind, other links are not", () => {
  const id = "1uMOPzSiMkwijOJXYl5tuFyCawbrbGy17";
  assert.deepEqual(L.googleFile("https://docs.google.com/document/d/" + id + "/edit?tab=t.0#heading=h.x"), { id, kind: "Doc" });
  assert.deepEqual(L.googleFile("https://docs.google.com/spreadsheets/u/1/d/" + id + "/edit#gid=0"), { id, kind: "Sheet" });
  assert.deepEqual(L.googleFile("https://docs.google.com/presentation/d/" + id), { id, kind: "Slides" });
  assert.deepEqual(L.googleFile("https://drive.google.com/file/d/" + id + "/view"), { id, kind: "File" });
  assert.deepEqual(L.googleFile("https://drive.google.com/open?id=" + id), { id, kind: "File" });
  assert.deepEqual(L.googleFile("https://drive.google.com/drive/folders/" + id), { id, kind: "Folder" });
  for (const url of ["https://example.com/document/d/" + id, "https://docs.google.com.example.com/document/d/" + id, "http://docs.google.com/document/d/" + id, "", null]) assert.equal(L.googleFile(url), null);
});

test("a link pasted in a task is taken out of its text", () => {
  assert.deepEqual(L.takeLink("Review https://example.com/a?b=1 @ana p2"), { text: "Review @ana p2", link: "https://example.com/a?b=1" });
  assert.deepEqual(L.takeLink("No link here"), { text: "No link here", link: null });
});

test("removing a link from a note leaves the rest, also a longer link that starts the same", () => {
  const link = "https://docs.google.com/document/d/abc/edit";
  assert.equal(L.withoutLink("Plan " + link + " and " + link + "#two\nAgain " + link, link), "Plan and " + link + "#two\nAgain");
});

test("no source is saved as empty, not as an empty text", () => {
  assert.deepEqual(L.toProperties({ source: "" }), { Source: null });
});

test("a task without people has no row under Waiting on me", () => {
  const rows = L.waitingOnMe([{ ...L.EMPTY_TASK, title: "Reply", lane: "Next", waiting: L.ON_ME, waitingSince: "2026-03-02" }]);
  assert.deepEqual(rows, []);
});

test("the name being typed after @ is found at the cursor", () => {
  assert.deepEqual(L.mentionAt("ask again @an", 13), { start: 10, typed: "an" });
  assert.deepEqual(L.mentionAt("@", 1), { start: 0, typed: "" });
  assert.equal(L.mentionAt("ask again @ana ok", 17), null);
  assert.equal(L.mentionAt("mail ana@example.com", 20), null);
});

test("people are offered by the start of any of their names or their email", () => {
  const users = [{ name: "Ana Silva", email: "ana@example.com" }, { name: "João Leão", email: "jl@example.com" }, { name: "Tom Hale", email: "tom.hale@example.com" }, { name: "Alessandro Lima", email: "al@example.com" }];
  const names = (typed) => L.offerPeople(typed, users).map((user) => user.name);
  assert.deepEqual(names("le"), ["João Leão"]);
  assert.deepEqual(L.offerPeople("ma", [{ name: "Rui Matos" }, { name: "Marta Reis" }]).map((user) => user.name), ["Marta Reis", "Rui Matos"], "first names come first");
  assert.deepEqual(names("joao.l"), ["João Leão"]);
  assert.deepEqual(names("tom.h"), ["Tom Hale"]);
  assert.deepEqual(names(""), users.map((user) => user.name));
});

test("a full name with dots finds that one person, also when the first name is shared", () => {
  const users = [{ id: 1, name: "Tom Hale", email: "th@example.com" }, { id: 2, name: "Tom Ward", email: "tw@example.com" }];
  assert.equal(L.handle(users[1]), "Tom.Ward");
  assert.deepEqual(L.matchPeople("Tom.Ward", users).map((user) => user.id), [2]);
  assert.equal(L.matchPeople("tom", users).length, 2);
});

test("a comma after a name is not part of it", () => {
  assert.deepEqual(L.mentionsIn("ask @ana, then @tom.hale."), ["ana", "tom.hale"]);
  assert.equal(L.withoutMentions("ask @ana, then @Acme Labs", ["ana"]), "ask then @Acme Labs");
});

test("an uploaded picture on a People Directory page can be read, any other icon cannot", () => {
  const page = (icon) => '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef"' + icon + '>\n<content>Hello</content>';
  assert.equal(L.pictureOf(page(' icon="https://s3-us-west-2.amazonaws.com/secure.notion-static.com/f1/Ana_Silva.jpg"'), "s1"),
    "notion-file-block://01234567-89ab-cdef-0123-456789abcdef/f1?space_id=s1&name=Ana_Silva.jpg");
  assert.equal(L.pictureOf(page(' icon="attachment:f2:Ana_Silva.jpg"'), "s1"), "notion-file-block://01234567-89ab-cdef-0123-456789abcdef/f2?space_id=s1&name=Ana_Silva.jpg");
  assert.equal(L.pictureOf(page(' icon="https://avatars.example.com/ana.png"'), "s1"), null);
  assert.equal(L.pictureOf(page(""), "s1"), null);
});

test("only a picture kept by Slack is taken from a web link", () => {
  const page = (icon) => '<page url="https://app.notion.com/p/0123456789abcdef0123456789abcdef" icon="' + icon + '">';
  assert.equal(L.slackPictureOf(page("https://avatars.slack-edge.com/2025-12-01/42_ab_192.png")), "https://avatars.slack-edge.com/2025-12-01/42_ab_192.png");
  assert.equal(L.slackPictureOf(page("https://pictures.example.com/ana.png")), null);
  assert.equal(L.slackPictureOf(page("https://avatars.slack-edge.com.example.com/ana.png")), null);
});

test("under a task, a note shows its text and links, and leaves Google files to their own chips", () => {
  const show = (text, editable = true) => L.notePreview({ text, editable });
  assert.deepEqual(show("Ask first\n\nSee https://example.com/a and\nhttps://docs.google.com/document/d/review-doc-0123456789/edit"),
    [{ text: "Ask first\nSee " }, { link: "https://example.com/a" }, { text: " and" }]);
  assert.deepEqual(show("3 < 4 > 2 ** 1"), [{ text: "3 < 4 > 2 ** 1" }]);
  assert.deepEqual(show('# Plan\n**Bold** [agenda](https://example.com/b)\n<image source="x" />', false), [{ text: "Plan\nBold agenda " }, { link: "https://example.com/b" }]);
  assert.deepEqual(show(" \n"), []);
  assert.deepEqual(show("https://docs.google.com/document/d/review-doc-0123456789/edit"), []);
});
