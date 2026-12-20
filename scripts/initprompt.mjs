/**
 * Initiative prompt: when a combat starts (and each new round when initiative is re-rolled every round),
 * every player character gets a chat card, whispered only to its owners and the GM, with its portrait and a
 * Roll Initiative button. Rolling from the card or from the tracker updates the card.
 */
import { MODULE_ID, feature } from "./features.mjs";
import { chime } from "./clock.mjs";

const loc = (key, data) => data ? game.i18n.format(`CCT.${key}`, data) : game.i18n.localize(`CCT.${key}`);
const isActiveGM = () => game.users.activeGM?.isSelf ?? game.user.isGM;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const nameOf = c => c.token?.name ?? c.name;

function cardContent(combatant, initiative = null) {
  const name = esc(nameOf(combatant));
  if ( Number.isFinite(initiative) ) {
    return `<div class="cct-init-card cct-init-done">
      <p><i class="fa-solid fa-dice-d20"></i> ${loc("InitPrompt.Rolled", { name })} <b class="cct-init-result">${initiative}</b></p></div>`;
  }
  return `<div class="cct-init-card">
    <p><i class="fa-solid fa-dice-d20"></i> ${loc("InitPrompt.Prompt", { name })}</p>
    <button type="button" class="cct-init-roll" data-cct-roll-init><i class="fa-solid fa-dice-d20"></i> ${loc("InitPrompt.Button")}</button>
  </div>`;
}

/** Post a prompt card for each player character in the combat that needs to roll. */
async function postPrompts(combat, { all = false } = {}) {
  if ( !feature("initPrompt") || !isActiveGM() ) return;
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  const data = [];
  for ( const c of combat.combatants ) {
    const actor = c.actor;
    if ( !actor?.hasPlayerOwner || c.isDefeated ) continue;
    if ( !all && Number.isFinite(c.initiative) ) continue;
    const owners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER")).map(u => u.id);
    if ( !owners.length ) continue;
    data.push({
      content: cardContent(c),
      speaker: { scene: c.sceneId ?? null, actor: c.actorId ?? null, token: c.tokenId ?? null, alias: nameOf(c) },
      whisper: [...new Set([...owners, ...gms])],
      flags: { [MODULE_ID]: { initPrompt: { combatId: combat.id, combatantId: c.id, round: combat.round ?? 0 } } }
    });
  }
  if ( data.length ) await ChatMessage.implementation.createDocuments(data);
}

/** Prompt cards still waiting on this combatant. */
function pendingCards(combatant) {
  return game.messages.filter(m => {
    const f = m.getFlag(MODULE_ID, "initPrompt");
    return f && !f.done && (f.combatantId === combatant.id) && (f.combatId === combatant.parent?.id);
  });
}

/** Mark the combatant's waiting cards as rolled (active GM only, since the GM wrote them). */
async function resolveCards(combatant) {
  if ( !isActiveGM() || !Number.isFinite(combatant.initiative) ) return;
  const updates = pendingCards(combatant).map(m => ({
    _id: m.id,
    content: cardContent(combatant, combatant.initiative),
    [`flags.${MODULE_ID}.initPrompt.done`]: true
  }));
  if ( updates.length ) await ChatMessage.implementation.updateDocuments(updates);
}

/** Wire the button, and disable it if the roll already happened or the combat is gone. */
function onRenderMessage(message, html) {
  const f = message.getFlag(MODULE_ID, "initPrompt");
  if ( !f ) return;
  const el = html instanceof HTMLElement ? html : html?.[0];
  const button = el?.querySelector("[data-cct-roll-init]");
  if ( !button ) return;
  const combat = game.combats.get(f.combatId);
  const combatant = combat?.combatants.get(f.combatantId);
  if ( !combatant || Number.isFinite(combatant.initiative) || !combatant.isOwner ) {
    button.disabled = true;
    if ( !combatant ) button.title = loc("InitPrompt.Gone");
    return;
  }
  button.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();
    button.disabled = true;
    try {
      await combat.rollInitiative([combatant.id]);
    } catch ( err ) {
      console.error(`${MODULE_ID} | initiative prompt`, err);
      button.disabled = false;
    }
  });
}

export function registerInitPromptHooks() {
  // Combat starting: prompt anyone who hasn't rolled yet
  Hooks.on("combatStart", combat => { postPrompts(combat); });
  // Re-roll every round: the rolling phase has begun, so everyone rolls again
  Hooks.on("updateCombat", (combat, changes) => {
    const rolling = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.rolling`);
    if ( rolling ) postPrompts(combat, { all: true });
  });
  // Rolled (from the card, the tracker or anywhere else): update the card
  Hooks.on("updateCombatant", (combatant, changes) => {
    if ( ("initiative" in changes) && Number.isFinite(changes.initiative) ) resolveCards(combatant);
  });
  Hooks.on("createChatMessage", message => {
    if ( game.user.isGM || !feature("initPrompt") ) return;
    const f = message.getFlag(MODULE_ID, "initPrompt");
    if ( !f || f.done ) return;
    const combatant = game.combats.get(f.combatId)?.combatants.get(f.combatantId);
    if ( combatant?.isOwner ) chime();
  });
  Hooks.on("renderChatMessageHTML", onRenderMessage);
}
