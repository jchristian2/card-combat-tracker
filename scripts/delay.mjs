/**
 * Delay turn: on its turn, a creature can wait until the end of the round. Its initiative drops below everyone
 * else's for this round and the turn passes to whoever was next. At the start of the next round its original
 * initiative comes back (unless initiative is being re-rolled every round, which replaces it anyway).
 *
 * Players can't change the turn order themselves, so a player's Delay sets a request flag on their own
 * combatant and the active GM carries it out.
 */
import { MODULE_ID, feature, isNamePublic, isRolling } from "./features.mjs";

const loc = (key, data) => data ? game.i18n.format(`CCT.${key}`, data) : game.i18n.localize(`CCT.${key}`);
const isActiveGM = () => game.users.activeGM?.isSelf ?? game.user.isGM;
const nameOf = c => c.token?.name ?? c.name;

/** Is this combatant waiting at the end of the current round? */
export function isDelayed(combatant) {
  const d = combatant?.getFlag(MODULE_ID, "delay");
  return !!d && (d.round === combatant.parent?.round);
}

/** The next living combatant after the current one in this round, or null if the current one is last. */
function nextInRound(combat) {
  const turns = combat.turns ?? [];
  for ( let i = (combat.turn ?? -1) + 1; i < turns.length; i++ ) {
    if ( !turns[i].isDefeated ) return turns[i];
  }
  return null;
}

/** Can the current user delay this combatant right now? */
export function canDelay(combat, combatant) {
  if ( !feature("delay") || !combat?.started || isRolling(combat) ) return false;
  if ( combat.combatant?.id !== combatant.id ) return false;
  if ( !(game.user.isGM || combatant.isOwner) ) return false;
  return !!nextInRound(combat);
}

/** Ask for a delay: the GM does it directly, a player asks the GM through a flag. */
export async function requestDelay(combat, combatant) {
  if ( !canDelay(combat, combatant) ) return;
  if ( game.user.isGM ) return performDelay(combat, combatant);
  await combatant.setFlag(MODULE_ID, "delayRequest", { round: combat.round, turn: combat.turn });
}

async function performDelay(combat, combatant) {
  if ( (combat.combatant?.id !== combatant.id) || isRolling(combat) ) return;
  const next = nextInRound(combat);
  if ( !next ) return;
  const before = foundry.utils.deepClone(combat.current);

  // Drop below everyone else (and anyone who delayed earlier this round)
  const others = combat.combatants.filter(c => (c.id !== combatant.id) && Number.isFinite(c.initiative));
  const lowest = others.length ? Math.min(...others.map(c => c.initiative)) : 0;
  const existing = combatant.getFlag(MODULE_ID, "delay");
  const original = (existing && (existing.round === combat.round)) ? existing.initiative : combatant.initiative;

  await combatant.update({
    initiative: lowest - 1,
    [`flags.${MODULE_ID}.delay`]: { round: combat.round, initiative: original },
    [`flags.${MODULE_ID}.-=delayRequest`]: null
  });

  // Hand the turn to whoever was next. Moving the delayer down usually leaves the turn number the same
  // (everyone shifts up one), so Foundry wouldn't notice a turn change by itself: put back the state it last
  // saw and push the turn through, so start-of-turn effects, the turn clock and the "you're up" ping all run.
  combat.setupTurns?.();
  const index = combat.turns.findIndex(c => c.id === next.id);
  if ( index < 0 ) return;
  combat.current = before;
  await combat.update({ turn: index }, { direction: 1, diff: false });

  await postDelayMessage(combatant);
}

/**
 * Announce the delay in chat. When players may not see the creature's name, the message itself only holds the
 * placeholder (and no speaker, whose portrait and name would give it away); the GM's own view puts the name back.
 */
