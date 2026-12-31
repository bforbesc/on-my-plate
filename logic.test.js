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
  assert.deepEqual(L.parseNewTask("review sun screen p1 brief", TODAY), { title: "review sun screen p1 brief", priority: null, due: null });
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

test("two tasks for one person form a group where the first of them is", () => {
  const blocks = L.groupTasks([
    task({ title: "solo", priority: "P2", order: 1 }),
    task({ title: "low", priority: "P3", order: 2, people: ["ana"] }),
    task({ title: "urgent", priority: "P1", order: 3, people: ["ana", "rui"] }),
    task({ title: "one", priority: "P3", order: 4, people: ["rui"] }),
  ]);
  assert.deepEqual(blocks.map((b) => [b.person, b.tasks.map((t) => t.title)]), [[null, ["solo"]], ["ana", ["low", "urgent"]], [null, ["one"]]]);
});

test("someone without a Notion account still counts as a person", () => {
  assert.deepEqual(L.peopleOf(task({ title: "x", people: ["u1"], other: "Anthropic, Bynd" })), ["u1", "name:Anthropic", "name:Bynd"]);
});

test("the first person on a task can be anyone, and that order survives saving", () => {
  for (const order of [["name:Acme", "u1"], ["u2", "name:Acme", "u1", "name:Bynd"], ["u1", "u2", "name:Acme"], ["name:Acme"], []]) {
    assert.deepEqual(L.peopleOf(L.asPeople(order)), order);
  }
  assert.deepEqual(L.asPeople(["u1", "name:Acme"]), { people: ["u1"], other: "Acme" });
});

