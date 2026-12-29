import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "./page/store.js";
import { sweep } from "./page/sweep.js";
import { fakeNotion } from "./fake-notion.js";
import { SUGGESTIONS } from "./page/config.js";
import { localDate } from "./page/logic.js";

async function open() {
  const fake = fakeNotion();
  const store = createStore(fake, () => {});
  await store.refresh();
  const steps = [];
  const run = () => sweep({ mcp: fake, ask: fake.sample, state: store.state, onStep: (step) => steps.push(step) });
  const added = () => fake.suggestions.slice(3).filter((row) => row.Kind !== "Sweep log");
  const logs = () => fake.suggestions.slice(3).filter((row) => row.Kind === "Sweep log");
  return { fake, store, run, added, logs, steps };
}

test("a check files what Claude found as suggestions the dashboard can show and accept", async () => {
  const { fake, store, run, steps } = await open();
  assert.equal(await run(), "2 new suggestions");
  assert.deepEqual(steps, ["Reading Slack", "Reading Gmail", "Asking Claude", "Saving"]);
  await store.refresh();
  const asked = store.state.suggestions.find((s) => s.title === "Send Marta the room list");
  assert.deepEqual([asked.kind, asked.why, asked.source.startsWith("https://chat.example.com/D1/")], ["New", "Marta asked for it by Friday.", true]);
  assert.deepEqual([asked.values.people, asked.values.waiting, asked.values.waitingSince], [["u4"], "They wait on me", localDate(new Date(fake.slack[0].at))]);
  const done = store.state.suggestions.find((s) => s.title === "Logo approval");
  assert.deepEqual([done.kind, done.about, done.values, done.source], ["Looks done", "https://app.notion.com/p/t10", { lane: "Done" }, "https://mail.example.com/#m1a"]);
});

test("a check only reads Slack and Gmail, and only writes to Suggestions", async () => {
  const { fake, run } = await open();
  const rows = structuredClone(fake.rows);
  fake.inputs.length = 0;
  await run();
  assert.deepEqual(new Set(fake.inputs.filter((c) => c.server !== "Notion").map((c) => c.tool)), new Set(["slack_read_user_profile", "slack_search_public_and_private", "search_threads", "get_thread"]));
  const writes = fake.inputs.filter((c) => /create|update/.test(c.tool));
  assert.deepEqual(writes.map((c) => c.input.parent.data_source_id), [SUGGESTIONS]);
  assert.deepEqual(fake.rows, rows);
});

test("Claude gets every page of messages, the open tasks and the earlier suggestions", async () => {
  const { fake, run } = await open();
  fake.slack.push({ channel: "D1", name: "DM", from: "Marta Reis <marta@example.com>", at: Date.now() - 60000, text: "And the keys please" });
  await run();
  for (const text of ["room list by Friday", "Sure, will do", "And the keys please", "The logo is approved.", "Budget request", "Send the room list", "me@example.com"]) assert.ok(fake.prompts[0].includes(text), text);
});

test("checking twice does not suggest the same message twice", async () => {
  const { fake, store, run, added } = await open();
  await run();
  for (const row of added()) row.Status = "Dismissed";
  await store.refresh();
  assert.equal(await run(), "Nothing new");
  assert.equal(added().length, 2);
  assert.equal(fake.suggestions.length, 7);
});

test("the next check starts a day before the last one, and ignores the other sweep's log", async () => {
  const { fake, run, logs } = await open();
  const after = () => Number(fake.inputs.findLast((c) => c.tool === "slack_search_public_and_private").input.after) * 1000;
  const days = (time) => Math.round((Date.now() - time) / 86400000);
  await run();
  assert.equal(days(after()), 14);
  assert.match(logs()[0].Why, /3 Slack messages and 1 email/);
  await run();
  assert.equal(days(after()), 1);
});

test("made-up sources, unknown tasks and wrong values are left out and counted", async () => {
  const { fake, run, added } = await open();
  fake.answer = [
    { from: "S99", kind: "New", title: "Pay this", why: "x" },
    { from: "S2", kind: "Looks done", task: "T99", why: "x" },
    { from: "S2", kind: "Delete everything", title: "x", why: "x" },
    { from: "S2", kind: "New", title: "Good one", why: "y", waiting: "me", lane: "Trash", priority: "P9", due: "soon", people: [{ name: "Reis, Marta" }] },
  ];
  assert.equal(await run(), "1 new suggestion. 3 answers from Claude could not be used");
  assert.deepEqual(JSON.parse(added()[0]["Proposed values"].replace(/\\([^A-Za-z0-9\s])/g, "$1")), { lane: "Next", priority: "P2", waiting: "They wait on me", waitingSince: localDate(new Date(fake.slack[0].at)), other: "Reis Marta" });
});

test("something the user waits for gets no list", async () => {
  const { fake, store, run } = await open();
  fake.answer = [{ from: "S2", kind: "New", title: "Keys from Marta", why: "y", lane: "Today", waiting: "them" }];
  await run();
  await store.refresh();
  const { values } = store.state.suggestions.find((s) => s.title === "Keys from Marta");
  assert.deepEqual([values.waiting, "lane" in values], ["I wait on them", false]);
});

test("when Slack, Gmail or Claude fails, it says which one and saves nothing", async () => {
  const cases = [
    ["slack_search_public_and_private", { code: "needs_reauth" }, /Reconnect Slack/],
    ["search_threads", { code: "approval_required" }, /permission to use Gmail/],
    ["sample", { code: "not_granted" }, /permission to ask Claude/],
    ["notion-create-pages", { code: "server_unavailable" }, /Notion isn't answering/],
  ];
  for (const [tool, error, message] of cases) {
    const { fake, run } = await open();
    fake.fail = { tool, error };
    await assert.rejects(run(), message);
    assert.equal(fake.suggestions.length, 3, tool);
  }
});

test("a Slack answer in an unknown form is an error, not an empty result", async () => {
  const { fake, run } = await open();
  const real = fake.callTool;
  fake.callTool = async (server, tool, input) => (tool === "slack_search_public_and_private" ? { payload: { results: "Something else", pagination_info: "" } } : real(server, tool, input));
  await assert.rejects(run(), /Slack answered in a form/);
});

test("with no messages, Claude is not asked", async () => {
  const { fake, run, logs } = await open();
  fake.slack.length = fake.mail.length = 0;
  assert.equal(await run(), "Nothing new");
  assert.equal(fake.prompts.length, 0);
  assert.equal(logs().length, 1);
});

test("a check works when the workspace's Notion limit is used up", async () => {
  const { fake, run } = await open();
  fake.limitReached = true;
  assert.equal(await run(), "2 new suggestions");
});
