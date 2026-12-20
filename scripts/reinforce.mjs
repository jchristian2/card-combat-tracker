/**
 * Reinforcements (GM only): pick creatures from the Actors sidebar or a compendium, set how many of each,
 * preview the new encounter difficulty, then place hostile tokens near the fight, add them to the combat
 * and roll their initiative.
 */
import { MODULE_ID, encounterDifficulty } from "./features.mjs";

const loc = (key, data) => data ? game.i18n.format(`CCT.${key}`, data) : game.i18n.localize(`CCT.${key}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const MAX_EACH = 20;

function xpOf(actor) {
  return Number(actor?.system?.details?.xp?.value) || 0;
}

function crText(actor) {
  const cr = actor?.system?.details?.cr;
  if ( cr === undefined || cr === null ) return "";
  return ({ 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" })[cr] ?? String(cr);
}

function getDropData(event) {
  const TE = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  try { return TE.getDragEventData(event); } catch { return {}; }
}

/* -------------------------------------------- */
/*  Dialog                                       */
/* -------------------------------------------- */

export async function openReinforcements(combat) {
  if ( !game.user.isGM || !combat ) return;
  /** @type {{uuid: string, name: string, img: string, cr: string, xp: number, count: number}[]} */
  const rows = [];

  const npcs = game.actors.filter(a => a.type === "npc").sort((a, b) => a.name.localeCompare(b.name));
  const options = npcs.map(a => `<option value="${a.uuid}">${esc(a.name)}${crText(a) ? ` (CR ${crText(a)})` : ""}</option>`).join("");

  const content = `
    <div class="cct-reinforce">
      <p class="hint">${loc("Reinforce.Intro")}</p>
      <div class="cct-rf-pick">
        <select name="cctPick"><option value="">${loc("Reinforce.Choose")}</option>${options}</select>
        <button type="button" class="cct-rf-add" data-tooltip="${loc("Reinforce.AddRow")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <ul class="cct-rf-rows"></ul>
      <div class="cct-rf-drop"><i class="fa-solid fa-hand-pointer"></i> ${loc("Reinforce.Drop")}</div>
      <label class="cct-rf-hidden"><input type="checkbox" name="cctHidden"> ${loc("Reinforce.Hidden")}</label>
      <div class="cct-rf-preview"></div>
    </div>`;

  let root;

  const refresh = () => {
    if ( !root ) return;
    const list = root.querySelector(".cct-rf-rows");
    list.innerHTML = rows.map((r, i) => `
      <li data-index="${i}">
        <img src="${esc(r.img)}" alt="">
        <span class="cct-rf-name">${esc(r.name)}</span>
        <span class="cct-rf-cr">${r.cr ? `CR ${r.cr}` : ""} · ${r.xp.toLocaleString()} XP</span>
        <input type="number" min="1" max="${MAX_EACH}" step="1" value="${r.count}" data-tooltip="${loc("Reinforce.Count")}">
        <a class="cct-rf-remove" data-tooltip="${loc("Reinforce.Remove")}"><i class="fa-solid fa-xmark"></i></a>
      </li>`).join("");
    root.querySelector(".cct-rf-drop").classList.toggle("small", rows.length > 0);

    // Difficulty preview
    const extra = rows.flatMap(r => Array(r.count).fill({ xp: r.xp }));
    const before = encounterDifficulty(combat);
    const after = extra.length ? encounterDifficulty(combat, extra) : before;
    const preview = root.querySelector(".cct-rf-preview");
    const total = extra.reduce((t, m) => t + m.xp, 0);
    const chip = d => d ? `<span class="cct-rf-chip cct-diff-${d.key}"><b class="cct-diff-value">${esc(d.label)}</b> ${esc(d.total)} XP</span>` : "—";
    preview.innerHTML = extra.length
      ? `${chip(before)} <i class="fa-solid fa-arrow-right"></i> ${chip(after)}
         <span class="cct-rf-sum">${loc("Reinforce.Adding", { n: extra.length, xp: total.toLocaleString() })}</span>`
      : `${loc("Reinforce.Now")} ${chip(before)}`;
    const addBtn = root.closest(".application")?.querySelector('[data-action="add"]');
    if ( addBtn ) addBtn.disabled = !extra.length;
  };

  const addActor = async uuid => {
    const actor = await fromUuid(uuid);
    if ( !(actor instanceof Actor) ) return ui.notifications.warn(loc("Reinforce.NotActor"));
    const existing = rows.find(r => r.uuid === actor.uuid);
    if ( existing ) existing.count = Math.min(MAX_EACH, existing.count + 1);
    else rows.push({ uuid: actor.uuid, name: actor.name, img: actor.img, cr: crText(actor), xp: xpOf(actor), count: 1 });
    refresh();
  };

  const DialogV2 = foundry.applications.api.DialogV2;
  const result = await DialogV2.wait({
    window: { title: loc("Reinforce.Title"), icon: "fa-solid fa-people-group" },
    classes: ["cct-reinforce-dialog"],
    position: { width: 460 },
    content,
    rejectClose: false,
    buttons: [
      { action: "add", label: loc("Reinforce.Confirm"), icon: "fa-solid fa-swords", default: true,
        callback: (event, button) => ({ hidden: button.form.elements.cctHidden.checked }) },
      { action: "cancel", label: loc("Reinforce.Cancel"), icon: "fa-solid fa-xmark" }
    ],
    render: (event, dialog) => {
      const app = dialog ?? event?.target;
      root = (app?.element ?? app)?.querySelector?.(".cct-reinforce");
      if ( !root ) return;
      const select = root.querySelector("select");
      root.querySelector(".cct-rf-add").addEventListener("click", () => { if ( select.value ) addActor(select.value); });
      select.addEventListener("change", () => { if ( select.value ) { addActor(select.value); select.value = ""; } });
      const list = root.querySelector(".cct-rf-rows");
      list.addEventListener("change", ev => {
        const li = ev.target.closest("li[data-index]");
        if ( !li ) return;
        rows[li.dataset.index].count = Math.max(1, Math.min(MAX_EACH, Math.floor(Number(ev.target.value)) || 1));
        refresh();
      });
      list.addEventListener("click", ev => {
        const li = ev.target.closest(".cct-rf-remove")?.closest("li[data-index]");
        if ( !li ) return;
        rows.splice(Number(li.dataset.index), 1);
        refresh();
      });
      // Drop actors from the sidebar or a compendium anywhere on the dialog
      const target = root.closest(".application") ?? root;
      target.addEventListener("dragover", ev => { ev.preventDefault(); root.classList.add("cct-dragging"); });
      target.addEventListener("dragleave", () => root.classList.remove("cct-dragging"));
      target.addEventListener("drop", ev => {
        ev.preventDefault();
        root.classList.remove("cct-dragging");
        const data = getDropData(ev);
        if ( data?.type === "Actor" && data.uuid ) addActor(data.uuid);
        else ui.notifications.warn(loc("Reinforce.NotActor"));
      });
      refresh();
    }
  });

  if ( !result || (result === "cancel") || !rows.length ) return;
  try {
    await addReinforcements(combat, rows, { hidden: !!result.hidden });
  } catch ( err ) {
    console.error(`${MODULE_ID} | reinforcements`, err);
    ui.notifications.error(loc("Reinforce.Failed"));
  }
}

/* -------------------------------------------- */
/*  Placing tokens and adding them to combat     */
/* -------------------------------------------- */

/** A world actor for this uuid, importing it from its compendium if needed (once). */
async function worldActor(uuid) {
  const actor = await fromUuid(uuid);
  if ( !actor?.pack ) return actor;
  const existing = game.actors.find(a => (a._stats?.compendiumSource === uuid) || (a.flags?.core?.sourceId === uuid));
  if ( existing ) return existing;
  return game.actors.importFromCompendium(game.packs.get(actor.pack), actor.id);
}

/** The scene to place on, and the grid cell to gather around. */
function placement(combat) {
  const scene = combat.scene ?? combat.combatants.find(c => c.token)?.token?.parent ?? canvas.scene;
  if ( !scene ) return null;
  const d = scene.dimensions;
  const size = d.size;
  const tokens = combat.combatants.map(c => c.token).filter(t => t?.parent === scene);
  const hostile = tokens.filter(t => t.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE);
  const around = hostile.length ? hostile : tokens;
  let cx;
  let cy;
  if ( around.length ) {
    cx = around.reduce((s, t) => s + t.x + ((t.width * size) / 2), 0) / around.length;
    cy = around.reduce((s, t) => s + t.y + ((t.height * size) / 2), 0) / around.length;
  } else {
    const r = d.sceneRect ?? { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight };
    cx = r.x + (r.width / 2);
    cy = r.y + (r.height / 2);
  }
  // Cells already taken
  const taken = new Set();
  for ( const t of scene.tokens ) {
    const ci = Math.round(t.x / size);
    const cj = Math.round(t.y / size);
    for ( let i = 0; i < Math.max(1, Math.round(t.width)); i++ ) {
      for ( let j = 0; j < Math.max(1, Math.round(t.height)); j++ ) taken.add(`${ci + i},${cj + j}`);
    }
  }
  return { scene, size, d, center: [Math.floor(cx / size), Math.floor(cy / size)], taken };
}

/** Find the nearest free spot (spiralling out from the centre) for a token w×h cells big. */
function freeSpot(p, w, h) {
  const r = p.d.sceneRect ?? { x: p.d.sceneX, y: p.d.sceneY, width: p.d.sceneWidth, height: p.d.sceneHeight };
  const minI = Math.ceil(r.x / p.size);
  const minJ = Math.ceil(r.y / p.size);
  const maxI = Math.floor((r.x + r.width) / p.size) - w;
  const maxJ = Math.floor((r.y + r.height) / p.size) - h;
  const fits = (i, j) => {
    if ( i < minI || j < minJ || i > maxI || j > maxJ ) return false;
    for ( let a = 0; a < w; a++ ) for ( let b = 0; b < h; b++ ) if ( p.taken.has(`${i + a},${j + b}`) ) return false;
    return true;
  };
  const [ci, cj] = p.center;
  for ( let ring = 0; ring < 40; ring++ ) {
    for ( let di = -ring; di <= ring; di++ ) {
      for ( let dj = -ring; dj <= ring; dj++ ) {
        if ( Math.max(Math.abs(di), Math.abs(dj)) !== ring ) continue;
        const i = ci + di;
        const j = cj + dj;
        if ( !fits(i, j) ) continue;
        for ( let a = 0; a < w; a++ ) for ( let b = 0; b < h; b++ ) p.taken.add(`${i + a},${j + b}`);
        return { x: i * p.size, y: j * p.size };
      }
    }
  }
  return { x: ci * p.size, y: cj * p.size };
}

async function addReinforcements(combat, rows, { hidden = false } = {}) {
  const p = placement(combat);
  if ( !p ) return ui.notifications.warn(loc("Reinforce.NoScene"));

  const tokenData = [];
  for ( const row of rows ) {
    const actor = await worldActor(row.uuid);
    if ( !actor ) continue;
    const proto = actor.prototypeToken;
    const w = Math.max(1, Math.round(proto.width || 1));
    const h = Math.max(1, Math.round(proto.height || 1));
    for ( let n = 0; n < row.count; n++ ) {
      const spot = freeSpot(p, w, h);
      const data = { ...spot, hidden, disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE };
      // Several copies of a linked creature would share one sheet (and one pool of hit points)
      if ( row.count > 1 ) data.actorLink = false;
      const doc = await actor.getTokenDocument(data, { parent: p.scene });
      tokenData.push(doc.toObject());
    }
  }
  if ( !tokenData.length ) return;

  const tokens = await p.scene.createEmbeddedDocuments("Token", tokenData);
  const combatants = await combat.createEmbeddedDocuments("Combatant", tokens.map(t => ({
    tokenId: t.id, sceneId: p.scene.id, actorId: t.actorId, hidden
  })));
  await combat.rollInitiative(combatants.map(c => c.id), { updateTurn: true }).catch(err => console.warn(MODULE_ID, err));
  ui.notifications.info(loc("Reinforce.Done", { n: tokens.length }));
}
