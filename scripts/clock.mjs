/**
 * Turn clock: countdown, nudges, out-of-time handling, on-deck alerts and end-of-combat turn stats.
 * Each piece has its own setting (see features.mjs). Turn starts are signalled by the GM stamping
 * flags.card-combat-tracker.turnStart on the combat, which every client sees.
 */
import { MODULE_ID, feature, isNamePublic, isRolling, clockNow } from "./features.mjs";

const loc = (key, data) => data ? game.i18n.format(`CCT.${key}`, data) : game.i18n.localize(`CCT.${key}`);
const isActiveGM = () => game.users.activeGM?.isSelf ?? game.user.isGM;
const setting = key => game.settings.get(MODULE_ID, key);
const CHIME = "sounds/notify.wav";

export function registerClockSettings(onChange) {
  game.settings.register(MODULE_ID, "turnLimit", {
    name: "CCT.Clock.TurnLimit.Name",
    hint: "CCT.Clock.TurnLimit.Hint",
    scope: "world", config: true, type: Number, default: 60,
    range: { min: 0, max: 600, step: 5 },
    onChange
  });
  game.settings.register(MODULE_ID, "outOfTimeAction", {
    name: "CCT.Clock.OutOfTime.Name",
    hint: "CCT.Clock.OutOfTime.Hint",
    scope: "world", config: true, type: String, default: "warn",
    choices: {
      flash: "CCT.Clock.OutOfTime.Flash",
      warn: "CCT.Clock.OutOfTime.Warn",
      end: "CCT.Clock.OutOfTime.End"
    }
  });
}

/* -------------------------------------------- */
/*  Helpers                                      */
/* -------------------------------------------- */

