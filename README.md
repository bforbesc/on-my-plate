<p align="center"><img src="docs/icon.svg" width="112" alt="On my plate icon: a plate between a fork and a knife"></p>

<h1 align="center">On my plate</h1>

<p align="center">One calm page for everything you have to do, and everyone you are waiting on.</p>

![The On my plate dashboard, with made-up tasks](docs/screenshot.jpg)

## What it does

- **Shows what matters now.** Tasks sit in Today, Next, Later and Ongoing. Drag the dots to reorder them or change lists, or tick them off.
- **Warns you in time.** Due dates turn orange in the last three days and red once they are late. A closed list still says how many are late.
- **Marks what stands out.** Give a task a flag, tags, and high, medium or low priority.
- **Sorts itself when you ask.** The small icon on a list sorts it by due date or tag. Drag a task and the list goes back to your own order.
- **Fits your taste.** Choose between four themes: light, dark, Matrix and Japandi.
- **Forgives mistakes.** The arrow at the top takes back your last change, then the one before it, up to 100. Finished tasks stay out of the way, and come back in the list they were in.
- **Remembers who owes what.** One list shows what you are waiting on from others. Another shows who is waiting on you.
- **Finds tasks you missed.** Press the envelope and Claude reads your recent Slack and Gmail messages, then suggests tasks. Nothing is added until you say yes.
- **Finds anything fast.** Search by words, by person with @ana, or by tag with #course.
- **Keeps things together.** Notes and links show under each task. Links to Google files, Notion pages, emails and Slack messages show by name.

It runs inside [Claude](https://claude.ai), and your tasks are saved in your own [Notion](https://www.notion.com).

## Adding a task

Click the empty space under a list, type it the way you would say it, then press Enter:

> Send the slides #course @ana fri p1

That makes a task called "Send the slides #course", puts Ana on it, sets it for Friday and gives it high priority. "today" and "tomorrow" work too, and p2 and p3 are medium and low. Typing # offers the tags you already use.

For everything else, press the ⓘ on the line or on any task: you can write a note there, and a row of icons sets the date, flag, priority, tag, people and who is waiting. High priority shows a red circle, medium an orange one. Drag the names of people left or right: the first is the main one, and the task stands under their face. A task you are waiting on goes to "I am waiting on" by itself. Enter or clicking away saves the task.

## Get your own

You need a Claude account that can use artifacts and connectors, and a Notion account. The envelope button needs both Slack and Gmail connected. Google Drive is optional. Connected tools also give the names of linked files, emails and messages.

You do not have to write code. Open [Claude Code](https://claude.com/claude-code) and paste this:

```text
Set up https://github.com/bforbesc/on-my-plate for me.
Follow docs/setup.md, explain each step in plain words,
and ask me before you create anything in my Notion.
```

Claude makes the Notion pages and your private dashboard. When the dashboard opens, press **Allow** so it can read your tasks.

## Is it private?

- Your dashboard starts private to you, and your tasks stay in your own Notion.
- It never sends a message to anyone. Slack, Gmail and Google Drive are only read.
- Slack and Gmail are searched for tasks only when you press the envelope. Those messages go to Claude, in your own account, to find suggestions.
- When a task links to an email or a Slack message, the page looks up that one to show its subject, person or channel. That does not go to Claude.
- For the undo arrow, your browser remembers the Notion address and list of tasks you finished, never their text.
- This repository holds only code. Nobody's tasks, messages or passwords are in it.

## For developers and AI agents

- [docs/setup.md](docs/setup.md): every setup step, with the exact Notion fields and permissions.
- [AGENTS.md](AGENTS.md): how the code is organised, how to test it and the rules for changing it.
- [skill/dashboard-sweep](skill/dashboard-sweep/SKILL.md): an optional Claude Code skill that also checks Google Drive and Notion.

To try it on your computer with made-up tasks, with [Node.js](https://nodejs.org) installed:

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
node preview.js
```

Then open http://localhost:4173.

Something unclear or broken? [Open an issue](https://github.com/bforbesc/on-my-plate/issues).

## License

[MIT](LICENSE): free to use, change and share.
