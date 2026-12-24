// Saved prompts in the Image Studio (decision 366): a prompt with the settings it was made with – the model, size,
// steps, CFG, sampler, what to leave out and, when one is set, the seed – kept under a name, to make again later.
// Kept with the app's settings on this phone (and in its backups), never sent anywhere.
import { $, el, state, toast } from "./core.js";
import { openSheet } from "./chatlist.js";
import { saveSettings } from "../store.js";
import { askText, confirmSheet } from "./choose.js";
import { cleanParams } from "../imageparams.js";
import {
  cleanTemplate,
  templateLine,
  THUMB,
  withTemplate,
} from "../imagetemplates.js";

const od = () => (state.settings.ondevice ||= { installed: {} });
export const templates = () =>
  (Array.isArray(od().templates) ? od().templates : [])
    .map(cleanTemplate)
    .filter(Boolean);

let hooksIn = { current: () => ({}), apply: () => "", samplerName: (s) => s };
/** models-ui hands in the Studio's settings now, how settings are put back, and the samplers' names. */
export function initImageTemplates(h) {
  hooksIn = { ...hooksIn, ...h };
}

function save(list) {
  od().templates = list;
  saveSettings(state.settings);
}

/** A small picture of what is shown in the Studio now, for the list (or none). */
function thumbOfShown() {
  const img = $("#od-gen-out")?.hidden ? null : $("#od-gen-out img");
  if (!img?.naturalWidth) return "";
  try {
    const k = Math.min(1, 112 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.72);
    return THUMB.test(url) ? url : "";
  } catch {
    return "";
  }
}

async function saveCurrent() {
  const p = cleanParams(hooksIn.current());
  if (!p.prompt.trim()) return toast("Write a prompt first");
  const def = p.prompt.replace(/\s+/g, " ").trim().slice(0, 40);
  const name = (
    await askText("Name this prompt", def, {
      hint: "Saved with its model, size, steps, CFG, sampler, what to leave out and the seed (when one is set).",
      ok: "Save",
      max: 60,
    })
  )
    ?.replace(/\s+/g, " ")
    .trim();
  if (!name) return;
  const list = templates();
  const same = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (
    same &&
    !(await confirmSheet(
      `Replace “${same.name}”?`,
      "A saved prompt has this name. Its prompt and settings are replaced with these.",
      "Replace",
    ))
  )
    return;
  const thumb = thumbOfShown();
  save(
    withTemplate(list, {
      name,
      at: Date.now(),
      params: p,
      ...(thumb ? { thumb } : {}),
    }),
  );
  toast(same ? `⭐ Replaced “${name}”` : `⭐ Saved “${name}”`);
  if ($("#od-tpl-sheet").classList.contains("open")) render();
}

function render() {
  const all = templates();
  $("#od-tpl-q").hidden = all.length < 8;
  if (all.length < 8) $("#od-tpl-q").value = ""; // no box to clear it in
  const q = $("#od-tpl-q").value.trim().toLowerCase();
  const list = q
    ? all.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.params.prompt.toLowerCase().includes(q),
      )
    : all;
  const box = $("#od-tpl-list");
  box.replaceChildren();
  $("#od-tpl-empty").hidden = all.length > 0;
  for (const t of list) {
    const row = el("div", "tpl-row");
    const use = el("button", "tpl-use");
    use.type = "button";
    use.title = `Use “${t.name}”`;
    const pic = el("span", "tpl-pic");
    if (t.thumb)
      pic.append(Object.assign(el("img"), { src: t.thumb, alt: "" }));
    else pic.textContent = "⭐";
    const words = el("span", "tpl-words");
    words.append(
      el("b", "tpl-name", t.name),
      el("span", "tpl-prompt", t.params.prompt),
      el("span", "tpl-meta", templateLine(t.params, hooksIn.samplerName)),
    );
    use.append(pic, words);
    use.onclick = () => {
      const note = hooksIn.apply(t.params);
      openSheet("#od-tpl-sheet", false);
      toast(
        note ? `⭐ ${t.name}: ${note}` : `⭐ “${t.name}” put in`,
        note ? 6000 : 2500,
      );
    };
    const del = el("button", "icon-btn small tpl-del", "🗑");
    del.type = "button";
    del.setAttribute("aria-label", `Delete “${t.name}”`);
    del.onclick = async () => {
      if (
        !(await confirmSheet(
          `Delete “${t.name}”?`,
          "Only the saved prompt goes; pictures made with it stay.",
        ))
      )
        return;
      save(templates().filter((x) => x.id !== t.id));
      render();
    };
    row.append(use, del);
    box.append(row);
  }
  if (all.length && !list.length)
    box.append(el("p", "hint", "Nothing matches."));
  $("#od-tpl-count").textContent = all.length ? `${all.length} saved` : "";
}

export function openTemplates() {
  $("#od-tpl-q").value = "";
  render();
  openSheet("#od-tpl-sheet", true);
}

export function wireImageTemplates() {
  $("#od-tpl-open").onclick = openTemplates;
  $("#od-tpl-save").onclick = saveCurrent;
  $("#od-tpl-q").addEventListener("input", render);
}
