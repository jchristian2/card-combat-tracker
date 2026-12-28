/**
 * Card Combat Tracker
 * Replaces the Combat Tracker's list with portrait cards and an expandable D&D 5e stat panel.
 * Works by subclassing whatever tracker class the system registered (dnd5e's CombatTracker5e),
 * so system behavior such as initiative dialogs and combatant groups keeps working.
 */

import * as F from "./features.mjs";
import * as C from "./clock.mjs";
import { openReinforcements } from "./reinforce.mjs";
import { registerInitPromptHooks } from "./initprompt.mjs";
import * as Delay from "./delay.mjs";

const MODULE_ID = "card-combat-tracker";
const TEMPLATE = `modules/${MODULE_ID}/templates/tracker.hbs`;

/** Client-side UI state, shared by the sidebar tracker and its popout. */
const expanded = new Set();
let defeatedOpen = false;
let roundLogOpen = false;
const combatInit = (combat, id) => combat.combatants.get(id)?.initiative;

const loc = (key, data) => data ? game.i18n.format(`CCT.${key}`, data) : game.i18n.localize(`CCT.${key}`);
const signed = n => {
  const v = Number(n);
  if ( !Number.isFinite(v) ) return "—";
  return v >= 0 ? `+${v}` : `${v}`;
};
const setting = key => game.settings.get(MODULE_ID, key);

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

function registerSettings() {
  const rerender = () => ui.combat?.render();
  game.settings.register(MODULE_ID, "hideNames", {
    name: "CCT.Settings.HideNames.Name",
    hint: "CCT.Settings.HideNames.Hint",
    scope: "world", config: true, type: String, default: "token",
    choices: {
      token: "CCT.Settings.HideNames.Token",
      npc: "CCT.Settings.HideNames.NPC",
      off: "CCT.Settings.HideNames.Off"
    },
    onChange: rerender
  });
  game.settings.register(MODULE_ID, "hiddenName", {
    name: "CCT.Settings.HiddenName.Name",
    hint: "CCT.Settings.HiddenName.Hint",
    scope: "world", config: true, type: String, default: "Unknown Creature",
    onChange: rerender
  });
  game.settings.register(MODULE_ID, "hideInitiative", {
    name: "CCT.Settings.HideInitiative.Name",
    hint: "CCT.Settings.HideInitiative.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: rerender
  });
  game.settings.register(MODULE_ID, "playerExpand", {
    name: "CCT.Settings.PlayerExpand.Name",
    hint: "CCT.Settings.PlayerExpand.Hint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: rerender
  });
  game.settings.register(MODULE_ID, "hpBar", {
    name: "CCT.Settings.HPBar.Name",
    hint: "CCT.Settings.HPBar.Hint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: rerender
  });
  game.settings.register(MODULE_ID, "portraitImage", {
    name: "CCT.Settings.Portrait.Name",
    hint: "CCT.Settings.Portrait.Hint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: rerender
  });
  game.settings.register(MODULE_ID, "sidebarWidth", {
    name: "CCT.Settings.SidebarWidth.Name",
    hint: "CCT.Settings.SidebarWidth.Hint",
    scope: "client", config: true, type: Number, default: 400,
    range: { min: MIN_WIDTH, max: MAX_WIDTH, step: 10 },
    onChange: applySidebarWidth
  });
  F.registerFeatureSettings(rerender);
  C.registerClockSettings(rerender);
  game.settings.register(MODULE_ID, "popoutSize", {
    scope: "client", config: false, type: Object, default: {}
  });
}

/* -------------------------------------------- */
/*  Width                                       */
/* -------------------------------------------- */

const MIN_WIDTH = 280;
const MAX_WIDTH = 800;
const clampWidth = w => Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Number(w) || 400)));

/** The sidebar uses this width while the Combat tab is open (see module.css). */
function applySidebarWidth(width) {
  const w = clampWidth(width ?? setting("sidebarWidth"));
  document.body.style.setProperty("--cct-sidebar-width", `${w}px`);
}

