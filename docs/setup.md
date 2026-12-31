# Set up On my plate

For agents and technical readers. The [README](../README.md) says what the app is, and [AGENTS.md](../AGENTS.md) explains the code.

If you are an agent doing this for someone:

- Ask before creating anything in their Notion, and say where it will go.
- Keep the Notion pages and the artifact private.
- Never invent an ID. Read each one back from Notion after creating the page.
- Leave pressing **Allow** to the person.
- Report any step that could not be checked.

What is needed: a Claude plan with artifacts and connectors, a Notion workspace, and Node.js for the tests. Slack, Gmail and Google Drive are optional, but the check button needs both Slack and Gmail.

## 1. Connect the services

In Claude's settings, under Connectors, connect Notion, Slack, Gmail and Google Drive. Notion is required. The check button needs both Slack and Gmail, and Google Drive shows the titles of linked files. Slack and Gmail also name linked messages and emails. The connector names must match the ones in step 5.

## 2. Make the Notion pages

Make these inside one private page. Names of columns and options must match exactly.

**Tasks** (database)

- Task: title
- Lane: select with Today, Next, Later, Ongoing, Done
- Priority: select with P1, P2, P3, shown as high, medium and low
- Flag: checkbox
- Waiting: select with They wait on me, I wait on them
- People: person, with notifications set to None so nobody is notified when tagged
- Other people: text. The names of people outside Notion. An @ among them holds the place of someone from People, so the order of both is kept
- Due, Waiting since, Today since, Done on: date
- Order: number
- Source: URL
- Suggestion key: text

Tags are words with a # in the title, so they need no property.

Saved views:

- Active tasks: Lane is not Done, sorted by Order ascending
- Done in the last 7 days: Lane is Done and Done on is on or after one week ago, sorted by Done on descending

**Suggestions** (database)

- Suggestion: title
- Kind: select with New, Looks done, Changed, Gone quiet, Sweep log
- Status: select with Pending, Accepted, Dismissed
- Why: text
- Source: URL
- Proposed values: text
- Key: text
- About task: relation to Tasks
- Created: created time

Saved views:

- All: no filter, sorted by Created descending
- Pending: Status is Pending, sorted by Created descending

**Dashboard photos** (page)

Any line of text is enough to start. The dashboard adds a heading with the person's name and their picture. A picture can also be added by hand under a heading with the person's full Notion name.

**People directory** (existing database)

Used for pictures and profile links. It needs one page per person and a person column named "Notion User". A workspace without one still needs a database here: an empty one with that column works, and faces then show initials.

## 3. Fill in `page/config.js`

- `TASKS`, `SUGGESTIONS`: the data source ID of each database. Claude reads it with the Notion `fetch` tool, where it appears as `collection://<ID>`. Only the ID goes here.
- `ACTIVE_TASKS`, `DONE_TASKS`, `PENDING_SUGGESTIONS`, `ALL_SUGGESTIONS`: the link of each saved view, ending in `?v=...`. Remove anything after the view's ID.
- `PHOTOS`: the link of the Dashboard photos page.
- `DIRECTORY`: the directory's data source, written as `collection://<ID>`.
- `SPACE`: the workspace ID. Claude reads it with the Notion `get-self` tool.

Then run `node --test`.

`config.js` holds links, not passwords: Notion still asks for your own sign-in. Never add keys or tokens to it.

## 4. Create the artifact

Ask Claude Code to create a private artifact named "On my plate" from the files in `page/`, without `config.example.js`.

## 5. Declare what the page may use

Ask Claude Code to declare these capabilities for the artifact, then update it once more so they take effect:

```json
{
  "mcp": {
    "servers": [
      { "server": "Notion", "tools": ["notion-query-data-sources", "notion-get-users", "notion-fetch", "notion-update-page", "notion-create-pages", "notion-get-file-content", "notion-delete-pages", "notion-restore-pages", "notion-create-attachment", "notion-search"] },
      { "server": "Slack", "tools": ["slack_search_public_and_private", "slack_read_user_profile"] },
      { "server": "Gmail", "tools": ["search_threads", "get_thread"] },
      { "server": "Google Drive", "tools": ["get_file_metadata"] }
    ]
  },
  "sample": {},
  "desktop": {}
}
```

Open the artifact and press **Allow** when it asks.

## 6. Optional: the sweep skill

Copy `skill/dashboard-sweep` to `~/.claude/skills/`, and replace the two `collection://` links in its `SKILL.md` with the new ones. In Claude Code, `/dashboard-sweep` then fills the suggestions.

## 7. Check that it works

1. The status in the header says "Updated" and the time.
2. Add a task in Today. It appears in the Tasks database in Notion.
3. Tick it off. It moves to Done in Notion.
4. Press the undo arrow at the top. It comes back.
