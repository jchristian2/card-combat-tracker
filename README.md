# Card Combat Tracker

Restyles the Foundry Combat Tracker as portrait cards, tuned for D&D 5e.

## Install
In Foundry's **Add-on Modules → Install Module**, paste this manifest URL:

```
https://github.com/jchristian2/card-combat-tracker/releases/latest/download/module.json
```

- Round title in gold; each combatant is a card with a round portrait (ring colour = disposition).
- Active combatant has a gold frame; the next one to act gets a **Next** badge (defeated are skipped).
- Status effect icons, a "Concentrating: …" note, and an HP bar (GM, and players on their own combatants).
- Who is targeting each creature (small portraits ringed in each user's colour); a target button on each card
  (click = target only this, Shift-click = add). A card you target gets a red frame.
- Caret button opens a stat panel: AC, HP (+temp), speed (plus fly/swim/etc.), initiative bonus, passive Perception,
  six ability boxes (score + modifier, click to roll a check), six saving throws (proficient ones highlighted, click to roll),
  spell slots, legendary actions/resistances, death saves at 0 HP, exhaustion. GM and owners get an HP box:
  `5` or `-5` damages, `+5` heals, `=20` sets.
- Defeated combatants move to a collapsible **Defeated (n)** section at the bottom.

## Width
- The sidebar widens to 400px while the Combat tab is open. Drag the tracker's left edge to resize (280–800px); double-click the edge to reset. Also a per-user setting, "Combat tracker width".
- The popped-out tracker is resizable from its corner and remembers its size.

## Settings (Configure Settings → Card Combat Tracker)
- Hide NPC names from players: follow token nameplate (default), always hide unowned creatures, or never.
- Placeholder name (default "Unknown Creature").
- Hide NPC initiative from players (shows `?`).
- Players can open stat panels (for actors they own/observe).
- Show HP bars.

Works by extending the system's own tracker class, so dnd5e features (initiative dialog, combatant groups) still work.
Foundry v13–v14, dnd5e 5.x–6.x.

## v2 features (each can be switched off in Configure Settings → Card Combat Tracker)
- Action / Bonus / Reaction pips (owners see them, only the GM can click them; they reset at the start of that creature's turn). With "Mark action pips automatically" on, using an item, spell or feature marks the matching pip by its activation cost. Weapon attacks count toward the Attack action (shown as "Act 1/2") until every attack from Extra Attack or Multiattack is made; off-hand attacks use the Bonus Action and attacks on someone else's turn use the Reaction.
- Remaining rounds on status effect icons.
- Clickable legendary action and resistance pips; a Lair Actions row at the lair's initiative (default 20).
- Recharge abilities (e.g. Breath Weapon 5–6): click a ready one to mark it used, a used one to roll recharge.
- Quick reference in the stat panel: CR, type, XP, immunities, resistances, vulnerabilities, condition immunities.
- Turn timer on the active combatant; a Round Log of damage and healing (GM only unless allowed).
- Party HP summary at the top.

## Reinforcements (GM only, own toggle)
- The crowd button on the Encounter bar (or an "Add reinforcements" button when there are no monsters yet) opens a picker. Choose NPCs from the list or drag them in from the Actors sidebar or a compendium, and set how many of each.
- The picker previews the encounter rating before and after. Adding places hostile tokens next to the enemies already in the fight (or the scene centre), adds them to the combat and rolls their initiative. Tick "Add them hidden" to bring them in unseen.
- Compendium creatures are imported into the world once. Several copies of a linked creature are added as unlinked tokens so they don't share hit points.

## Delay turn (own toggle)
- On its turn, a creature's card shows an hourglass. The player who owns it (or the GM) can press it to wait until the end of the round: the turn passes to whoever is next, the card gets a Delayed badge, and chat notes the delay. If the creature's name is hidden from players, the chat message uses the placeholder name for them and the real name for the GM.
- Next round the creature's original initiative comes back. With "Re-roll initiative every round" on, the new roll replaces it instead.

## Initiative prompt (own toggle)
- When a combat starts, every player character that hasn't rolled gets a chat card with its portrait, a chime and a Roll Initiative button. With "Re-roll initiative every round" on, everyone gets a new card each round.
- Each card is whispered only to that character's owners and the GM.
- Rolling from the card, the tracker or anywhere else turns the card into the result.

## Turn clock (each piece has its own toggle)
- Countdown: player characters get a visible countdown (Turn time limit setting, default 60 seconds; 0 turns it off). It goes yellow at half time and red when time is low. Monsters keep the plain timer.
- Nudges: a chime for the player and a chat ping when their turn starts and when time is running low.
- Out of time: the card flashes, and the "When time runs out" setting picks what else happens: nothing, a warning to the GM, or ending the turn automatically with the Dodge action.
- On deck: the next player gets a heads-up when the turn before theirs starts. A creature whose name is hidden from players shows as the placeholder name.
- Turn stats: when a combat is deleted, the GM gets a whispered table of turn times with awards (Fastest Blade, Deep Thinker, Marathon Turn).
- Pausing the game freezes the turn clock, and alerts and auto-end wait until it resumes.


## License
MIT. See [LICENSE](LICENSE).