/** Add a drag handle to the left edge of the docked tracker. */
function addResizeHandle(app) {
  const el = app.element;
  if ( app.isPopout || !el || el.querySelector(":scope > .cct-resize-handle") ) return;
  const handle = document.createElement("div");
  handle.className = "cct-resize-handle";
  handle.dataset.tooltip = game.i18n.localize("CCT.ResizeHandle");
  handle.addEventListener("pointerdown", event => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startW = el.getBoundingClientRect().width;
    let width = startW;
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add("cct-resizing");
    const move = ev => {
      width = clampWidth(startW + (startX - ev.clientX));
      applySidebarWidth(width);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("cct-resizing");
      game.settings.set(MODULE_ID, "sidebarWidth", width);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  handle.addEventListener("dblclick", () => game.settings.set(MODULE_ID, "sidebarWidth", 400));
  el.prepend(handle);
}

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

/** Can the current user see this combatant's real name? */
function canSeeName(combatant) {
  if ( game.user.isGM || combatant.isOwner ) return true;
  const mode = setting("hideNames");
  if ( mode === "off" ) return true;
  const actor = combatant.actor;
  if ( actor?.hasPlayerOwner ) return true;
  if ( mode === "npc" ) return false;
  // Follow the token nameplate: visible to everyone only for HOVER or ALWAYS.
  const modes = CONST.TOKEN_DISPLAY_MODES;
  const display = combatant.token?.displayName;
  return (display === modes.ALWAYS) || (display === modes.HOVER);
}

/** May the current user open this combatant's stat panel? */
function canExpand(combatant) {
  if ( !combatant.actor ) return false;
  if ( game.user.isGM ) return true;
  if ( !setting("playerExpand") ) return false;
  return combatant.actor.testUserPermission(game.user, "OBSERVER");
}

function userColor(user) {
  const c = user.color;
  return c?.css ?? (typeof c === "string" ? c : "#888");
}

/** Users currently targeting this combatant's token. */
function getTargeters(combatant) {
  const token = combatant.token?.object;
  if ( !token ) return [];
  return Array.from(token.targeted ?? []).map(user => ({
    id: user.id,
    img: user.character?.img || user.avatar || CONST.DEFAULT_TOKEN,
    color: userColor(user),
    tooltip: loc("TargetedBy", { name: user.name })
  }));
}

function abilityLabel(key) {
  const cfg = CONFIG.DND5E?.abilities?.[key];
  return {
    abbr: game.i18n.localize(cfg?.abbreviation ?? key).toUpperCase(),
    full: game.i18n.localize(cfg?.label ?? key)
  };
}

/** Build the D&D 5e stat panel data for an actor. */
function buildStats(actor) {
  const sys = actor.system ?? {};
  const attr = sys.attributes ?? {};
  const stats = {};

  // Summary: AC, HP, speed, initiative, passive perception
  stats.ac = attr.ac?.value ?? "—";
  const hp = attr.hp ?? {};
  stats.hp = {
    value: hp.value ?? 0,
    max: hp.effectiveMax ?? ((hp.max ?? 0) + (hp.tempmax ?? 0)),
    temp: hp.temp || 0
  };
  const mv = attr.movement ?? {};
  const units = mv.units ?? "";
  const unitLabel = game.i18n.localize(CONFIG.DND5E?.movementUnits?.[units]?.abbreviation ?? units);
  const modes = [];
  for ( const [key, label] of Object.entries(CONFIG.DND5E?.movementTypes ?? { walk: "Walk" }) ) {
    const v = mv[key];
    if ( !v || (typeof label === "object" && label.hidden) ) continue;
    const name = game.i18n.localize(typeof label === "object" ? label.label : label);
    modes.push({ key, value: v, name });
  }
  const walk = modes.find(m => m.key === "walk");
  stats.speed = walk ? walk.value : (modes[0]?.value ?? 0);
  stats.speedUnits = unitLabel;
  stats.speedTooltip = modes.map(m => `${m.name} ${m.value} ${unitLabel}`).join(", ") || loc("Speed");
  stats.speedExtra = modes.filter(m => m.key !== "walk").map(m => `${m.name.charAt(0)}${m.value}`).join(" ");
  const init = attr.init ?? {};
  stats.init = signed(init.total ?? init.mod ?? 0);
  stats.passive = sys.skills?.prc?.passive ?? null;

  // Abilities and saves
  stats.abilities = Object.entries(sys.abilities ?? {}).map(([key, abl]) => {
    const { abbr, full } = abilityLabel(key);
    const save = (typeof abl.save === "object") ? abl.save?.value : abl.save;
    const profMult = abl.save?.prof?.multiplier ?? abl.proficient ?? 0;
    return {
      key, abbr, full,
      value: abl.value ?? 10,
      mod: signed(abl.mod ?? 0),
      save: signed(save ?? abl.mod ?? 0),
      proficient: profMult > 0,
      checkTooltip: loc("RollCheck", { ability: full }),
      saveTooltip: loc("RollSave", { ability: full })
    };
  });

  // Spell slots
  const slots = [];
  for ( const [key, slot] of Object.entries(sys.spells ?? {}) ) {
    if ( !slot || !(slot.max > 0) ) continue;
    let label;
    let order;
    if ( key === "pact" ) {
      label = `${loc("Pact")} ${slot.level ?? ""}`.trim();
      order = 100;
    } else {
      const lvl = slot.level ?? Number(key.replace(/\D/g, ""));
      label = lvl ? `${lvl}` : key;
      order = lvl || 50;
    }
    slots.push({ key, label, value: slot.value ?? 0, max: slot.max, empty: (slot.value ?? 0) <= 0, order });
  }
  slots.sort((a, b) => a.order - b.order);
  stats.slots = slots;

  // Legendary actions / resistances
  const res = sys.resources ?? {};
  stats.legact = res.legact?.max > 0 ? { value: res.legact.value ?? 0, max: res.legact.max } : null;
  stats.legres = res.legres?.max > 0 ? { value: res.legres.value ?? 0, max: res.legres.max } : null;

  // Death saves, for characters at 0 HP
  if ( (actor.type === "character") && (stats.hp.value <= 0) && attr.death ) {
    stats.death = { success: attr.death.success ?? 0, failure: attr.death.failure ?? 0 };
  }
  stats.exhaustion = attr.exhaustion || 0;
  stats.hasExtras = !!(stats.legact || stats.legres || stats.death || stats.exhaustion);
  return stats;
}

function concentrationText(actor) {
  const effects = actor?.concentration?.effects;
  if ( !effects?.size ) return null;
  const names = Array.from(effects).map(e => {
    const item = e.getFlag?.("dnd5e", "item")?.data?.name;
    return item ?? e.name;
  });
  return names.join(", ");
}

function hpBar(actor) {
  const hp = actor?.system?.attributes?.hp;
  if ( !hp?.max ) return null;
  const max = hp.effectiveMax ?? hp.max;
  const pct = Math.clamp ? Math.clamp(hp.value / max, 0, 1) : Math.max(0, Math.min(1, hp.value / max));
  const tier = pct > 0.5 ? "healthy" : pct > 0.25 ? "wounded" : pct > 0 ? "critical" : "down";
  return { pct: Math.round(pct * 100), tier, value: hp.value, max, temp: hp.temp || 0 };
}

/** Find the next combatant to act after the current one, skipping the defeated. */
function findNextId(combat) {
  const turns = combat.turns ?? [];
  if ( !turns.length || !Number.isInteger(combat.turn) || !combat.started ) return null;
  for ( let i = 1; i < turns.length; i++ ) {
    const c = turns[(combat.turn + i) % turns.length];
    if ( !c.isDefeated ) return c.id;
  }
  return null;
}

const debouncedRender = foundry.utils.debounce(() => ui.combat?.render({ parts: ["tracker"] }), 100);

function actorInViewedCombat(actor) {
  const combat = ui.combat?.viewed;
  if ( !combat || !actor ) return false;
  return combat.combatants.some(c => c.actor === actor || c.actorId === actor.id);
}

/* -------------------------------------------- */
/*  Tracker subclass                            */
/* -------------------------------------------- */

function defineTracker(Base) {
  return class CardCombatTracker extends Base {

    static DEFAULT_OPTIONS = {
      classes: ["cct"],
      actions: {
        cctExpand: CardCombatTracker.#onExpand,
        cctTarget: CardCombatTracker.#onTarget,
        cctCheck: CardCombatTracker.#onRollCheck,
        cctSave: CardCombatTracker.#onRollSave,
        cctEconomy: CardCombatTracker.#onEconomy,
        cctLegendary: CardCombatTracker.#onLegendary,
        cctRecharge: CardCombatTracker.#onRecharge,
        cctStartRound: CardCombatTracker.#onStartRound,
        cctReinforce: CardCombatTracker.#onReinforce,
        cctSheet: CardCombatTracker.#onSheet,
        cctDelay: CardCombatTracker.#onDelay
      }
    };

    static PARTS = foundry.utils.mergeObject(foundry.utils.deepClone(Base.PARTS), {
      tracker: { template: TEMPLATE, scrollable: [""] }
    }, { inplace: false });

    /** @inheritDoc */
    async _prepareTrackerContext(context, options) {
      await super._prepareTrackerContext(context, options);
      const combat = this.viewed;
      if ( !combat || !context.turns ) return;
      const rolling = F.feature("rerollInit") ? F.rollingStatus(combat) : null;
      context.rolling = rolling;
      const nextId = rolling ? null : findNextId(combat);
      const turns = context.turns;
      for ( const t of turns ) {
        if ( rolling && t.active ) {
          t.active = false;
          t.timer = null;
          t.css = t.css.split(" ").filter(c => c !== "active").join(" ");
        }
        t.isNext = (t.id === nextId) && !t.active;
        if ( t.isNext ) t.css += " cct-next";
      }
      context.liveTurns = turns.filter(t => !t.isDefeated);

      // Lair action markers slotted into the turn order
      context.rows = context.liveTurns.map(t => ({ turn: t }));
      if ( F.feature("lair") && combat.turns.some(c => Number.isFinite(c.initiative)) ) {
        for ( const lair of F.lairMarkers(combat) ) {
          const marker = { lair: {
            initiative: lair.initiative,
            label: loc("Lair.Label", { init: lair.initiative }),
            sources: game.user.isGM ? lair.combatants.map(c => c.token?.name ?? c.name).join(", ") : null
          } };
          const idx = context.rows.findIndex(r => r.turn && !(Number(combatInit(combat, r.turn.id)) >= lair.initiative));
          if ( idx === -1 ) context.rows.push(marker);
          else context.rows.splice(idx, 0, marker);
        }
      }

      // Party HP summary
      if ( F.feature("partyHP") ) context.party = F.partySummary(combat);

      // Encounter difficulty (never prepared for players)
      if ( game.user.isGM && F.feature("difficulty") ) context.difficulty = F.encounterDifficulty(combat);
      context.reinforce = game.user.isGM && !!combat && F.feature("reinforce");

      // Round log
      if ( F.feature("roundLog") && (game.user.isGM || setting("roundLogPlayers")) ) {
        const nameOf = c => canSeeName(c) ? (c.token?.name ?? c.name) : setting("hiddenName");
        context.roundLog = F.roundLogFor(combat, nameOf);
        // Players only see the log once there's something in it; the GM always gets the bar
        context.showRoundLog = game.user.isGM || (context.roundLog.length > 0);
        context.roundLogOpen = roundLogOpen;
      }
      context.defeatedTurns = turns.filter(t => t.isDefeated);
      context.defeatedOpen = defeatedOpen;
      context.isGM = game.user.isGM;
      context.initiativeIcon ??= CONFIG.Combat.initiativeIcon;
    }

    /**
     * dnd5e wraps same-named creatures in a collapsible group after render. Defeated creatures live in
     * their own section here, so leave them out of the groups (otherwise the group pulls a defeated card
     * back up into the main list).
     */
    renderGroups(html) {
      const combat = this.viewed;
      if ( !combat || (typeof super.renderGroups !== "function") ) return super.renderGroups?.(html);
      const createGroups = combat.createGroups;
      combat.createGroups = function(...args) {
        const groups = createGroups.apply(this, args);
        for ( const [key, group] of groups ) {
          group.combatants = group.combatants.filter(c => !c.isDefeated);
          if ( group.combatants.length <= 1 ) groups.delete(key);
        }
        return groups;
      };
      try { return super.renderGroups(html); }
      finally { delete combat.createGroups; }
    }

    /** @inheritDoc */
    async _prepareTurnContext(combat, combatant, index) {
      const turn = await super._prepareTurnContext(combat, combatant, index);
      const actor = combatant.actor;

      // GM shortcut to a monster's stat block (its sheet; the token's own copy for unlinked tokens)
      turn.canSheet = game.user.isGM && !!actor && !actor.hasPlayerOwner;

      // Delay turn (on its own turn) and the Delayed badge for the rest of the round
      turn.canDelay = Delay.canDelay(combat, combatant);
      turn.delayed = F.feature("delay") && Delay.isDelayed(combatant);

      // Names
      turn.showName = canSeeName(combatant);
      if ( !turn.showName ) turn.name = setting("hiddenName");

      // Card image: the actor's portrait instead of the token art. Creatures whose name is hidden
      // from this viewer keep the token art so the portrait doesn't give them away.
      const portrait = actor?.img;
      if ( setting("portraitImage") && turn.showName && portrait && (portrait !== CONST.DEFAULT_TOKEN)
        && !foundry.helpers?.media?.VideoHelper?.hasVideoExtension?.(portrait) ) turn.img = portrait;

      // Initiative visibility for players
      turn.hideInit = !game.user.isGM && !combatant.isOwner && setting("hideInitiative")
        && !actor?.hasPlayerOwner;
      turn.hasInit = Number.isFinite(combatant.initiative);

      // Disposition (used for the portrait ring colour)
      const disp = combatant.token?.disposition;
      const D = CONST.TOKEN_DISPOSITIONS;
      turn.disposition = disp === D.FRIENDLY ? "friendly" : disp === D.HOSTILE ? "hostile"
        : disp === D.SECRET ? "secret" : "neutral";
      if ( actor?.hasPlayerOwner ) turn.disposition = "pc";

      // Targets
      const token = combatant.token?.object;
      turn.canTarget = !!token && (combatant.sceneId === canvas.scene?.id);
      turn.targetedByMe = !!token?.isTargeted;
      turn.targeters = getTargeters(combatant);

      // Hit point cache for the round log
      if ( actor ) F.seedHP(actor);

      // Status icons with remaining durations
      if ( F.feature("durations") && actor ) {
        const icons = F.effectIcons(actor);
        turn.effects = { icons, tooltip: "" };
        turn.durations = true;
      }

      const canSeeDetails = game.user.isGM || combatant.isOwner;

      // Action economy
      if ( F.feature("economy") && canSeeDetails && combat.started ) turn.economy = F.economyFor(combatant);

      // Legendary actions / resistances
      if ( F.feature("legendary") && canSeeDetails ) turn.legendary = F.legendaryFor(actor);

      // Recharge abilities
      if ( F.feature("recharge") && canSeeDetails ) {
        const r = F.rechargeFor(actor);
        if ( r.length ) turn.recharge = r;
      }

      // Turn timer on the active combatant
      if ( F.feature("timer") && turn.active && combat.started ) {
        const start = F.turnStartFor(combat);
        if ( start ) {
          const limit = C.turnLimitFor(combatant);
          const now = F.clockNow(combat);
          const paused = combat.getFlag(F.MODULE_ID, "pausedAt") ? now : "";
          turn.timer = { start, limit, paused, text: F.formatElapsed(limit ? Math.max(0, (limit * 1000) - (now - start)) : now - start),
            tooltip: loc(limit ? "Clock.CountdownTip" : "Timer", { time: F.formatElapsed(limit * 1000) }) };
        }
      }

      // Concentration note
      const conc = (turn.showName || game.user.isGM) ? concentrationText(actor) : null;
      turn.note = conc ? loc("Concentrating", { name: conc }) : null;

      // HP bar
      if ( setting("hpBar") && (game.user.isGM || combatant.isOwner) ) turn.hpBar = hpBar(actor);

      // Stat panel
      turn.canExpand = canExpand(combatant);
      turn.expanded = turn.canExpand && expanded.has(combatant.id);
      if ( turn.expanded ) {
        turn.stats = buildStats(actor);
        if ( F.feature("monsterRef") ) turn.stats.ref = F.monsterRef(actor);
      }
      turn.canEditHP = game.user.isGM || combatant.isOwner;

      turn.css = [turn.css, "cct-card", `cct-${turn.disposition}`,
        turn.targetedByMe ? "cct-targeted" : null,
        turn.expanded ? "cct-expanded" : null].filterJoin(" ");
      return turn;
    }

    /** @inheritDoc */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const details = this.element.querySelector(".cct-defeated details");
      details?.addEventListener("toggle", () => { defeatedOpen = details.open; });
      const logDetails = this.element.querySelector(".cct-roundlog > details");
      logDetails?.addEventListener("toggle", () => { roundLogOpen = logDetails.open; });
      addResizeHandle(this);
    }

    /**
     * The docked tracker forwards its own render options (including its "auto" size) to the popout,
     * which would snap the popout back to the default width. Ignore forwarded positions in the popout.
     */
    render(options, _options) {
      // The options object is shared with the docked tracker, which later adds its own "auto" position to it.
      // Give the popout its own copy so that never reaches the popout.
      if ( this.isPopout && this.rendered && options && (typeof options === "object") ) {
        options = { ...options };
        delete options.position;
      }
      return super.render(options, _options);
    }

    /** Pop the tracker out as a resizable window that remembers its size. */
    renderPopout() {
      if ( this.popout ) return super.renderPopout();
      const saved = setting("popoutSize") ?? {};
      const width = clampWidth(saved.width ?? setting("sidebarWidth"));
      const height = saved.height ?? Math.min(window.innerHeight - 100, 800);
      const original = this.options;
      this.options = foundry.utils.mergeObject(original, {
        window: { resizable: true },
        position: { width, height }
      }, { inplace: false });
      try { return super.renderPopout(); }
      finally { this.options = original; }
    }

    /** Remember the popout's size after the user resizes it. */
    _onPosition(position) {
      super._onPosition?.(position);
      if ( !this.isPopout || !this.rendered ) return;
      const { width, height } = position;
      if ( !Number.isFinite(width) || !Number.isFinite(height) ) return;
      const saved = setting("popoutSize") ?? {};
      if ( (saved.width === width) && (saved.height === height) ) return;
      savePopoutSize({ width, height });
    }

    /** @inheritDoc */
    _onChangeInput(event) {
      const input = event.target;
      if ( input.classList?.contains("cct-hp-input") ) return this.#onChangeHP(input);
      return super._onChangeInput(event);
    }

    /** Apply a damage/heal/set expression typed into the HP box. */
    async #onChangeHP(input) {
      const id = input.closest("[data-combatant-id]")?.dataset.combatantId;
      const actor = this.viewed?.combatants.get(id)?.actor;
      const raw = input.value.trim();
      input.value = "";
      if ( !actor || !raw ) return;
      const hp = actor.system.attributes.hp;
      const n = Number(raw.replace(/^[=+-]/, ""));
      if ( !Number.isFinite(n) ) return;
      if ( raw.startsWith("=") ) return actor.update({ "system.attributes.hp.value": n });
      if ( raw.startsWith("+") ) {
        if ( actor.applyDamage ) return actor.applyDamage(-n);
        return actor.update({ "system.attributes.hp.value": Math.min(hp.value + n, hp.effectiveMax ?? hp.max) });
      }
      // A bare number or "-n" is damage
      if ( actor.applyDamage ) return actor.applyDamage(n);
      return actor.update({ "system.attributes.hp.value": Math.max(hp.value - n, 0) });
    }

    #combatantFrom(target) {
      const id = target.closest("[data-combatant-id]")?.dataset.combatantId;
      return this.viewed?.combatants.get(id);
    }

    static #onEconomy(event, target) {
      const combatant = this.#combatantFrom(target);
      if ( !combatant || !game.user.isGM ) return; // manual changes are GM only
      return F.toggleEconomy(combatant, target.dataset.key);
    }

    static #onLegendary(event, target) {
      const actor = this.#combatantFrom(target)?.actor;
      if ( !actor?.isOwner ) return;
      return F.setLegendary(actor, target.dataset.kind, Number(target.dataset.n));
    }

    static #onRecharge(event, target) {
      const actor = this.#combatantFrom(target)?.actor;
      if ( !actor?.isOwner ) return;
      return F.clickRecharge(actor, target.dataset.itemId);
    }

    static #onDelay(event, target) {
      const combatant = this.#combatantFrom(target);
      if ( combatant ) return Delay.requestDelay(this.viewed, combatant);
    }

    static #onSheet(event, target) {
      const actor = this.#combatantFrom(target)?.actor;
      if ( !game.user.isGM || !actor ) return;
      return actor.sheet.render({ force: true });
    }

    static #onReinforce() {
      if ( !game.user.isGM || !this.viewed ) return;
      return openReinforcements(this.viewed);
    }

    static #onStartRound() {
      if ( !game.user.isGM || !this.viewed ) return;
      return F.finishRolling(this.viewed);
    }

    static #onExpand(event, target) {
      const combatant = this.#combatantFrom(target);
      if ( !combatant || !canExpand(combatant) ) return;
      if ( expanded.has(combatant.id) ) expanded.delete(combatant.id);
      else expanded.add(combatant.id);
      ui.combat.render({ parts: ["tracker"] });
    }

    static #onTarget(event, target) {
      const combatant = this.#combatantFrom(target);
      const token = combatant?.token?.object;
      if ( !token ) return;
      token.setTarget(!token.isTargeted, { releaseOthers: !event.shiftKey });
    }

    static #onRollCheck(event, target) {
      const actor = this.#combatantFrom(target)?.actor;
      const ability = target.dataset.ability;
      if ( !actor?.isOwner || !ability ) return;
      if ( actor.rollAbilityCheck ) return actor.rollAbilityCheck({ ability, event });
      return actor.rollAbilityTest?.(ability, { event });
    }

    static #onRollSave(event, target) {
      const actor = this.#combatantFrom(target)?.actor;
      const ability = target.dataset.ability;
      if ( !actor?.isOwner || !ability ) return;
      if ( actor.rollSavingThrow ) return actor.rollSavingThrow({ ability, event });
      return actor.rollAbilitySave?.(ability, { event });
    }
  };
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