function fmt(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Seconds allowed for this combatant's turn (0 = no limit). Only player characters are timed. */
export function turnLimitFor(combatant) {
  if ( !feature("countdown") || !combatant?.actor?.hasPlayerOwner ) return 0;
  return Math.max(0, Number(setting("turnLimit")) || 0);
}

const lowThreshold = limit => Math.max(5, Math.round(limit * 0.25));

export function chime() {
  const helper = foundry.audio?.AudioHelper ?? globalThis.AudioHelper;
  helper?.play({ src: CHIME, volume: 0.6, autoplay: true, loop: false }, false);
}

const isPlayerOwner = combatant => !game.user.isGM && !!combatant?.isOwner;

function nextCombatant(combat) {
  const turns = combat.turns ?? [];
  if ( !turns.length || !Number.isInteger(combat.turn) ) return null;
  for ( let i = 1; i < turns.length; i++ ) {
    const c = turns[(combat.turn + i) % turns.length];
    if ( !c.isDefeated ) return c;
  }
  return null;
}

/**
 * Who a turn-clock message comes from. Messages about a combatant are spoken as that creature, so the
 * chat card shows its portrait (only player characters get these pings, so no hidden names leak).
 */
function speaker(combatant) {
  if ( !combatant?.actor ) return { alias: loc("Clock.Speaker") };
  return {
    scene: combatant.sceneId ?? null,
    actor: combatant.actorId ?? null,
    token: combatant.tokenId ?? null,
    alias: displayName(combatant)
  };
}

function displayName(combatant) {
  return combatant.token?.name ?? combatant.name;
}

/** The name this user may see: the placeholder when the creature's name is hidden from them. */
function playerSafeName(combatant) {
  const visible = game.user.isGM || combatant.isOwner || isNamePublic(combatant);
  return visible ? displayName(combatant) : setting("hiddenName");
}

/* -------------------------------------------- */
/*  Turn start: nudges and on-deck               */
/* -------------------------------------------- */

const lastPing = new Map();

/** Remove a Dodge that the out-of-time action applied. */
async function clearAutoDodge(combatant) {
  if ( !combatant?.getFlag(MODULE_ID, "autoDodge") ) return;
  await combatant.actor?.toggleStatusEffect("dodging", { active: false }).catch(() => {});
  await combatant.unsetFlag(MODULE_ID, "autoDodge").catch(() => {});
}

function onTurnStarted(combat) {
  if ( !combat.started || isRolling(combat) ) return;
  const current = combat.combatant;
  if ( !current ) return;
  // A Dodge lasts until the start of the creature's next turn
  if ( isActiveGM() ) clearAutoDodge(current);
  // Starting a combat fires both combatStart and combatTurnChange: only announce a turn once
  const key = `${combat.round}.${combat.turn}.${current.id}`;
  const last = lastPing.get(combat.id);
  if ( last && (last.key === key) && ((Date.now() - last.time) < 5000) ) return;
  lastPing.set(combat.id, { key, time: Date.now() });

  if ( feature("nudges") ) {
    if ( isPlayerOwner(current) ) chime();
    if ( isActiveGM() && current.actor?.hasPlayerOwner ) {
      const limit = turnLimitFor(current);
      const content = `<p class="cct-chat-ping"><i class="fa-solid fa-hourglass-start"></i> ${
        loc(limit ? "Clock.YoureUpLimit" : "Clock.YoureUp", { name: displayName(current), time: fmt(limit) })}</p>`;
      ChatMessage.implementation.create({ content, speaker: speaker(current) });
    }
  }

  if ( feature("onDeck") ) {
    const next = nextCombatant(combat);
    if ( next && (next !== current) && isPlayerOwner(next) ) {
      ui.notifications.info(loc("Clock.OnDeck", { name: displayName(next), current: playerSafeName(current) }));
    }
  }
}

/* -------------------------------------------- */
/*  Every second: countdown display and events   */
/* -------------------------------------------- */

const fired = new Set();

function updateDisplay() {
  for ( const el of document.querySelectorAll(".cct-timer[data-start]") ) {
    // Frozen while the game is paused (the card shows the time at the moment of pausing)
    if ( game.paused && !el.dataset.paused ) continue;
    const now = Number(el.dataset.paused) || Date.now();
    const elapsed = (now - Number(el.dataset.start)) / 1000;
    const limit = Number(el.dataset.limit) || 0;
    const span = el.querySelector("span");
    const card = el.closest(".combatant");
    if ( !limit ) {
      span.textContent = fmt(elapsed);
      continue;
    }
    const remaining = limit - elapsed;
    const out = remaining <= 0;
    span.textContent = out ? `+${fmt(-remaining)}` : fmt(remaining);
    el.classList.toggle("cct-t-warn", !out && (remaining <= limit / 2));
    el.classList.toggle("cct-t-danger", !out && (remaining <= lowThreshold(limit)));
    el.classList.toggle("cct-t-out", out);
    card?.classList.toggle("cct-outoftime", out && feature("outOfTime"));
  }
}

async function checkEvents() {
  if ( game.paused ) return;
  for ( const combat of game.combats.filter(c => c.active && c.started) ) {
    if ( isRolling(combat) ) continue;
    const current = combat.combatant;
    const start = combat.getFlag(MODULE_ID, "turnStart");
    const limit = turnLimitFor(current);
    if ( !current || !start || !limit ) continue;
    if ( combat.getFlag(MODULE_ID, "pausedAt") ) continue;
    const remaining = limit - ((Date.now() - start) / 1000);
    const key = `${combat.id}.${start}`;

    // Running low
    if ( (remaining <= lowThreshold(limit)) && (remaining > 0) && !fired.has(`${key}.low`) ) {
      fired.add(`${key}.low`);
      if ( feature("nudges") ) {
        if ( isPlayerOwner(current) ) chime();
        if ( isActiveGM() ) {
          ChatMessage.implementation.create({ speaker: speaker(current),
            content: `<p class="cct-chat-ping"><i class="fa-solid fa-hourglass-half"></i> ${
              loc("Clock.Low", { name: displayName(current), seconds: Math.ceil(remaining) })}</p>` });
        }
      }
    }

    // Out of time
    if ( (remaining <= 0) && !fired.has(`${key}.out`) ) {
      fired.add(`${key}.out`);
      if ( !feature("outOfTime") || !isActiveGM() ) continue;
      const action = setting("outOfTimeAction");
      if ( action === "warn" ) ui.notifications.warn(loc("Clock.OutWarn", { name: displayName(current) }));
      else if ( action === "end" ) await autoEndTurn(combat, current);
    }
  }
}

async function autoEndTurn(combat, combatant) {
  const actor = combatant.actor;
  if ( actor && CONFIG.statusEffects.some(s => s.id === "dodging") && !actor.statuses.has("dodging") ) {
    await actor.toggleStatusEffect("dodging", { active: true }).catch(() => {});
    // Remember it was ours, so it can be cleared when the Dodge ends (the start of their next turn)
    await combatant.setFlag(MODULE_ID, "autoDodge", true).catch(() => {});
  }
  await ChatMessage.implementation.create({ speaker: speaker(combatant),
    content: `<p class="cct-chat-ping"><i class="fa-solid fa-hourglass-end"></i> ${
      loc("Clock.OutEnd", { name: displayName(combatant) })}</p>` });
  if ( combat.combatant === combatant ) await combat.nextTurn();
}

export function startClockLoop() {
  setInterval(() => {
    updateDisplay();
    checkEvents().catch(err => console.error(`${MODULE_ID} | turn clock`, err));
  }, 1000);
}

/* -------------------------------------------- */
/*  End of combat: turn-time stats (GM only)     */
/* -------------------------------------------- */

async function postTurnStats(combat) {
  if ( !feature("turnStats") || !isActiveGM() || !combat.started ) return;
  const times = foundry.utils.deepClone(combat.getFlag(MODULE_ID, "turnTimes") ?? {});
  // Count the turn in progress too
  const start = combat.getFlag(MODULE_ID, "turnStart");
  if ( start && combat.combatant ) {
    const secs = Math.round((clockNow(combat) - start) / 1000);
    if ( secs >= 1 && secs < 3600 ) (times[combat.combatant.id] ??= []).push(secs);
  }
  const rows = [];
  let monsters = [];
  for ( const [id, list] of Object.entries(times) ) {
    const c = combat.combatants.get(id);
    if ( !c || !list?.length ) continue;
    if ( !c.actor?.hasPlayerOwner ) { monsters = monsters.concat(list); continue; }
    const avg = list.reduce((a, b) => a + b, 0) / list.length;
    rows.push({ name: displayName(c), turns: list.length, avg, longest: Math.max(...list) });
  }
  if ( !rows.length ) return;
  rows.sort((a, b) => a.avg - b.avg);
  const fastest = rows[0];
  const slowest = rows[rows.length - 1];
  const marathon = rows.reduce((m, r) => (r.longest > m.longest ? r : m), rows[0]);
  const awards = [`<li>🗡️ <b>${loc("Clock.Award.Fastest")}</b>: ${fastest.name} (${fmt(fastest.avg)})</li>`];
  if ( rows.length > 1 ) {
    awards.push(`<li>🤔 <b>${loc("Clock.Award.Thinker")}</b>: ${slowest.name} (${fmt(slowest.avg)})</li>`);
    awards.push(`<li>⏳ <b>${loc("Clock.Award.Marathon")}</b>: ${marathon.name} (${fmt(marathon.longest)})</li>`);
  }
  const table = rows.map(r => `<tr><td>${r.name}</td><td>${r.turns}</td><td>${fmt(r.avg)}</td><td>${fmt(r.longest)}</td></tr>`).join("");
  const monsterLine = monsters.length
    ? `<p>${loc("Clock.MonsterAvg", { time: fmt(monsters.reduce((a, b) => a + b, 0) / monsters.length) })}</p>` : "";
  const content = `<div class="cct-stats"><h3>${loc("Clock.StatsTitle")}</h3>
    <table><thead><tr><th>${loc("Clock.Col.Name")}</th><th>${loc("Clock.Col.Turns")}</th><th>${loc("Clock.Col.Avg")}</th><th>${loc("Clock.Col.Longest")}</th></tr></thead>
    <tbody>${table}</tbody></table>${monsterLine}<ul>${awards.join("")}</ul></div>`;
  await ChatMessage.implementation.create({ content, speaker: speaker(), whisper: game.users.filter(u => u.isGM).map(u => u.id) });
}

/* -------------------------------------------- */

/* -------------------------------------------- */
/*  Pause: freeze the turn clock                 */
/* -------------------------------------------- */

/** Record when the game was paused, or push the turn start forward by the paused time on resume. */
async function syncPause(paused) {
  if ( !isActiveGM() ) return;
  const now = Date.now();
  for ( const combat of game.combats.filter(c => c.started) ) {
    const start = combat.getFlag(MODULE_ID, "turnStart");
    const pausedAt = combat.getFlag(MODULE_ID, "pausedAt");
    if ( paused ) {
      if ( start && !pausedAt ) await combat.setFlag(MODULE_ID, "pausedAt", now).catch(() => {});
    }
    else if ( pausedAt ) {
      const update = { [`flags.${MODULE_ID}.-=pausedAt`]: null };
      if ( start ) update[`flags.${MODULE_ID}.turnStart`] = start + (now - Math.max(pausedAt, start));
      await combat.update(update, { cctResume: true }).catch(() => {});
    }
  }
}

export function registerClockHooks() {
  Hooks.on("pauseGame", paused => { syncPause(paused); });
  Hooks.once("ready", () => syncPause(game.paused));
  Hooks.on("updateCombat", (combat, changes, options) => {
    if ( options?.cctResume ) return;
    if ( foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.turnStart`) ) onTurnStarted(combat);
  });
  Hooks.on("preDeleteCombat", combat => {
    postTurnStats(combat);
    // Combat is over: drop any Dodge the clock applied
    if ( isActiveGM() ) for ( const c of combat.combatants ) {
      if ( c.getFlag(MODULE_ID, "autoDodge") ) c.actor?.toggleStatusEffect("dodging", { active: false }).catch(() => {});
    }
  });
}
