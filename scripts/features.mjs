/**
 * Optional tracker features. Each one has its own world setting so it can be switched off.
 */

export const MODULE_ID = "card-combat-tracker";

export const FEATURES = {
  economy: "Economy",
  durations: "Durations",
  legendary: "Legendary",
  lair: "Lair",
  recharge: "Recharge",
  monsterRef: "MonsterRef",
  timer: "Timer",
  roundLog: "RoundLog",
  partyHP: "PartyHP",
  difficulty: "Difficulty",
  rerollInit: "RerollInit",
  autoEconomy: "AutoEconomy",
  countdown: "Countdown",
  nudges: "Nudges",
  outOfTime: "OutOfTime",
  onDeck: "OnDeck",
  turnStats: "TurnStats",
  reinforce: "Reinforce",
  initPrompt: "InitPrompt",
  skipDefeated: "SkipDefeated",
  delay: "Delay"
};

const loc = (key, data) => data ? game.i18n.format(`CCT.${key}`, data) : game.i18n.localize(`CCT.${key}`);
const L = key => game.i18n.localize(key ?? "");

export function feature(key) {
  try { return game.settings.get(MODULE_ID, `feat-${key}`); } catch { return false; }
}

export function registerFeatureSettings(onChange) {
  for ( const [key, lang] of Object.entries(FEATURES) ) {
    game.settings.register(MODULE_ID, `feat-${key}`, {
      name: `CCT.Feature.${lang}.Name`,
      hint: `CCT.Feature.${lang}.Hint`,
      // Re-rolling initiative changes how combat plays, so it starts switched off
      scope: "world", config: true, type: Boolean, default: key !== "rerollInit",
      onChange
    });
  }
  game.settings.register(MODULE_ID, "difficultyRules", {
    name: "CCT.Feature.DifficultyRules.Name",
    hint: "CCT.Feature.DifficultyRules.Hint",
    scope: "world", config: true, type: String, default: "2024",
    choices: { "2024": "CCT.Difficulty.Rules2024", "2014": "CCT.Difficulty.Rules2014" },
    onChange
  });
  game.settings.register(MODULE_ID, "roundLogPlayers", {
    name: "CCT.Feature.RoundLogPlayers.Name",
    hint: "CCT.Feature.RoundLogPlayers.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange
  });
}

const isActiveGM = () => game.users.activeGM?.isSelf ?? game.user.isGM;

/** Do the "Hide NPC names" settings let every player see this combatant's real name? */
export function isNamePublic(combatant) {
  const mode = game.settings.get(MODULE_ID, "hideNames");
  if ( mode === "off" ) return true;
  if ( combatant.actor?.hasPlayerOwner ) return true;
  if ( mode === "npc" ) return false;
  // Follow the token nameplate: visible to everyone only for HOVER or ALWAYS.
  const modes = CONST.TOKEN_DISPLAY_MODES;
  const display = combatant.token?.displayName;
  return (display === modes.ALWAYS) || (display === modes.HOVER);
}

/* -------------------------------------------- */
/*  1. Action economy                            */
/* -------------------------------------------- */

const ECONOMY = [
  { key: "action", abbr: "Act", lang: "Action" },
  { key: "bonus", abbr: "Bon", lang: "Bonus" },
  { key: "reaction", abbr: "Rea", lang: "Reaction" }
];

export function economyFor(combatant) {
  const used = combatant.getFlag(MODULE_ID, "economy") ?? {};
  const allowed = attacksPerAction(combatant.actor);
  return ECONOMY.map(e => {
    const isUsed = !!used[e.key];
    // The Attack action with Extra Attack / Multiattack: show how many of its attacks are gone
    const partial = (e.key === "action") && !isUsed && (allowed > 1) && (used.attacks > 0);
    const state = isUsed ? loc("Economy.Used")
      : partial ? loc("Economy.AttacksUsed", { n: used.attacks, max: allowed }) : loc("Economy.Available");
    return {
      key: e.key, used: isUsed, partial,
      // Before the first attack the pip shows how many the Attack action allows (Act ×2), then the count (Act 1/2)
      abbr: partial ? `${e.abbr} ${used.attacks}/${allowed}`
        : ((e.key === "action") && !isUsed && (allowed > 1)) ? `${e.abbr} ×${allowed}` : e.abbr,
      tooltip: `${loc(`Economy.${e.lang}`)}: ${state}`
        + ((e.key === "action") && (allowed > 1) ? ` ${loc("Economy.AttacksAllowed", { n: allowed })}` : "")
        + (game.user.isGM ? ` ${loc(isUsed ? "Economy.ClickRestore" : "Economy.ClickUse")}` : "")
    };
  });
}