const savePopoutSize = foundry.utils.debounce(size => game.settings.set(MODULE_ID, "popoutSize", size), 500);

Hooks.once("init", () => {
  registerSettings();
  F.registerFeatureHooks();
  Hooks.once("setup", () => F.patchCombatForDefeated());
  C.registerClockHooks();
  registerInitPromptHooks();
  Delay.registerDelayHooks();
  applySidebarWidth();
  const Base = CONFIG.ui.combat ?? foundry.applications.sidebar.tabs.CombatTracker;
  CONFIG.ui.combat = defineTracker(Base);
  foundry.applications.handlebars.loadTemplates([TEMPLATE]);
});

// Keep the cards fresh when things the tracker does not normally watch change.
Hooks.on("targetToken", () => debouncedRender());
Hooks.on("updateActor", actor => { if ( actorInViewedCombat(actor) ) debouncedRender(); });
for ( const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"] ) {
  Hooks.on(hook, effect => {
    const actor = effect.parent instanceof Actor ? effect.parent : effect.parent?.parent;
    if ( actorInViewedCombat(actor) ) debouncedRender();
  });
}
Hooks.on("updateToken", (doc, changes) => {
  if ( ("displayName" in changes) || ("disposition" in changes) ) {
    if ( ui.combat?.viewed?.combatants.some(c => c.tokenId === doc.id) ) debouncedRender();
  }
});
Hooks.on("canvasReady", () => debouncedRender());
Hooks.once("ready", () => C.startClockLoop());
// Item uses (recharge) and world time (effect durations) changes
for ( const hook of ["updateItem", "createItem", "deleteItem"] ) {
  Hooks.on(hook, item => { if ( actorInViewedCombat(item.parent) ) debouncedRender(); });
}
Hooks.on("updateWorldTime", () => { if ( ui.combat?.viewed ) debouncedRender(); });

// dnd5e builds combatant groups after render using token names; keep hidden names hidden there too.
Hooks.on("renderCombatTracker", (app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if ( !root || game.user.isGM ) return;
  for ( const group of root.querySelectorAll(".combatant-group") ) {
    const children = group.querySelectorAll(".group-children .combatant");
    if ( children.length && Array.from(children).every(li => li.hasAttribute("data-cct-hidden-name")) ) {
      const name = group.querySelector(".group-header .name");
      if ( name ) name.innerText = setting("hiddenName");
      const img = group.querySelector(".group-header img");
      if ( img ) img.alt = "";
    }
  }
});
Hooks.on("deleteCombat", combat => {
  for ( const c of combat.combatants ) expanded.delete(c.id);
});
