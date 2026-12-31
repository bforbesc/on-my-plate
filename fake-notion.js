// An in-memory stand-in for the Notion, Slack and Gmail connectors and for Claude, with made-up tasks and messages. Used by tests and the local preview only.
import * as C from "./page/config.js";

const today = new Date();
const day = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, "0")).join("-"); };
const users = [["u1", "Ana Silva", "ana@example.com"], ["u2", "Rui Matos", "rui@example.com"], ["u3", "Priya Nair", "priya@example.com"], ["u4", "Marta Reis", "marta@example.com"], ["u5", "Tom Hale", "tom.hale@example.com"], ["u6", "Tom Ward", "tom.ward@example.com"]].map(([id, name, email]) => ({ type: "person", id, name, email }));

export function fakeNotion() {
  let next = 100;
  const rows = [], notes = {}, calls = [];
  const add = (id, Task, Lane, Priority, who = [], more = {}) => rows.push({ url: "https://app.notion.com/p/" + id, Task, Lane, Priority, People: JSON.stringify(who.map((u) => "user://" + u)), "Other people": "", Order: rows.length + 1, Source: "", "Suggestion key": "", ...more });
  const onMe = (n) => ({ Waiting: "They wait on me", "date:Waiting since:start": day(-n) }), onThem = (n) => ({ Waiting: "I wait on them", "date:Waiting since:start": day(-n) });
  add("t1", "Mission support handover", "Today", "P1", [], { "date:Due:start": day(0) });
  add("t2", "Send evaluation results", "Today", "P2", ["u1"], { ...onMe(2), "date:Today since:start": day(-2) });
  add("t3", "Share the test set", "Today", "P2", ["u1"], onMe(1));
  add("t4", "Comment on the paper draft #course", "Today", "P2", ["u2", "u1"], onMe(4));
  add("t5", "Pick a review date", "Next", "P2", ["u3"], { ...onMe(1), Flag: "__YES__" });
  add("t6", "Budget request", "Next", "P2", [], { "date:Due:start": day(3), Source: "https://docs.google.com/spreadsheets/d/budget-sheet-0123456789/edit#gid=0" });
  add("t7", "Update the course notes", "Later", "P3", [], { "date:Due:start": day(-1), Source: "https://app.notion.com/p/team/Course-outline-fedcba9876543210fedcba9876543210?source=copy_link" });
  add("t8", "Dataset access", undefined, undefined, ["u4"], { ...onThem(6), "date:Due:start": day(-3), Source: "https://example.com/doc" });
  add("t9", "Cluster quota", undefined, undefined, ["u4"], { ...onThem(3), "date:Due:start": day(1) });
  add("t10", "Logo approval", undefined, undefined, [], { ...onThem(8), "Other people": "Northwind" });
  notes["https://app.notion.com/p/t2"] = "She needs the table for Monday.<br />Include the new baseline.";
  notes["https://app.notion.com/p/t4"] = "- [x] Read it\n- [ ] Check the figures\n- [ ] Send comments";
  notes["https://app.notion.com/p/t5"] = "Thursday suits everyone. Agenda: https://example.com/agenda\nhttps://docs.google.com/document/d/review-doc-0123456789/edit";
  notes[C.PHOTOS] = 'The first photo under each name.\n\n## Ana Silva\n\n<image source="notion-file-block://b1/f1?space_id=s&name=ana.png" />\n\n## Rui Matos\n\n## Priya Nair\n\n<image source="notion-file-block://b3/f3?space_id=s&name=priya.png">On holiday</image>';
  const portrait = (colour) => btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 60"><rect width="40" height="60" fill="${colour}"/><circle cx="20" cy="24" r="9" fill="#fff"/><circle cx="20" cy="52" r="17" fill="#fff"/></svg>`);
  const suggestions = [
    { url: "https://app.notion.com/p/s1", Suggestion: "Budget request.", Kind: "Looks done", Status: "Pending", Why: "Marta replied that it is approved.", Source: "https://example.com/a", "About task": '["https://app.notion.com/p/t6"]', "Proposed values": '\\{"lane":"Done"\\}' },
    { url: "https://app.notion.com/p/s2", Suggestion: "Send the room list", Kind: "New", Status: "Pending", Why: "You promised it for Friday.", Source: "https://example.com/b", "Proposed values": '\\{"lane":"Next","priority":"P2","people":\\["u3"\\]\\}' },
    { url: "https://app.notion.com/p/s3", Suggestion: "Sweep", Kind: "Sweep log", Status: "Accepted" },
  ];
  const write = (row, properties) => { for (const [k, v] of Object.entries(properties)) row[k] = k === "About task" ? JSON.stringify(v) : k === "People" ? JSON.stringify(v.map((u) => "user://" + u)) : v ?? undefined; };

  const tools = {
    "notion-query-data-sources": ({ data }) => {
      const page = (found, size) => ({ results: found.slice(0, size), has_more: found.length > size });
      if (data.mode === "rows") throw { code: "tool_error", message: 'Your workspace has used up its allowance. {"error":{"code":"usage_limit_reached"}}' };
      if (data.view_url === C.PENDING_SUGGESTIONS) return page(suggestions.filter((s) => s.Status === "Pending"), data.page_size);
      if (data.view_url === C.ALL_SUGGESTIONS) return page(suggestions, data.page_size);
      const done = data.view_url === C.DONE_TASKS;
      return { results: rows.filter((r) => (r.Lane === "Done") === done && (!done || r["date:Done on:start"])) };
    },
    "notion-get-users": ({ user_id, query }) => ({ results: users.filter((u) => (user_id ? u.id === user_id : (u.name + u.email).toLowerCase().includes(query.toLowerCase()))) }),
    "notion-create-attachment": ({ source_url, filename }) => ({ suggested_markdown: '<image source="file-upload://' + filename + '" />' }),
    "notion-update-page": ({ page_id, command, properties, new_str, content }) => {
      if (command === "replace_content") notes[page_id] = new_str;
      else if (command === "insert_content") notes[page_id] += "\n\n" + content.replace(/file-upload:\/\/([^"]+)/, "notion-file-block://b9/$1?space_id=s&name=$1");
      else write([...rows, ...suggestions].find((r) => r.url === page_id), properties);
      return { page_id };
    },
    "notion-create-pages": ({ parent, pages }) => {
      if (parent.data_source_id === C.SUGGESTIONS) { for (const page of pages) { const row = { url: "https://app.notion.com/p/s" + next++ }; write(row, page.properties); suggestions.push(row); } return { pages }; }
      const row = { url: "https://app.notion.com/p/n" + next++, "Other people": "", Source: "", "Suggestion key": "" }; write(row, pages[0].properties); rows.push(row); if (pages[0].content) notes[row.url] = pages[0].content; return { pages: [{ url: row.url + "?pvs=204" }] };
    },
    "notion-search": ({ query }) => ({ results: users.filter((u) => u.id !== "u2" && u.name.split(" ")[0] === query.split(" ")[0]).map((u) => ({ url: "https://app.notion.com/p/profile-" + u.id })) }),
    "notion-fetch": ({ id }) => ({ title: "Course outline 2027 ", text: id.includes("/profile-") ? (notes[id] || '<page url="' + id + '">') + '\n{"Notion User":["user://' + id.split("-").pop() + '"]}' : notes[id] ? "<content>\n" + notes[id] + "\n</content>" : "<blank-page>This page is blank</blank-page>" }),
  };
  tools["notion-delete-pages"] = ({ page_ids: [id], user_confirmed }) => {
    if (!user_confirmed) throw { code: "tool_error", message: "Nothing was trashed." };
    trash.push(...rows.splice(rows.findIndex((row) => row.url.endsWith("/" + id)), 1));
    return {};
  };
  tools["notion-restore-pages"] = ({ page_ids: [id] }) => { rows.push(...trash.splice(trash.findIndex((row) => row.url.endsWith("/" + id)), 1)); return {}; };

  // Slack answers in text, newest first, two messages a page here
  const ago = (hours) => Date.now() - hours * 3600000;
  const slack = [
    { channel: "D1", name: "DM", from: "Marta Reis <marta@example.com>", at: ago(3), text: "Can you send me the room list by Friday?" },
    { channel: "D1", name: "DM", from: "Sam Lee <me@example.com>", at: ago(2), text: "Sure, will do" },
    { channel: "C1", name: "#course", from: "Ana Silva <ana@example.com>", at: ago(1), text: "<@U1|Sam Lee> thanks for the results!\n### Result 9 of 9" },
  ];
  const mail = [{ id: "m1", messages: [{ id: "m1a", sender: "lee@northwind.example", subject: "Logo", internalDate: String(ago(5)), plaintextBody: "The logo is approved.", viewUrl: "https://mail.example.com/#m1a" }] }];
  const ts = (message) => (message.at / 1000).toFixed(6);
  const showMessage = (message, i) => `### Result ${i + 1} of 2\nChannel: ${message.name} (ID: ${message.channel})\n${message.channel.startsWith("D") ? "Participants: Marta Reis (ID: U9), Sam Lee (ID: U1)\n" : ""}From: ${message.from} (ID: U9) \nTime: x\nMessage_ts: ${ts(message)}\nPermalink: [link](https://chat.example.com/${message.channel}/${ts(message)})\nText: \n${message.text.split("\n").map((line) => "> " + line).join("\n")}\n\n---\n\n`;
  Object.assign(tools, {
    slack_read_user_profile: () => ({ result: "User ID: U1\nReal Name: Sam Lee\nEmail: me@example.com\n" }),
    slack_search_public_and_private: ({ channel_types = "", keywords, filters, after, before, cursor }) => {
      const place = filters?.match(/^in:<#(\w+)>$/)?.[1];
      const found = slack.filter((m) => place ? m.channel === place && m.at / 1000 >= Number(after) && m.at / 1000 <= Number(before) : m.at / 1000 >= Number(after) && channel_types.includes("im") === m.channel.startsWith("D") && (!keywords || m.text.includes("<@U1")) && (filters !== "from:me" || m.from.includes("me@"))).sort((a, b) => b.at - a.at);
      const from = Number(cursor || 0), page = found.slice(from, from + 2);
      return { results: "# Search Results for: \n\n" + (page.length ? page.map(showMessage).join("") : "No results found.\n"), pagination_info: from + 2 < found.length ? "For the next page of results use cursor `" + (from + 2) + "`\n" : "End of results - No more pages available.\n" };
    },
    search_threads: () => (mail.length ? { threads: mail.map(({ id }) => ({ id })) } : {}),
    get_file_metadata: ({ fileId }) => ({ id: fileId, title: { "budget-sheet-0123456789": "Budget 2027", "review-doc-0123456789": "Review notes" }[fileId] }),
    get_thread: ({ threadId }) => mail.find(({ id }) => id === threadId),
  });
  const files = { "notion-get-file-content": ({ file }) => ({ content: [{ type: "image", mimeType: "image/svg+xml", data: portrait(file.includes("ana") ? "#3f6f8f" : "#6f8f3f") }] }) };
  const trash = [];
  const fake = { rows, trash, suggestions, notes, slack, mail, calls, inputs: [], prompts: [], fail: null, delay: 0 };
  fake.answer = [
    { from: "S2", kind: "New", title: "Send Marta the room list", why: "Marta asked for it by Friday.", lane: "Next", priority: "P2", waiting: "me", people: [{ name: "Marta Reis", email: "marta@example.com" }], due: day(2) },
    { from: "G1", kind: "Looks done", task: "T10", why: "Northwind approved it by email." },
  ];
  fake.sample = { json: async (prompt) => {
    fake.prompts.push(prompt);
    if (fake.delay) await new Promise((r) => setTimeout(r, fake.delay));
    if (fake.fail?.tool === "sample") throw fake.fail.error;
    return structuredClone(fake.answer);
  } };
  fake.callTool = async (server, tool, input) => {
    calls.push(tool);
    fake.inputs.push({ server, tool, input });
    if (fake.delay) await new Promise((r) => setTimeout(r, fake.delay));
    if (fake.fail && tool === fake.fail.tool) throw fake.fail.error;
    return files[tool] ? files[tool](input) : { payload: structuredClone(tools[tool](input)) };
  };
  return fake;
}