export function toggleEconomy(combatant, key) {
  const used = combatant.getFlag(MODULE_ID, "economy") ?? {};
  const update = { ...used, [key]: !used[key] };
  if ( key === "action" ) update.attacks = 0;
  return combatant.setFlag(MODULE_ID, "economy", update);
}

const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6 };

/**
 * How many attacks one Attack action allows: Extra Attack features for characters, the count in the
 * Multiattack description for monsters. 1 when neither applies.
 */
export function attacksPerAction(actor) {
  if ( !actor ) return 1;
  let n = 1;
  for ( const item of actor.items ) {
    const name = item.name.toLowerCase();
    const id = item.system?.identifier ?? "";
    if ( (id === "three-extra-attacks") || /^three extra attacks|^extra attack \(3\)/.test(name) ) n = Math.max(n, 4);
    else if ( (id === "two-extra-attacks") || /^two extra attacks|^extra attack \(2\)/.test(name) ) n = Math.max(n, 3);
    else if ( (id === "extra-attack") || /^extra attack\b/.test(name) ) n = Math.max(n, 2);
    else if ( /^multiattack/.test(name) ) {
      const text = (item.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
      const m = text.match(/\b(two|three|four|five|six)\b(?:\s+\w+){0,2}\s+attacks?\b/)
        ?? text.match(/makes\s+(two|three|four|five|six)\b/);
      if ( m ) n = Math.max(n, NUMBER_WORDS[m[1]]);
    }
  }
  return n;
}

/** The combatants this actor has in the combat being run (active combats, plus the one this client views). */
function combatantsFor(actor) {
  const combats = new Set(game.combats.filter(c => c.active && c.started));
  if ( ui.combat?.viewed?.started ) combats.add(ui.combat.viewed);
  const found = [];
  for ( const combat of combats ) {
    const combatant = combat.combatants.find(c => (c.actor === actor) || (c.actor?.uuid === actor.uuid));
    if ( combatant?.isOwner ) found.push(combatant);
  }
  return found;
}

/** Mark one economy key, or count an attack toward the Attack action. */
function markEconomy(combatant, key, { attack = false } = {}) {
  const used = combatant.getFlag(MODULE_ID, "economy") ?? {};
  let update;
  if ( attack && (key === "action") ) {
    if ( used.action ) return;
    const attacks = (Number(used.attacks) || 0) + 1;
    update = { ...used, attacks, action: attacks >= attacksPerAction(combatant.actor) };
  } else {
    if ( used[key] ) return;
    update = { ...used, [key]: true };
  }
  // Players can only change combatants in combats the server lets them touch; ignore refusals quietly
  combatant.setFlag(MODULE_ID, "economy", update).catch(() => {});
}

const autoOn = () => feature("economy") && feature("autoEconomy");
const isWeaponAttack = activity => (activity?.type === "attack") && (activity.item?.type !== "spell");

/** Mark a pip used when a creature uses something that costs an action, bonus action or reaction. */
function autoMarkEconomy(actor, activationType, activity = null) {
  if ( !autoOn() || !actor ) return;
  const key = { action: "action", bonus: "bonus", reaction: "reaction" }[activationType];
  if ( !key ) return;
  // Weapon attacks are counted when the attack is rolled (that's when off-hand and opportunity attacks show)
  if ( (key === "action") && isWeaponAttack(activity) ) return;
  // Multiattack itself costs nothing: its attacks are counted one by one
  if ( /^multiattack/i.test(activity?.item?.name ?? "") ) return;
  for ( const combatant of combatantsFor(actor) ) markEconomy(combatant, key);
}

/** An attack was rolled: off-hand attacks use the bonus action, attacks off-turn are reactions. */
function onAttackRolled(rolls, activity) {
  const actor = activity?.actor ?? activity?.item?.actor;
  if ( !autoOn() || !actor || !isWeaponAttack(activity) ) return;
  const type = activity.activation?.type;
  if ( !["action", "bonus", "reaction"].includes(type) ) return;
  const mode = rolls?.[0]?.options?.attackMode ?? "";
  for ( const combatant of combatantsFor(actor) ) {
    const myTurn = combatant.parent?.combatant?.id === combatant.id;
    if ( mode.endsWith("offhand") ) markEconomy(combatant, "bonus");
    else if ( type === "action" ) {
      if ( myTurn ) markEconomy(combatant, "action", { attack: true });
      else markEconomy(combatant, "reaction"); // an opportunity attack
    }
    else markEconomy(combatant, type);
  }
}

/* -------------------------------------------- */
/*  2. Effect durations                          */
/* -------------------------------------------- */

function durationBadge(effect) {
  const d = effect.duration ?? {};
  if ( !Number.isFinite(d.remaining) ) return null;
  // v14: units "rounds"/"turns"; v13: type "turns"
  if ( d.units === "rounds" ) return d.remaining > 0 ? `${d.remaining}` : null;
  if ( d.units === "turns" ) return d.remaining > 0 ? `${d.remaining}t` : null;
  if ( d.type === "turns" ) {
    // v13 reports remaining as rounds + turns/100, e.g. 6.98
    const r = Math.round(d.remaining);
    return r > 0 ? `${r}` : null;
  }
  const secs = Number.isFinite(d.secondsRemaining) ? d.secondsRemaining
    : (d.type === "seconds" ? d.remaining : null);
  if ( !Number.isFinite(secs) || (secs <= 0) ) return null;
  if ( secs <= 600 ) return `${Math.ceil(secs / (CONFIG.time?.roundTime || 6))}`;
  if ( secs <= 7200 ) return `${Math.ceil(secs / 60)}m`;
  if ( secs <= 172800 ) return `${Math.ceil(secs / 3600)}h`;
  return `${Math.ceil(secs / 86400)}d`;
}

/** Status icons with remaining duration badges. Mirrors the core tracker's choice of icons. */
export function effectIcons(actor) {
  const SHOW_ICON = CONST.ACTIVE_EFFECT_SHOW_ICON;
  const icons = [];
  for ( const effect of actor?.appliedEffects ?? [] ) {
    if ( effect.statuses?.has(CONFIG.specialStatusEffects.DEFEATED) ) continue;
    const show = SHOW_ICON ? ((effect.showIcon === SHOW_ICON.ALWAYS)
      || ((effect.showIcon === SHOW_ICON.CONDITIONAL) && effect.isTemporary)) : (effect.isTemporary && effect.img);
    if ( !show ) continue;
    const badge = durationBadge(effect);
    const label = effect.duration?.label;
    icons.push({ img: effect.img, name: effect.name, badge,
      tooltip: (badge && label) ? `${effect.name} (${label})` : effect.name });
  }
  return icons;
}

/* -------------------------------------------- */
/*  3. Legendary actions / resistances, lair     */
/* -------------------------------------------- */

function pips(res, kind) {
  if ( !(res?.max > 0) ) return null;
  const remaining = res.value ?? (res.max - (res.spent ?? 0));
  return {
    kind, max: res.max, remaining,
    pips: Array.fromRange(res.max).map(i => ({ n: i + 1, filled: i < remaining })),
    tooltip: `${loc(kind === "legact" ? "LegAct" : "LegRes")}: ${remaining}/${res.max}`
  };
}

export function legendaryFor(actor) {
  const res = actor?.system?.resources;
  if ( !res ) return null;
  const legact = pips(res.legact, "legact");
  const legres = pips(res.legres, "legres");
  return (legact || legres) ? { legact, legres } : null;
}

/** Click pip n: if it is filled, spend down to n-1 remaining; otherwise restore up to n remaining. */
export function setLegendary(actor, kind, n) {
  const res = actor.system.resources[kind];
  const remaining = res.value ?? (res.max - (res.spent ?? 0));
  const target = (n <= remaining) ? n - 1 : n;
  const source = actor._source?.system?.resources?.[kind] ?? {};
  if ( "spent" in source ) return actor.update({ [`system.resources.${kind}.spent`]: res.max - target });
  return actor.update({ [`system.resources.${kind}.value`]: target });
}

/** Lair action markers, grouped by the initiative count they act on. */
export function lairMarkers(combat) {
  const byInit = new Map();
  for ( const c of combat.combatants ) {
    const lair = c.actor?.system?.resources?.lair;
    if ( !lair?.value || c.isDefeated ) continue;
    const init = Number.isFinite(lair.initiative) ? lair.initiative : 20;
    if ( !byInit.has(init) ) byInit.set(init, []);
    byInit.get(init).push(c);
  }
  return Array.from(byInit.entries()).map(([initiative, combatants]) => ({ initiative, combatants }));
}

/* -------------------------------------------- */
/*  4. Recharge abilities                        */
/* -------------------------------------------- */

export function rechargeFor(actor) {
  const out = [];
  for ( const item of actor?.items ?? [] ) {
    const uses = item.system?.uses;
    const recovery = Array.isArray(uses?.recovery) ? uses.recovery.find(r => r.period === "recharge") : null;
    const legacy = item.system?.recharge?.value ? item.system.recharge : null; // dnd5e 3.x
    if ( !recovery && !legacy ) continue;
    const formula = Number(recovery?.formula ?? legacy?.value ?? 6);
    const charged = recovery ? ((uses.value ?? (uses.max - (uses.spent ?? 0))) > 0) : !!legacy.charged;
    out.push({
      id: item.id, name: item.name, charged,
      range: formula < 6 ? `${formula}–6` : "6",
      tooltip: loc(charged ? "Recharge.Charged" : "Recharge.Spent", { name: item.name })
    });
  }
  return out;
}

export async function clickRecharge(actor, itemId) {
  const item = actor.items.get(itemId);
  if ( !item ) return;
  const info = rechargeFor(actor).find(r => r.id === itemId);
  const uses = item.system.uses;
  if ( info?.charged ) {
    // Mark it used
    if ( Array.isArray(uses?.recovery) ) return item.update({ "system.uses.spent": uses.max ?? 1 });
    return item.update({ "system.recharge.charged": false });
  }
  if ( typeof uses?.rollRecharge === "function" ) return uses.rollRecharge();
  return item.rollRecharge?.();
}

/* -------------------------------------------- */
/*  5. Monster quick reference                   */
/* -------------------------------------------- */

function formatCR(cr) {
  if ( cr === undefined || cr === null || cr === "" ) return null;
  const n = Number(cr);
  if ( n === 0.125 ) return "1/8";
  if ( n === 0.25 ) return "1/4";
  if ( n === 0.5 ) return "1/2";
  return `${n}`;
}

function traitList(trait, config) {
  if ( !trait ) return null;
  const values = Array.from(trait.value ?? []).map(k => {
    const c = config?.[k];
    return L(typeof c === "object" ? c.label : (c ?? k));
  });
  if ( trait.custom ) values.push(...trait.custom.split(";").map(s => s.trim()).filter(Boolean));
  if ( !values.length ) return null;
  let text = values.join(", ");
  const bypasses = Array.from(trait.bypasses ?? []);
  if ( bypasses.length ) {
    const names = bypasses.map(b => L(CONFIG.DND5E?.itemProperties?.[b]?.label ?? b));
    text += ` (${loc("Ref.Bypass", { list: names.join(", ") })})`;
  }
  return text;
}

export function monsterRef(actor) {
  const sys = actor?.system;
  if ( !sys ) return null;
  const traits = sys.traits ?? {};
  const rows = [];
  const isNPC = actor.type === "npc";
  if ( isNPC ) {
    const cr = formatCR(sys.details?.cr);
    const typeKey = sys.details?.type?.value;
    const type = typeKey ? L(CONFIG.DND5E?.creatureTypes?.[typeKey]?.label ?? typeKey) : null;
    const parts = [];
    if ( cr ) parts.push(`CR ${cr}`);
    if ( type ) parts.push(type);
    if ( sys.details?.xp?.value ) parts.push(`${sys.details.xp.value} XP`);
    if ( parts.length ) rows.push({ label: loc("Ref.Creature"), text: parts.join(" · ") });
  }
  const dmg = CONFIG.DND5E?.damageTypes;
  const di = traitList(traits.di, dmg);
  const dr = traitList(traits.dr, dmg);
  const dv = traitList(traits.dv, dmg);
  const ci = traitList(traits.ci, CONFIG.DND5E?.conditionTypes);
  if ( di ) rows.push({ label: loc("Ref.Immune"), text: di, css: "immune" });
  if ( dr ) rows.push({ label: loc("Ref.Resist"), text: dr, css: "resist" });
  if ( dv ) rows.push({ label: loc("Ref.Vulnerable"), text: dv, css: "vuln" });
  if ( ci ) rows.push({ label: loc("Ref.CondImmune"), text: ci, css: "immune" });
  return rows.length ? rows : null;
}

/* -------------------------------------------- */
/*  6a. Turn timer                               */
/* -------------------------------------------- */

export function turnStartFor(combat) {
  return combat.getFlag(MODULE_ID, "turnStart") ?? null;
}

function formatElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The time a turn clock should read "now": the moment the game was paused, while it is paused
 * (never earlier than the turn's own start), otherwise the current time.
 */
export function clockNow(combat) {
  const pausedAt = combat?.getFlag(MODULE_ID, "pausedAt");
  if ( !pausedAt ) return Date.now();
  return Math.max(pausedAt, combat.getFlag(MODULE_ID, "turnStart") ?? 0);
}

export function startTimerLoop() {
  setInterval(() => {
    for ( const el of document.querySelectorAll(".cct-timer[data-start]") ) {
      el.querySelector("span").textContent = formatElapsed(Date.now() - Number(el.dataset.start));
    }
  }, 1000);
}

export { formatElapsed };

/** On each new turn: stamp the timer and reset the new combatant's action economy. */
async function onNewTurn(combat, previous, current) {
  if ( !isActiveGM() ) return;
  // Record how long the previous turn took (for end-of-combat stats)
  const turnTimeUpdate = {};
  const prevStart = combat.getFlag(MODULE_ID, "turnStart");
  const prevId = previous?.combatantId;
  if ( feature("turnStats") && prevStart && prevId && combat.combatants.has(prevId) ) {
    const secs = Math.round((clockNow(combat) - prevStart) / 1000);
    if ( (secs >= 1) && (secs < 3600) ) {
      const list = [...(combat.getFlag(MODULE_ID, `turnTimes.${prevId}`) ?? []), secs];
      turnTimeUpdate[`flags.${MODULE_ID}.turnTimes.${prevId}`] = list;
    }
  }
  if ( !foundry.utils.isEmpty(turnTimeUpdate) ) await combat.update(turnTimeUpdate, { cctStartRound: true });
  // A new round with per-round initiative: clear everyone's initiative and wait for rolls
  if ( feature("rerollInit") && previous && current && (current.round > (previous.round ?? 0))
    && (current.round > 1) ) return startRolling(combat);
  if ( isRolling(combat) ) return;
  const updates = [];
  if ( feature("timer") ) {
    // A turn that starts while the game is paused starts frozen at zero
    const now = Date.now();
    const flags = { turnStart: now };
    if ( game.paused ) flags.pausedAt = now;
    updates.push(combat.update({ [`flags.${MODULE_ID}`]: flags }));
  }
  const c = combat.combatant;
  if ( c && feature("economy") && c.getFlag(MODULE_ID, "economy") ) {
    updates.push(c.unsetFlag(MODULE_ID, "economy"));
  }
  await Promise.all(updates);
}

/* -------------------------------------------- */
/*  6b. Round damage / healing log               */
/* -------------------------------------------- */

const hpCache = new Map();
const hpTotal = actor => {
  const hp = actor?.system?.attributes?.hp;
  return hp ? (Number(hp.value) || 0) + (Number(hp.temp) || 0) : null;
};

export function seedHP(actor) {
  if ( actor && !hpCache.has(actor.uuid) ) hpCache.set(actor.uuid, hpTotal(actor));
}

let pending = [];
let flushChain = Promise.resolve();
const flushLog = foundry.utils.debounce(() => {
  const batch = pending;
  pending = [];
  flushChain = flushChain.then(async () => {
    const byCombat = new Map();
    for ( const e of batch ) {
      if ( !byCombat.has(e.combat) ) byCombat.set(e.combat, []);
      byCombat.get(e.combat).push(e);
    }
    for ( const [combat, entries] of byCombat ) {
      const log = foundry.utils.deepClone(combat.getFlag(MODULE_ID, "log") ?? {});
      for ( const e of entries ) {
        const r = String(e.round);
        (log[r] ??= []).push({ c: e.c, d: e.d, t: e.turn });
        if ( log[r].length > 200 ) log[r].splice(0, log[r].length - 200);
      }
      const update = {};
      for ( const r of new Set(entries.map(e => String(e.round))) ) update[`flags.${MODULE_ID}.log.${r}`] = log[r];
      const rounds = Object.keys(log).map(Number).sort((a, b) => b - a);
      for ( const old of rounds.slice(20) ) update[`flags.${MODULE_ID}.log.-=${old}`] = null;
      await combat.update(update);
    }
  }).catch(err => console.error(`${MODULE_ID} | round log`, err));
}, 250);

function onActorHP(actor, changes, options = {}) {
  if ( !foundry.utils.hasProperty(changes, "system.attributes.hp") ) return;
  // HP before the change: sent along with the update by whoever made it, else this client's cache
  const before = Number.isFinite(options.cctHpBefore) ? options.cctHpBefore : hpCache.get(actor.uuid);
  const after = hpTotal(actor);
  hpCache.set(actor.uuid, after);
  if ( !feature("roundLog") || !isActiveGM() ) return;
  if ( (before === undefined) || (before === null) || (after === null) || (before === after) ) return;
  for ( const combat of game.combats ) {
    if ( !combat.started ) continue;
    const c = combat.combatants.find(cb => cb.actor === actor || cb.actor?.uuid === actor.uuid);
    if ( !c ) continue;
    pending.push({ combat, c: c.id, d: after - before, round: combat.round, turn: combat.turn });
  }
  if ( pending.length ) flushLog();
}

/** Build the log for display, newest round first. */
export function roundLogFor(combat, nameOf) {
  const log = combat.getFlag(MODULE_ID, "log") ?? {};
  return Object.keys(log).map(Number).sort((a, b) => b - a).map((round, i) => ({
    round, open: i === 0,
    label: loc("RoundLog.Round", { round }),
    entries: log[round].slice().reverse().map(e => {
      const c = combat.combatants.get(e.c);
      return { name: c ? nameOf(c) : "?", amount: e.d > 0 ? `+${e.d}` : `${e.d}`, heal: e.d > 0 };
    })
  })).filter(r => r.entries.length);
}

/* -------------------------------------------- */
/*  7. Party HP summary                          */
/* -------------------------------------------- */

export function partySummary(combat) {
  let value = 0;
  let max = 0;
  let down = 0;
  let count = 0;
  for ( const c of combat.combatants ) {
    const a = c.actor;
    if ( !a || (a.type !== "character") || !a.hasPlayerOwner ) continue;
    const hp = a.system?.attributes?.hp;
    if ( !hp?.max ) continue;
    count++;
    value += Math.max(0, hp.value ?? 0);
    max += hp.effectiveMax ?? hp.max;
    if ( (hp.value ?? 0) <= 0 ) down++;
  }
  if ( !count ) return null;
  const pct = max ? Math.round(Math.min(1, value / max) * 100) : 0;
  const tier = pct > 50 ? "healthy" : pct > 25 ? "wounded" : "critical";
  return { value, max, down, count, pct, tier,
    downText: down ? loc("Party.Down", { n: down }) : loc("Party.AllUp") };
}

/* -------------------------------------------- */
/*  Hooks                                        */
/* -------------------------------------------- */

export function registerFeatureHooks() {
  // dnd5e 4.x and later: activities. dnd5e 3.x: items.
  Hooks.on("dnd5e.postUseActivity", activity => {
    autoMarkEconomy(activity?.actor ?? activity?.item?.actor, activity?.activation?.type, activity);
  });
  Hooks.on("dnd5e.rollAttack", (rolls, data) => onAttackRolled(rolls, data?.subject));
  Hooks.on("dnd5e.useItem", item => {
    if ( item?.system?.activities ) return; // handled by postUseActivity
    autoMarkEconomy(item?.actor, item?.system?.activation?.type);
  });
  Hooks.on("combatStart", combat => onNewTurn(combat));
  Hooks.on("combatTurnChange", (combat, previous, current) => onNewTurn(combat, previous, current));
  Hooks.on("updateCombatant", (combatant, changes) => {
    if ( ("initiative" in changes) && isActiveGM() ) maybeFinishRolling(combatant.parent);
  });
  Hooks.on("deleteCombatant", combatant => { if ( isActiveGM() ) maybeFinishRolling(combatant.parent); });
  Hooks.on("updateCombatant", (combatant, changes) => {
    if ( ("defeated" in changes) && isActiveGM() ) maybeFinishRolling(combatant.parent);
  });
  // While waiting for initiative, don't let anyone advance turns or rounds
  Hooks.on("preUpdateCombat", (combat, changes, options) => {
    if ( !isRolling(combat) || options.cctStartRound ) return;
    if ( (options.direction !== undefined) && (("turn" in changes) || ("round" in changes)) ) {
      ui.notifications.warn(game.i18n.localize("CCT.Reroll.Waiting"));
      return false;
    }
  });
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if ( foundry.utils.hasProperty(changes, "system.attributes.hp") ) {
      const hp = hpTotal(actor);
      if ( hp !== null ) options.cctHpBefore = hp;
    }
  });
  Hooks.on("updateActor", (actor, changes, options) => onActorHP(actor, changes, options));
  Hooks.on("deleteCombat", combat => { pending = pending.filter(e => e.combat !== combat); });
}