test("people added or removed in Notion do not break the order", () => {
  assert.deepEqual(L.peopleOf({ people: ["u1", "u2"], other: "Acme, @" }), ["name:Acme", "u1", "u2"]);
  assert.deepEqual(L.peopleOf({ people: [], other: "Acme, @" }), ["name:Acme"]);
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
  assert.equal(L.subtitle(task({ title: "x", due: TODAY, todaySince: "2026-12-26" }), TODAY), "Day 3");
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

// Drags a task and gives back the titles as the list then shows them, and how many tasks had to be saved

function drag(tasks, lane, title, onto, isBelow = false) {
  const named = (name) => tasks.find((other) => other.title === name);
  const edits = L.reorder(tasks, lane, named(title), named(onto), isBelow);
  const after = tasks.map((other) => ({ ...other, ...(other === named(title) ? { lane } : {}), ...edits.find(([edited]) => edited === other)?.[1] }));
  const blocks = lane ? L.groupTasks(L.inLane(after, lane)) : L.iWaitOn(after);
  return [blocks.flatMap((block) => block.tasks.map((other) => other.title)).join(" "), edits.length];
}
const next = (title, order, more = {}) => task({ title, order, lane: "Next", ...more });

test("a dragged task lands above or below the task it is dropped on, saving only itself", () => {
  const list = [next("a", 1), next("b", 2), next("c", 3)];
  assert.deepEqual(drag(list, "Next", "c", "b"), ["a c b", 1]);
  assert.deepEqual(drag(list, "Next", "c", "a"), ["c a b", 1]);
  assert.deepEqual(drag(list, "Next", "a", "b", true), ["b a c", 1]);
  assert.deepEqual(drag(list, "Next", "a", "c", true), ["b c a", 1]);
  assert.deepEqual(drag([...list, task({ title: "d", order: 9, lane: "Later" })], "Next", "d", "b"), ["a d b c", 1]);
});

test("priority does not get in the way of the order made by hand", () => {
  const list = [next("must", 1, { priority: "P1" }), next("b", 2, { priority: "P2" }), next("c", 3, { priority: "P3" })];
  assert.deepEqual(drag(list, "Next", "c", "must"), ["c must b", 1]);
});

test("tasks without an order of their own, as when added in Notion, can be dragged too", () => {
  const list = [next("a", 0), next("b", 0), next("c", 0)];
  assert.equal(drag(list, "Next", "c", "b")[0], "a c b");
  assert.equal(drag(list, "Next", "a", "c", true)[0], "b c a");
});

test("tasks shown together under one person move together, and can be ordered among themselves", () => {
  const ana = { people: ["ana"] };
  const list = [next("a1", 1, ana), next("x", 2), next("y", 3), next("a2", 9, ana)];
  assert.equal(drag(list, "Next", "a1", "y", true)[0], "x y a1 a2");
  assert.equal(drag(list, "Next", "a1", "a2", true)[0], "a2 a1 x y");
  assert.equal(drag(list, "Next", "y", "a1", false)[0], "y a1 a2 x");
  assert.equal(drag(list, "Next", "y", "a2", true)[0], "a1 a2 y x");
});

test("the list I am waiting on can be ordered too", () => {
  const them = (title, order, person) => task({ title, order, lane: null, waiting: L.ON_THEM, people: [person] });
  const list = [them("m1", 1, "marta"), them("m2", 2, "marta"), them("n", 3, "nuno")];
  assert.equal(drag(list, null, "m2", "m1")[0], "m2 m1 n");
  assert.equal(drag(list, null, "n", "m1")[0], "n m1 m2");
});

test("a new task goes to the bottom, one that must happen today to the top", () => {
  const list = [next("a", 4), next("b", 7)];
  assert.equal(L.orderFor("P3", list), 8);
  assert.ok(L.orderFor("P1", list) < 4);
  assert.equal(L.orderFor("P3", []), 1);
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

test("Google links are recognised by kind, lookalikes are not", () => {
  const id = "1uMOPzSiMkwijOJXYl5tuFyCawbrbGy17";
  assert.deepEqual(L.linkedFile("https://docs.google.com/document/d/" + id + "/edit?tab=t.0#heading=h.x"), { app: "Google", id, kind: "Doc" });
  assert.deepEqual(L.linkedFile("https://docs.google.com/spreadsheets/u/1/d/" + id + "/edit#gid=0"), { app: "Google", id, kind: "Sheet" });
  assert.deepEqual(L.linkedFile("https://docs.google.com/presentation/d/" + id), { app: "Google", id, kind: "Slides" });
  assert.deepEqual(L.linkedFile("https://drive.google.com/file/d/" + id + "/view"), { app: "Google", id, kind: "File" });
  assert.deepEqual(L.linkedFile("https://drive.google.com/open?id=" + id), { app: "Google", id, kind: "File" });
  assert.deepEqual(L.linkedFile("https://drive.google.com/drive/folders/" + id), { app: "Google", id, kind: "Folder" });
  for (const url of ["https://example.com/document/d/" + id, "https://docs.google.com.example.com/document/d/" + id]) assert.notEqual(L.linkedFile(url).app, "Google");
  for (const url of ["http://docs.google.com/document/d/" + id, "", null]) assert.equal(L.linkedFile(url), null);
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
  assert.deepEqual(L.mentionAt("ask again @an", 13), { start: 10, typed: "an", sign: "@" });
  assert.deepEqual(L.mentionAt("@", 1), { start: 0, typed: "", sign: "@" });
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

test("under a task, a note shows its words, and leaves its links to their own chips", () => {
  const show = (text, editable = true) => L.notePreview({ text, editable });
  assert.equal(show("Ask first\n\nSee https://example.com/a and\nhttps://docs.google.com/document/d/review-doc-0123456789/edit"), "Ask first\nSee  and");
  assert.equal(show("3 < 4 > 2 ** 1"), "3 < 4 > 2 ** 1");
  assert.equal(show('# Plan\n**Bold** [agenda](https://example.com/b)\n<image source="x" />', false), "Plan\nBold agenda");
  assert.equal(show(" \n"), "");
  assert.equal(show("https://app.notion.com/p/team/Launch-plan-0123456789abcdef0123456789abcdef"), "");
  assert.equal(show("Old http://example.com/a"), "Old http://example.com/a");
});

test("a hover label sits centred under its button, stays on screen, and goes above when there is no room below", () => {
  const label = { width: 100, height: 30 }, screen = { width: 1000, height: 700 };
  const button = (left, top) => ({ left, top, width: 40, height: 40 });
  assert.deepEqual(L.tipPlace(button(500, 100), label, screen), { left: 470, top: 146 });
  assert.deepEqual(L.tipPlace(button(955, 100), label, screen), { left: 892, top: 146 });
  assert.deepEqual(L.tipPlace(button(0, 100), label, screen), { left: 8, top: 146 });
  assert.deepEqual(L.tipPlace(button(500, 650), label, screen), { left: 470, top: 614 });
});

test("Notion links are recognised, with the name in the address until the real one is known", () => {
  const id = "0123456789abcdef0123456789abcdef", page = (name) => ({ app: "Notion", id, kind: "Page", name });
  assert.deepEqual(L.linkedFile("https://app.notion.com/p/team/Launch-plan-" + id + "?source=copy_link"), page("Launch plan"));
  assert.deepEqual(L.linkedFile("https://www.notion.so/team/Launch-plan-" + id + "#" + id.replace("0", "f")), page("Launch plan"));
  assert.deepEqual(L.linkedFile("https://app.notion.com/p/" + id + "?v=" + id.replace("0", "f")), page(undefined));
  for (const url of ["https://example.com/Launch-plan-" + id, "https://app.notion.com.example.com/p/" + id, "https://app.notion.com/login"]) assert.notEqual(L.linkedFile(url).app, "Notion");
});

test("Slack messages and Gmail threads are recognised by the ids their tools ask for", () => {
  const slack = { app: "Slack", id: "D0123ABCD 1798400000.123456", kind: "message" };
  assert.deepEqual(L.linkedFile("https://team.slack.com/archives/D0123ABCD/p1798400000123456"), slack);
  assert.deepEqual(L.linkedFile("https://team.slack.com/archives/D0123ABCD/p1798400000123456?thread_ts=1798390000.000100&cid=D0123ABCD"), slack);
  assert.deepEqual(L.linkedFile("https://mail.google.com/mail/?authuser=me@example.com#all/thread-f:1234567890123456789|msg-f:1234567890123456999"), { app: "Gmail", id: "112210f47de98115", kind: "email" });
  for (const url of ["https://team.slack.com.example.com/archives/D0123ABCD/p1798400000123456", "https://example.com/#all/thread-f:1234567890123456789"]) assert.equal(L.linkedFile(url).id, undefined);
  assert.equal(L.linkedFile("https://team.slack.com/archives/C0123ABCD").app, "Slack");
  assert.equal(L.linkedFile("https://mail.google.com/mail/u/0/#inbox/FMfcgzExample").app, "Gmail");
});

test("other links are named from their address, with the site when it is not a known one", () => {
  const show = (url) => { const { app, kind, name } = L.linkedFile(url); return [app, name || [app, kind].filter(Boolean).join(" ")]; };
  assert.deepEqual(show("https://claude.ai/chat/0a1b2c3d-1111-2222-3333-444455556666"), ["Claude", "Claude chat"]);
  assert.deepEqual(show("https://claude.ai/artifact/2qqfdSb4S34UfxVxDs13cS"), ["Claude", "Claude artifact"]);
  assert.deepEqual(show("https://claude.com/partners/case-studies/"), ["Claude", "Case studies"]);
  assert.deepEqual(show("https://anthropic-partners.skilljar.com/path/partner-badge-claude-code"), ["Anthropic", "Partner badge claude code"]);
  assert.deepEqual(show("https://www.anthropic.com"), ["Anthropic", "Anthropic"]);
  assert.deepEqual(show("https://docs.aws.amazon.com/bedrock/latest/userguide/what-is-bedrock.html"), ["AWS", "What is bedrock"]);
  assert.deepEqual(show("https://us-east-1.console.aws.amazon.com/bedrock/home?region=us-east-1#/"), ["AWS", "Bedrock"]);
  assert.deepEqual(show("https://www.example.com/team_agenda?x=1"), ["example.com", "Team agenda · example.com"]);
  assert.deepEqual(show("https://example.com/d/8f3a2k9q"), ["example.com", "example.com"]);
  assert.deepEqual(show("https://claude.ai.example.com/pricing"), ["claude.ai.example.com", "Pricing · claude.ai.example.com"]);
  assert.deepEqual(show("https://claude.ai@example.com/pricing")[0], "claude.ai@example.com");
});

test("the drop line shows where a task will really land", () => {
  const ana = { people: ["ana"] };
  const list = [next("a", 1), next("b", 2, ana), next("c", 3, ana), next("d", 4)], away = task({ title: "x", lane: "Later" }), hers = task({ title: "y", lane: "Later", ...ana });
  const all = [...list, away, hers], named = (title) => all.find((other) => other.title === title);
  const line = (title, onto, isBelow) => { const place = L.landing(all, "Next", named(title), named(onto), isBelow); return place && [place.task.title, place.isBelow ? "below" : "above", place.isWhole ? "block" : "task"].join(" "); };
  assert.equal(line("x", "a", true), "a below block");
  assert.equal(line("x", "b", true), "b above block", "someone else's task never goes inside a person's group");
  assert.equal(line("x", "c", true), "c below block");
  assert.equal(line("y", "b", true), "c above task", "that person's own task does");
  assert.equal(line("y", "c", true), "c below task");
  assert.equal(line("c", "b", false), "b above task");
  assert.equal(line("a", "d", true), "d below block");
});

test("no drop line where dropping changes nothing", () => {
  const all = [next("a", 1), next("b", 2), next("c", 3)], [a, b, c] = all;
  assert.equal(L.landing(all, "Next", a, a, true), null);
  assert.equal(L.landing(all, "Next", a, b, false), null);
  assert.equal(L.landing(all, "Next", c, b, true), null);
});

test("a due date is late, today, soon or further away", () => {
  const sign = (due) => L.dueSign(task({ title: "x", due }), TODAY);
  assert.equal(sign(null), null);
  assert.deepEqual(sign("2026-12-20"), { state: "late", words: "Was due Sun 20 Dec" });
  assert.deepEqual(sign("2026-12-27"), { state: "late", words: "Was due yesterday" });
  assert.deepEqual(sign(TODAY), { state: "today", words: "Due today" });
  assert.deepEqual(sign(TODAY + "T18:00:00.000Z"), { state: "today", words: "Due today" });
  assert.deepEqual(sign("2026-12-29"), { state: "soon", words: "Due tomorrow" });
  assert.deepEqual(sign("2026-12-31"), { state: "soon", words: "Due Thu 31 Dec" });
  assert.deepEqual(sign("2027-01-01"), { state: "", words: "Due Fri 1 Jan" });
});

test("a closed list says how many of its tasks are late, due today or due soon", () => {
  const due = (...days) => days.map((day) => task({ title: "x", due: day }));
  assert.deepEqual(L.dueCounts(due("2026-12-20", "2026-12-01", TODAY, "2026-12-30", "2027-03-01", null), TODAY), [["late", "2 late"], ["today", "1 today"], ["soon", "1 soon"]]);
  assert.deepEqual(L.dueCounts(due(null, "2027-03-01"), TODAY), []);
});

test("people on a new task wait on me, unless something else was chosen", () => {
  assert.equal(L.waitingFor(undefined, "Next", true), L.ON_ME);
  assert.equal(L.waitingFor(undefined, "Next", false), null);
  assert.equal(L.waitingFor(undefined, null, true), L.ON_THEM);
  assert.equal(L.waitingFor(null, "Next", true), null);
  assert.equal(L.waitingFor(L.ON_THEM, "Next", false), L.ON_THEM);
});

test("a link in the Slack app's own form becomes the web link to that message", () => {
  const app = "slackMessage://example.slack.com/C0123ABCD/1798475520.426199/1798475520.426199", web = "https://example.slack.com/archives/C0123ABCD/p1798475520426199";
  assert.deepEqual(L.readNotes("<content>\n[" + app + "](" + app + ")\n</content>"), { text: web, editable: true });
  assert.deepEqual(L.takeLink("Update the chart " + app), { text: "Update the chart", link: web });
  assert.equal(L.linkedFile(web).id, "C0123ABCD 1798475520.426199");
});

test("a reply in a Slack thread keeps its thread, whichever of the two comes first", () => {
  const web = "https://example.slack.com/archives/C0123ABCD/p1798475600000100?thread_ts=1798475520.426199&cid=C0123ABCD";
  assert.equal(L.webLinks("slackMessage://example.slack.com/C0123ABCD/1798475600.000100/1798475520.426199"), web);
  assert.equal(L.webLinks("slackMessage://example.slack.com/C0123ABCD/1798475520.426199/1798475600.000100"), web);
});

// Tags, sorting and the waiting rule

test("a tag is a # and a word, so a number or a link is not one", () => {
  assert.deepEqual(L.tagsIn("Pay rent #home and #Flat-2, #ação"), ["#home", "#Flat-2", "#ação"]);
  assert.deepEqual(L.tagsIn("Follow order #2 at https://example.com/a#part, a#b"), []);
});

test("a tag at the end does not hide the date and priority typed next to it", () => {
  assert.deepEqual(L.parseNewTask("pay rent p1 #home fri #flat", TODAY), { title: "pay rent #home #flat", priority: "P1", due: "2027-01-01" });
});

test("typing # offers the tags already used, once each, but not one that is complete", () => {
  const tasks = ["a #home", "b #Home #holiday", "c #work"].map((title) => task({ title }));
  assert.deepEqual(L.mentionAt("pay rent #ho", 12), { start: 9, typed: "ho", sign: "#" });
  assert.deepEqual(L.offerTags("", tasks).map(({ name }) => name), ["holiday", "home", "work"]);
  assert.deepEqual(L.offerTags("ho", tasks).map(({ name }) => name), ["holiday", "home"]);
  assert.deepEqual(L.offerTags("home", tasks), []);
});

test("lists can be sorted by due date or by tag, and what has none goes last", () => {
  const all = [next("late #work", 3, { due: "2026-12-01" }), next("plain", 1), next("soon #Home", 2, { due: "2026-12-30" }), next("also #home", 4)];
  const show = (by) => L.inLane(all, "Next", by).map(({ title }) => title);
  assert.deepEqual(show(undefined), ["plain", "soon #Home", "late #work", "also #home"]);
  assert.deepEqual(show(L.SORTS.due), ["late #work", "soon #Home", "plain", "also #home"]);
  assert.deepEqual(show(L.SORTS.tag), ["soon #Home", "also #home", "late #work", "plain"]);
  const waits = all.map((one, i) => ({ ...one, lane: null, waiting: L.ON_THEM, people: ["ana", "rui"][i % 2] ? [["ana", "rui"][i % 2]] : [] }));
  assert.deepEqual(L.iWaitOn(waits, L.SORTS.due).map(({ person, tasks }) => [person, tasks.map(({ title }) => title)]), [["ana", ["late #work", "soon #Home"]], ["rui", ["plain", "also #home"]]]);
});

test("a flag is a checkbox in Notion", () => {
  assert.equal(L.fromRow({ url: "u", Task: "x", Flag: "__YES__" }).flag, true);
  assert.equal(L.fromRow({ url: "u", Task: "x", Flag: "__NO__" }).flag, false);
  assert.equal(L.fromRow({ url: "u", Task: "x" }).flag, false);
  assert.deepEqual(L.toProperties({ flag: true }), { Flag: "__YES__" });
  assert.deepEqual(L.toProperties({ flag: false }), { Flag: "__NO__" });
});

test("checkboxes made in Notion show as lines of the note", () => {
  assert.equal(L.notePreview({ text: "Bring keys\n- [ ] Call\n- [x] Pack", editable: true }), "Bring keys\n- [ ] Call\n- [x] Pack");
});

test("dragging in a sorted list keeps what is on screen, with the dragged task in its new place", () => {
  const list = [next("late", 3, { due: "2026-12-01" }), next("soon", 1, { due: "2026-12-30" }), next("none", 2)], [late, , none] = list;
  const by = L.SORTS.due, away = task({ title: "away", lane: "Later", order: 9 }), all = [...list, away];
  const shown = (moved, orders) => { const now = all.map((one) => ({ ...one, ...(one === moved ? { lane: "Next" } : {}), ...orders.find(([other]) => other === one)?.[1] })); return L.inLane(now, "Next").map(({ title }) => title).join(" "); };
  assert.equal(L.landing(all, "Next", none, late, false, by).task, late, "the line shows");
  assert.equal(shown(none, L.reorder(all, "Next", none, late, false, by)), "none late soon");
  assert.equal(shown(away, L.reorder(all, "Next", away, late, true, by)), "late away soon none");
  assert.deepEqual(L.reorder(all, "Next", none, none, false, by), [], "dropped where it was");
});

test("a due date can be picked as today, tomorrow or next week", () => {
  assert.deepEqual(L.quickDays(TODAY), [["Today", TODAY], ["Tomorrow", "2026-12-29"], ["Next week", "2027-01-04"]]);
});

test("a # left without a word is not kept", () => {
  assert.equal(L.withoutBareTag("Pay rent #"), "Pay rent");
  assert.equal(L.withoutBareTag("#"), "");
  assert.equal(L.withoutBareTag("Pay rent #home"), "Pay rent #home");
});

test("search finds words, people with @ and tags with #, and all of them together", () => {
  const finds = (search) => L.isFound(search, "Send the café bill #course @Nova", ["Ana Silva", "Big Client"]);
  for (const search of ["", "send the", "cafe", "silva", "@ana", "@ana.silva", "@silva", "@big client", "@nova", "#cour", "#course @ana bill", "@", "#", "bill #"]) assert.ok(finds(search), search);
  for (const search of ["@rui", "@lient", "#bill", "#ourse", "course @rui", "@send", "#ana", "bills"]) assert.ok(!finds(search), search);
  assert.ok(L.isFound("@", "Nobody is on this one", []));
});
