# On my plate

A private task dashboard that runs as a claude.ai artifact and keeps its tasks in Notion. Tasks sit in Today, Ongoing, Next and Later, with a list of who is waiting on whom. A button checks recent Slack and Gmail messages and turns them into suggestions to accept or dismiss.

![The dashboard with made-up tasks](docs/screenshot.jpg)

This repository holds the code only. Tasks, people and pictures stay in your own Notion, and each person runs their own private copy.

## What is here

- `page/`: the artifact. `config.example.js` becomes your `config.js`, the only page file to fill in. Git ignores `config.js`, so your links stay with you.
- `*.test.js`: the tests. `fake-notion.js` stands in for Notion, Slack, Gmail and Claude, with made-up tasks.
- `preview.js`: runs the page locally on that made-up data.
- `skill/dashboard-sweep/`: an optional Claude Code skill that also checks Google Drive and Notion.

## Try it

Needs Node.js and nothing else to install. Tested with version 24. It runs on made-up data, so no accounts are needed.

```bash
git clone https://github.com/bforbesc/on-my-plate.git
```

```bash
cd on-my-plate
```

```bash
cp page/config.example.js page/config.js
```

```bash
node --test
```

```bash
node preview.js
```

The preview is at http://localhost:4173.

## Set up a copy

Needs a Claude plan with artifacts and connectors, and a Notion workspace. The steps can be done by hand, or by opening this folder in Claude Code with the Notion connector and asking: "Set this up for me, following README.md."

### 1. Connect the services

In Claude's settings, under Connectors, connect Notion, Slack, Gmail and Google Drive. Notion is required. Slack and Gmail are used by the check button, and Google Drive shows the titles of linked files. The connector names must match the ones in step 5.

### 2. Make the Notion pages

Make these inside one private page. Names of columns and options must match exactly.

**Tasks** (database)

- Task: title
- Lane: select with Today, Next, Later, Ongoing, Done
- Priority: select with P1, P2, P3
- Waiting: select with They wait on me, I wait on them
- People: person, with notifications set to None so nobody is notified when tagged
- Other people: text
- Due, Waiting since, Today since, Done on: date
- Order: number
- Source: URL
- Suggestion key: text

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

### 3. Fill in `page/config.js`

- `TASKS`, `SUGGESTIONS`: the data source ID of each database. Claude reads it with the Notion `fetch` tool, where it appears as `collection://<ID>`. Only the ID goes here.
- `ACTIVE_TASKS`, `DONE_TASKS`, `PENDING_SUGGESTIONS`, `ALL_SUGGESTIONS`: the link of each saved view, ending in `?v=...`. Remove anything after the view's ID.
- `PHOTOS`: the link of the Dashboard photos page.
- `DIRECTORY`: the directory's data source, written as `collection://<ID>`.
- `SPACE`: the workspace ID. Claude reads it with the Notion `get-self` tool.

Then run `node --test`.

`config.js` holds links, not passwords: Notion still asks for your own sign-in. Never add keys or tokens to it.

### 4. Create the artifact

Ask Claude Code to create a private artifact named "On my plate" from the files in `page/`, without `config.example.js`.

### 5. Declare what the page may use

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

### 6. Optional: the sweep skill

Copy `skill/dashboard-sweep` to `~/.claude/skills/`, and replace the two `collection://` links in its `SKILL.md` with the new ones. In Claude Code, `/dashboard-sweep` then fills the suggestions.

## Change it

1. Edit the files in `page/` and run `node --test`.
2. Ask Claude Code to update the artifact with the changed files. Pushing to GitHub does not update the live dashboard.

## What it can do in your accounts

- Notion: reads and changes the pages made above, and reads the names and email addresses of people in the workspace, to tag them. Deleting a task moves it to Notion's Trash.
- Slack, Gmail and Google Drive: reads only. It never sends a message.
- Claude: the check button sends recent messages to Claude in your own account to find suggestions.

## License

MIT, see [LICENSE](LICENSE).