/* -------------------------------------------- */
/*  8. Encounter difficulty (GM only)            */
/* -------------------------------------------- */

// 2024 DMG: XP budget per character [Low, Moderate, High]
const BUDGET_2024 = [null,
  [50, 75, 100], [100, 150, 200], [150, 225, 400], [250, 375, 500], [500, 750, 1100],
  [600, 1000, 1400], [750, 1300, 1700], [1000, 1700, 2100], [1300, 2000, 2600], [1600, 2300, 3100],
  [1900, 2900, 4100], [2200, 3700, 4700], [2600, 4200, 5400], [2900, 4900, 6200], [3300, 5400, 7800],
  [3800, 6100, 9800], [4500, 7200, 11700], [5000, 8700, 14200], [5500, 10700, 17200], [6400, 13200, 22000]];

// 2014 DMG: XP thresholds per character [Easy, Medium, Hard, Deadly]
const THRESH_2014 = [null,
  [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500], [250, 500, 750, 1100],
  [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400],
  [600, 1200, 1900, 2800], [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100],
  [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400], [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800],
  [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700]];

const MULT_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
function multiplierStep(count) {
  if ( count <= 1 ) return 1;
  if ( count === 2 ) return 2;
  if ( count <= 6 ) return 3;
  if ( count <= 10 ) return 4;
  if ( count <= 14 ) return 5;
  return 6;
}

