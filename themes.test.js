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

test("text is readable in every theme", () => {
  for (const { id } of THEMES) {
    const c = coloursOf(id), pairs = [
      ...["ground", "card", "hover", "glow"].flatMap((back) => [["ink", back, 4.5], ["soft", back, 4.5]]),
      ...["ground", "card"].flatMap((back) => [["soon", back, 4.5], ["must", back, 4.5], ["faint", back, 3], ["edge", back, 3]]),
      ["on-accent", "must", 4.5], ["on-today", "today", 4.5], ...[1, 2, 3, 4, 5].map((n) => ["face-ink", "face-" + n, 4.5]),
    ];
    for (const [text, back, least] of pairs) assert.ok(contrast(c[text], c[back]) >= least, `${id}: ${text} on ${back} is ${contrast(c[text], c[back]).toFixed(2)}, needs ${least}`);
  }
});

test("colours are written only in the themes, so none is missed", () => {
  const rules = css.replace(/\[data-theme=\w+\] \{[^}]*\}/g, "").replace(/url\("[^"]*"\)/g, "");
  assert.deepEqual(rules.match(/#[0-9a-f]{3,6}\b(?=[;, ])/gi) || [], []);
});
