// Serves the page locally with the fake Notion, so it can be tried without touching real tasks.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const TYPES = { html: "text/html", js: "text/javascript", css: "text/css" };
const FAKE = `<script type="module">import { fakeNotion } from "/fake-notion.js"; const notion = fakeNotion(); window.fake = notion; window.claude = { use: async (name) => (name === "sample" ? notion.sample : notion) };</script>`;

createServer(async (request, response) => {
  const name = new URL(request.url, "http://localhost").pathname.slice(1) || "index.html";
  const allowed = ["index.html", "app.js", "config.js", "page/config.js", "logic.js", "store.js", "sweep.js", "tagging.js", "tips.js", "motion.js", "themes.js", "rain.js", "style.css", "fake-notion.js"];
  if (!allowed.includes(name)) { response.writeHead(404).end(); return; }
  let body = await readFile(new URL(name === "fake-notion.js" || name.startsWith("page/") ? name : "page/" + name, import.meta.url), "utf8");
  if (name === "index.html") body = body.replace('<script type="module" src="app.js">', FAKE + '\n<script type="module" src="app.js">');
  response.writeHead(200, { "content-type": TYPES[name.split(".").pop()] }).end(body);
}).listen(4173);