const fmt = n => Number(n).toLocaleString();

function characterLevel(actor) {
  const lvl = Number(actor.system?.details?.level);
  if ( Number.isFinite(lvl) && lvl > 0 ) return Math.min(20, lvl);
  return null;
}

/** Work out encounter difficulty from hostile XP against the party. GM only. */
export function encounterDifficulty(combat, extra = []) {
  if ( !game.user.isGM ) return null;
  const levels = [];
  const monsters = [];
  for ( const c of combat.combatants ) {
    const a = c.actor;
    if ( !a ) continue;
    if ( (a.type === "character") && a.hasPlayerOwner ) {
      const lvl = characterLevel(a);
      if ( lvl ) levels.push(lvl);
      continue;
    }
    const hostile = (c.token?.disposition ?? a.prototypeToken?.disposition) === CONST.TOKEN_DISPOSITIONS.HOSTILE;
    if ( !hostile || a.hasPlayerOwner ) continue;
    monsters.push({ xp: Number(a.system?.details?.xp?.value) || 0, defeated: c.isDefeated });
  }
  // Creatures not in the combat yet (the reinforcements preview)
  for ( const m of extra ) monsters.push({ xp: Number(m.xp) || 0, defeated: false });
  if ( !monsters.length ) return null;
  const total = monsters.reduce((t, m) => t + m.xp, 0);
  const remaining = monsters.filter(m => !m.defeated).reduce((t, m) => t + m.xp, 0);
  if ( !levels.length ) {
    return { key: "unknown", label: loc("Difficulty.NoParty"), total: fmt(total),
      tooltip: loc("Difficulty.NoPartyHint") };
  }

  const rules = game.settings.get(MODULE_ID, "difficultyRules");
  const lines = [];
  let key;
  if ( rules === "2014" ) {
    const sums = [0, 0, 0, 0];
    for ( const l of levels ) THRESH_2014[l].forEach((v, i) => sums[i] += v);
    let step = multiplierStep(monsters.length);
    if ( levels.length < 3 ) step += 1;
    else if ( levels.length >= 6 ) step -= 1;
    const mult = MULT_STEPS[Math.max(0, Math.min(MULT_STEPS.length - 1, step))];
    const adjusted = Math.round(total * mult);
    key = adjusted >= sums[3] ? "deadly" : adjusted >= sums[2] ? "hard" : adjusted >= sums[1] ? "medium"
      : adjusted >= sums[0] ? "easy" : "trivial";
    lines.push(loc("Difficulty.Adjusted", { xp: fmt(adjusted), total: fmt(total), mult }));
    lines.push(loc("Difficulty.Thresholds2014", { easy: fmt(sums[0]), medium: fmt(sums[1]), hard: fmt(sums[2]), deadly: fmt(sums[3]) }));
  } else {
    const sums = [0, 0, 0];
    for ( const l of levels ) BUDGET_2024[l].forEach((v, i) => sums[i] += v);
    key = total > sums[2] ? "deadly" : total > sums[1] ? "high" : total > sums[0] ? "moderate"
      : total >= sums[0] / 2 ? "low" : "trivial";
    lines.push(loc("Difficulty.Budgets2024", { low: fmt(sums[0]), moderate: fmt(sums[1]), high: fmt(sums[2]) }));
  }
  lines.unshift(loc("Difficulty.Party", { n: levels.length, levels: levels.join(", ") }));
  if ( remaining !== total ) lines.push(loc("Difficulty.Remaining", { xp: fmt(remaining) }));
  return {
    key,
    label: loc(`Difficulty.${(rules === "2014" && key === "deadly") ? "deadly2014" : key}`),
    total: fmt(total),
    rules,
    tooltip: lines.join("<br>")
  };
}

