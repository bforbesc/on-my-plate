// The looks to choose from. Their colours are in style.css, under the same names. This browser remembers the choice.

export const THEMES = [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }, { id: "matrix", name: "Matrix" }, { id: "japandi", name: "Japandi" }];

const root = () => document.documentElement;
export const currentTheme = () => root().dataset.theme;

export function setTheme(id) {
  root().dataset.theme = THEMES.some((theme) => theme.id === id) ? id : "light";
}

export const colour = (name) => getComputedStyle(root()).getPropertyValue("--" + name).trim();
