import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { THEMES } from "./page/themes.js";

const css = await readFile(new URL("page/style.css", import.meta.url), "utf8");

function coloursOf(theme) {
  const block = css.match(new RegExp("\\[data-theme=" + theme + "\\] \\{([^}]*)\\}"))?.[1] || "";
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6})\b/g)].map(([, name, colour]) => [name, colour]));
}

function contrast(one, other) {
  const light = (colour) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [light(one), light(other)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

test("there are four themes, and each sets the same colours", () => {
  assert.deepEqual(THEMES.map(({ id }) => id), ["light", "dark", "matrix", "japandi"]);
  const names = Object.keys(coloursOf("light")).sort();
  assert.ok(names.length > 10);
  for (const { id } of THEMES) assert.deepEqual(Object.keys(coloursOf(id)).sort(), names, id);
});

test("each theme sets the same shapes and fonts", () => {
  const settings = (theme) => [...css.match(new RegExp("\\[data-theme=" + theme + "\\] \\{([^}]*)\\}"))[1].matchAll(/--([\w-]+):/g)].map(([, name]) => name).sort();
  for (const name of ["tick-shape", "seal-shape", "face-shape", "chip-shape", "box-shape", "title-size", "title-weight", "rim"]) assert.ok(settings("light").includes(name), name);
  for (const { id } of THEMES) assert.deepEqual(settings(id), settings("light"), id);
});

test("text is readable in every theme", () => {
  for (const { id } of THEMES) {
    const c = coloursOf(id), pairs = [
      ...["ground", "card", "hover", "glow"].flatMap((back) => [["ink", back, 4.5], ["soft", back, 4.5]]),
      ...["ground", "card"].flatMap((back) => [["soon", back, 4.5], ["must", back, 4.5], ["faint", back, 3], ["edge", back, 3]]),
      ["ink", "line", 4.5], ["ground", "rim", 4.5], ["on-accent", "must", 4.5], ["on-today", "today", 4.5], ...[1, 2, 3, 4, 5].map((n) => ["face-ink", "face-" + n, 4.5]),
    ];
    for (const [text, back, least] of pairs) assert.ok(contrast(c[text], c[back]) >= least, `${id}: ${text} on ${back} is ${contrast(c[text], c[back]).toFixed(2)}, needs ${least}`);
  }
});

test("text stays readable over the falling signs of Matrix, which have the colour of the lines", () => {
  const { soft, line } = coloursOf("matrix");
  assert.ok(contrast(soft, line) >= 4.5);
});

test("Today shows no count of tasks to do and done", async () => {
  assert.ok(!(await readFile(new URL("page/app.js", import.meta.url), "utf8")).includes(" to do, "));
});

test("colours are written only in the themes, so none is missed", () => {
  const rules = css.replace(/\[data-theme=\w+\] \{[^}]*\}/g, "").replace(/url\("[^"]*"\)/g, "");
  assert.deepEqual(rules.match(/#[0-9a-f]{3,6}\b(?=[;, ])/gi) || [], []);
});