/* -------------------------------------------- */
/*  9. Re-roll initiative every round            */
/* -------------------------------------------- */

export function isRolling(combat) {
  return !!combat?.getFlag(MODULE_ID, "rolling");
}

const needsRoll = combat => combat.combatants.filter(c => !c.isDefeated && !Number.isFinite(c.initiative));

/** Clear initiative for everyone and enter the rolling phase. */
async function startRolling(combat) {
  // Defeated creatures sit the round out: keep their old initiative so they aren't asked to roll
  const updates = combat.combatants.filter(c => !c.isDefeated).map(c => ({ _id: c.id, initiative: null }));
  await combat.update({ [`flags.${MODULE_ID}.rolling`]: combat.round }, { cctStartRound: true });
  await combat.updateEmbeddedDocuments("Combatant", updates);
}

let finishing = false;
async function maybeFinishRolling(combat) {
  if ( !combat || !isRolling(combat) || finishing ) return;
  if ( needsRoll(combat).length ) return;
  await finishRolling(combat);
}

/** Leave the rolling phase and hand the turn to whoever rolled highest. */
export async function finishRolling(combat) {
  if ( !isRolling(combat) ) return;
  finishing = true;
  try {
    combat.setupTurns?.();
    const first = Math.max(0, combat.turns.findIndex(c => !c.isDefeated));
    await combat.update({ turn: first, [`flags.${MODULE_ID}.-=rolling`]: null }, { cctStartRound: true });
    await onNewTurn(combat);
  } finally {
    finishing = false;
  }
}