function postDelayMessage(combatant) {
  const isPublic = isNamePublic(combatant);
  const name = isPublic ? nameOf(combatant) : game.settings.get(MODULE_ID, "hiddenName");
  const nameHTML = `<span class="cct-delay-name">${foundry.utils.escapeHTML(name)}</span>`;
  return ChatMessage.implementation.create({
    content: `<p class="cct-chat-ping"><i class="fa-solid fa-hourglass-half"></i> ${loc("Delay.Chat", { name: nameHTML })}</p>`,
    speaker: isPublic
      ? { scene: combatant.sceneId ?? null, actor: combatant.actorId ?? null, token: combatant.tokenId ?? null, alias: name }
      : { scene: null, actor: null, token: null, alias: name },
    flags: isPublic ? {} : { [MODULE_ID]: { delayCombatant: combatant.uuid } }
  });
}

/** Show the GM the real name in a delay message that hides it from players. */
function revealNameToGM(message, html) {
  const uuid = game.user.isGM && message.getFlag(MODULE_ID, "delayCombatant");
  if ( !uuid ) return;
  const combatant = fromUuidSync(uuid, { strict: false });
  const el = html.querySelector(".cct-delay-name");
  if ( combatant && el ) el.textContent = nameOf(combatant);
}

/** Combatants that delayed in an earlier round than `round`. */
const delayedBefore = (combat, round) => combat.combatants.filter(c => {
  const d = c.getFlag(MODULE_ID, "delay");
  return d && (d.round < round);
});

/** Put delayed creatures back at the initiative they rolled (or just clear the marker when re-rolling). */
async function restoreInitiatives(combat, list) {
  const reroll = feature("rerollInit");
  const updates = list.map(c => {
    const d = c.getFlag(MODULE_ID, "delay");
    const u = { _id: c.id, [`flags.${MODULE_ID}.-=delay`]: null };
    if ( !reroll && Number.isFinite(d.initiative) ) u.initiative = d.initiative;
    return u;
  });
  await combat.updateEmbeddedDocuments("Combatant", updates);
}

/**
 * GM advancing the round: restore initiative first, so the new round starts with the right creature.
 * (Changing initiative re-sorts the turns without Foundry noticing, so put back the state it last saw.)
 */
function patchNextRound() {
  const proto = CONFIG.Combat.documentClass.prototype;
  const original = proto.nextRound;
  proto.nextRound = async function(...args) {
    if ( feature("delay") && game.user.isGM ) {
      const list = delayedBefore(this, this.round + 1);
      if ( list.length ) {
        const before = foundry.utils.deepClone(this.current);
        await restoreInitiatives(this, list);
        this.setupTurns?.();
        this.current = before;
      }
    }
    return original.apply(this, args);
  };
}

/** Fallback when someone else advanced the round (a player ending the last turn). */
async function restoreAfterRound(combat) {
  const list = delayedBefore(combat, combat.round);
  if ( !list.length ) return;
  const before = foundry.utils.deepClone(combat.current);
  const atRoundStart = combat.turn === combat.turns.findIndex(c => !c.isDefeated);
  await restoreInitiatives(combat, list);
  if ( feature("rerollInit") || !atRoundStart ) return;
  combat.setupTurns?.();
  const first = combat.turns.findIndex(c => !c.isDefeated);
  if ( first < 0 ) return;
  combat.current = before;
  await combat.update({ turn: first }, { direction: 1, diff: false });
}

export function registerDelayHooks() {
  Hooks.on("updateCombatant", (combatant, changes) => {
    if ( !isActiveGM() ) return;
    const req = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.delayRequest`);
    if ( !req ) return;
    const combat = combatant.parent;
    if ( feature("delay") && (req.round === combat.round) && (combat.combatant?.id === combatant.id) ) {
      performDelay(combat, combatant);
    } else {
      combatant.unsetFlag(MODULE_ID, "delayRequest");
    }
  });
  Hooks.on("updateCombat", (combat, changes) => {
    if ( !isActiveGM() || !("round" in changes) ) return;
    restoreAfterRound(combat).catch(err => console.error(`${MODULE_ID} | delay`, err));
  });
  Hooks.on("renderChatMessageHTML", revealNameToGM);
  Hooks.once("setup", patchNextRound);
}