/* -------------------------------------------- */
/*  Defeated creatures leave the turn order      */
/* -------------------------------------------- */

/**
 * With "Skip defeated creatures" on, turns pass over defeated combatants (core's skipDefeated, forced on)
 * and the Roll All / Roll NPCs buttons leave them out.
 */
export function patchCombatForDefeated() {
  const proto = CONFIG.Combat.documentClass.prototype;
  let owner = proto;
  let desc;
  while ( owner && !(desc = Object.getOwnPropertyDescriptor(owner, "settings")) ) owner = Object.getPrototypeOf(owner);
  if ( desc?.get ) {
    Object.defineProperty(proto, "settings", {
      configurable: true,
      get() {
        const s = desc.get.call(this);
        return (feature("skipDefeated") && s && !s.skipDefeated) ? { ...s, skipDefeated: true } : s;
      }
    });
  }
  for ( const filter of [{ method: "rollAll", test: () => true }, { method: "rollNPC", test: c => c.isNPC }] ) {
    const original = proto[filter.method];
    if ( typeof original !== "function" ) continue;
    proto[filter.method] = async function(options = {}) {
      if ( !feature("skipDefeated") ) return original.call(this, options);
      const ids = this.combatants.filter(c => c.isOwner && (c.initiative === null) && !c.isDefeated && filter.test(c)).map(c => c.id);
      return this.rollInitiative(ids, options);
    };
  }
}

export function rollingStatus(combat) {
  if ( !isRolling(combat) ) return null;
  const all = combat.combatants.filter(c => !c.isDefeated);
  const missing = needsRoll(combat);
  return {
    round: combat.round,
    rolled: all.length - missing.length,
    total: all.length,
    text: loc("Reroll.Status", { round: combat.round, rolled: all.length - missing.length, total: all.length }),
    myTurnToRoll: missing.some(c => c.isOwner && !game.user.isGM)
  };
}
